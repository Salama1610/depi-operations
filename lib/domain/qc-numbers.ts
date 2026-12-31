// The QC numbers of the portal gigs, one set of definitions for every screen
// (31 December 2026, the private version).
//
// Until now the QC screen, its counters, the lane chip, the Lead strip and the
// homes each read "waiting" their own way, and the owner saw three numbers that
// did not overlap: the portal waiting on 35 gigs for the coach, the QC screen
// saying 52 waited for our review, and in truth none did. The 52 were reviews
// still open under a proof link the portal had since replaced, on gigs the
// portal had already approved or rejected: the sheet no longer had their proof,
// so nothing said they were settled. The rule here also looks at the gig ID.
//
// The same rule attaches our verdict to a sheet row (reviewOfGigSql in
// lib/domain/portal-review is its SQL): by the proof link first, else by the gig
// ID once the portal has moved past the gig. 949 decided reviews had dropped
// off every screen because the portal changed the gig's proof link after our
// verdict. A gig still waiting for the coach with a new proof does not inherit
// the old verdict: it is a new thing to check, and the sync puts it back to
// waiting.
//
// Pure: it reads rows the routes already hold and writes nothing.

import { portalGigStage, type PortalGigStage } from "./portal-figures.ts";
import { proofKey } from "./portal-review.ts";

/** A row of the latest gigs sheet, as the routes read it. */
export type QcSheetRow = {
  portal_gig_id?: unknown;
  portal_student_id?: unknown;
  proof_url?: unknown;
  status?: unknown;
  trainer_status?: unknown;
  provider_status?: unknown;
  auditor_status?: unknown;
  lifecycle?: unknown;
};

/** A review of our quality team (portal_gig_reviews), as the routes read it. */
export type QcReview = {
  portal_gig_id?: unknown;
  proof_key?: unknown;
  portal_student_id?: unknown;
  reviewer?: unknown;
  status?: unknown;
  settled?: unknown;
  not_in_sheet?: unknown;
};

// When one proof is on several rows, the stage nearest our hands speaks for it.
const nearness: Record<PortalGigStage, number> = { coach: 0, auditor: 1, approved: 2, rejected: 3 };
const nearer = (a: PortalGigStage | undefined, b: PortalGigStage) => (a === undefined || nearness[b] < nearness[a] ? b : a);

const idOf = (v: unknown) => String(v ?? "").trim();
/** A review's key; one saved before keys existed is known by its gig ID, as the sync gives it. */
export const reviewKey = (r: QcReview) => String(r.proof_key || "") || "gig:" + idOf(r.portal_gig_id);

/** What the latest sheet says, indexed once: each proof's and each gig's stage. */
export type QcSheet = {
  hasSheet: boolean;
  /** Each proof key in the sheet, with the stage nearest our hands among its rows. */
  keyStage: Map<string, PortalGigStage>;
  /** Each proof key's rows: gig ID and stage, to prefer the review's own row. */
  keyRows: Map<string, { gig: string; stage: PortalGigStage }[]>;
  /** Each gig ID in the sheet with its stage. */
  gigStage: Map<string, PortalGigStage>;
};

export function indexSheet(rows: readonly QcSheetRow[], hasSheet = rows.length > 0): QcSheet {
  const keyStage = new Map<string, PortalGigStage>();
  const keyRows = new Map<string, { gig: string; stage: PortalGigStage }[]>();
  const gigStage = new Map<string, PortalGigStage>();
  for (const g of rows) {
    const key = proofKey(g);
    const stage = portalGigStage(g);
    keyStage.set(key, nearer(keyStage.get(key), stage));
    keyRows.set(key, [...(keyRows.get(key) || []), { gig: idOf(g.portal_gig_id), stage }]);
    const gig = idOf(g.portal_gig_id);
    if (gig) gigStage.set(gig, nearer(gigStage.get(gig), stage));
  }
  return { hasSheet, keyStage, keyRows, gigStage };
}

/** Where a review still open stands against the latest sheet. */
export type PendingPlace = "waiting" | "settled" | "not_in_sheet";

/**
 * A review still open (Pending): waiting for our verdict, settled by the portal,
 * or gone from the sheet. When the sheet has its proof, the proof decides, as
 * before: waiting while any row with it waits for the coach, settled otherwise.
 * When the sheet no longer has its proof, its gig ID decides (31 December
 * 2026): waiting while that gig waits for the coach, settled once the portal
 * approved or rejected it or passed it to the auditor. A review whose gig is
 * gone from the sheet too is shown apart and never counted as waiting. With no
 * sheet at all nothing can be said, and every open review waits, as before.
 */
