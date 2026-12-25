// How the coach's Gigs tab sorts the gigs into the chips above the list
// (25 December 2026). The tab opens on everything that waits for the coach on
// the portal: the gigs our quality team approved and the ones it rejected. It
// used to open on "Approved" only, so a coach whose waiting gigs were all
// rejected was told "Nothing in this list" while the Overview said otherwise.
// The count of the first chip is the number the Overview notice shows.

/** What the chips filter on. */
export type Verdict = "Waiting" | "Approved" | "Rejected" | "Pending" | "All";

/** The chip the tab opens on. */
export const firstVerdict: Verdict = "Waiting";

type Gig = { waiting?: unknown; qc_status?: string };

/**
 * A gig waits for the coach when the portal still has to be told the verdict and
 * our quality team has given one. A gig our team has not checked yet is
 * listed, but nothing is asked of the coach for it.
 */
export const waitsForCoach = (g: Gig) => Boolean(g.waiting) && g.qc_status !== "Pending";

/** The gigs behind each chip. */
export function gigLists<G extends Gig>(base: G[]) {
  return {
    Waiting: base.filter(waitsForCoach),
    Approved: base.filter((g) => g.qc_status === "Approved"),
    Rejected: base.filter((g) => g.qc_status === "Rejected"),
    Pending: base.filter((g) => g.qc_status === "Pending"),
    All: base,
  };
}
