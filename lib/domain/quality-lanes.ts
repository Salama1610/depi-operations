// The two review lanes of the quality team (31 December 2026, the private version).
//
// A Quality Member works two queues in two tabs: service links (the Quality
// tab) and portal gigs (the Portal gigs QC tab). The lane switch at the top of
// both (app/quality-lanes.tsx) links the two tabs and says how much waits in
// each. It adds no permission of its own: a lane is shown only when the person
// can open its tab (lib/domain/access tabsFor), and the switch only when both.
// Its figures come from what the console has already loaded; nothing here reads
// the database.

import { can } from "./rules.ts";
import { coachStudentRoles } from "./portal-coach-students.ts";
import { isWaiting } from "./qc-numbers.ts";

export const laneIds = ["quality", "portal-qc"] as const;
export type LaneId = (typeof laneIds)[number];

/** The lanes to show from the tabs this person sees: both, or none (one lane on its own is just the page). */
export function laneTabs(shownTabs: readonly string[]): LaneId[] {
  const lanes = laneIds.filter((id) => shownTabs.includes(id));
  return lanes.length === laneIds.length ? lanes : [];
}

/**
 * Whether the coach-standing table (app/portal-coach-students.tsx, in the Gigs
 * portal view) is there for this person to be pointed at: its own role list,
 * and the Gigs portal view among their tabs.
 */
export function seesCoachStanding(roles: readonly string[] | undefined, shownTabs: readonly string[]): boolean {
  return can([...(roles || [])], coachStudentRoles) && shownTabs.includes("portal");
}

/** What a lane chip and the Lead desk strip show of one lane; any part left out is not known on this page. */
export type LaneStats = {
  waiting?: number;
  /** When the item waiting longest started waiting. */
  oldestAt?: string | null;
  /** Each Quality Member's waiting count in this lane (for the Lead). */
  members?: { id: string; name: string; waiting: number }[];
};

/**
 * The service-link lane from the console's data. With the links loaded (the
 * Quality tab), from the links themselves; otherwise from the per-student
 * counts every page already has (`serviceSubmissionStatus`), which give the
 * number but not the age or the members. Both read the same records
 * (lib/server: the same scope), so the number is the same on both tabs.
 */
export function serviceLaneStats(
  links: readonly { qc_status?: unknown; qc_actor?: unknown; updated_at?: unknown }[] | null,
  perStudent: readonly { links_pending?: unknown }[],
  reviewers: readonly { id?: unknown; name?: unknown }[] = [],
): LaneStats {
  if (!links) return { waiting: perStudent.reduce((n, r) => n + (Number(r.links_pending) || 0), 0) };
  const waiting = links.filter((l) => l.qc_status === "Pending");
  const oldestAt = waiting.reduce<string | null>((o, l) => (l.updated_at && (!o || String(l.updated_at) < o) ? String(l.updated_at) : o), null);
  const members = reviewers.map((r) => ({ id: String(r.id), name: String(r.name || r.id), waiting: waiting.filter((l) => l.qc_actor === r.id).length }));
  return { waiting: waiting.length, oldestAt, members };
}

/**
 * The portal-gig lane from /api/portal-qc's answer: the gigs waiting for a
 * verdict (not those the portal settled first), the one given out longest ago,
 * and for the Lead each member's waiting gigs.
 */
export function gigLaneStats(
  reviews: readonly { status?: unknown; settled?: unknown; not_in_sheet?: unknown; assigned_at?: unknown; reviewer?: unknown }[],
  reviewers: readonly { id?: unknown; name?: unknown }[] = [],
): LaneStats {
  // The same "waiting" as the page's counter (lib/domain/qc-numbers, 31 December 2026).
  const waiting = reviews.filter(isWaiting);
  const oldestAt = waiting.reduce<string | null>((o, r) => (r.assigned_at && (!o || String(r.assigned_at) < o) ? String(r.assigned_at) : o), null);
  const members = reviewers.map((p) => ({ id: String(p.id), name: String(p.name || p.id), waiting: waiting.filter((r) => r.reviewer === p.id).length }));
  return { waiting: waiting.length, oldestAt, members };
}

/** Whole days and hours of an age in hours, for "3 d 2 h" (the words are the caller's). */
export function ageParts(hours: number): { days: number; hours: number } {
  const h = Math.max(0, Math.floor(hours));
  return { days: Math.floor(h / 24), hours: h % 24 };
}
