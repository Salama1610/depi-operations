// Which quality review belongs to a row of the ministry portal's gigs sheet.
//
// The "Status Proof Screenshot" link is the one cell that does not repeat
// from gig to gig, and it stays the same each time the sheet is exported, so
// a review is kept under that link: a new upload finds the same review, with
// its Quality Member and its verdict. A gig with no proof link falls back to
// its ID. A new proof on a gig is a new thing to check.
//
// The link is known by its path, not its server: on 12 November 2026 the
// portal moved its files to another host with the same paths, and keying on
// the whole link took every moved proof for a new one.

import { portalGigStage, portalWaitsForCoachSql } from "./portal-figures.ts";

/** The key of a gig's review: its proof link without scheme and host, lower-cased, or "gig:" and its ID. */
export function proofKey(gig: { proof_url?: unknown; portal_gig_id?: unknown }) {
  const proof = String(gig.proof_url ?? "").trim();
  if (!proof) return "gig:" + String(gig.portal_gig_id ?? "").trim();
  return (proof.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]+/i, "") || proof).toLowerCase();
}

/** The same key in SQL, for the portal_gigs row aliased `z`: stored on the row when the sheet is uploaded. */
export const proofKeySql = (z = "z") => `${z}.proof_key`;

/**
 * The review of the portal_gigs row aliased `z`, as SQL giving the review's
 * portal_gig_id (its primary key), to join on: `LEFT JOIN portal_gig_reviews r
 * ON r.portal_gig_id=${reviewOfGigSql("z")}` (31 December 2026).
 *
 * The review whose proof key is the row's comes first, as before. Else, once
 * the portal has moved past the gig (approved, rejected or with the auditor),
 * the review kept under the same gig ID whose proof no row of this sheet
 * carries any more: the portal changed the gig's proof link after our verdict,
 * and 949 decided reviews had dropped off every screen that way. A gig still
 * waiting for the coach with a new proof does not take the old verdict: it is
 * a new thing to check. Each subquery finds one review at most (the proof key
 * is unique, the gig ID is the key), so a row never matches two. The same
 * rule, in code, is lib/domain/qc-numbers attachedStage. SQLite dialect.
 */
export const reviewOfGigSql = (z = "z") =>
  `COALESCE((SELECT rk.portal_gig_id FROM portal_gig_reviews rk WHERE rk.proof_key=${z}.proof_key),` +
  `CASE WHEN NOT (${portalWaitsForCoachSql(z)}) THEN (SELECT rg.portal_gig_id FROM portal_gig_reviews rg WHERE rg.portal_gig_id=${z}.portal_gig_id` +
  ` AND NOT EXISTS (SELECT 1 FROM portal_gigs y WHERE y.batch_id=${z}.batch_id AND y.proof_key=rg.proof_key)) END)`;

/**
 * The key of the thread of comments to show on a sheet row: the key of the
 * review attached to it (read as `qc_key` beside reviewOfGigSql), which is the
 * row's own proof key unless the verdict was attached by gig ID; else the row's.
 */
export const threadKeyOf = (row: { qc_key?: unknown; proof_url?: unknown; portal_gig_id?: unknown }) => String(row.qc_key || "") || proofKey(row);

/** Whether the gig still waits for the coach on the portal: the only gigs worth checking first. */
export const waitsForCoach = (gig: { status?: unknown; trainer_status?: unknown; provider_status?: unknown; auditor_status?: unknown }) => portalGigStage(gig) === "coach";

/**
 * The proofs in a sheet's rows that wait for the coach on no row: the portal
 * has moved past them, so nothing is left for our quality team to check. A
 * proof that is not in the sheet is not among them; the sheet says nothing of it.
 * Portal gigs QC now reads lib/domain/qc-numbers pendingPlace, which also asks
 * the gig ID when the proof is gone (31 December 2026).
 */
export function settledProofs(rows: { proof_url?: unknown; portal_gig_id?: unknown; status?: unknown; trainer_status?: unknown; provider_status?: unknown }[]) {
  const inSheet = new Set<string>();
  const waiting = new Set<string>();
  for (const g of rows) {
    const key = proofKey(g);
    inSheet.add(key);
    if (waitsForCoach(g)) waiting.add(key);
  }
  return new Set([...inSheet].filter((key) => !waiting.has(key)));
}
