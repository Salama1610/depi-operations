import { getSupabaseUser } from "./supabase/server";
import { env } from "./env";
import { database } from "./data/database";
import { objectStore } from "./data/storage";
import { DEMO_PASSWORD, isDemo, sameSide } from "./demo";
import { cairoDay, programmeWeekStart } from "./domain/programme-week";
import { portalFiguresByStudent, portalGraduation, withTrackGraduates } from "./domain/portal-figures";
import { reviewOfGigSql } from "./domain/portal-review";
import { adminsOnly } from "./domain/evaluation";
import { focusKey, focusOn, missingTable } from "./domain/evaluation-start";
import { lockedMessage } from "./domain/evaluation-lock";
import {
  ensure,
  can,
  roles,
  policy,
  risk,
  expectedMilestone,
} from "./domain/rules";
export function db(): D1Database {
  const client = database();
  ensure(client, "The database is unavailable. Please try again shortly.");
  return client as D1Database;
}
export function bucket() {
  const store = objectStore();
  ensure(
    store,
    "File storage is unavailable. Your changes have not been saved.",
  );
  return store as NonNullable<typeof store>;
}
export const now = () => new Date().toISOString();
export const uid = (p = "EV") => p + "-" + crypto.randomUUID();
export const stmt = (sql: string, ...args: any[]) =>
  db()
    .prepare(sql)
    .bind(...args);
export async function all(sql: string, ...args: any[]) {
  return (await stmt(sql, ...args).all()).results as any[];
}
export async function rateLimit(
  subject: string,
  limit = 120,
  windowSeconds = 60,
) {
  const bucket = Math.floor(Date.now() / (windowSeconds * 1000)),
    id = `${subject}:${bucket}`,
    expires = new Date((bucket + 2) * windowSeconds * 1000).toISOString();
  // Counted and read in one trip: this runs on every request.
  const counted: any = await db().batch([
    stmt("INSERT INTO rate_limits(id,count,expires_at) VALUES(?,1,?) ON CONFLICT(id) DO UPDATE SET count=count+1", id, expires),
    stmt("SELECT count FROM rate_limits WHERE id=?", id),
  ]);
  const row: any = counted[1]?.results?.[0];
  ensure(
    row && row.count <= limit,
    "Too many requests. Wait a moment and try again.",
  );
  if (Math.random() < 0.02)
    await stmt("DELETE FROM rate_limits WHERE expires_at<?", now()).run();
}
export async function identity() {
  const user = await getSupabaseUser();
  ensure(user?.id && user.email, "Sign in with your DEPI account to continue.");
  const email = user.email.trim().toLowerCase();
  const name =
    (typeof user.user_metadata?.full_name === "string" && user.user_metadata.full_name.trim()) ||
    (typeof user.user_metadata?.name === "string" && user.user_metadata.name.trim()) ||
    email;
  return { id: user.id, email, name };
}
/**
 * Whether the server is closed to everything but the staff evaluation right now: the latest evaluation is open to
 * everyone (not an administrators-only trial) and the hiding of the other pages has not been switched off. It is read
 * together with the account lookup, in one trip, and it never throws: if the evaluation's tables are missing or the read
 * fails, nothing is closed.
 */
export async function focusLocked(): Promise<boolean> {
  try {
    const row: any = (
      await all(
        `SELECT (SELECT status FROM evaluation_cycles ORDER BY created_at DESC LIMIT 1) status,
                (SELECT config FROM evaluation_cycles ORDER BY created_at DESC LIMIT 1) config,
                (SELECT value FROM system_configuration WHERE key=?) focus`,
        focusKey,
      )
    )[0];
    let config: any = row?.config;
    if (typeof config === "string") {
      try {
        config = JSON.parse(config);
      } catch {
        config = null;
      }
    }
    return row?.status === "Open" && !adminsOnly(config) && focusOn(row?.focus);
  } catch (e: any) {
    if (!missingTable(e)) console.error("evaluation lock check failed:", e?.message ?? e);
    return false;
  }
}
/** The account is a real one and the server is closed to everything but the evaluation. */
export const lockedFor = async (u: { id?: string } | null | undefined) => !isDemo(u) && (await focusLocked());

/**
 * The member of staff making the request. While the staff evaluation is open to everyone (see `focusLocked`) a real
 * account is refused here, so every route is closed by default; the few that must keep working pass `whileLocked`:
 * the evaluation itself, the workspace load (which then carries no records) and the evaluation's notices.
 */
export async function actor(options: { whileLocked?: boolean } = {}) {
  const i = await identity();
  const [u, locked]: any = await Promise.all([
    stmt(
      "SELECT * FROM users WHERE (id=? OR email=?) AND active=1",
      i.id,
      i.email,
    ).first(),
    options.whileLocked ? false : focusLocked(),
  ]);
  ensure(
    u,
    "Your account has not been added to this staff workspace. Ask an administrator for access.",
  );
  ensure(!(locked && !isDemo(u)), lockedMessage);
  return { ...u, roles: JSON.parse(u.roles), scopes: JSON.parse(u.scopes) };
}
export async function studentByIdentity(i: { id: string; email: string }) {
  // Both lookups travel together; the one by id wins.
  const [byId, byEmail] = await Promise.all([
    i.id
      ? stmt("SELECT s.*,g.track,g.provider,g.pathway,g.status group_status FROM students s JOIN groups g ON g.id=s.group_id WHERE s.id=?", i.id).first()
      : null,
    i.email
      ? stmt(
          "SELECT s.*,g.track,g.provider,g.pathway,g.status group_status FROM students s JOIN groups g ON g.id=s.group_id WHERE s.email IS NOT NULL AND trim(s.email)<>'' AND lower(s.email)=?",
          i.email,
        ).first()
      : null,
  ]);
  return (byId || byEmail || null) as any;
}
export async function currentStudent() {
  const i = await identity();
  const s: any = await studentByIdentity(i);
  ensure(
    s,
    "Your account has not been linked to a student record yet. Ask the program team to verify your email.",
  );
  ensure(
    !["Removed", "Withdrawn", "Graduate Closed", "Non-Graduate Closed", "Revoked"].includes(
      s.lifecycle,
    ),
    "This student record is closed and can no longer be updated.",
  );
  return { ...s, identity: i };
}
/** Long enough to mean "until somebody restores this person". */
const SUSPENDED = "876000h";

/**
 * The identity service, spoken to directly.
 *
 * The client library can only page through accounts, and this workspace has
 * thousands of them — every student has one — so a member of staff could sit
 * beyond the first page and be mistaken for somebody with no sign-in at all.
 * The admin endpoint can be asked about one address instead, which is both
 * exact and cheap.
 */
async function authAdmin(path: string, init?: RequestInit) {
  const url = env.SUPABASE_URL?.trim();
  const key = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) throw new Error("Supabase is not configured for identity changes.");
  const response = await fetch(`${url}/auth/v1/admin/${path}`, {
    ...init,
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`Identity service refused the change (${response.status}): ${body.slice(0, 200)}`);
  return body ? JSON.parse(body) : {};
}

/**
 * Keeps a member of staff's way in matching their access.
 *
 * A new person gets one the way students do: their email address with their
 * national ID as the first password. Somebody who already signs in keeps the
 * password they have — they may well have changed it, and this runs on every
 * edit to their name or roles. Withdrawing access suspends the sign-in itself,
 * so a person who has left cannot even reach the door; restoring it lets them
 * back in with the password they had.
 */
