/**
 * One warning scale for the whole app (25 December 2026).
 *
 * Every status the app shows has one of four levels:
 *
 *   ok      good, nothing to do            green
 *   watch   keep an eye on it              amber
 *   act     someone has to do something    red
 *   none    no warning either way          grey
 *
 * Before this, each screen picked a colour by looking for English words inside
 * the value, so "Non-Graduate Closed" was green because it contains "Graduat",
 * and "Urgent" had no colour at all. The tables below name every value
 * instead. A value that is not listed is "none": a new status stays grey until
 * someone decides what it means and adds it here.
 *
 * The values are the ones the code writes and reads (the API's allowed lists,
 * the rules in lib/domain and the screens), grouped by what they describe.
 */

export type Level = "ok" | "watch" | "act" | "none";

export const statusLevels = {
  // students.lifecycle. "Active" is the ordinary state, so it stays grey and
  // the coloured ones stand out. A student closed without graduating is not a
  // success, and not something to act on either.
  lifecycle: {
    Active: "none",
    Paused: "none",
    Transferred: "none",
    Withdrawn: "none",
    Removed: "none",
    Revoked: "act",
    "Graduate Closed": "ok",
    "Non-Graduate Closed": "none",
  },
  // students.engagement: set by the supervisor.
  engagement: {
    Active: "none",
    "At Risk": "watch",
    Critical: "act",
    Unresponsive: "act",
  },
  // The risk status worked out from attendance, contact and progress (risk() in rules.ts).
  risk: {
    Active: "none",
    "At Risk": "watch",
    Critical: "act",
  },
  // A group against the milestone expected for its week (lib/server.ts).
  trajectory: {
    Ahead: "ok",
    "On Track": "ok",
    Delayed: "watch",
    Critical: "act",
  },
  // S1 and S2 are the cases that notify as urgent. S3 is the everyday case
  // (every unconfirmed session opens one), so it carries no colour.
  caseSeverity: {
    "S1 Critical": "act",
    "S2 High": "act",
    "S3 Standard": "none",
    "S4 Low": "none",
  },
  caseStatus: {
    Open: "none",
    Triaged: "none",
    Assigned: "none",
    "In Progress": "none",
    Waiting: "watch",
    Resolved: "none",
    Verified: "none",
    Closed: "none",
  },
  // "Critical" was offered by the bulk-task form until 25 December 2026; rows
  // stored with it read as Urgent.
  taskPriority: {
    Normal: "none",
    High: "watch",
    Urgent: "act",
    Critical: "act",
  },
  taskStatus: {
    Open: "none",
    Done: "none",
  },
  notificationSeverity: {
    Information: "none",
    "Action Required": "watch",
    Urgent: "act",
  },
  // The severity a member of staff gives a problem they report (app/support).
  supportSeverity: {
    Minor: "none",
    Major: "watch",
    Blocking: "act",
  },
  // Proof of a paid service on its way through review (the older evidence flow).
  evidenceStatus: {
    Draft: "none",
    Submitted: "watch",
    "Coach Review": "watch",
    "Coordinator L1": "watch",
    "Quality Review": "watch",
    "L3 Review": "watch",
    Accepted: "ok",
    Rejected: "act",
    "Closed L3": "none",
  },
  // service_links.qc_status, the decision that sets it, and the words people
  // read for them (Approved, Rejected, Waiting for review).
  serviceLinkReview: {
    Pending: "watch",
    Locked: "ok",
    Lock: "ok",
    "Needs Correction": "act",
    Approved: "ok",
    Rejected: "act",
    "Waiting for review": "watch",
  },
  // service_links.auto_status. A link that failed the automatic check cannot
  // be approved, so it is something to act on.
  serviceLinkCheck: {
    "Needs Review": "watch",
    Failed: "act",
  },
  // Where a student's set of service links stands: service_submissions.status
  // and the follow-up column of the submissions list.
  serviceSubmission: {
    Complete: "ok",
    "In Progress": "none",
    "Pending QC": "watch",
    "Awaiting QC": "watch",
    "Needs Correction": "act",
    "Rejected, waiting on the student": "act",
    "Not submitted": "watch",
    Incomplete: "watch",
  },
  // accounts.status. "Locked" here is an account that is never given out
  // again, which is not the service link's "Locked" (approved).
  accountStatus: {
    Available: "ok",
    Assigned: "none",
    Cooldown: "watch",
    Blocked: "act",
    "Access Issue": "act",
    "Funding Block": "watch",
    "Under Review": "watch",
    Retired: "none",
    Locked: "none",
    // Not written by any screen today; kept so an older row keeps its amber.
    Reserved: "watch",
  },
  // What the coordinator says about an account they hold (accounts.coordinator_state).
  accountState: {
    "In use": "none",
    "Not used yet": "none",
    "Needs a new account": "act",
    "Does not work": "act",
  },
  accountRequest: {
    Submitted: "watch",
    Assigned: "none",
    Rejected: "act",
    Cancelled: "none",
  },
  // account_orders.status, as the service-status list already colours it:
  // Done still needs its POH, and a cancelled order is one to look into.
  orderStatus: {
    Buy: "none",
    "In Progress": "none",
    Done: "watch",
    "Proof Uploaded": "ok",
    Cancelled: "act",
  },
  // One absence is to watch; the registers turn red at two (app/operations.tsx).
  attendance: {
    Present: "ok",
    Absent: "watch",
  },
  sessionStatus: {
    Scheduled: "none",
    Confirmed: "none",
    Completed: "ok",
    Cancelled: "none",
  },
  // The older record of a paid service, step by step (gigFlow in rules.ts).
  gigStatus: {
    "Account Assigned": "none",
    "Gig Opened": "none",
    "Work Submitted": "watch",
    Delivered: "none",
    Paid: "none",
    Cancelled: "none",
    Failed: "act",
  },
  coaching: {
    "Not Started": "none",
    "In Progress": "none",
    "Coaching Complete": "ok",
  },
  graduation: {
    Graduated: "ok",
    "$300 Graduate": "ok",
  },
  policyStatus: {
    Draft: "none",
    Reviewed: "watch",
    Approved: "ok",
    Effective: "ok",
    Superseded: "none",
  },
  // A session's feedback score (lib/domain/feedback.ts), on the same scale.
  feedback: {
    good: "ok",
    watch: "watch",
    flag: "act",
  },
  // The Program screens (app/program-flow.tsx). They used a rule of their own,
  // looking for English words inside the value, and now read this table like
  // every other screen (25 December 2026). Each word has the level the
  // Operations screens give the same idea: Approved is green wherever it
  // appears, Declined reads like Rejected, a verified record is grey like a
  // verified case, and Active, the ordinary state, is grey.
  applicationStatus: {
    Submitted: "watch",
    Screening: "none",
    Waitlisted: "watch",
    Eligible: "ok",
    Ineligible: "act",
    Admitted: "ok",
  },
  // groups.status
  groupStatus: {
    Active: "none",
    Closed: "none",
    Archived: "none",
  },
  certificateStatus: {
    Issued: "ok",
  },
  // post_program_outcomes.status. Reported is not yet backed by proof.
  outcomeStatus: {
    Reported: "watch",
    Verified: "none",
    "Follow-up due": "none",
    Closed: "none",
  },
  // The Ministry's decision on a withdrawal (withdrawal_decisions.decision).
  withdrawalDecision: {
    Approved: "ok",
    Declined: "act",
  },
  // The launch-readiness checks of the Program screens.
  readiness: {
    Pass: "ok",
    Warn: "watch",
    Block: "act",
  },
  // report_definitions.status, and the word shown for an active format that
  // nobody approved.
  reportFormat: {
    Draft: "none",
    Active: "none",
    Superseded: "none",
    "Approval missing": "act",
  },
  // A word the old colour rule knew that no screen passes as a status today.
  // It keeps its red in case a stored row or a later screen carries it.
  legacy: {
    Overdue: "act",
  },
} as const satisfies Record<string, Record<string, Level>>;

