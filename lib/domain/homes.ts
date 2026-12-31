// The role homes of the private version (31 December 2026, design document
// sections 6 and 6d): what each of the nine hats sees first on its Home, and
// the rules behind the figures on it.
//
// A person may wear more than one hat (Project Operations with Team
// Supervisor, Admin with Higher Board, ...). They get ONE home: the cards of
// every hat they hold, in a fixed hat order, with a "Show only" chip per hat.
// Ordering the cards by the person's own recent work is a later step: the seam
// is `orderCards` in homePlan(), which does nothing yet.
//
// Pure on purpose (no React, no database, no clock of its own): the screens in
// app/homes/ and the tests read the same rules. Every figure is worked out from
// data the console already holds; a figure the data cannot give is left out,
// never estimated.

import { heldRoles, ROLE, type AccessUser } from "./access.ts";
import { percentLevel, statusLevel, type Level } from "./levels.ts";
import { sessionChecklist } from "./session-checklist.ts";

// ---- Settings ------------------------------------------------------------------

/**
 * The graduation target, as a share of active students in percent. Not known
 * yet: the owner is to give the real figure (decision 15, 31 December 2026).
 * While it is null the homes show the figure and "Target not set", and never
 * a Met or Missed chip.
 */
export const GRADUATION_TARGET: number | null = null;

/**
 * How old an uploaded portal sheet may be before it looks stale: amber after
 * 6 hours, red after 24 (decision 2, 31 December 2026).
 */
export const SHEET_AGE_HOURS = { watch: 6, act: 24 } as const;

/** A task, case or order past its date by more than this many days is "stuck" on the supervisor's home (design section 6). */
export const STUCK_AFTER_DAYS = 14;

/** An item stuck for more than this many days is red rather than amber. */
export const LONG_STUCK_DAYS = 30;

/** How far ahead Coach Operations' "sessions that need a decision" look. */
export const DECISION_DAYS_AHEAD = 7;

/**
 * How long an item may wait for review: amber from one day, red ("late") from
 * two, as the prototype's review line shows it (a first choice, 31 December 2026).
 */
export const REVIEW_AGE_HOURS = { watch: 24, act: 48 } as const;

const HOUR = 3600000;
const DAY = 24 * HOUR;

// ---- Hats ------------------------------------------------------------------------

export type Hat =
  | "admin"
  | "projectOps"
  | "supervisor"
  | "coachOps"
  | "qualityLead"
  | "board"
  | "coordinator"
  | "qualityMember"
  | "coach";

/** The fixed order of the hats on a merged home (31 December 2026). */
export const HAT_ORDER: readonly Hat[] = [
  "admin",
  "projectOps",
  "supervisor",
  "coachOps",
  "qualityLead",
  "board",
  "coordinator",
  "qualityMember",
  "coach",
];

/** The role each hat stands for (lib/domain/access ROLE). */
export const HAT_ROLE: Record<Hat, string> = {
  admin: ROLE.Admin,
  projectOps: ROLE.ProjectOperations,
  supervisor: ROLE.TeamSupervisor,
  coachOps: ROLE.CoachOperations,
  qualityLead: ROLE.QualityLead,
  board: ROLE.HigherBoard,
  coordinator: ROLE.OperationsCoordinator,
  qualityMember: ROLE.QualityMember,
  coach: ROLE.Coach,
};

/**
 * The hats a person wears, in the fixed order. Read from the roles they
 * actually hold (heldRoles), not from can(): can() lets an administrator
 * through every gate, which would give them all nine homes at once.
 */
export function hatsOf(user: AccessUser): Hat[] {
  const held = new Set(heldRoles(user));
  return HAT_ORDER.filter((hat) => held.has(HAT_ROLE[hat]));
}

// ---- What each hat's home holds ------------------------------------------------------

/** The tiles of a health strip. */
export type TileId =
  | "at-risk"
  | "contacts-due"
  | "sessions-to-check"
  | "my-overdue"
  | "links-waiting"
  | "gigs-waiting"
  | "oldest-waiting"
  | "sent-back"
  | "coach-today"
  | "coach-to-confirm"
  | "coach-attendance-due"
  | "coach-gigs-waiting"
  | "team-students"
  | "team-reached"
  | "team-overdue"
  | "stuck-total"
  | "graduation"
  | "sheet-freshness"
  | "orders-stuck"
  | "work-waiting"
  | "decisions"
  | "coach-not-confirmed"
  | "attendance-looks"
  | "three-gigs"
  | "risk-levels"
  | "credit";