export async function provisionStaffLogin(
  email: string,
  nationalId: string,
  name: string,
  active = true,
  reset = false,
) {
  const address = String(email || "").trim().toLowerCase();
  const secret = String(nationalId || "").trim();
  if (!address) return "skipped";
  // Without Supabase there is nothing to provision: tests and local previews
  // run on the injected bindings, and sign-in is not part of them.
  if (!env.SUPABASE_URL?.trim() || !env.SUPABASE_SERVICE_ROLE_KEY?.trim()) return "skipped";
  // The filter is a text search, so the exact address still has to be picked out.
  const found = await authAdmin(`users?per_page=20&filter=${encodeURIComponent(address)}`);
  const existing = (found?.users || []).find((user: any) => String(user.email || "").toLowerCase() === address);
  if (!existing) {
    if (!active || !/^\d{14}$/.test(secret)) return "skipped";
    await authAdmin("users", {
      method: "POST",
      body: JSON.stringify({ email: address, password: secret, email_confirm: true, user_metadata: { full_name: name } }),
    });
    return "created";
  }
  // Putting somebody back to the credential they were given. Deliberate and
  // audited: it is how a person who has forgotten theirs, or who was set up
  // before the programme settled on this, gets back in.
  if (reset && active) {
    ensure(/^\d{14}$/.test(secret), "Record this person's national ID before resetting their sign-in.");
    await authAdmin(`users/${existing.id}`, {
      method: "PUT",
      body: JSON.stringify({ password: secret, email_confirm: true, ban_duration: "none", user_metadata: { password_changed_at: null } }),
    });
    return "reset";
  }
  const suspended = Boolean(existing.banned_until && new Date(existing.banned_until).getTime() > Date.now());
  if (suspended === active) {
    await authAdmin(`users/${existing.id}`, {
      method: "PUT",
      body: JSON.stringify({ ban_duration: active ? "none" : SUSPENDED }),
    });
    return active ? "restored" : "suspended";
  }
  return active ? "existing" : "suspended";
}

/**
 * A demo sign-in: created on the first refresh, and put back to the shared
 * demo password on every one after, in case somebody changed it.
 */
export async function provisionDemoLogin(email: string, name: string) {
  if (!env.SUPABASE_URL?.trim() || !env.SUPABASE_SERVICE_ROLE_KEY?.trim()) return "skipped";
  const found = await authAdmin(`users?per_page=20&filter=${encodeURIComponent(email)}`);
  const existing = (found?.users || []).find((user: any) => String(user.email || "").toLowerCase() === email);
  const body = { password: DEMO_PASSWORD, email_confirm: true, user_metadata: { full_name: name, demo: true } };
  if (existing) await authAdmin(`users/${existing.id}`, { method: "PUT", body: JSON.stringify({ ...body, ban_duration: "none" }) });
  else await authAdmin("users", { method: "POST", body: JSON.stringify({ email, ...body }) });
  return existing ? "reset" : "created";
}

/**
 * Who reads the account owners written in the accounts sheet: the keeper of
 * that list (the "account-owner" scope) and administrators.
 */
export function seesAccountOwner(u: any) {
  const scopes = Array.isArray(u?.scopes) ? u.scopes : [];
  return can(u.roles, ["Operations Systems / Admin"]) || scopes.includes("account-owner");
}

/**
 * Who may revoke a student: the administrators and the keeper of the account
 * owners (Taha, the "account-owner" scope), or anyone given "revoke-students".
 * A revoked student disappears for everyone else: every query scoped with
 * scopeSql(u, ..., studentAlias) leaves them out, and so do the feedback and
 * quality queues. They alone still see them, to restore them.
 */
export function revokesStudents(u: any) {
  const scopes = Array.isArray(u?.scopes) ? u.scopes : [];
  return seesAccountOwner(u) || scopes.includes("revoke-students");
}
/**
 * Who may release a client account locked to a student: only the people given
 * the "account-unlock" scope (Taha and Abdelrahman Salama, 17 October 2026).
 * Not every administrator: the lock exists so the pairing is not changed casually.
 */
export function unlocksAccounts(u: any) {
  const scopes = Array.isArray(u?.scopes) ? u.scopes : [];
  return scopes.includes("account-unlock");
}
/** A condition on a student id column that leaves revoked students out, unless this person revokes. */
export function notRevoked(u: any, column: string) {
  return revokesStudents(u) ? "1=1" : `${column} NOT IN (SELECT id FROM students WHERE lifecycle='Revoked')`;
}

/** Demo sign-ins try things out on demo records; this is real work. */
export function refuseDemo(u: any) {
  ensure(!isDemo(u), "This is not available in the demo. Demo accounts work on the demo groups only.");
}

/**
 * Marks whether a student's national ID is recorded. Every member of staff
 * who can see the student reads the ID itself on the Students list and the
 * profile (decided 2 November 2026, knowing it is also the student's first
 * password). Kept as the one place to narrow it again.
 */
export function hideNationalId(_u: any, s: any, _groupSupervisor?: string | null) {
  s.has_national_id = /^\d{14}$/.test(String(s.national_id || ""));
  return s;
}

export function permit(u: any, allowed: string[]) {
  // Operations Systems / Admin owns the workspace and may perform any action.
  // The separation-of-duties rules are unaffected: they compare identities, not
  // roles, so an administrator still cannot approve something they created.
  if (can(u.roles, ["Operations Systems / Admin"])) return;
  ensure(can(u.roles, allowed), "Your staff role does not permit this action.");
}
/**
 * Who a member of staff may see.
 *
 * Most roles are scoped by group: the people who run a group see its students.
 * A quality reviewer is scoped by assignment instead — they see the students
 * whose services they were given, and nobody else's — because their job is
 * those students and a reviewer has no reason to read the whole programme.
 * The team leader still sees everything, since the queue is theirs to balance.
 *
 * `studentAlias` is the students table in the caller's query. A query that has
 * no students in it passes null and gets the same rule expressed through the
 * group, so a reviewer sees the groups their students are in.
 */
export function scopeSql(u: any, alias = "g", studentAlias: string | null = "s") {
  // Depi Industry was dropped from Round 5. Its groups stay in the database for
  // the record, but nobody sees them; delete this line to bring them back.
  // Demo sign-ins see the demo groups and nothing else; nobody else sees them.
  // A revoked student is seen only by the people who can restore them.
  const revoked = studentAlias && !revokesStudents(u) ? ` AND COALESCE(${studentAlias}.lifecycle,'')<>'Revoked'` : "";
  const shown = `COALESCE(${alias}.delivery_model,'Regular')<>'Industry' AND ${sameSide(u, alias + ".id")}${revoked}`;
  if (
    can(u.roles, [
      "Project Operations",
      "Operations Systems / Admin",
      "Quality Lead",
      "Higher Board",
      "Coach Operations",
    ])
  )
    return { sql: shown, args: [] };
  const clauses = [
    `(${alias}.coordinator=? OR ${alias}.supervisor=? OR ${alias}.coach=? OR ${alias}.account_manager=? OR EXISTS (SELECT 1 FROM group_coaches gc WHERE gc.group_id=${alias}.id AND gc.user_id=? AND gc.status='Active'))`,
  ];
  const args: string[] = [u.id, u.id, u.id, u.id, u.id];
  // A coordinator's students are their own groups' students, the Accounts tab
  // included: a client account's student is worked by the coordinator of the
  // student's group, whoever is written on the account (13 November 2026; see
  // coordinatorAccountSql).
  // A quality reviewer sees the students whose work is assigned to them —
  // their services or their gig evidence, handed out automatically or by the
  // Quality Lead — and nobody else.
  if (can(u.roles, ["Quality Member"])) {
    clauses.push(
      studentAlias
        ? `EXISTS (SELECT 1 FROM service_links sl WHERE sl.student_id=${studentAlias}.id AND sl.qc_actor=?)`
        : `EXISTS (SELECT 1 FROM service_links sl JOIN students ss ON ss.id=sl.student_id WHERE ss.group_id=${alias}.id AND sl.qc_actor=?)`,
      studentAlias
        ? `EXISTS (SELECT 1 FROM evidence ev WHERE ev.student_id=${studentAlias}.id AND ev.qc_actor=?)`
        : `EXISTS (SELECT 1 FROM evidence ev JOIN students se ON se.id=ev.student_id WHERE se.group_id=${alias}.id AND ev.qc_actor=?)`,
    );
    args.push(u.id, u.id);
  }
  return { sql: `(${shown} AND ${clauses.length > 1 ? `(${clauses.join(" OR ")})` : clauses[0]})`, args };
}
/**
 * Orders placed through client accounts that this person may follow: the
 * leaders, account keepers and supervisors see them all (a supervisor only
 * their own groups'); a coordinator the ones on the accounts they hold.
 */
