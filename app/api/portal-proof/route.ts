import { failure } from "@/lib/errors";
import { actor, all, permit, rateLimit, refuseDemo, scopeSql } from "@/lib/server";
import { sameSide } from "@/lib/demo";
import { can, ensure } from "@/lib/domain/rules";
import { portalCohortReaders, portalProofRoles, ROLE } from "@/lib/domain/access";
import { proofKey } from "@/lib/domain/portal-review";
import { portalCoachSql } from "@/lib/portal-coaches";
import { portalFileCandidates, portalFileHosts } from "@/lib/portal-proof-link";
import { safeHref } from "@/lib/safe-href";

export const dynamic = "force-dynamic";

// Opens a portal proof wherever the portal holds the file (see
// lib/portal-proof-link): the address the sheet gives first, then the same
// path on the portal's other file server. Only the portal's own file servers
// are tried, so this cannot be pointed at any other site. Nothing is stored.
//
// Who may ask (25 December 2026; before, any signed-in member of staff could,
// for any path on those servers):
// - not a demo sign-in: the proofs are real students' files;
// - a role that has a screen with a proof link on it (portalProofRoles);
// - the people who read the whole cohort on the portal view open any proof;
//   a coordinator or a coach opens only a proof that is on a gig of one of
//   their own students in the gigs sheet in use, which is all their screens
//   ever link to.

async function opens(url: string) {
  try {
    const r = await fetch(url, { method: "GET", headers: { Range: "bytes=0-0" }, redirect: "manual", signal: AbortSignal.timeout(6000) });
    await r.body?.cancel();
    return r.status === 200 || r.status === 206 || (r.status >= 300 && r.status < 400);
  } catch {
    return false;
  }
}

/** A proof's key (lib/domain/portal-review), read from the address the way a browser writes it. */
const keyOf = (value: unknown) => proofKey({ proof_url: safeHref(value) || String(value ?? "") });
/** A gig's own link counts only when it is itself a file on the portal's servers. */
const portalFileKey = (value: unknown) => {
  const href = safeHref(value);
  return href && portalFileHosts.includes(new URL(href).hostname) ? keyOf(href) : null;
};

/**
 * Whether this link is on a gig of one of the caller's own students, in the
 * sheets in use. "Own" is what their screens show: the students scopeSql gives
 * them (/api/portal), and for a coach also the groups the portal names them
 * the coach of (/api/coach-gigs).
 */
async function onOwnStudentsGig(u: any, link: URL) {
  const latest = (sheet: string) =>
    all("SELECT batch_id FROM portal_uploads WHERE sheet=? AND status='Active' ORDER BY committed_at DESC LIMIT 1", sheet).then(
      (rows) => rows[0]?.batch_id as string | undefined,
    );
  const [studentsBatch, gigsBatch] = await Promise.all([latest("students"), latest("gigs")]);
  if (!studentsBatch || !gigsBatch) return false;
  const scope = scopeSql(u);
  const coach = can(u.roles, [ROLE.Coach]);
  const own = coach
    ? `(${scope.sql} OR (s.lifecycle='Active' AND COALESCE(g.delivery_model,'Regular')<>'Industry' AND ${sameSide(u, "g.id")} AND (g.coach=? OR ${portalCoachSql("g")}=?)))`
    : scope.sql;
  const from = `FROM portal_gigs z
    JOIN portal_students p ON p.batch_id=? AND p.portal_id=z.portal_student_id
    JOIN students s ON s.id=p.student_id
    JOIN groups g ON g.id=s.group_id
    WHERE z.batch_id=? AND ${own}`;
  const args = [studentsBatch, gigsBatch, ...scope.args, ...(coach ? [u.id, u.id] : [])];
  // The usual case: the sheet's own text is the link as it arrived, or the link
  // with the browser's percent-encoding taken back out.
  const keys = [proofKey({ proof_url: link.href })];
  try {
    keys.push(proofKey({ proof_url: decodeURI(link.href) }));
  } catch {
    // Not valid percent-encoding: the first key stands alone.
  }
  const direct = await all(`SELECT z.portal_gig_id ${from} AND z.proof_key IN (${keys.map(() => "?").join(",")}) LIMIT 1`, ...args, ...keys);
  if (direct.length) return true;
  // Otherwise compare each of their students' gigs the way the page built the
  // link: a sheet cell with spaces or Arabic letters is rewritten by the
  // browser, and a gig whose own link is a portal file is opened here too.
  const wanted = keyOf(link.href);
  // No cap: the list is already only this person's own students' gigs, and a cap
  // without an order would refuse a different link on each request.
  const rows = await all(`SELECT z.proof_url,z.url ${from}`, ...args);
  return rows.some((r: any) => (r.proof_url && keyOf(r.proof_url) === wanted) || portalFileKey(r.url) === wanted);
}

export async function GET(req: Request) {
  let u: any = null;
  try {
    u = await actor();
    refuseDemo(u);
    permit(u, portalProofRoles);
    await rateLimit("portal-proof:" + u.id, 120, 60);
    const raw = new URL(req.url).searchParams.get("link") || "";
    let link: URL | null = null;
    try {
      link = new URL(raw);
    } catch {
      link = null;
    }
    ensure(link && link.protocol === "https:" && portalFileHosts.includes(link.hostname), "Only a proof on the ministry portal opens here.");
    ensure(
      can(u.roles, portalCohortReaders) || (await onOwnStudentsGig(u, link!)),
      "This proof is not on a gig of one of your students in the current portal sheet. Reload the page and open it from there.",
    );
    const candidates = portalFileCandidates(link!.href);
    for (const candidate of candidates)
      if (await opens(candidate)) return new Response(null, { status: 302, headers: { Location: candidate, "Cache-Control": "no-store" } });
    // Neither server has it: the portal's own answer, as the sheet gives it.
    return new Response(null, { status: 302, headers: { Location: candidates[0], "Cache-Control": "no-store" } });
  } catch (e) {
    return failure(e, "portal-proof", { user: u });
  }
}