/** The cards under the strip. The first card of a hat is its primary card. */
export type CardId =
  | "do-next"
  | "weekly-round"
  | "today-sessions"
  | "start-reviewing"
  | "member-queues"
  | "review-lanes"
  | "coach-sessions"
  | "carry-out"
  | "team-load"
  | "stuck-items"
  | "accounts-entry"
  | "reconcile"
  | "data-exports"
  | "coach-decisions"
  | "attendance-looks-list"
  | "coach-shortcuts"
  | "graduation-goal"
  | "data-freshness"
  | "look-closer"
  | "management-readings"
  | "data-needs";

export type HatHome = {
  /** The English key of the home's name (its Arabic is in lib/i18n/ar.ts). */
  title: string;
  /** The health strip: three or four tiles. */
  strip: readonly TileId[];
  /** One primary card first, then one or two secondary cards. */
  cards: readonly CardId[];
};

export const HAT_HOME: Record<Hat, HatHome> = {
  admin: {
    title: "Programme health",
    strip: ["graduation", "sheet-freshness", "risk-levels", "work-waiting"],
    cards: ["management-readings", "data-needs"],
  },
  projectOps: {
    title: "Reconcile and release",
    strip: ["graduation", "sheet-freshness", "orders-stuck", "work-waiting"],
    cards: ["reconcile", "data-exports"],
  },
  supervisor: {
    title: "Team load and stuck items",
    strip: ["team-students", "team-reached", "team-overdue", "stuck-total"],
    cards: ["team-load", "stuck-items", "accounts-entry"],
  },
  coachOps: {
    title: "Sessions that need a decision",
    strip: ["decisions", "coach-not-confirmed", "attendance-looks", "sheet-freshness"],
    cards: ["coach-decisions", "attendance-looks-list", "coach-shortcuts"],
  },
  qualityLead: {
    title: "Lead desk",
    strip: ["links-waiting", "gigs-waiting", "oldest-waiting", "sent-back"],
    cards: ["start-reviewing", "member-queues", "review-lanes"],
  },
  board: {
    title: "Board briefing",
    strip: ["graduation", "three-gigs", "risk-levels", "credit"],
    cards: ["graduation-goal", "data-freshness", "look-closer"],
  },
  coordinator: {
    title: "The weekly round",
    strip: ["at-risk", "contacts-due", "sessions-to-check", "my-overdue"],
    cards: ["do-next", "weekly-round", "today-sessions"],
  },
  qualityMember: {
    title: "Review line",
    strip: ["links-waiting", "gigs-waiting", "oldest-waiting", "sent-back"],
    cards: ["start-reviewing", "review-lanes"],
  },
  coach: {
    title: "Today",
    strip: ["coach-today", "coach-to-confirm", "coach-attendance-due", "coach-gigs-waiting"],
    cards: ["coach-sessions", "carry-out"],
  },
};

/**
 * Cards that hold a button that changes something (or opens a form that
 * does). The Higher Board's home has none of them: it is a read-only
 * briefing (decision 5, 31 December 2026). A test holds the board to it.
 */
export const ACTION_CARDS: ReadonlySet<CardId> = new Set<CardId>([
  "do-next",
  "coach-sessions",
  "coach-decisions",
  "reconcile",
  "accounts-entry",
]);

/** Cards drawn across the whole width; the others share a row two by two. */
export const WIDE_CARDS: ReadonlySet<CardId> = new Set<CardId>([
  "do-next",
  "weekly-round",
  "start-reviewing",
  "coach-sessions",
  "reconcile",
  "coach-decisions",
  "graduation-goal",
  "management-readings",
]);

/** Hats whose home is read-only. */
export const READ_ONLY_HATS: ReadonlySet<Hat> = new Set<Hat>(["board"]);

