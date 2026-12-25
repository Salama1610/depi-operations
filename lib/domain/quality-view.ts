// What the Quality tab opens on, and how a folded filter bar names the filters
// that are in effect (25 December 2026). Pure functions, so the rules are
// tested without a screen. Nothing here decides who may see or do anything:
// the tab, its queue and every action keep the rules they had.

/** The three sections of the Quality tab. */
export type QualityTab = "review" | "status" | "older";

/**
 * The sections a person is offered, in the order they are shown, and the one
 * that opens first.
 *
 * - Someone who reviews service links (a Quality Member, the Quality Lead, an
 *   administrator) opens on the queue they work from.
 * - Everyone else with a stake (a coordinator, a supervisor, Project or Coach
 *   Operations) opens on which of their students have not submitted or were
 *   rejected: that is their question. They can still open the queue to watch it.
 * - A person who does not see the queue at all (Higher Board) is not offered it.
 */
export function qualityTabs(who: { seesQueue: boolean; decides: boolean }): { tabs: QualityTab[]; first: QualityTab } {
  const tabs: QualityTab[] = who.seesQueue ? ["review", "status", "older"] : ["status", "older"];
  return { tabs, first: who.seesQueue && who.decides ? "review" : "status" };
}

/**
 * The steps an older proof (recorded before 12 November 2026) waits at for a
 * review. The same three the page counts as "Awaiting review" above its queue:
 * an accepted proof is finished and a rejected one is back with the student, so
 * neither is waiting for anyone.
 */
export const OLD_PROOF_WAITING_STATUSES = ["Coordinator L1", "Quality Review", "L3 Review"];

/**
 * How many older proofs THIS person may act on, for the number on the "Older
 * proofs" tab (25 December 2026). It is the queue's own button test and nothing
 * new: the button shows when `(!assignedOnly || row.qc_actor === userId)` and
 * `mayReview(row)` hold, so a number on the tab and the buttons inside it can
 * never disagree. `mayReview` is the page's permission function, passed in so
 * this stays a pure count and the rules stay where they were.
 */
export function oldProofsToAct<R extends { status?: string; qc_actor?: string | null }>(
  rows: R[],
  who: { assignedOnly: boolean; userId: string; mayReview: (row: R) => boolean },
): number {
  return rows.filter(
    (row) =>
      OLD_PROOF_WAITING_STATUSES.includes(String(row.status)) &&
      (!who.assignedOnly || row.qc_actor === who.userId) &&
      who.mayReview(row),
  ).length;
}

/** One filter that is in effect, as a chip the person can take off. */
export type FilterChip = {
  /** Stable key for the chip: the filter, and the value for a multiple choice. */
  id: string;
  label: string;
  value: string;
  /** The filters to set, over the current ones, when the chip is taken off. */
  remove: Record<string, unknown>;
};

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The chips for the filters kept under "More filters" that differ from their
 * starting value, in the order of `keys`. A multiple choice (a list) gives one
 * chip per value, so each can be taken off alone.
 */
export function activeFilterChips(
  filters: Record<string, any>,
  blank: Record<string, any>,
  keys: string[],
  describe: (key: string, value: any) => { label: string; value: string },
): FilterChip[] {
  const chips: FilterChip[] = [];
  for (const key of keys) {
    const now = filters[key];
    const start = blank[key];
    if (Array.isArray(now)) {
      const left = Array.isArray(start) ? start : [];
      for (const item of now) {
        if (left.includes(item)) continue;
        chips.push({ id: key + ":" + String(item), ...describe(key, item), remove: { [key]: now.filter((x) => x !== item) } });
      }
    } else if (!same(now, start)) {
      chips.push({ id: key, ...describe(key, now), remove: { [key]: start } });
    }
  }
  return chips;
}

/** How many of the folded filters are in effect (a chosen list counts once). */
export function foldedActiveCount(filters: Record<string, any>, blank: Record<string, any>, keys: string[]): number {
  return keys.filter((key) => !same(filters[key], blank[key])).length;
}
