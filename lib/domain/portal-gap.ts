// The gap between the ministry portal's gigs waiting for the coach and our own
// system, for the Quality Lead and Coach Operations (4 November 2026).
//
// Every gig the latest gigs sheet shows waiting for the coach is in one place:
// missing from our quality team's queue, with the quality team, or checked. A
// checked gig reaches its coach's Gigs tab (app/api/coach-gigs), unless nothing
// there can show it. The other way round, a gig our quality team still has open
// may no longer wait on the portal at all, and a coach's decision may differ
// from our quality team's verdict. Read only: nothing here changes the queue,
// which syncs itself when Portal gigs QC opens (app/api/portal-qc).

import { portalGigStage, coachStatusOf } from "./portal-figures.ts";
import { proofKey } from "./portal-review.ts";

export const portalGapRoles = ["Quality Lead", "Coach Operations", "Operations Systems / Admin"];

export type GapPlace = "not_in_queue" | "no_coach" | "with_qc" | "coach_tab" | "portal_first" | "moved_on" | "disagree";
export type GapWhy =
  | "new"
  | "not_linked"
  | "revoked"
  | "not_active"
  | "industry"
  | "no_coach"
  | "decided_on_portal"
  | "before_verdict"
  | "never_queued"
  | "not_in_sheet"
  | "coach_first"
  | "unclear";

type Ours = {
  portal_student_id?: unknown;
  student_id?: unknown;
  lifecycle?: unknown;
  delivery_model?: unknown;
  coach_id?: unknown;
  coach_active?: unknown;
};
/** A row of the gigs sheet with our student, coach and quality verdict. */
export type SheetGig = Ours & {
  portal_gig_id?: unknown;
  student_name?: unknown;
  linked_name?: unknown;
  group_id?: unknown;
  coach_name?: unknown;
  title?: unknown;
  url?: unknown;
  proof_url?: unknown;
  created_on?: unknown;
  updated_on?: unknown;
  status?: unknown;
  trainer_status?: unknown;
  provider_status?: unknown;
  qc?: unknown;
  qc_at?: unknown;
};
/**
 * A review our quality team has open, with the sheet's row of its gig if there is
 * one. `same_proof` is 0 when that row now carries another proof than the
 * review's: the student replaced it, so the review is superseded.
 */
export type OpenReview = SheetGig & { proof_key?: unknown; in_sheet?: unknown; same_proof?: unknown };

const text = (v: unknown) => (v === null || v === undefined || v === "" ? null : String(v));

/** Why a gig's coach would not see it in their Gigs tab, the same conditions as app/api/coach-gigs. */
function unreachable(g: Ours): GapWhy | null {
  if (!g.student_id) return "not_linked";
  if (g.lifecycle === "Revoked") return "revoked";
  if (g.lifecycle !== "Active") return "not_active";
  if (g.delivery_model === "Industry") return "industry";
  if (!g.coach_id || g.coach_id === "system-unassigned-coach" || !Number(g.coach_active)) return "no_coach";
  return null;
}

function placeOf(g: SheetGig): { place: GapPlace; why: GapWhy | null } {
  const stuck = unreachable(g);
  // The queue takes every waiting gig when Portal gigs QC next opens, unless the student was revoked.
  if (!g.qc) return { place: "not_in_queue", why: stuck === "revoked" ? "revoked" : "new" };
  if (g.qc === "Approved" || g.qc === "Rejected") return stuck ? { place: "no_coach", why: stuck } : { place: "coach_tab", why: null };
  return { place: "with_qc", why: stuck };
}

const lower = (v: unknown) => String(v ?? "").trim().toLowerCase();

/** The coach's decision on the portal is the opposite of our quality team's verdict. */
const disagrees = (g: SheetGig) =>
  (lower(coachStatusOf(g)) === "approved" && g.qc === "Rejected") || (lower(coachStatusOf(g)) === "rejected" && g.qc === "Approved");

/**
 * The sheet has only the day a gig last changed, and the auditor moves it too.
 * A change before the day of our verdict shows the coach decided first; a
 * later one cannot say who came first, so no coach is judged on it alone.
 */
function coachWentFirst(g: SheetGig) {
  const changed = String(g.updated_on ?? "").slice(0, 10);
  const verdict = String(g.qc_at ?? "").slice(0, 10);
  return Boolean(changed && verdict && changed < verdict);
}

const line = (g: SheetGig, place: GapPlace, why: GapWhy | null) => ({
  id: text(g.portal_gig_id),
  portal_student_id: text(g.portal_student_id),
  student_id: text(g.student_id),
  student: text(g.linked_name) || text(g.student_name),
  group_id: text(g.group_id),
  coach_id: text(g.coach_id),
  coach_name: text(g.coach_name),
  title: text(g.title),
  url: text(g.url),
  proof_url: text(g.proof_url),
  date: text(g.created_on),
  status: text(g.status),
  trainer_status: text(g.trainer_status),
  provider_status: text(g.provider_status),
  qc: text(g.qc),
  qc_at: text(g.qc_at),
  portal_changed: text(g.updated_on),
  place,
  why,
  /** How many gigs in the same list share this one's student, link, day and title (3 December 2026); 0 when none. */
  look_alike: 0,
});
export type GapLine = ReturnType<typeof line>;