export type HomePlan = {
  /** Every hat the person wears, in order: the "Show only" chips. */
  hats: Hat[];
  /** The hats whose cards are shown now: all of them, or the one chosen. */
  shown: Hat[];
  /** The home's name: the first shown hat's. */
  title: string | null;
  /** The strip of the first shown hat. */
  strip: TileId[];
  /** The cards of every shown hat, in hat order, each once. */
  cards: CardId[];
};

/**
 * The one home of a person, whatever hats they wear. `only` narrows it to one
 * hat (the "Show only" chip); a hat they do not wear is ignored.
 *
 * `orderCards` is the seam for a later step (31 December 2026, decision 6):
 * ordering the cards by what this person did in the last 30 days. Nothing
 * provides it yet, so the cards keep the hat order.
 */
export function homePlan(
  hats: readonly Hat[],
  options: { only?: Hat | null; orderCards?: (cards: CardId[]) => CardId[] } = {},
): HomePlan {
  const ordered = HAT_ORDER.filter((hat) => hats.includes(hat));
  const shown = options.only && ordered.includes(options.only) ? [options.only] : ordered;
  const first = shown[0];
  const cards: CardId[] = [];
  for (const hat of shown) for (const card of HAT_HOME[hat].cards) if (!cards.includes(card)) cards.push(card);
  return {
    hats: ordered,
    shown,
    title: first ? HAT_HOME[first].title : null,
    strip: first ? [...HAT_HOME[first].strip] : [],
    cards: options.orderCards ? options.orderCards(cards) : cards,
  };
}

/** Whether a plan holds no card with an action: true for a home made of read-only hats only. */
export function planIsReadOnly(plan: HomePlan): boolean {
  return plan.cards.every((card) => !ACTION_CARDS.has(card));
}

// ---- Figures -------------------------------------------------------------------------

/** A share in whole percent, or null when there is nothing to divide by. */
export function sharePct(part: number, whole: number): number | null {
  return whole > 0 ? Math.round((100 * part) / whole) : null;
}

/** The worse of two levels on the app's one scale (act, then watch, then ok, then none). */
const rank: Record<Level, number> = { act: 0, watch: 1, ok: 2, none: 3 };
export function worse(a: Level, b: Level): Level {
  return rank[a] <= rank[b] ? a : b;
}

export type GroupRoundInput = {
  id: string;
  /** Active students. */
  students: number;
  /** Active students not due for contact this week. */
  contacted: number;
  /** Sessions held this week (ended, not cancelled). */
  held: number;
  /** Held sessions whose coordinator steps are all ticked. */
  checked: number;
  /** Held sessions whose register is complete. */
  saved: number;
};

export type GroupRoundRow = GroupRoundInput & {
  contactedPct: number | null;
  checkedPct: number | null;
  savedPct: number | null;
  level: Level;
};

/**
 * The coordinator's weekly round: each group's three bars, worst group first.
 * A group's level is its worst bar on the app's percentage cut-offs (80 and
 * 60); a bar with nothing to count (no session held yet) does not count
 * against it. Ties keep the lower worst share first, then the group's id.
 */
export function groupRound(groups: readonly GroupRoundInput[]): GroupRoundRow[] {
  return groups
    .map((g) => {
      const contactedPct = sharePct(g.contacted, g.students);
      const checkedPct = sharePct(g.checked, g.held);
      const savedPct = sharePct(g.saved, g.held);
      const level = [contactedPct, checkedPct, savedPct].map((p) => percentLevel(p)).reduce(worse, "none" as Level);
      return { ...g, contactedPct, checkedPct, savedPct, level };
    })
    .sort((a, b) => {
      const lowest = (r: GroupRoundRow) => Math.min(...[r.contactedPct, r.checkedPct, r.savedPct].map((p) => (p === null ? 101 : p)));
      return rank[a.level] - rank[b.level] || lowest(a) - lowest(b) || a.id.localeCompare(b.id);
    });
}

/** Whether a held session's coordinator steps (lib/domain/session-checklist) are all ticked. */
export function coordinatorStepsDone(state: Record<string, { done: boolean } | undefined>): boolean {
  const steps = sessionChecklist.filter((item) => item.owner === "coordinator" && state[item.key] !== undefined);
  return steps.length > 0 && steps.every((item) => state[item.key]?.done);
}

/** Whether a session's register is complete (the checklist's automatic step). */
export function attendanceSaved(state: Record<string, { done: boolean } | undefined>): boolean {
  return Boolean(state.attendance_taken?.done);
}