export type StatusKind = keyof typeof statusLevels;

/**
 * The priorities a task can be given, on every form that creates one. The
 * bulk-task form offered Normal, High and Critical while the task form offered
 * Normal, High and Urgent; both now offer these three.
 */
export const taskPriorities: readonly string[] = ["Normal", "High", "Urgent"];

/**
 * The priority to store on a task, from what a form or a spreadsheet row sent.
 * One rule for the bulk-task action, the single-task action and the tasks
 * import, which calls the single-task action (25 December 2026):
 *
 *   nothing sent     Normal, as every form did before
 *   Critical         Urgent, the word the older bulk-task form used
 *   Normal, High, Urgent   as sent
 *   anything else    null: the caller refuses the request
 *
 * Before this the single-task action stored whatever text it was given, so a
 * sheet row with "urgent" or "P1" put a priority on the task that no screen
 * could colour or sort.
 */
export function taskPriority(value: unknown): string | null {
  if (!value) return "Normal";
  if (value === "Critical") return "Urgent";
  return typeof value === "string" && taskPriorities.includes(value) ? value : null;
}

/**
 * Words that mean different things in different places. A caller that knows
 * what it is showing passes the kind; a caller that does not gets the level
 * written here, which is always the quieter one.
 *
 *   Locked     an approved service link (ok), or an account never given out again (none)
 *   Cancelled  an order to look into (act), or a session, request or older service that was called off (none)
 *   Done       an order still waiting for its POH (watch), or a finished task (none)
 */