export async function accountOrdersFor(u: any) {
  const select = `SELECT o.*,s.name student_name,s.group_id,a.label account_label,a.platform account_platform,l.url service_url,l.platform service_platform,l.slot service_slot
    FROM account_orders o JOIN accounts a ON a.id=o.account_id JOIN students s ON s.id=o.student_id JOIN groups g ON g.id=s.group_id
    LEFT JOIN service_links l ON l.id=o.service_link_id`;
  const side = `${sameSide(u, "a.id")} AND ${notRevoked(u, "o.student_id")}`;
  if (can(u.roles, ["Higher Board", "Project Operations", "Operations Systems / Admin"]) || keepsAccounts(u))
    return all(`${select} WHERE ${side} ORDER BY o.updated_at DESC LIMIT 3000`);
  if (can(u.roles, ["Team Supervisor"]))
    return all(`${select} WHERE ${side} AND g.supervisor=? ORDER BY o.updated_at DESC LIMIT 3000`, u.id);
  if (can(u.roles, ["Operations Coordinator"]))
    // The orders of their own groups' students, whoever is written on the account (13 November 2026).
    return all(`${select} WHERE ${side} AND g.coordinator=? ORDER BY o.updated_at DESC LIMIT 3000`, u.id);
  return [];
}

/**
 * The client accounts a coordinator works, as SQL on an accounts alias
 * (13 November 2026): an account whose student, first or second, is in one of
 * their groups, since the coordinator of the student's group is the one who
 * manages them; and an account assigned to them that has no student yet.
 * Whoever else is written on the account does not see that student.
 */
export function coordinatorAccountSql(u: any, a = "a") {
  return {
    sql: `((${a}.student_id IS NULL AND NOT EXISTS (SELECT 1 FROM service_links cl WHERE cl.account_id=${a}.id) AND (${a}.coordinator_id=? OR ${a}.coordinator_2_id=?))
      OR EXISTS (SELECT 1 FROM students cs JOIN groups cg ON cg.id=cs.group_id WHERE cg.coordinator=? AND (cs.id=${a}.student_id OR cs.id IN (SELECT cl.student_id FROM service_links cl WHERE cl.account_id=${a}.id))))`,
    args: [u.id, u.id, u.id],
  };
}
export async function student(u: any, id: string) {
  const q = scopeSql(u);
  const s: any = await stmt(
    `SELECT s.*,g.track,g.coordinator,g.supervisor,g.coach,g.policy_id,g.status group_status FROM students s JOIN groups g ON g.id=s.group_id WHERE s.id=? AND ${q.sql}`,
    id,
    ...q.args,
  ).first();
  ensure(s, "Student not found within your assigned scope.");
  return s;
}
export async function proof(u: any, id: string, sid: string) {
  const a: any = await stmt(
    "SELECT * FROM attachments WHERE id=? AND student_id=?",
    id,
    sid,
  ).first();
  ensure(a, "Upload proof linked to this student first.");
  await student(u, sid);
  return a;
}
/**
 * A copy of an audited value without what must never be kept or shown in the
 * history: national IDs (they are first passwords) and any password, secret
 * or key. Nested rows are cleaned too.
 */
const secretKey = /national_id|password|secret|^iv$|token/i;
export function scrubAudit(value: any): any {
  if (Array.isArray(value)) return value.map(scrubAudit);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).filter(([k]) => !secretKey.test(k)).map(([k, v]) => [k, scrubAudit(v)]),
  );
}
/** The same cleaning for a stored JSON text, for rows written before it existed. */
function scrubAuditText(text: any) {
  if (typeof text !== "string" || !secretKey.test(text)) return text;
  try {
    return JSON.stringify(scrubAudit(JSON.parse(text)));
  } catch {
    return null;
  }
}

export function auditStmt(
  u: any,
  action: string,
  entity: string,
  value: any,
  previous: any = null,
  requestId = uid("REQ"),
  reason: string | null = null,
) {
  return stmt(
    "INSERT INTO audit_events(id,actor,action,entity_id,previous,value,reason,request_id,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
    uid(),
    u.id,
    action,
    entity,
    previous ? JSON.stringify(scrubAudit(previous)) : null,
    JSON.stringify(scrubAudit(value)),
    reason,
    requestId,
    now(),
  );
}
/** Where the last workspace load spent its time, for the Server-Timing header. */
export const loadTimings: Record<string, number> = {};

/**
 * The coordinators a supervisor may hand groups to: their own team. A
 * coordinator belongs to the team when every active group they run sits under
 * this supervisor; one without a group yet has no team and may be taken on.
 * Programme leaders and administrators assign anyone, so they get null.
 */
export async function teamCoordinators(u: any): Promise<string[] | null> {
  if (can(u.roles, ["Project Operations", "Operations Systems / Admin"])) return null;
  if (!can(u.roles, ["Team Supervisor"])) return [];
  const [people, groups] = await Promise.all([
    all(`SELECT id,roles,team FROM users WHERE active=1 AND ${sameSide(u, "id")}`),
    all(`SELECT coordinator,supervisor FROM groups WHERE status<>'Archived' AND ${sameSide(u, "id")}`),
  ]);
  const elsewhere = new Set(groups.filter((g) => g.supervisor !== u.id).map((g) => g.coordinator));
  return people
    .filter((p) => {
      const held = typeof p.roles === "string" ? JSON.parse(p.roles || "[]") : p.roles || [];
      // A coordinator on another team is not this supervisor's to take.
      if (u.team && p.team && p.team !== u.team) return false;
      return held.includes("Operations Coordinator") && !elsewhere.has(p.id);
    })
    .map((p) => p.id);
}

/**
 * Who keeps the client accounts: the Service Team's supervisor and Project
 * Operations (Taha), alongside Higher Board and administrators. They see the
 * account pool and its credit history, record each top-up and change an
 * account's status, including unblocking it.
 */
export function keepsAccounts(u: any) {
  return (
    can(u.roles, ["Higher Board", "Project Operations", "Operations Systems / Admin"]) ||
    (can(u.roles, ["Team Supervisor"]) && u.team === "Service Team")
  );
}

/**
 * Service links: the quality team, and everyone who follows the services of
 * their own groups (coordinators, supervisors, Coach Operations, leaders).
 * Coaches too (17 October 2026): everyone assigned to a student reads the
 * quality team's comments on their services, read-only.
 */
function seesServiceLinks(u: any) {
  return can(u.roles, [
    "Coach",
    "Quality Member",
    "Quality Lead",
    "Project Operations",
    "Operations Systems / Admin",
    "Operations Coordinator",
    "Team Supervisor",
    "Coach Operations",
    "Higher Board",
  ]);
}