export type DoNextKind = "contact" | "confirm" | "check" | "task";

export type DoNextItem = {
  kind: DoNextKind;
  /** The record it opens: a student, a session or a task. */
  id: string;
  level: Level;
  /** When it fell due or started, for the order within a level (ISO time, or null). */
  at: string | null;
  row: Record<string, any>;
};

/**
 * Up to three things for the coordinator to do next, at most one of each
 * kind, the worst first (31 December 2026). Each one is the oldest of its
 * kind. The levels:
 *   an overdue task                       act
 *   a session to confirm within a day     act; later in the 48-hour window, watch
 *   a held session still to check         watch
 *   a student due for contact             watch
 */
export function doNext(
  input: {
    contactDue?: readonly Record<string, any>[];
    toConfirm?: readonly Record<string, any>[];
    toCheck?: readonly Record<string, any>[];
    overdueTasks?: readonly Record<string, any>[];
  },
  now: number,
  limit = 3,
): DoNextItem[] {
  const oldest = <T extends Record<string, any>>(rows: readonly T[] | undefined, key: string) =>
    [...(rows || [])].sort((a, b) => String(a[key] || "").localeCompare(String(b[key] || "")) || String(a.id).localeCompare(String(b.id)))[0];
  const items: DoNextItem[] = [];
  const task = oldest(input.overdueTasks, "due");
  if (task) items.push({ kind: "task", id: String(task.id), level: "act", at: task.due || null, row: task });
  const confirm = oldest(input.toConfirm, "starts_at");
  if (confirm)
    items.push({
      kind: "confirm",
      id: String(confirm.id),
      level: Date.parse(confirm.starts_at) - now <= DAY ? "act" : "watch",
      at: confirm.starts_at || null,
      row: confirm,
    });
  const check = oldest(input.toCheck, "starts_at");
  if (check) items.push({ kind: "check", id: String(check.id), level: "watch", at: check.starts_at || null, row: check });
  // Never contacted sorts first: an empty last contact is the oldest.
  const contact = oldest(input.contactDue, "last_contact");
  if (contact) items.push({ kind: "contact", id: String(contact.id), level: "watch", at: contact.last_contact || null, row: contact });
  const kindOrder: DoNextKind[] = ["task", "confirm", "check", "contact"];
  return items
    .sort((a, b) => rank[a.level] - rank[b.level] || kindOrder.indexOf(a.kind) - kindOrder.indexOf(b.kind))
    .slice(0, limit);
}

/** How old an uploaded sheet is, and its level on the decided limits; no time, no level. */
export function sheetFreshness(at: string | null | undefined, now: number): { hours: number | null; level: Level } {
  const time = at ? Date.parse(at) : NaN;
  if (!Number.isFinite(time)) return { hours: null, level: "none" };
  const hours = Math.max(0, (now - time) / HOUR);
  return { hours, level: hours >= SHEET_AGE_HOURS.act ? "act" : hours >= SHEET_AGE_HOURS.watch ? "watch" : "ok" };
}

/** How long the oldest item has waited for review, and its level; nothing waiting, no level. */
export function reviewAge(at: string | null | undefined, now: number): { hours: number | null; level: Level } {
  const time = at ? Date.parse(at) : NaN;
  if (!Number.isFinite(time)) return { hours: null, level: "none" };
  const hours = Math.max(0, (now - time) / HOUR);
  return { hours, level: hours >= REVIEW_AGE_HOURS.act ? "act" : hours >= REVIEW_AGE_HOURS.watch ? "watch" : "ok" };
}

/** The worse freshness of the two portal sheets (students and gigs); null when neither time is known. */
export function portalFreshness(sheets: { students_at?: string | null; gigs_at?: string | null } | null | undefined, now: number) {
  if (!sheets) return null;
  const parts = [sheets.students_at, sheets.gigs_at].map((at) => sheetFreshness(at, now)).filter((f) => f.hours !== null);
  if (!parts.length) return null;
  return parts.reduce((a, b) => ((b.hours as number) > (a.hours as number) ? b : a));
}

export type ReviewLane = "quality" | "portal-qc";

