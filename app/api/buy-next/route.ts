import { failure } from "@/lib/errors";
import { accountsFor, actor, all, notRevoked, rateLimit, scopeSql } from "@/lib/server";
import { isDemo, sameSide } from "@/lib/demo";
import { can, ensure } from "@/lib/domain/rules";
import { keepsAccounts, ROLE, tabsFor } from "@/lib/domain/access";
import { serviceGroups } from "@/lib/domain/service-links";
import { portalFiguresByStudent, withTrackGraduates } from "@/lib/domain/portal-figures";
import { buyQueue, lowCredit, STUCK_AFTER_DAYS, stuckOrders } from "@/lib/domain/buy-next";

export const dynamic = "force-dynamic";

// The buy-next panel at the top of Client accounts (25 December 2026): who to
// buy for next, the orders that are stuck and the accounts low on credit, from
// lib/domain/buy-next. It reads and writes nothing else.
//
// Exactly the people who see the Client accounts tab get it (tabsFor, with the
// accounts and groups the workspace would send them), and each reads only what
// that tab shows them: the accounts from accountsFor, the orders on exactly
// those accounts, and the students the scope rule shows them or who hold a
// place on one of their accounts. Demo sign-ins read demo records only, as
// every one of those does. Nothing secret is sent: no password, no national ID,
// no account comment or owner.
//
// The orders (25 December 2026, after review) are read for the accounts accountsFor gave,
// with no cap, rather than through accountOrdersFor: that one is capped at
// 3,000 rows (the least recently changed are the ones it drops, and they are the stuck ones)
// and, for someone who is both a coordinator and a supervisor, follows a
// different rule from accountsFor. The Client accounts tab still reads
// accountOrdersFor, unchanged.

const refusal = "The buy-next list is for the people who see the Client accounts tab.";

/** Reads `ids` in slices, one statement each, all issued at once (the adapter sends reads issued together as one request). */
async function inSlices(ids: string[], read: (marks: string, slice: string[]) => Promise<any[]>) {
  const size = 400;
  const reads: Promise<any[]>[] = [];
  for (let i = 0; i < ids.length; i += size) {
    const slice = ids.slice(i, i + size);
    reads.push(read(slice.map(() => "?").join(","), slice));
  }
  return (await Promise.all(reads)).flat();
}