export function pendingPlace(r: QcReview, sheet: QcSheet): PendingPlace {
  if (!sheet.hasSheet) return "waiting";
  const byKey = sheet.keyStage.get(reviewKey(r));
  if (byKey) return byKey === "coach" ? "waiting" : "settled";
  const byGig = sheet.gigStage.get(idOf(r.portal_gig_id));
  if (byGig) return byGig === "coach" ? "waiting" : "settled";
  return "not_in_sheet";
}

/** Whether a review counts as waiting for our verdict now. */
export const waitsForUs = (r: QcReview, sheet: QcSheet) => r.status === "Pending" && pendingPlace(r, sheet) === "waiting";

/**
 * The portal stage our verdict is read against: the stage of the rows that
 * carry its proof (its own gig's row first), else, when the sheet no longer
 * has its proof, the stage of its gig, once the portal has moved past the
 * coach. Null when the verdict attaches to no row of the sheet: its gig is
 * gone, or the gig waits for the coach with a new proof (a new thing to check).
 */
export function attachedStage(r: QcReview, sheet: QcSheet): PortalGigStage | null {
  const key = reviewKey(r);
  const rows = sheet.keyRows.get(key);
  if (rows?.length) return rows.find((x) => x.gig === idOf(r.portal_gig_id))?.stage ?? sheet.keyStage.get(key) ?? null;
  const byGig = sheet.gigStage.get(idOf(r.portal_gig_id));
  return byGig && byGig !== "coach" ? byGig : null;
}

/** Marks each review with its place, the flags the QC page reads (`settled`, `not_in_sheet`). */
export function markPlaces<R extends QcReview>(reviews: R[], sheet: QcSheet): R[] {
  for (const r of reviews as any[]) {
    const place = r.status === "Pending" ? pendingPlace(r, sheet) : null;
    r.settled = place === "settled";
    r.not_in_sheet = place === "not_in_sheet";
  }
  return reviews;
}

// ---- what the page counts, from the marked rows -------------------------------------------

/** A marked review's state on the QC page: its verdict, or why an open one is not waiting. */
export type QueueState = "Pending" | "Approved" | "Rejected" | "Settled" | "NotInSheet";
export const queueState = (r: QcReview): QueueState =>
  r.status === "Pending" && r.settled ? "Settled" : r.status === "Pending" && r.not_in_sheet ? "NotInSheet" : (String(r.status) as QueueState);

/** A marked review that waits for our verdict: open, not settled by the portal, still in the sheet. */
export const isWaiting = (r: QcReview) => queueState(r) === "Pending";

/** The QC page's counters, from the rows it holds. "Waiting for review" is `waiting`. */
export function queueCounts(reviews: readonly QcReview[]) {
  const n = (s: QueueState) => reviews.filter((r) => queueState(r) === s).length;
  return {
    waiting: n("Pending"),
    approved: n("Approved"),
    rejected: n("Rejected"),
    settled: n("Settled"),
    notInSheet: n("NotInSheet"),
    students: new Set(reviews.map((r) => idOf(r.portal_student_id))).size,
  };
}

// ---- the reconciliation -------------------------------------------------------------------

export type QcReconcile = {
  /** "all": the whole queue (the Quality Lead, the administrators); "mine": a Quality Member's own share. */
  share: "all" | "mine";
  /** Distinct proofs the portal shows waiting for the coach (one proof on three gigs is one). */
  portalWaiting: number;
  /** Of those, the ones that already have our verdict. */
  reviewedWaitingForCoach: { approved: number; rejected: number };
  /** Of those, the ones whose review is still open. */
  pendingAtCoach: number;
  /** Of those, the ones not in our queue at all. */
  notYetTaken: number;
  /** Our open reviews that genuinely wait for our verdict: the "Waiting for review" counter. */
  needsReview: number;
  /** Our open reviews the portal has moved past: not counted as waiting. */
  settledByPortal: number;
  /** Our open reviews whose proof and gig are both gone from the latest sheet: shown apart. */
  notInSheet: number;
};

/**
 * The numbers of the reconciliation strip on Portal gigs QC, for one person's
 * scope. `reviews` are the reviews this person sees (all of them for the Lead,
 * their own for a member). For a member (`mine`), the portal's waiting proofs
 * are those of their reviews and, without a review yet, those of the students
 * they hold. `hidden` leaves out a sheet row the person does not see (a revoked
 * student, for whoever does not see revoked students, as the portal gap does).
 */