/**
 * Where "Start reviewing" goes: the lane with the oldest waiting item
 * (31 December 2026). The console knows when each waiting service link was
 * submitted, but not when a portal gig started waiting (that is read only by
 * the Portal gigs QC page itself), so when either age is unknown the lane
 * with more waiting items wins, service links on a tie. Without the portal
 * lane (a demo sign-in), it is always the service links.
 */
export function startLane(input: {
  links: number;
  gigs: number;
  oldestLinkAt?: string | null;
  oldestGigAt?: string | null;
  gigsLane: boolean;
}): ReviewLane {
  if (!input.gigsLane) return "quality";
  if (input.links > 0 && input.gigs <= 0) return "quality";
  if (input.gigs > 0 && input.links <= 0) return "portal-qc";
  const link = input.oldestLinkAt ? Date.parse(input.oldestLinkAt) : NaN;
  const gig = input.oldestGigAt ? Date.parse(input.oldestGigAt) : NaN;
  if (Number.isFinite(link) && Number.isFinite(gig)) return gig < link ? "portal-qc" : "quality";
  return input.gigs > input.links ? "portal-qc" : "quality";
}

/** The oldest time among some rows' field, or null. */
export function oldestOf(rows: readonly Record<string, any>[], key: string): string | null {
  let best: string | null = null;
  let bestTime = Infinity;
  for (const r of rows) {
    const time = Date.parse(String(r[key] || ""));
    if (Number.isFinite(time) && time < bestTime) {
      bestTime = time;
      best = String(r[key]);
    }
  }
  return best;
}

export type StuckGroup = {
  /** What holds them: the task's category, "Open cases" or "Orders on client accounts". */
  cause: string;
  /** Where they are handled: a console tab. */
  module: "work" | "cases" | "service-operations";
  count: number;
  /** Whole days the oldest one is past its date. */
  oldestDays: number;
  level: Level;
};

/**
 * Items more than STUCK_AFTER_DAYS days past their date, grouped by cause,
 * the biggest group first (the supervisor's "Stuck" card). Open tasks by their
 * category, from their due date; open cases (not Closed or Resolved) from
 * their due date; open client-account orders from their last change. A group
 * whose oldest item is more than LONG_STUCK_DAYS days old is red.
 */
export function stuckByCause(
  input: { tasks?: readonly Record<string, any>[]; cases?: readonly Record<string, any>[]; orders?: readonly Record<string, any>[] },
  now: number,
): StuckGroup[] {
  const limit = STUCK_AFTER_DAYS * DAY;
  const groups = new Map<string, StuckGroup>();
  const add = (cause: string, module: StuckGroup["module"], at: unknown) => {
    const time = Date.parse(String(at || ""));
    if (!Number.isFinite(time) || now - time <= limit) return;
    const days = Math.floor((now - time) / DAY);
    const key = module + "|" + cause;
    const g = groups.get(key) || { cause, module, count: 0, oldestDays: 0, level: "watch" as Level };
    g.count++;
    g.oldestDays = Math.max(g.oldestDays, days);
    g.level = g.oldestDays > LONG_STUCK_DAYS ? "act" : "watch";
    groups.set(key, g);
  };
  for (const t of input.tasks || []) if (t.status === "Open") add(String(t.category || "Other"), "work", t.due);
  for (const c of input.cases || []) if (!["Closed", "Resolved"].includes(String(c.status))) add("Open cases", "cases", c.due);
  for (const o of input.orders || []) if (["Buy", "In Progress", "Done"].includes(String(o.status))) add("Orders on client accounts", "service-operations", o.updated_at || o.created_at);
  return [...groups.values()].sort((a, b) => b.count - a.count || b.oldestDays - a.oldestDays || a.cause.localeCompare(b.cause));
}

export type LoadRow = { id: string; open: number; overdue: number };

/** Open tasks per person, the busiest first (the supervisor's "Team load"). */
export function teamLoad(people: readonly string[], tasks: readonly Record<string, any>[], now: number): LoadRow[] {
  const nowIso = new Date(now).toISOString();
  return people
    .map((id) => {
      const open = tasks.filter((t) => t.owner === id && t.status === "Open");
      return { id, open: open.length, overdue: open.filter((t) => String(t.due || "") < nowIso).length };
    })
    .sort((a, b) => b.open - a.open || b.overdue - a.overdue || a.id.localeCompare(b.id));
}