/** The service links and their review history a person sees, all of them or one student's. */
function serviceLinkQueries(u: any, student?: string) {
  const q = scopeSql(u);
  const one = student ? " AND s.id=?" : "";
  const args = student ? [...q.args, student] : q.args;
  return {
    links: () =>
      all(
        `SELECT l.*,s.name student_name,s.email student_email,s.group_id,g.track,g.coordinator,g.supervisor,
                ss.status submission_status,ss.submitted_at submission_submitted_at,
                ss.qc_completed_at,u.name reviewer_name,
                (SELECT count(*) FROM service_link_reviews r WHERE r.service_link_id=l.id) correction_count
         FROM service_links l
         JOIN students s ON s.id=l.student_id
         JOIN groups g ON g.id=s.group_id
         LEFT JOIN service_submissions ss ON ss.student_id=l.student_id
         LEFT JOIN users u ON u.id=l.qc_actor
         WHERE ${q.sql}${one}
         ORDER BY CASE WHEN l.qc_status='Needs Correction' THEN 0 WHEN l.qc_status='Pending' THEN 1 ELSE 2 END,l.updated_at ASC`,
        ...args,
      ),
    reviews: () =>
      all(
        `SELECT r.*,l.student_id,l.slot,u.name reviewer_name
         FROM service_link_reviews r
         JOIN service_links l ON l.id=r.service_link_id
         JOIN students s ON s.id=l.student_id
         JOIN groups g ON g.id=s.group_id
         JOIN users u ON u.id=r.reviewed_by
         WHERE ${q.sql}${one}
         ORDER BY r.reviewed_at DESC LIMIT 2000`,
        ...args,
      ),
    // Who reviews them, for the colleagues a frontline person may see named.
    reviewers: () =>
      all(
        `SELECT l.qc_actor id FROM service_links l JOIN students s ON s.id=l.student_id JOIN groups g ON g.id=s.group_id WHERE ${q.sql} AND l.qc_actor IS NOT NULL
         UNION SELECT r.reviewed_by id FROM service_link_reviews r JOIN service_links l ON l.id=r.service_link_id JOIN students s ON s.id=l.student_id JOIN groups g ON g.id=s.group_id WHERE ${q.sql}`,
        ...q.args,
        ...q.args,
      ),
  };
}

/** The service links and their review history, for the pages that list them (loaded when opened). */
export async function serviceLinkLists(u: any) {
  if (!seesServiceLinks(u)) return { serviceLinks: [], serviceLinkReviews: [] };
  const svc = serviceLinkQueries(u);
  const [serviceLinks, serviceLinkReviews] = await Promise.all([svc.links(), svc.reviews()]);
  return { serviceLinks, serviceLinkReviews };
}

/**
 * What Weekly progress counts, in the same scope and only the fields it
 * reads: each contact's student and time, and each service link's student,
 * submission and approval dates and state (about a tenth of the full rows).
 */
export async function weeklyLists(u: any) {
  const q = scopeSql(u);
  const [contacts, serviceLinks] = await Promise.all([
    all(
      `SELECT t.student_id,t.occurred_at FROM contacts t JOIN students s ON s.id=t.student_id JOIN groups g ON g.id=s.group_id WHERE ${q.sql}`,
      ...q.args,
    ),
    seesServiceLinks(u)
      ? all(
          `SELECT l.student_id,l.submitted_at,l.qc_status,l.qc_at FROM service_links l JOIN students s ON s.id=l.student_id JOIN groups g ON g.id=s.group_id WHERE ${q.sql}`,
          ...q.args,
        )
      : Promise.resolve([] as any[]),
  ]);
  return { contacts, serviceLinks };
}

/**
 * What coordinators wrote about their sessions after they ended (4 November
 * 2026), for Coach Operations, Project Operations and the administrators.
 * The group's coordinator and whoever wrote it see it too; nobody else
 * receives it, so a comment can be frank about a coach. Anyone holding the Coach
 * role is held to the coordinator's view, whatever other roles they hold.
 */
function readSessionNotes(u: any) {
  const everyone = can(u.roles, ["Coach Operations", "Project Operations", "Operations Systems / Admin"]) && !can(u.roles, ["Coach"]);
  return all(
    `SELECT n.id,n.session_id,n.author,a.name author_name,n.comments,n.created_at,n.updated_at,t.title,t.week,t.starts_at,t.group_id,COALESCE(t.coach_id,g.coach) coach_id
     FROM session_notes n JOIN sessions t ON t.id=n.session_id JOIN groups g ON g.id=t.group_id JOIN users a ON a.id=n.author
     WHERE COALESCE(g.delivery_model,'Regular')<>'Industry' AND ${sameSide(u, "g.id")}${
       everyone
         ? ""
         : " AND (n.author=? OR g.coordinator=? OR t.coordinator_id=?)"
     }
     ORDER BY t.starts_at DESC`,
    ...(everyone ? [] : [u.id, u.id, u.id]),
  );
}

/**
 * What a session or group action changes, in the same scope and shape as the
 * workspace: read right after such an action instead of the whole workspace,
 * so the page shows the result at once (4 November 2026). Groups come without
 * the workspace's added figures; the browser lays these over the ones it has.
 */
export async function sessionLists(u: any) {
  const q = scopeSql(u);
  const qg = scopeSql(u, "g", null);
  const [sessions, attendance, sessionChecks, sessionFeedback, sessionNotes, groupCoaches, groupRows] = await Promise.all([
    all(`SELECT t.* FROM sessions t JOIN groups g ON g.id=t.group_id WHERE ${qg.sql}`, ...qg.args),
    all(`SELECT t.* FROM attendance t JOIN students s ON s.id=t.student_id JOIN groups g ON g.id=s.group_id WHERE ${q.sql}`, ...q.args),
    all(`SELECT c.* FROM session_checks c JOIN sessions t ON t.id=c.session_id JOIN groups g ON g.id=t.group_id WHERE ${qg.sql}`, ...qg.args),
    can(u.roles, ["Coach Operations", "Operations Coordinator", "Team Supervisor", "Project Operations", "Operations Systems / Admin"])
      ? all(`SELECT f.* FROM session_feedback f JOIN sessions t ON t.id=f.session_id JOIN groups g ON g.id=t.group_id WHERE ${qg.sql} AND ${notRevoked(u, "f.student_id")}`, ...qg.args)
      : Promise.resolve([] as any[]),
    readSessionNotes(u),
    all(`SELECT x.*,u.name coach_name FROM group_coaches x JOIN users u ON u.id=x.user_id JOIN groups g ON g.id=x.group_id WHERE ${qg.sql} ORDER BY x.assigned_at DESC`, ...qg.args),
    all(`SELECT g.*,c.name coordinator_name,s.name supervisor_name,h.name coach_name FROM groups g JOIN users c ON c.id=g.coordinator JOIN users s ON s.id=g.supervisor JOIN users h ON h.id=g.coach WHERE ${qg.sql}`, ...qg.args),
  ]);
  return { sessions, attendance, sessionChecks, sessionFeedback, sessionNotes, groupCoaches, groupRows };
}

/**
 * One student's contacts and service links with their reviews, for the
 * student's sheet, in the same scope as the workspace: nothing for a student
 * the person cannot see.
 */
export async function studentRecords(u: any, studentId: string) {
  const q = scopeSql(u);
  const svc = seesServiceLinks(u) ? serviceLinkQueries(u, studentId) : null;
  const [contacts, serviceLinks, serviceLinkReviews] = await Promise.all([
    all(
      `SELECT t.* FROM contacts t JOIN students s ON s.id=t.student_id JOIN groups g ON g.id=s.group_id WHERE ${q.sql} AND s.id=? ORDER BY t.occurred_at DESC`,
      ...q.args,
      studentId,
    ),
    svc ? svc.links() : Promise.resolve([] as any[]),
    svc ? svc.reviews() : Promise.resolve([] as any[]),
  ]);
  return { student_id: studentId, contacts, serviceLinks, serviceLinkReviews };
}

/**
 * Everything the workspace shows. `lite` leaves out the lists only some pages
 * use, which the browser loads when they open: every contact (the student
 * sheet reads one student's), and the service links with their reviews (the
 * Quality page and the sheet). For Project Operations that was 7.9 MB of the
 * 17.6 (2 Nov 2026). Contacts are still read here, for each student's risk.
 */