const tally = (list: GapLine[]) => ({ gigs: list.length, students: new Set(list.map((g) => g.portal_student_id)).size });

/** A review of ours, as the coach-approved count reads it. */
export type ReviewRow = { proof_key?: unknown; portal_gig_id?: unknown; status?: unknown; reviewed_at?: unknown };
/** A verdict of ours from the audit log, by gig ID: it stays when a new proof reopens the review (3 December 2026). */
export type AuditedVerdict = { portal_gig_id?: unknown; status?: unknown; reviewed_at?: unknown };

/**
 * The gigs the coach approved on the portal sheet with no verdict of our
 * quality team in our system before that approval (3 December 2026). Our
 * verdict on the gig counts whichever proof it was given on: the gig's
 * current proof, or an earlier one the student has since replaced (same gig
 * ID). The sheet has only the day the gig last changed, so a verdict on that
 * day or before it came first; one on a later day came after the coach.
 * Each gig is one of: still open with our QC, our verdict came after, or
 * never reached our QC (no review of ours at all).
 */
export function coachApprovedFirst(coachApproved: SheetGig[], reviews: ReviewRow[], audited: AuditedVerdict[] = [], allGigs: SheetGig[] = []) {
  const byProof = new Map<string, ReviewRow[]>();
  const byGig = new Map<string, ReviewRow[]>();
  const add = (m: Map<string, ReviewRow[]>, k: unknown, r: ReviewRow) => {
    const key = String(k ?? "");
    if (key) m.set(key, [...(m.get(key) || []), r]);
  };
  for (const r of reviews) {
    add(byProof, r.proof_key, r);
    add(byGig, r.portal_gig_id, r);
  }
  // A verdict the review no longer shows (a new proof reopened it) still came first.
  for (const v of audited) add(byGig, v.portal_gig_id, { ...v, proof_key: null });
  // One gig per proof: the same proof file on several gig rows is one gig, counted
  // on the row our review is on, else the earliest (3 December 2026).
  const perProof = new Map<string, SheetGig>();
  for (const g of coachApproved) {
    if (lower(coachStatusOf(g)) !== "approved") continue;
    const key = proofKey(g);
    const kept = perProof.get(key);
    const reviewed = (x: SheetGig) => (byGig.get(String(x.portal_gig_id ?? "")) || []).length > 0;
    if (!kept || (!reviewed(kept) && (reviewed(g) || String(g.created_on ?? "") < String(kept.created_on ?? "")))) perProof.set(key, g);
  }
  // A resubmission (3 December 2026): the same student entered the same link again
  // after an earlier attempt was rejected. Our verdict on that earlier attempt is our
  // verdict on the gig. Only the same student: one link is shared by many students,
  // and a student's other approved gigs on one service are separate gigs.
  const attempts = new Map<string, SheetGig[]>();
  for (const x of allGigs) {
    const key = String(x.portal_student_id ?? "") + "|" + lower(x.url);
    if (lower(x.url)) attempts.set(key, [...(attempts.get(key) || []), x]);
  }
  const rejected = (x: SheetGig) => lower(coachStatusOf(x)) === "rejected" || lower(x.status) === "rejected";
  const earlierAttempts = (g: SheetGig) =>
    (attempts.get(String(g.portal_student_id ?? "") + "|" + lower(g.url)) || []).filter(
      (x) => x.portal_gig_id !== g.portal_gig_id && rejected(x) && String(x.created_on ?? "") <= String(g.created_on ?? ""),
    );
  const lines: GapLine[] = [];
  for (const g of perProof.values()) {
    const ownReviews = [...(byProof.get(proofKey(g)) || []), ...(byGig.get(String(g.portal_gig_id ?? "")) || [])];
    const viaAttempts = earlierAttempts(g).flatMap((x) => [...(byProof.get(proofKey(x)) || []), ...(byGig.get(String(x.portal_gig_id ?? "")) || [])]);
    const ours = [...new Set([...ownReviews, ...viaAttempts.filter((r) => r.status === "Approved" || r.status === "Rejected")])];
    const verdicts = ours.filter((r) => (r.status === "Approved" || r.status === "Rejected") && r.reviewed_at).sort((a, b) => String(a.reviewed_at).localeCompare(String(b.reviewed_at)));
    const first = verdicts[0];
    const changed = String(g.updated_on ?? "").slice(0, 10);
    if (first) {
      // A verdict on the day the gig last changed, or before it, came before the coach.
      if (!changed || String(first.reviewed_at).slice(0, 10) <= changed) continue;
      lines.push(line({ ...g, qc: first.status, qc_at: first.reviewed_at }, "portal_first", "before_verdict"));
    } else if (ours.some((r) => r.status === "Pending")) lines.push(line({ ...g, qc: "Pending" }, "portal_first", "decided_on_portal"));
    else lines.push(line(g, "portal_first", "never_queued"));
  }
  // Look-alikes: the same student, link, day and title as another gig in the list. Each
  // has its own proof, so each is counted; the mark lets the quality team check them.
  const similar = new Map<string, GapLine[]>();
  for (const l of lines) {
    const key = [l.portal_student_id, lower(l.url), String(l.date ?? "").slice(0, 10), lower(l.title)].join("|");
    if (lower(l.url) && l.date) similar.set(key, [...(similar.get(key) || []), l]);
  }
  for (const list of similar.values()) if (list.length > 1) for (const l of list) l.look_alike = list.length;
  return lines;
}

