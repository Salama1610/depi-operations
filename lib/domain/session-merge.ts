// A merge (17 November 2026): Coach Operations put one coach on two groups at
// once. Those sessions share a merge_key; every other session keeps the rule of
// one session per coach per day. Opened on 7 December 2026: with Merge ticked
// the two sessions may start at any time that day, from every place a coach is
// put on a session.

/** The key the sessions of one coach on one day share when they are merged. */
export const mergeKey = (coachId: string, day: string) => `MRG-${coachId}-${day}`;

type Grouped = { group_id?: unknown };

/** Why these sessions cannot be merged, or null when they can: a merge is of different groups. */
export function mergeProblem(session: Grouped, peers: Grouped[]): string | null {
  const same = peers.find((peer) => peer.group_id && peer.group_id === session.group_id);
  return same ? `${same.group_id} cannot be merged with itself.` : null;
}