export async function GET() {
  try {
    const u = await actor();
    // Someone whose roles could not open the tab with any account or group is refused before anything is read.
    const widest = { accounts: [{ coordinator_id: u.id }], groups: [{ coordinator: u.id, supervisor_team: "Service Team" }] };
    ensure(tabsFor(u, widest).includes("accounts"), refusal);
    const q = scopeSql(u);
    const qg = scopeSql(u, "g", null);
    // Who may be in the queue, before the scope: an active student of a service
    // group (or a demo one), or one holding a place on an account that is not
    // retired. The domain keeps the ones this person sees.
    const candidates = `s.lifecycle='Active' AND COALESCE(g.delivery_model,'Regular')<>'Industry' AND ${sameSide(u, "g.id")}
      AND (g.id IN (${serviceGroups.map(() => "?").join(",")}) OR g.id LIKE 'DEMO-%'
        OR s.id IN (SELECT a.student_id FROM accounts a WHERE a.student_id IS NOT NULL AND a.status<>'Retired')
        OR s.id IN (SELECT l.student_id FROM service_links l JOIN accounts a ON a.id=l.account_id WHERE a.status<>'Retired'))`;
    // One trip: the rate limit, then every read at once (the adapter sends reads issued together as one request).
    const [, accounts, groups, students, portalStudents, portalGigs, sheet] = await Promise.all([
      rateLimit("buy-next:" + u.id, 60, 60),
      accountsFor(u),
      // The tab rule reads a coordinator's own groups and their supervisor's team.
      can(u.roles, [ROLE.OperationsCoordinator]) && !keepsAccounts(u)
        ? all(`SELECT g.coordinator,s.team supervisor_team FROM groups g JOIN users s ON s.id=g.supervisor WHERE ${qg.sql} AND g.coordinator=?`, ...qg.args, u.id)
        : Promise.resolve([] as any[]),
      all(
        `SELECT s.id,s.name,s.group_id,s.lifecycle,g.track,
            CASE WHEN ${q.sql} THEN 1 ELSE 0 END in_scope,
            (SELECT count(*) FROM service_links l WHERE l.student_id=s.id AND l.qc_status='Locked' AND l.platform IN ('Kafiil','Nafezly')) approved_services
         FROM students s JOIN groups g ON g.id=s.group_id WHERE ${candidates}`,
        ...q.args,
        ...serviceGroups,
      ),
      // Graduation and gigs from the portal sheets in use, read as the workspace reads them (lib/domain/portal-figures).
      all(
        `SELECT p.student_id,p.final_status,p.graduate_type FROM portal_students p
         JOIN portal_uploads b ON b.batch_id=p.batch_id AND b.sheet='students' AND b.status='Active'
         JOIN students s ON s.id=p.student_id JOIN groups g ON g.id=s.group_id WHERE ${candidates}`,
        ...serviceGroups,
      ),
      all(
        `SELECT p.student_id,z.status,z.trainer_status,z.provider_status,z.auditor_status FROM portal_gigs z
         JOIN portal_uploads gb ON gb.batch_id=z.batch_id AND gb.sheet='gigs' AND gb.status='Active'
         JOIN portal_students p ON p.portal_id=z.portal_student_id
         JOIN portal_uploads sb ON sb.batch_id=p.batch_id AND sb.sheet='students' AND sb.status='Active'
         JOIN students s ON s.id=p.student_id JOIN groups g ON g.id=s.group_id WHERE ${candidates}`,
        ...serviceGroups,
      ),
      // When the gigs sheet in use was uploaded: an order finished after it cannot be on it yet.
      all("SELECT max(committed_at) gigs_sheet_at FROM portal_uploads WHERE sheet='gigs' AND status='Active'"),
    ]);
    ensure(tabsFor(u, { accounts, groups }).includes("accounts"), refusal);

    // The students this person sees on each of those accounts: the first and
    // the second, as accountsFor left them (another coordinator's half is
    // already taken off the row there).
    const seats = new Set<string>();
    const serviceIds = new Set<string>();
    for (const a of accounts) {
      if (a.student_id) {
        seats.add(a.id + "|" + a.student_id);
        if (a.service_link_id) serviceIds.add(String(a.service_link_id));
      }
      if (a.second?.student_id) {
        seats.add(a.id + "|" + a.second.student_id);
        if (a.second.service_link_id) serviceIds.add(String(a.second.service_link_id));
      }
    }
    // A second trip: every order on exactly those accounts, and the services on their places.
    const [orderRows, services] = await Promise.all([
      inSlices(
        accounts.map((a: any) => String(a.id)),
        (marks, slice) =>
          all(
            `SELECT o.id,o.account_id,o.student_id,o.status,o.amount,o.created_at,o.updated_at,o.done_at,o.proof_at,o.coordinator,
                s.name student_name,s.group_id,s.lifecycle student_lifecycle,a.label account_label,a.platform account_platform,
                g.coordinator group_coordinator,g.supervisor group_supervisor
             FROM account_orders o JOIN accounts a ON a.id=o.account_id JOIN students s ON s.id=o.student_id LEFT JOIN groups g ON g.id=s.group_id
             WHERE o.account_id IN (${marks}) AND ${sameSide(u, "a.id")} AND ${notRevoked(u, "o.student_id")}`,
            ...slice,
          ),
      ),
      inSlices([...serviceIds], (marks, slice) => all(`SELECT id,student_id,qc_status,platform FROM service_links WHERE id IN (${marks})`, ...slice)),
    ]);
    // The people who keep the accounts follow every order on them, a student's
    // who has since left the account included. Everyone else, on those same
    // accounts: the orders of the students the account rows show them, and the
    // orders the Client accounts tab lists for them (accountOrdersFor's rule: a
    // supervisor's groups' students, else a coordinator's), such as a Done
    // order of their own student who has since left the account. Never another
    // coordinator's student's.
    const tabRule = can(u.roles, [ROLE.TeamSupervisor]) ? "group_supervisor" : "group_coordinator";
    const orders = keepsAccounts(u) ? orderRows : orderRows.filter((o: any) => seats.has(o.account_id + "|" + o.student_id) || o[tabRule] === u.id);

    const figures = withTrackGraduates(
      portalFiguresByStudent(portalStudents, portalGigs),
      students.map((s: any) => ({ id: s.id, track: s.track })),
    );
    const rows = students.map((s: any) => {
      const f = figures.get(String(s.id));
      return {
        id: String(s.id),
        name: s.name,
        group_id: s.group_id,
        lifecycle: s.lifecycle,
        in_scope: Number(s.in_scope) === 1,
        approved_services: Number(s.approved_services) || 0,
        approved: f?.approved ?? 0,
        pending: (f?.coach ?? 0) + (f?.auditor ?? 0),
        graduated: Boolean(f?.graduated),
      };
    });
    const now = Date.now();
    const credit = lowCredit(accounts, orders);
    return Response.json(
      {
        // A demo sign-in cannot record an order (demoActions in /api/operations): the lines say so.
        queue: buyQueue({ students: rows, accounts, orders, services, gigsSheetAt: sheet[0]?.gigs_sheet_at ?? null, now, ordersRecorded: !isDemo(u) }),
        stuck: stuckOrders(orders, now),
        low: credit.accounts,
        prices: { priced: credit.priced, orders: credit.orders },
        stuck_after_days: STUCK_AFTER_DAYS,
        at: new Date(now).toISOString(),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return failure(e, "buy-next");
  }
}