/**
 * The gap, from the gigs sheet's rows, the reviews our quality team has open,
 * the gigs both it and the coach decided, and, for "coach approved before our
 * QC" (3 December 2026), the sheet's coach-approved gigs and every review of ours.
 */
export function portalCoachGap(sheet: SheetGig[], openReviews: OpenReview[], decided: SheetGig[] = [], coachApproved: SheetGig[] = [], reviews: ReviewRow[] = [], audited: AuditedVerdict[] = [], allGigs: SheetGig[] = []) {
  const waiting = sheet.filter((g) => portalGigStage(g) === "coach");
  const stillWaiting = new Set(waiting.map((g) => proofKey(g)));
  const onPortal = waiting.map((g) => {
    const { place, why } = placeOf(g);
    return line(g, place, why);
  });
  // A review still open whose gig is gone from the latest sheet.
  const leftSheet = openReviews.filter((r) => !stillWaiting.has(String(r.proof_key ?? "")) && !r.in_sheet).map((r) => line(r, "moved_on", "not_in_sheet"));
  const portalFirst = coachApprovedFirst(coachApproved, reviews, audited, allGigs);
  const against = decided.filter(disagrees).map((g) => line(g, "disagree", coachWentFirst(g) ? "coach_first" : "unclear"));

  const coaches = new Map<string, { coach_id: string | null; coach_name: string | null; waiting: number; qc_approved: number; qc_rejected: number; with_qc: number; not_in_queue: number; against_qc: number; portal_first: number; oldest: string | null }>();
  const rowOf = (g: GapLine) => {
    const key = g.coach_id ?? "";
    const c = coaches.get(key) ?? { coach_id: g.coach_id, coach_name: g.coach_name, waiting: 0, qc_approved: 0, qc_rejected: 0, with_qc: 0, not_in_queue: 0, against_qc: 0, portal_first: 0, oldest: null };
    coaches.set(key, c);
    return c;
  };
  for (const g of onPortal) {
    const c = rowOf(g);
    c.waiting++;
    if (g.qc === "Approved") c.qc_approved++;
    else if (g.qc === "Rejected") c.qc_rejected++;
    else if (g.qc) c.with_qc++;
    else c.not_in_queue++;
    if (g.date && (!c.oldest || g.date < c.oldest)) c.oldest = g.date;
  }
  // A coach who decided before our verdict did not go against it.
  for (const g of against) if (g.why === "unclear") rowOf(g).against_qc++;
  for (const g of portalFirst) rowOf(g).portal_first++;
  const oldestFirst = (a: GapLine, b: GapLine) => String(a.date ?? "").localeCompare(String(b.date ?? ""));
  const of = (place: GapPlace) => tally(onPortal.filter((g) => g.place === place));
  return {
    waiting: tally(onPortal),
    in_our_system: tally(onPortal.filter((g) => g.qc)),
    places: { not_in_queue: of("not_in_queue"), no_coach: of("no_coach"), with_qc: of("with_qc"), coach_tab: of("coach_tab"), portal_first: tally(portalFirst), moved_on: tally(leftSheet), disagree: tally(against) },
    portal_first: {
      open_with_qc: tally(portalFirst.filter((g) => g.why === "decided_on_portal")),
      before_verdict: tally(portalFirst.filter((g) => g.why === "before_verdict")),
      never_queued: tally(portalFirst.filter((g) => g.why === "never_queued")),
      look_alike: tally(portalFirst.filter((g) => g.look_alike > 0)),
    },
    // The coaches with the most our quality team has already checked come first: those wait only for the coach.
    coaches: [...coaches.values()].sort((a, b) => b.qc_approved + b.qc_rejected - (a.qc_approved + a.qc_rejected) || b.waiting - a.waiting),
    gigs: [...onPortal, ...portalFirst, ...leftSheet, ...against].sort(oldestFirst),
  };
}