export type GraduationFigure = {
  graduated: number;
  total: number;
  pct: number | null;
  target: number | null;
  /** Met or missed against the target; null when there is no target or no figure. */
  met: boolean | null;
  /** Graduates still needed to reach the target; null without a target. */
  short: number | null;
};

/**
 * The graduation figure: graduated of total, and against the target when
 * there is one. With no target (GRADUATION_TARGET is null today) there is no
 * Met or Missed, and nothing is said about how far off it is.
 */
export function graduationFigure(graduated: number, total: number, target: number | null = GRADUATION_TARGET): GraduationFigure {
  const pct = total > 0 ? Math.round((1000 * graduated) / total) / 10 : null;
  if (target === null || pct === null) return { graduated, total, pct, target, met: null, short: null };
  const needed = Math.ceil((target / 100) * total);
  return { graduated, total, pct, target, met: pct >= target, short: Math.max(0, needed - graduated) };
}

/** Students by risk level (students.risk.status, lib/domain/levels risk). */
export function riskByLevel(students: readonly { risk?: { status?: unknown } | null }[]) {
  let act = 0;
  let watch = 0;
  for (const s of students) {
    const level = statusLevel(s.risk?.status, "risk");
    if (level === "act") act++;
    else if (level === "watch") watch++;
  }
  return { act, watch, atRisk: act + watch, total: students.length };
}

/**
 * Students by approved gigs on the portal: three or more (or graduated), two,
 * one, none. A student with no portal record counts as none.
 */
export function gigLadder(students: readonly { portal?: { graduated?: boolean; approved?: number } | null }[]) {
  const out = { three: 0, two: 0, one: 0, none: 0, total: students.length };
  for (const s of students) {
    const approved = Number(s.portal?.approved) || 0;
    if (s.portal?.graduated || approved >= 3) out.three++;
    else if (approved === 2) out.two++;
    else if (approved === 1) out.one++;
    else out.none++;
  }
  return out;
}

export type DecisionReason = "no-coach" | "unavailable" | "not-confirmed";

export type DecisionRow = { session: Record<string, any>; reason: DecisionReason; level: Level; coachId: string | null };

/** A coach id that is no coach: empty, or one of the placeholder "unassigned" accounts. */
export const isNoCoach = (id: unknown) => !id || String(id).startsWith("system-unassigned");

/**
 * Coach Operations' "sessions that need a decision" (31 December 2026): the
 * sessions starting in the next DECISION_DAYS_AHEAD days, not cancelled, with
 * no coach, a coach who said they cannot come, or a coach who has not
 * confirmed although confirming is open (48 hours before). Soonest first.
 * `coachOf` gives the session's coach as the console reads it (the session's
 * own, else the group's).
 */
export function sessionsNeedingDecision(
  sessions: readonly Record<string, any>[],
  coachOf: (s: Record<string, any>) => string | null | undefined,
  now: number,
  confirmWindowHours = 48,
): DecisionRow[] {
  const out: DecisionRow[] = [];
  for (const s of sessions) {
    if (s.status === "Cancelled") continue;
    const start = Date.parse(s.starts_at);
    if (!Number.isFinite(start) || start <= now || start - now > DECISION_DAYS_AHEAD * DAY) continue;
    const coach = coachOf(s) || null;
    if (isNoCoach(coach)) out.push({ session: s, reason: "no-coach", level: "act", coachId: null });
    else if (s.coach_unavailable) out.push({ session: s, reason: "unavailable", level: "act", coachId: coach });
    else if (!s.coach_confirmed_at && start - now <= confirmWindowHours * HOUR)
      out.push({ session: s, reason: "not-confirmed", level: start - now <= DAY ? "act" : "watch", coachId: coach });
  }
  return out.sort((a, b) => Date.parse(a.session.starts_at) - Date.parse(b.session.starts_at) || String(a.session.id).localeCompare(String(b.session.id)));
}

/** The first name of a person's name, for the greeting; none when the "name" is an email address (an account never named). */
export function firstName(name: unknown): string {
  const first = String(name || "").trim().split(/\s+/)[0] || "";
  return first.includes("@") ? "" : first;
}