export async function loadData(u: any, { lite = false }: { lite?: boolean } = {}) {
  const q = scopeSql(u);
  // The same rule for queries that carry no students of their own.
  const qg = scopeSql(u, "g", null);
  const loadStarted = Date.now();
  // Every independent read is issued at once. Over the HTTPS transport the
  // adapter coalesces concurrent reads into a single round trip, so this block
  // costs one request instead of the dozen sequential stages it replaced.
  const scoped = (table: string) =>
    all(
      `SELECT t.* FROM ${table} t JOIN students s ON s.id=t.student_id JOIN groups g ON g.id=s.group_id WHERE ${q.sql}`,
      ...q.args,
    );
  const none = Promise.resolve([] as any[]);
  const qualityScope = seesServiceLinks(u);
  const svc = serviceLinkQueries(u);
  const coverageScope = can(u.roles, [
    "Coach Operations",
    "Quality Member",
    "Quality Lead",
    "Project Operations",
    "Operations Coordinator",
    "Team Supervisor",
    "Higher Board",
    "Operations Systems / Admin",
  ]);
  const broad = can(u.roles, ["Project Operations", "Operations Systems / Admin"]);
  // Cases about the programme as a whole are real work, so not for demo eyes.
  const programmeWide = isDemo(u) ? "1=0" : "1=1";
  const [
    groups,
    students,
    tasks,
    contacts,
    gigs,
    evidence,
    attachments,
    requests,
    attendance,
    cases,
    reviews,
    sessions,
    groupCoaches,
    p,
    fxApplications,
    serviceLinks,
    serviceSubmissionStatus,
    serviceLinkReviews,
    logs,
    initializedRows,
    tracks,
    taskBank,
    savedViews,
    gates,
    statusEvents,
    caseEvents,
    attachmentContexts,
    fxRates,
    reservations,
    creditLedger,
    evidencePackages,
    evidencePackageItems,
    accounts,
    staff,
    sessionChecks,
    sessionFeedback,
    sessionNotes,
    joinLogins,
    progress,
    linkReviewers,
    portalStudentRows,
    portalGigRows,
    activeCoachTypes,
    accountOrders,
    purchasedRows,
    teamCoordinatorIds,
  ] = await Promise.all([
    all(
      `SELECT g.*,c.name coordinator_name,s.name supervisor_name,s.title supervisor_title,s.team supervisor_team,h.name coach_name,m.name account_manager_name FROM groups g JOIN users c ON c.id=g.coordinator JOIN users s ON s.id=g.supervisor JOIN users h ON h.id=g.coach LEFT JOIN users m ON m.id=g.account_manager WHERE ${qg.sql}`,
      ...qg.args,
    ),
    all(
      `SELECT s.*,g.track,g.provider,g.pathway,g.start_date,g.policy_id,g.coordinator,g.supervisor,g.coach,c.name coordinator_name FROM students s JOIN groups g ON g.id=s.group_id JOIN users c ON c.id=g.coordinator WHERE ${q.sql}`,
      ...q.args,
    ),
    scoped("tasks"),
    scoped("contacts"),
    scoped("gigs"),
    scoped("evidence"),
    scoped("attachments"),
    scoped("account_requests"),
    scoped("attendance"),
    all(
      `SELECT t.* FROM cases t LEFT JOIN students s ON s.id=t.student_id LEFT JOIN groups g ON g.id=COALESCE(s.group_id,t.group_id) WHERE (${programmeWide} AND t.student_id IS NULL AND t.group_id IS NULL) OR ${q.sql}`,
      ...q.args,
    ),
    all(
      `SELECT r.* FROM evidence_reviews r JOIN evidence e ON e.id=r.evidence_id JOIN students s ON s.id=e.student_id JOIN groups g ON g.id=s.group_id WHERE ${q.sql}`,
      ...q.args,
    ),
    all(
      `SELECT t.* FROM sessions t JOIN groups g ON g.id=t.group_id WHERE ${qg.sql}`,
      ...qg.args,
    ),
    all(
      `SELECT x.*,u.name coach_name FROM group_coaches x JOIN users u ON u.id=x.user_id JOIN groups g ON g.id=x.group_id WHERE ${qg.sql} ORDER BY x.assigned_at DESC`,
      ...qg.args,
    ),
    all("SELECT * FROM policies"),
    all(
      `SELECT x.* FROM gig_fx_applications x JOIN gigs z ON z.id=x.gig_id JOIN students s ON s.id=z.student_id JOIN groups g ON g.id=s.group_id WHERE ${q.sql}`,
      ...q.args,
    ),
    qualityScope && !lite ? svc.links() : none,
    // Every scoped student's service-link position, including those who have
    // submitted nothing, so coordinators can chase non-submitters. Only the
    // counts travel: name, group and coordinator are joined in the browser
    // from the student list it already holds.
    coverageScope
      ? all(
          `SELECT s.id student_id,
                  ifnull(ss.status,'Not submitted') submission_status,
                  ss.submitted_at,ss.updated_at submission_updated_at,ss.qc_completed_at,
                  ifnull(agg.total,0) links_submitted,
                  ifnull(agg.locked,0) links_locked,
                  ifnull(agg.done,0) links_done,
                  ifnull(agg.kafiil_done,0) links_kafiil_done,
                  ifnull(agg.nafezly_done,0) links_nafezly_done,
                  ifnull(agg.needs_correction,0) links_need_correction,
                  ifnull(agg.pending,0) links_pending,
                  ifnull(agg.failed,0) links_failed,
                  ifnull(agg.kafiil,0) links_kafiil,
                  ifnull(agg.nafezly,0) links_nafezly,
                  ifnull(agg.khamsat,0) links_khamsat
           FROM students s
           JOIN groups g ON g.id=s.group_id
           LEFT JOIN service_submissions ss ON ss.student_id=s.id
           LEFT JOIN (SELECT student_id,count(*) total,
                             sum(CASE WHEN qc_status='Locked' THEN 1 ELSE 0 END) locked,
                             sum(CASE WHEN qc_status='Locked' AND platform IN ('Kafiil','Nafezly') THEN 1 ELSE 0 END) done,
                             sum(CASE WHEN qc_status='Locked' AND platform='Kafiil' THEN 1 ELSE 0 END) kafiil_done,
                             sum(CASE WHEN qc_status='Locked' AND platform='Nafezly' THEN 1 ELSE 0 END) nafezly_done,
                             sum(CASE WHEN qc_status='Needs Correction' THEN 1 ELSE 0 END) needs_correction,
                             sum(CASE WHEN qc_status='Pending' THEN 1 ELSE 0 END) pending,
                             sum(CASE WHEN auto_status='Failed' THEN 1 ELSE 0 END) failed,
                             sum(CASE WHEN platform='Kafiil' THEN 1 ELSE 0 END) kafiil,
                             sum(CASE WHEN platform='Nafezly' THEN 1 ELSE 0 END) nafezly,
                             sum(CASE WHEN platform='Khamsat' THEN 1 ELSE 0 END) khamsat
                      FROM service_links GROUP BY student_id) agg ON agg.student_id=s.id
           WHERE ${q.sql}`,
          ...q.args,
        )
      : none,
    qualityScope && !lite ? svc.reviews() : none,
    broad
      ? all(`SELECT * FROM audit_events WHERE ${sameSide(u, "actor")} ORDER BY created_at DESC LIMIT 200`)
      : all("SELECT * FROM audit_events WHERE actor=? ORDER BY created_at DESC LIMIT 100", u.id),
    all(
      "SELECT value FROM audit_events WHERE action IN ('Workspace initialized with 1,000 synthetic students','Blank production workspace initialized') ORDER BY CASE WHEN action='Workspace initialized with 1,000 synthetic students' THEN 0 ELSE 1 END,created_at DESC LIMIT 1",
    ),
    all("SELECT * FROM tracks WHERE active=1 ORDER BY name"),
    all("SELECT * FROM task_bank WHERE active=1 ORDER BY track,title"),
    all("SELECT * FROM saved_views WHERE user_id=? ORDER BY created_at DESC", u.id),
    all(
      `SELECT x.* FROM group_gate_checks x JOIN groups g ON g.id=x.group_id WHERE ${qg.sql}`,
      ...qg.args,
    ),
    all(
      `SELECT x.* FROM student_status_events x JOIN students s ON s.id=x.student_id JOIN groups g ON g.id=s.group_id WHERE ${q.sql} ORDER BY x.created_at DESC LIMIT 500`,
      ...q.args,
    ),
    all(
      `SELECT x.* FROM case_events x JOIN cases c ON c.id=x.case_id LEFT JOIN students s ON s.id=c.student_id LEFT JOIN groups g ON g.id=COALESCE(s.group_id,c.group_id) WHERE (${programmeWide} AND c.student_id IS NULL AND c.group_id IS NULL) OR ${q.sql} ORDER BY x.created_at DESC LIMIT 500`,
      ...q.args,
    ),
    all(
      `SELECT x.* FROM attachment_context x JOIN groups g ON g.id=x.group_id WHERE ${qg.sql}`,
      ...qg.args,
    ),
    can(u.roles, ["Project Operations", "Operations Systems / Admin", "Quality Lead"])
      ? all("SELECT * FROM fx_rates ORDER BY effective_date DESC")
      : none,
    can(u.roles, ["Higher Board", "Project Operations", "Operations Systems / Admin"]) || keepsAccounts(u)
      ? all(`SELECT * FROM account_reservations WHERE ${sameSide(u, "account_id")} ORDER BY created_at DESC`)
      : none,
    can(u.roles, ["Higher Board", "Project Operations", "Operations Systems / Admin"]) || keepsAccounts(u)
      ? all(`SELECT * FROM account_credit_ledger WHERE ${sameSide(u, "account_id")} ORDER BY created_at DESC LIMIT 1000`)
      : none,
    all(
      `SELECT x.* FROM evidence_packages x JOIN evidence e ON e.id=x.evidence_id JOIN students s ON s.id=e.student_id JOIN groups g ON g.id=s.group_id WHERE ${q.sql} ORDER BY x.created_at DESC`,
      ...q.args,
    ),
    all(
      `SELECT x.* FROM evidence_package_items x JOIN evidence_packages p ON p.id=x.package_id JOIN evidence e ON e.id=p.evidence_id JOIN students s ON s.id=e.student_id JOIN groups g ON g.id=s.group_id WHERE ${q.sql} ORDER BY x.created_at`,
      ...q.args,
    ),
    // The client accounts: the whole pool for the leaders, the people who keep
    // the accounts and the supervisors who assign them; a coordinator sees the
    // accounts assigned to them. The owner column only for its keeper.
    (async () => {
      const columns = `id,label,platform,status,credits,pending_credits,comments,coordinator_id,coordinator_2_id,student_id,service_link_id,linked_at,linked_by,coordinator_state,coordinator_note,coordinator_state_at,coordinator_state_by${seesAccountOwner(u) ? ",owner_name" : ""}`
        .split(",")
        .map((c) => "a." + c)
        .join(",");
      // The student the account is linked to, their group's coordinator and the
      // service it is for, joined here so the account's coordinator sees them
      // even when the student is in another coordinator's group.
      const linked = `SELECT ${columns},s.name student_name,s.group_id student_group,g.coordinator student_coordinator_id,c.name student_coordinator_name,l.url service_url,l.platform service_platform,l.slot service_slot,g.supervisor student_supervisor_id
        FROM accounts a
        LEFT JOIN students s ON s.id=a.student_id AND ${revokesStudents(u) ? "1=1" : "s.lifecycle<>'Revoked'"}
        LEFT JOIN groups g ON g.id=s.group_id
        LEFT JOIN users c ON c.id=g.coordinator
        LEFT JOIN service_links l ON l.id=a.service_link_id AND l.student_id=s.id`;
      // An account's second student (10 November 2026): the one whose service it
      // buys, other than the student on the account itself, with the same details.
      const second = `SELECT l.account_id,l.student_id,l.id service_link_id,s.name student_name,s.group_id student_group,g.coordinator student_coordinator_id,c.name student_coordinator_name,
          l.url service_url,l.platform service_platform,l.slot service_slot,g.supervisor student_supervisor_id
        FROM service_links l JOIN accounts a ON a.id=l.account_id
        JOIN students s ON s.id=l.student_id AND ${revokesStudents(u) ? "1=1" : "s.lifecycle<>'Revoked'"}
        LEFT JOIN groups g ON g.id=s.group_id LEFT JOIN users c ON c.id=g.coordinator
        WHERE l.student_id<>coalesce(a.student_id,'')`;
      const withSecond = async (list: Promise<any[]>, seconds: Promise<any[]>) => {
        const [rows, extra] = await Promise.all([list, seconds]);
        const byAccount = new Map<string, any>();
        for (const r of extra) if (!byAccount.has(r.account_id)) byAccount.set(r.account_id, r);
        for (const a of rows) a.second = byAccount.get(a.id) || null;
        return rows;
      };
      if (can(u.roles, ["Higher Board", "Project Operations", "Operations Systems / Admin"]) || keepsAccounts(u))
        return withSecond(all(`${linked} WHERE ${sameSide(u, "a.id")}`), all(`${second} AND ${sameSide(u, "a.id")}`));
      // A coordinator: the accounts they hold. Two coordinators share many
      // accounts, one student each (12 November 2026): each sees only their
      // own half, never the other coordinator's student, service or orders.
      // A supervisor of another team (16 November 2026) reads the same way,
      // by the supervisor of the student's group.
      const by = can(u.roles, ["Operations Coordinator"]) ? "student_coordinator_id" : "student_supervisor_id";
      const ownHalf = (rows: any[]) =>
        rows.map((a) => {
          // A student of another coordinator's group is theirs to manage, not
          // this coordinator's, whoever is written on the account (13 November 2026).
          const theirs = (row: any) => row[by] !== u.id && !(can(u.roles, ["Team Supervisor"]) && row.student_supervisor_id === u.id);
          const view = { ...a };
          if (view.second && theirs(view.second)) view.second = null;
          if (view.student_id && theirs(view)) {
            for (const k of ["student_id", "student_name", "student_group", "student_coordinator_id", "student_coordinator_name", "student_supervisor_id", "service_link_id", "service_url", "service_platform", "service_slot", "linked_at", "linked_by"])
              view[k] = null;
            view.other_half = true;
          }
          return view;
        });
      if (can(u.roles, ["Team Supervisor"]) && !can(u.roles, ["Operations Coordinator"])) {
        // A supervisor of another team (16 November 2026): the accounts of their
        // own groups' students, and the accounts they may hand out, those free
        // or with their own team's coordinators (as account_coordinator checks).
        // Another group's student on any of them stays hidden (ownHalf).
        const team = (await teamCoordinators(u)) || [];
        const marks = team.map(() => "?").join(",") || "NULL";
        const handsOut = `((a.coordinator_id IS NULL OR a.coordinator_id IN (${marks})) AND (a.coordinator_2_id IS NULL OR a.coordinator_2_id IN (${marks})))`;
        const mine = `(EXISTS (SELECT 1 FROM students ss JOIN groups sg ON sg.id=ss.group_id WHERE sg.supervisor=? AND (ss.id=a.student_id OR ss.id IN (SELECT sl.student_id FROM service_links sl WHERE sl.account_id=a.id))) OR ${handsOut})`;
        const args = [u.id, ...team, ...team];
        return withSecond(
          all(`${linked} WHERE ${mine} AND ${sameSide(u, "a.id")}`, ...args),
          all(`${second} AND ${mine} AND ${sameSide(u, "a.id")}`, ...args),
        ).then(ownHalf);
      }
      if (can(u.roles, ["Operations Coordinator"])) {
        const mine = coordinatorAccountSql(u);
        return withSecond(
          all(`${linked} WHERE ${mine.sql} AND ${sameSide(u, "a.id")}`, ...mine.args),
          all(`${second} AND ${mine.sql} AND ${sameSide(u, "a.id")}`, ...mine.args),
        ).then(ownHalf);
      }
      return none;
    })(),
    // Everyone sees who their colleagues are and how to reach them; the
    // national ID is a first password, so only an administrator sees it.
    all(
      can(u.roles, ["Operations Systems / Admin"])
        ? `SELECT id,name,email,roles,scopes,active,title,team,phone,national_id FROM users WHERE ${sameSide(u, "id")}`
        : `SELECT id,name,email,roles,scopes,active,title,team,phone FROM users WHERE ${sameSide(u, "id")}`,
    ),
    all(
      `SELECT c.* FROM session_checks c JOIN sessions t ON t.id=c.session_id JOIN groups g ON g.id=t.group_id WHERE ${qg.sql}`,
      ...qg.args,
    ),
    // Students' feedback after their sessions, for the people who run the
    // group: Coach Operations, its coordinator, its supervisor and Project
    // Operations (the same list as /api/feedback). Coaches and the quality
    // team do not receive it.
    can(u.roles, ["Coach Operations", "Operations Coordinator", "Team Supervisor", "Project Operations", "Operations Systems / Admin"])
      ? all(
          `SELECT f.* FROM session_feedback f JOIN sessions t ON t.id=f.session_id JOIN groups g ON g.id=t.group_id WHERE ${qg.sql} AND ${notRevoked(u, "f.student_id")}`,
          ...qg.args,
        )
      : none,
    readSessionNotes(u),
    // Which session logins are stored: names and dates only, never the login itself.
    isDemo(u)
      ? none
      : all("SELECT id,kind,provider,group_id,updated_by,updated_at FROM join_accounts"),
    // Where the owner stands on each open task (e.g. "Contacted the student"),
    // read with the rest rather than 400 tasks at a time afterwards.
    all(
      `SELECT p.task_id,p.status,p.note,p.updated_at,w.name updated_by_name FROM task_progress p
       JOIN tasks t ON t.id=p.task_id AND t.status='Open' JOIN students s ON s.id=t.student_id JOIN groups g ON g.id=s.group_id
       LEFT JOIN users w ON w.id=p.updated_by WHERE ${q.sql}`,
      ...q.args,
    ),
    qualityScope && lite ? svc.reviewers() : none,
    // Graduation and gigs from the portal sheets in use, for each student we
    // know there (lib/domain/portal-figures): the Overview follows each upload.
    all(
      `SELECT p.student_id,p.final_status,p.graduate_type FROM portal_students p
       JOIN portal_uploads b ON b.batch_id=p.batch_id AND b.sheet='students' AND b.status='Active'
       JOIN students s ON s.id=p.student_id JOIN groups g ON g.id=s.group_id WHERE ${q.sql}`,
      ...q.args,
    ),
    all(
      `SELECT p.student_id,z.status,z.trainer_status,z.provider_status,z.auditor_status,r.status qc FROM portal_gigs z
       JOIN portal_uploads gb ON gb.batch_id=z.batch_id AND gb.sheet='gigs' AND gb.status='Active'
       JOIN portal_students p ON p.portal_id=z.portal_student_id
       JOIN portal_uploads sb ON sb.batch_id=p.batch_id AND sb.sheet='students' AND sb.status='Active'
       JOIN students s ON s.id=p.student_id JOIN groups g ON g.id=s.group_id
       LEFT JOIN portal_gig_reviews r ON r.portal_gig_id=${reviewOfGigSql("z")}
       WHERE ${q.sql}`,
      ...q.args,
    ),
    all("SELECT user_id,coach_type FROM group_coaches WHERE status='Active'"),
    accountOrdersFor(u),
    all(
      `SELECT DISTINCT o.student_id FROM account_orders o JOIN students s ON s.id=o.student_id JOIN groups g ON g.id=s.group_id WHERE o.status<>'Cancelled' AND ${q.sql}`,
      ...q.args,
    ),
    teamCoordinators(u),
  ]);
  loadTimings.db = Date.now() - loadStarted;
  const initialized: any = initializedRows[0];
  let workspaceMode = "production";
  try {
    workspaceMode = JSON.parse(initialized?.value || "{}").synthetic ? "demo" : "production";
  } catch {}
  const policyMap = Object.fromEntries(
    p.map((p) => [p.id, JSON.parse(p.config)]),
  );
  for (const e of evidence) e.applied_policy = policyMap[e.policy_id];
  const groupMap = new Map(groups.map((g) => [g.id, g]));
  const bucket = (rows: any[], key: string) => {
    const out = new Map<string, any[]>();
    for (const row of rows) {
      const id = row[key];
      if (!id) continue;
      const values = out.get(id) || [];
      values.push(row);
      out.set(id, values);
    }
    return out;
  };
  const progressByTask = new Map(progress.map((p) => [p.task_id, p]));
  for (const task of tasks) if (progressByTask.has(task.id)) task.progress = progressByTask.get(task.id);
  const attendanceByStudent = bucket(attendance, "student_id");
  const evidenceByStudent = bucket(evidence, "student_id");
  const contactsByStudent = bucket(contacts, "student_id");
  const openTasksByStudent = bucket(
    tasks
      .filter((task) => task.status === "Open")
      .sort((a, b) => a.due.localeCompare(b.due)),
    "student_id",
  );
  const studentsByGroup = bucket(students, "group_id");
  // Management & ERP students are graduates (3 December 2026), on the portal sheet or not.
  const portalFigures = withTrackGraduates(
    portalFiguresByStudent(portalStudentRows, portalGigRows),
    students.map((s: any) => ({ id: s.id, track: groupMap.get(s.group_id)?.track ?? s.track })),
  );
  // Each account's students with their gigs on the portal (13 November 2026):
  // the coordinator sees how far the student is before buying another
  // service, and the account keepers see when three are approved and the
  // account can go to someone else.
  const gigTracker = (studentId: unknown) => {
    const f = studentId ? portalFigures.get(String(studentId)) : null;
    return f ? { approved: f.approved, pending: f.coach + f.auditor, rejected: f.rejected, graduated: f.graduated } : null;
  };
  for (const a of accounts as any[]) {
    a.portal = gigTracker(a.student_id);
    if (a.second) a.second.portal = gigTracker(a.second.student_id);
  }
  // The programme week (Friday to Thursday, Cairo) that is running now.
  const thisWeek = programmeWeekStart(cairoDay(new Date().toISOString()));
  // History written before the cleaning existed is cleaned on the way out.
  for (const row of logs) {
    row.previous = scrubAuditText(row.previous);
    row.value = scrubAuditText(row.value);
  }
  for (const s of students) {
    // Every member of staff who sees the student sees their national ID.
    hideNationalId(u, s, groupMap.get(s.group_id)?.supervisor);
    // A student seen through a client account the coordinator holds may be in
    // a group they do not run; the student's row carries that group's policy.
    const group = groupMap.get(s.group_id) || s;
    s.policy = policyMap[group.policy_id];
    {
      // Contact is weekly (decided 10 Oct 2026): every active student is
      // contacted once in each programme week, Friday to Thursday in Cairo.
      // A student who joined this week is not due until the next one.
      const joinedDay = s.created_at ? cairoDay(s.created_at) : "";
      const contacted = s.last_contact ? cairoDay(s.last_contact) >= thisWeek : false;
      s.contact_due = s.lifecycle === "Active" && !contacted && !(joinedDay && joinedDay >= thisWeek);
    }
    s.week = Math.max(
      0,
      Math.min(
        8,
        Math.floor((Date.now() - Date.parse(s.start_date)) / 604800000) + 1,
      ),
    );
    const a = attendanceByStudent.get(s.id) || [];
    s.attendance = a.length
      ? Math.round(
          (100 *
            a.filter((a) => a.status === "Present").length) /
            a.length,
        )
      : null;
    const studentEvidence = evidenceByStudent.get(s.id) || [];
    // Graduation is the portal's (3 Nov 2026): its Final Status, or the gigs it
    // approved, from the sheets in use. The graduation ledger keeps our own.
    s.portal = portalFigures.get(s.id) || null;
    s.graduation = portalGraduation(s.portal);
    const failed = (contactsByStudent.get(s.id) || []).filter(
      (c) =>
        c.outcome === "No Response" &&
        Date.now() - Date.parse(c.occurred_at) <=
          s.policy.failedWindowDays * 86400000,
    ).length;
    s.risk = risk(
      s,
      s.week,
      s.attendance,
      failed,
      Math.max(0, ...studentEvidence.map((e) => e.rejections)),
      policyMap[group.policy_id],
    );
    s.next_task = openTasksByStudent.get(s.id)?.[0] || null;
  }
  for (const g of groups) {
    const ss = studentsByGroup.get(g.id) || [],
      cfg = policyMap[g.policy_id] || policy;
    g.week =
      ss[0]?.week ??
      Math.max(
        0,
        Math.min(
          8,
          Math.floor((Date.now() - Date.parse(g.start_date)) / 604800000) + 1,
        ),
      );
    g.expected_milestone = expectedMilestone(g.week, cfg);
    g.average_milestone = ss.length
      ? Math.round((ss.reduce((n, s) => n + s.milestone, 0) / ss.length) * 10) /
        10
      : 0;
    const lag = g.expected_milestone - g.average_milestone;
    g.trajectory =
      lag >= cfg.journeyCriticalLag
        ? "Critical"
        : lag >= cfg.journeyDelayedLag
          ? "Delayed"
          : lag < 0
            ? "Ahead"
            : "On Track";
    g.trajectory_reason =
      lag > 0
        ? `${lag.toFixed(1)} milestones behind the Week ${g.week} expectation`
        : lag < 0
          ? `${Math.abs(lag).toFixed(1)} milestones ahead of expectation`
          : `At the Week ${g.week} expected milestone`;
  }
  loadTimings.enrich = Date.now() - loadStarted - loadTimings.db;
  // Coordinators, coaches and quality reviewers know themselves and the people
  // their own work brings them into contact with: the staff of their groups,
  // and whoever owns, records or reviews something about their students. The
  // leaders, supervisors, the Quality Lead and administrators keep the whole
  // directory, which they need to hand work out.
  const frontline = !can(u.roles, [
    "Project Operations",
    "Coach Operations",
    "Operations Systems / Admin",
    "Higher Board",
    "Team Supervisor",
    "Quality Lead",
  ]);
  // A coach's title is the kind of coach they are on their groups (Outcome
  // Coach, Support Coach), read from the assignments rather than typed in.
  const coachTypes = new Map<string, Set<string>>();
  for (const c of activeCoachTypes) {
    if (!c.coach_type) continue;
    const set = coachTypes.get(c.user_id) || new Set<string>();
    set.add(String(c.coach_type));
    coachTypes.set(c.user_id, set);
  }
  const coachTitle = (person: any) => {
    const types = coachTypes.get(person.id);
    if (!types?.size) return person.title;
    const held = Array.isArray(person.roles) ? person.roles : JSON.parse(person.roles || "[]");
    return held.includes("Coach") ? [...types].sort().join(" · ") : person.title;
  };
  for (const person of staff) person.title = coachTitle(person);
  u.title = coachTitle(u);
  let visibleStaff = staff;
  if (frontline) {
    const known = new Set<string>([u.id]);
    const add = (...ids: unknown[]) => ids.forEach((v) => v && known.add(String(v)));
    for (const g of groups) add(g.coordinator, g.supervisor, g.coach, g.account_manager);
    for (const c of groupCoaches) add(c.user_id);
    for (const t of tasks) add(t.owner);
    for (const c of cases) add(c.owner);
    for (const c of contacts) add(c.owner, c.recorder);
    for (const e of evidence) add(e.qc_actor, e.recorder);
    for (const l of serviceLinks) add(l.qc_actor);
    for (const r of serviceLinkReviews) add(r.reviewed_by);
    for (const r of linkReviewers) add(r.id);
    for (const s of sessions) add(s.coach_id);
    for (const c of sessionChecks) add(c.done_by);
    const reviewer = can(u.roles, ["Quality Member"]);
    visibleStaff = staff.filter((person: any) => {
      if (known.has(person.id)) return true;
      if (!reviewer) return false;
      const held = Array.isArray(person.roles) ? person.roles : JSON.parse(person.roles || "[]");
      return held.includes("Quality Lead");
    });
  }
  return {
    user: u,
    workspaceMode,
    students,
    groups,
    tracks,
    tasks,
    // Left out of a lite workspace (undefined is not sent); every other caller has them.
    lite,
    contacts: (lite ? undefined : contacts) as any[],
    serviceLinks: (lite ? undefined : serviceLinks) as any[],
    serviceLinkReviews: (lite ? undefined : serviceLinkReviews) as any[],
    gigs,
    evidence,
    cases,
    attachments: attachments.map(({ key, hash, ...a }) => a),
    attachmentContexts,
    requests,
    attendance,
    reviews,
    sessions,
    sessionChecks,
    sessionFeedback,
    sessionNotes,
    joinLogins,
    groupCoaches,
    taskBank,
    savedViews,
    gates,
    statusEvents,
    caseEvents,
    fxRates,
    fxApplications,
    reservations,
    creditLedger,
    evidencePackages,
    evidencePackageItems,
    serviceSubmissionStatus,
    accounts,
    accountOrders,
    // Students in scope with a service bought through a client account (any
    // order not cancelled): the coach pay screen reads only these ids, for the
    // graduate bonus, which is for graduates without a purchased service.
    purchasedStudents: purchasedRows.map((r: any) => r.student_id),
    staff: visibleStaff,
    // Who this person may make a group's coordinator; null means anyone.
    teamCoordinators: teamCoordinatorIds,
    policies: p,
    audit: logs,
    roles,
    serverTime: now(),
  };
}
export function graduationStmt(sid: string) {
  return stmt(
    `INSERT INTO graduation_ledger(id,student_id,policy_id,result,evidence_ids,calculated_at)
SELECT ?,s.id,g.policy_id,
CASE WHEN (SELECT count(*) FROM evidence e JOIN gigs z ON z.id=e.gig_id LEFT JOIN gig_fx_applications x ON x.gig_id=z.id WHERE e.student_id=s.id AND e.status='Accepted' AND z.status='Paid' AND (CASE WHEN z.currency='USD' THEN z.value ELSE coalesce(x.usd_value,0) END)>=json_extract(p.config,'$.largeGig'))>0 THEN '$300 Graduate'
WHEN (SELECT count(*) FROM evidence e JOIN gigs z ON z.id=e.gig_id LEFT JOIN gig_fx_applications x ON x.gig_id=z.id WHERE e.student_id=s.id AND e.status='Accepted' AND z.status='Paid' AND (CASE WHEN z.currency='USD' THEN z.value ELSE coalesce(x.usd_value,0) END)>=json_extract(p.config,'$.minGig'))>=json_extract(p.config,'$.gigCount') AND (SELECT coalesce(sum(CASE WHEN z.currency='USD' THEN z.value ELSE coalesce(x.usd_value,0) END),0) FROM evidence e JOIN gigs z ON z.id=e.gig_id LEFT JOIN gig_fx_applications x ON x.gig_id=z.id WHERE e.student_id=s.id AND e.status='Accepted' AND z.status='Paid' AND (CASE WHEN z.currency='USD' THEN z.value ELSE coalesce(x.usd_value,0) END)>=json_extract(p.config,'$.minGig'))>=json_extract(p.config,'$.minTotal') THEN 'Graduated'
ELSE CAST(min(2,(SELECT count(*) FROM evidence e JOIN gigs z ON z.id=e.gig_id LEFT JOIN gig_fx_applications x ON x.gig_id=z.id WHERE e.student_id=s.id AND e.status='Accepted' AND z.status='Paid' AND (CASE WHEN z.currency='USD' THEN z.value ELSE coalesce(x.usd_value,0) END)>=json_extract(p.config,'$.minGig'))) AS TEXT)||'/3' END,
(SELECT json_group_array(e.id) FROM evidence e WHERE e.student_id=s.id AND e.status='Accepted'),?
FROM students s JOIN groups g ON g.id=s.group_id JOIN policies p ON p.id=g.policy_id WHERE s.id=?`,
    uid("GR"),
    now(),
    sid,
  );
}

export async function appliedPolicy(id: string) {
  const row: any = await stmt(
    "SELECT config FROM policies WHERE id=?",
    id,
  ).first();
  ensure(row, "Applied policy not found.");
  return JSON.parse(row.config);
}