export const sharedWords: Record<string, Level> = {
  Locked: "none",
  Cancelled: "none",
  Done: "none",
};

const anyKind = new Map<string, Level>();
for (const table of Object.values(statusLevels) as Record<string, Level>[])
  for (const [value, level] of Object.entries(table)) if (!anyKind.has(value)) anyKind.set(value, level);
for (const [value, level] of Object.entries(sharedWords)) anyKind.set(value, level);

/**
 * The level of a status value. Pass the kind when the screen knows it (a case
 * severity, an order status); without it the value is looked up across every
 * kind. Anything unknown, empty or not text is "none".
 */
export function statusLevel(value: unknown, kind?: StatusKind): Level {
  if (typeof value !== "string") return "none";
  if (kind) return (statusLevels[kind] as Record<string, Level>)[value] ?? "none";
  return anyKind.get(value) ?? "none";
}

/**
 * One pair of cut-offs for every percentage in the app: 80% and up is good,
 * 60% to 79% is to watch, below 60% is a problem. A figure that needs its own
 * cut-offs passes them and says why where it does.
 */
export const percentCutoffs = { ok: 80, watch: 60 } as const;

/** The level of a percentage; no figure (nothing to divide by) is "none". */
export function percentLevel(
  pct: number | null | undefined,
  cutoffs: { ok: number; watch: number } = percentCutoffs,
): Level {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return "none";
  return pct >= cutoffs.ok ? "ok" : pct >= cutoffs.watch ? "watch" : "act";
}

/** The class of a status pill (`badge green`, `kpi-amber`) for a level. */
export const badgeColour: Record<Level, "green" | "amber" | "red" | "neutral"> = {
  ok: "green",
  watch: "amber",
  act: "red",
  none: "neutral",
};

/** The tone of a cue (`cue is-ok`) for a level. */
export const cueTone: Record<Level, "ok" | "warn" | "bad" | "info"> = {
  ok: "ok",
  watch: "warn",
  act: "bad",
  none: "info",
};

/** The tone of a dashboard figure (`dash-kpi is-good`); none has no tone. */
export const kpiTone: Record<Level, "good" | "warn" | "bad" | undefined> = {
  ok: "good",
  watch: "warn",
  act: "bad",
  none: undefined,
};

/**
 * The levels of the buy-next panel at the top of Client accounts
 * (lib/domain/buy-next.ts, 25 December 2026). These are not statuses stored
 * on a record, so they sit apart from the table above and the pill does not
 * read them.
 */
export const buyNextLevels = {
  // Someone has to place the order, or give the student a place first.
  buy: "act",
  "needs-place": "act",
  // An order or a portal decision is on its way: nothing to do yet.
  waiting: "none",
  // A place is there, but something has to be settled before an order is
  // right: no approved service on it, marked in use with no order recorded,
  // or the account needs a top-up (25 December 2026, after review).
  check: "watch",
  // An open order nobody has moved for days.
  stuck: "act",
  // No credit left, so the next order cannot be paid; or less than one usual order.
  "no-credit": "act",
  "low-credit": "watch",
} as const satisfies Record<string, Level>;