export function qcNumbers(
  rows: readonly QcSheetRow[],
  reviews: readonly QcReview[],
  opts: { sheet?: QcSheet; mine?: string | null; hidden?: (row: QcSheetRow) => boolean } = {},
): QcReconcile {
  const sheet = opts.sheet || indexSheet(rows);
  const byKey = new Map<string, QcReview>();
  for (const r of reviews) byKey.set(reviewKey(r), r);
  const students = new Set(reviews.map((r) => idOf(r.portal_student_id)));
  const coachKeys = new Set<string>();
  for (const g of rows) {
    if (portalGigStage(g) !== "coach" || opts.hidden?.(g)) continue;
    const key = proofKey(g);
    if (opts.mine && !byKey.has(key) && !students.has(idOf(g.portal_student_id))) continue;
    coachKeys.add(key);
  }
  const out: QcReconcile = {
    share: opts.mine ? "mine" : "all",
    portalWaiting: coachKeys.size,
    reviewedWaitingForCoach: { approved: 0, rejected: 0 },
    pendingAtCoach: 0,
    notYetTaken: 0,
    needsReview: 0,
    settledByPortal: 0,
    notInSheet: 0,
  };
  for (const key of coachKeys) {
    const r = byKey.get(key);
    if (!r) out.notYetTaken++;
    else if (r.status === "Approved") out.reviewedWaitingForCoach.approved++;
    else if (r.status === "Rejected") out.reviewedWaitingForCoach.rejected++;
    else out.pendingAtCoach++;
  }
  for (const r of reviews) {
    if (r.status !== "Pending") continue;
    const place = pendingPlace(r, sheet);
    if (place === "waiting") out.needsReview++;
    else if (place === "settled") out.settledByPortal++;
    else out.notInSheet++;
  }
  return out;
}

// ---- agreement with the portal ------------------------------------------------------------

type Against = { portalApproved: number; portalRejected: number; atCoach: number; atAuditor: number; notMatched: number };
export type QcAgreement = { ourApproved: Against; ourRejected: Against };

/**
 * Our decided reviews read against where the portal has the same gig now (the
 * Quality Lead and the administrators; counts only). The portal's final
 * decision is approved or rejected; "at the coach" and "with the auditor" are
 * not final yet; "not matched" is a verdict no row of the latest sheet carries.
 */
export function agreementOf(reviews: readonly QcReview[], sheet: QcSheet): QcAgreement {
  const blank = (): Against => ({ portalApproved: 0, portalRejected: 0, atCoach: 0, atAuditor: 0, notMatched: 0 });
  const out: QcAgreement = { ourApproved: blank(), ourRejected: blank() };
  for (const r of reviews) {
    const side = r.status === "Approved" ? out.ourApproved : r.status === "Rejected" ? out.ourRejected : null;
    if (!side) continue;
    const stage = attachedStage(r, sheet);
    if (stage === "approved") side.portalApproved++;
    else if (stage === "rejected") side.portalRejected++;
    else if (stage === "coach") side.atCoach++;
    else if (stage === "auditor") side.atAuditor++;
    else side.notMatched++;
  }
  return out;
}

/** A whole percentage of a part, 0 when there is nothing to divide. */
export const percent = (part: number, whole: number) => (whole > 0 ? Math.round((100 * part) / whole) : 0);

// ---- the proof replaced -------------------------------------------------------------------

type Note = { kind?: unknown; status?: unknown; comment?: unknown; created_at?: unknown; author_name?: unknown };

/**
 * When the sync put a review back to waiting because the student's proof was
 * replaced (a "new_proof" entry in its thread, nothing decided since, and the
 * review open): when, and the verdict it had before with its comment, if it had
 * one. Null otherwise. Nothing is deleted by the reset; this makes it visible.
 */
export function proofReplaced(notes: readonly Note[] | null | undefined, status: unknown) {
  if (status !== "Pending" || !notes?.length) return null;
  let at = -1;
  notes.forEach((n, i) => {
    if (n.kind === "new_proof") at = i;
  });
  if (at < 0 || notes.slice(at + 1).some((n) => n.kind === "decision")) return null;
  const before = notes.slice(0, at).filter((n) => n.kind === "decision").pop();
  const decided = before && (before.status === "Approved" || before.status === "Rejected");
  return {
    at: String(notes[at].created_at ?? ""),
    previous: decided
      ? { status: String(before!.status), comment: before!.comment ? String(before!.comment) : null, at: String(before!.created_at ?? ""), by: before!.author_name ? String(before!.author_name) : null }
      : null,
  };
}

// ---- the homes ----------------------------------------------------------------------------

/**
 * The homes' "Portal gigs waiting" from the workspace's portal figures: gigs
 * waiting for the coach without our verdict yet (still open with us, or not in
 * our queue). On Portal gigs QC that is "still need our review" plus "not in
 * our queue yet"; the homes count sheet rows, the QC page distinct proofs.
 */
export const notCheckedYet = (f: { coach?: number; waiting_qc_approved?: number; waiting_qc_rejected?: number }) =>
  Math.max(0, (Number(f.coach) || 0) - (Number(f.waiting_qc_approved) || 0) - (Number(f.waiting_qc_rejected) || 0));
