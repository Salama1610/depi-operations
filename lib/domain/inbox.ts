// "Needs attention": everything that waits on one person, worst first
// (25 December 2026).
//
// A member of staff had five places that could hold something they must act
// on, each with its own screen and its own wording of urgency: the tasks they
// own (Work), the cases they own (Cases), their notifications (the bell), the
// problems coordinators report on client accounts (Client accounts), and the
// sessions students rated badly (Sessions, Feedback). This puts them in one
// list, on the app's one warning scale (lib/domain/levels.ts).
//
// Pure on purpose: it reads only what the signed-in person was already sent
// (the workspace from lib/server.ts loadData, their own notifications from
// app/api/notifications, the open red flags from app/api/feedback?summary=1),
// so the server's scope rules stay the one authority on what they may see. It
// also keeps only what is theirs to act on, so a list that holds other
// people's rows (a supervisor receives their coordinators' tasks) still shows
// this person's own work and nobody else's.
import { heldRoles, ROLE, type AccessUser } from "./access.ts";
import { statusLevel, type Level } from "./levels.ts";

type Row = Record<string, any>;

export type InboxKind = "task" | "case" | "notification" | "account-problem" | "feedback-flag";

/** Where an item is handled: the page (module) and the record to open there. */
export type InboxPlace = {
  module: "work" | "cases" | "notifications" | "accounts" | "sessions";
  id: string;
  /** The student the record is about, so a page this person cannot open can fall back to the student's sheet. */
  student_id?: string;
};

export type InboxItem = {
  /** Unique in the list: the kind and the record's id. */
  key: string;
  kind: InboxKind;
  /** The record's id. */
  id: string;
  /** One line, as the record holds it (a task's or case's title, a notification's text, the problem written on an account, the session's title). */
  title: string;
  /** What it is about: a student, a group, a client account or a case. */
  about: { type: "student" | "group" | "account" | "case" | "session"; id: string; label: string } | null;
  /** When it is due, for tasks and cases that have a date. */
  due: string | null;
  overdue: boolean;
  /** The level the record's own value gives (priority, severity, state), raised one step when overdue. */
  level: Level;
  /** The value the level was read from, for the screen to show (Urgent, S2 High, Action Required, Does not work). */
  word: string;
  /** When it started waiting: created, reported, or the session's start. */
  since: string | null;
  place: InboxPlace;
};

export type InboxInput = {
  user: AccessUser & { id?: unknown };
  tasks?: Row[] | null;
  cases?: Row[] | null;
  students?: Row[] | null;
  accounts?: Row[] | null;
  /** This person's notifications, as app/api/notifications returns them. */
  notifications?: Row[] | null;
  /** The open red flags, as app/api/feedback?summary=1 returns them in `flags`. */
  flags?: Row[] | null;
  now?: number;
};

// A case is the owner's to move on until it is resolved: Resolved waits for
// someone else to verify it (the case_transition action refuses the owner),
// and Closed is done. The app's open-case lists use the same two words.
const closedCaseStates = ["Resolved", "Closed"];

// What a coordinator says when a client account cannot be used. Both notify
// the people who fix it (account_problem and account_state in
// app/api/operations/route.ts).
const accountProblemStates = ["Does not work", "Needs a new account"];

/**
 * Who is told about, and so resolves, a problem on a client account: Project
 * Operations, and the supervisors of the Service Team. The same people the
 * account_problem and account_state actions notify (users.roles LIKE
 * '%Project Operations%' OR a Team Supervisor whose team is the Service Team).
 */
export function resolvesAccountProblems(user: AccessUser): boolean {
  const roles = heldRoles(user);
  return roles.includes(ROLE.ProjectOperations) || (roles.includes(ROLE.TeamSupervisor) && user.team === "Service Team");
}

/**
 * Who handles a session's red flag: Coach Operations. The feedback route lets
 * an administrator record one too, as it lets them do everything, but it is
 * Coach Operations' work, and only they see the red card on their first screen.
 */
export function handlesFeedbackFlags(user: AccessUser): boolean {
  return heldRoles(user).includes(ROLE.CoachOperations);
}

/**
 * The open red flags in a reply from app/api/feedback?summary=1, or null when
 * the reply holds no list of them (the route failed or refused, and says so in
 * `error`, or sent something else). Null is "could not be read", never "none".
 */
export function flagsFromReply(reply: unknown): Row[] | null {
  if (!reply || typeof reply !== "object") return null;
  const x = reply as Row;
  return !x.error && Array.isArray(x.flags) ? x.flags : null;
}

const rank: Record<Level, number> = { act: 0, watch: 1, none: 2, ok: 3 };

/** One step up for something overdue: a quiet item becomes one to watch, one to watch becomes one to act on. */
export function raised(level: Level): Level {
  return level === "act" || level === "watch" ? "act" : "watch";
}

const worse = (a: Level, b: Level) => (rank[a] <= rank[b] ? a : b);
const text = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const time = (v: unknown) => {
  const n = Date.parse(text(v));
  return Number.isNaN(n) ? null : n;
};

/** The order of the list: level, then the earliest due date (none last), then the longest waiting. */
export function compareItems(a: InboxItem, b: InboxItem): number {
  const ad = time(a.due);
  const bd = time(b.due);
  const as = time(a.since);
  const bs = time(b.since);
  return (
    rank[a.level] - rank[b.level] ||
    (ad === null ? 1 : 0) - (bd === null ? 1 : 0) ||
    (ad ?? 0) - (bd ?? 0) ||
    (as === null ? 1 : 0) - (bs === null ? 1 : 0) ||
    (as ?? 0) - (bs ?? 0) ||
    a.key.localeCompare(b.key)
  );
}

/**
 * The records a notification announces, read from its `source`, the key each
 * writer gives it (lib/automation.ts, lib/service-followup.ts and
 * app/api/operations/route.ts):
 *   policy:<task or case source>          a task or case the policy plan opened
 *   due:<task id>:<due>                   a task gone overdue
 *   case-new:<case id>:<recipient>        a new case
 *   service-fix-notice:<task source>      a service link sent back, with its task
 *   account-assigned:<request id>:<person> a client account given, with its task
 *   account-problem: / account-state:     a problem on the account it names
 */
function announces(n: Row, recipient: string) {
  const source = text(n.source);
  const after = (prefix: string) => (source.startsWith(prefix) ? source.slice(prefix.length) : null);
  const untilColon = (s: string) => (s.includes(":") ? s.slice(0, s.indexOf(":")) : s);
  const withoutRecipient = (s: string) => (s.endsWith(":" + recipient) ? s.slice(0, -(recipient.length + 1)) : s);
  const out: { taskSource?: string; taskId?: string; caseSource?: string; caseId?: string; accountId?: string } = {};
  const policy = after("policy:");
  if (policy) {
    out.taskSource = policy;
    out.caseSource = policy;
  }
  const due = after("due:");
  if (due) out.taskId = untilColon(due);
  const caseNew = after("case-new:");
  if (caseNew) out.caseId = withoutRecipient(caseNew);
  const fix = after("service-fix-notice:");
  if (fix) out.taskSource = fix;
  const assigned = after("account-assigned:");
  if (assigned) out.taskSource = "account-assigned:" + withoutRecipient(assigned);
  if (n.entity_type === "case" && n.entity_id) out.caseId = out.caseId || text(n.entity_id);
  if (n.entity_type === "account" && (source.startsWith("account-problem:") || source.startsWith("account-state:"))) out.accountId = text(n.entity_id);
  return out;
}

/**
 * Everything waiting on this person, worst first. Only open items they are
 * the one to act on:
 * - tasks they own that are still Open;
 * - cases they own that are not yet Resolved or Closed;
 * - their notifications not yet read, except one that only announces a task,
 *   case or account problem already in the list (the item stays, the notice
 *   goes) or one whose record is already done;
 * - problems reported on client accounts, for the people who resolve them,
 *   until the account's state changes or it is retired; not the person's own
 *   report, as the notification skips the reporter too;
 * - the sessions' open red flags, for Coach Operations.
 */
export function inboxItems(input: InboxInput): InboxItem[] {
  const me = text(input.user?.id);
  if (!me) return [];
  const now = input.now ?? Date.now();
  const tasks = input.tasks || [];
  const cases = input.cases || [];
  const accounts = input.accounts || [];
  const names = new Map<string, string>((input.students || []).map((s) => [text(s.id), text(s.name)]));
  const student = (id: unknown) => (id ? { type: "student" as const, id: text(id), label: names.get(text(id)) || text(id) } : null);
  const isOverdue = (due: unknown) => {
    const at = time(due);
    return at !== null && at < now;
  };
  const items: InboxItem[] = [];

  const myTasks = tasks.filter((x) => text(x.owner) === me && x.status === "Open");
  for (const x of myTasks) {
    const overdue = isOverdue(x.due);
    const own = statusLevel(x.priority, "taskPriority");
    items.push({
      key: "task:" + x.id,
      kind: "task",
      id: text(x.id),
      title: text(x.title),
      about: student(x.student_id),
      due: x.due ? text(x.due) : null,
      overdue,
      level: overdue ? raised(own) : own,
      word: text(x.priority || "Normal"),
      since: x.created_at ? text(x.created_at) : null,
      place: { module: "work", id: text(x.id), ...(x.student_id ? { student_id: text(x.student_id) } : {}) },
    });
  }

  const myCases = cases.filter((c) => text(c.owner) === me && !closedCaseStates.includes(text(c.status)));
  for (const c of myCases) {
    const overdue = isOverdue(c.due);
    const own = worse(statusLevel(c.severity, "caseSeverity"), statusLevel(c.status, "caseStatus"));
    items.push({
      key: "case:" + c.id,
      kind: "case",
      id: text(c.id),
      title: text(c.title),
      about: c.student_id ? student(c.student_id) : c.group_id ? { type: "group", id: text(c.group_id), label: text(c.group_id) } : null,
      due: c.due ? text(c.due) : null,
      overdue,
      level: overdue ? raised(own) : own,
      word: text(c.severity),
      since: c.created_at ? text(c.created_at) : null,
      place: { module: "cases", id: text(c.id), ...(c.student_id ? { student_id: text(c.student_id) } : {}) },
    });
  }

  const problems = resolvesAccountProblems(input.user)
    ? accounts.filter(
        (a) => accountProblemStates.includes(text(a.coordinator_state)) && a.status !== "Retired" && text(a.coordinator_state_by) !== me,
      )
    : [];
  for (const a of problems) {
    items.push({
      key: "account-problem:" + a.id,
      kind: "account-problem",
      id: text(a.id),
      title: text(a.coordinator_note) || text(a.coordinator_state),
      about: { type: "account", id: text(a.id), label: text(a.label) || text(a.id) },
      due: null,
      overdue: false,
      level: statusLevel(a.coordinator_state, "accountState"),
      word: text(a.coordinator_state),
      since: a.coordinator_state_at ? text(a.coordinator_state_at) : null,
      place: { module: "accounts", id: text(a.id) },
    });
  }

  const flags = handlesFeedbackFlags(input.user) ? input.flags || [] : [];
  for (const f of flags) {
    if (!f.session_id) continue;
    items.push({
      key: "feedback-flag:" + f.session_id,
      kind: "feedback-flag",
      id: text(f.session_id),
      title: text(f.title) || text(f.session_id),
      about: f.group_id ? { type: "group", id: text(f.group_id), label: text(f.group_id) } : null,
      due: null,
      overdue: false,
      level: statusLevel("flag", "feedback"),
      word: f.score === null || f.score === undefined ? "" : text(f.score),
      since: f.starts_at ? text(f.starts_at) : null,
      place: { module: "sessions", id: text(f.session_id) },
    });
  }

  // A notification goes when what it announces is already in the list, or is
  // already done. One about a record this person was not sent stays.
  const listedTaskIds = new Set(myTasks.map((x) => text(x.id)));
  const listedTaskSources = new Set(myTasks.map((x) => text(x.source)).filter(Boolean));
  const listedCaseIds = new Set(myCases.map((c) => text(c.id)));
  const listedCaseSources = new Set(myCases.map((c) => text(c.source)).filter(Boolean));
  const listedAccounts = new Set(problems.map((a) => text(a.id)));
  const taskById = new Map(tasks.map((x) => [text(x.id), x]));
  const taskBySource = new Map(tasks.filter((x) => x.source).map((x) => [text(x.source), x]));
  const caseById = new Map(cases.map((c) => [text(c.id), c]));
  const caseBySource = new Map(cases.filter((c) => c.source).map((c) => [text(c.source), c]));
  const accountById = new Map(accounts.map((a) => [text(a.id), a]));
  const taskDone = (x: Row | undefined) => !!x && x.status !== "Open";
  const caseDone = (c: Row | undefined) => !!c && closedCaseStates.includes(text(c.status));
  const accountFine = (a: Row | undefined) => !!a && (!accountProblemStates.includes(text(a.coordinator_state)) || a.status === "Retired");
  const seen = new Set<string>();
  for (const n of input.notifications || []) {
    if (text(n.recipient) !== me || n.read_at || seen.has(text(n.id))) continue;
    seen.add(text(n.id));
    const ref = announces(n, me);
    const duplicate =
      (ref.taskId && listedTaskIds.has(ref.taskId)) ||
      (ref.taskSource && listedTaskSources.has(ref.taskSource)) ||
      (ref.caseId && listedCaseIds.has(ref.caseId)) ||
      (ref.caseSource && listedCaseSources.has(ref.caseSource)) ||
      (ref.accountId && listedAccounts.has(ref.accountId));
    // A policy source names a task or a case, whichever the plan opened.
    const bySource = ref.taskSource ? taskBySource.get(ref.taskSource) : undefined;
    const caseBySourceRow = !bySource && ref.caseSource ? caseBySource.get(ref.caseSource) : undefined;
    const done =
      (ref.taskId && taskDone(taskById.get(ref.taskId))) ||
      taskDone(bySource) ||
      caseDone(caseBySourceRow) ||
      (ref.caseId && caseDone(caseById.get(ref.caseId))) ||
      (ref.accountId && accountFine(accountById.get(ref.accountId)));
    if (duplicate || done) continue;
    const entity = text(n.entity_type);
    const about =
      entity === "student"
        ? student(n.entity_id)
        : entity === "account"
          ? { type: "account" as const, id: text(n.entity_id), label: text(accountById.get(text(n.entity_id))?.label) || text(n.entity_id) }
          : entity === "group" || entity === "case" || entity === "session"
            ? { type: entity as "group" | "case" | "session", id: text(n.entity_id), label: text(n.entity_id) }
            : null;
    items.push({
      key: "notification:" + n.id,
      kind: "notification",
      id: text(n.id),
      title: text(n.title),
      about: n.entity_id ? about : null,
      due: null,
      overdue: false,
      level: statusLevel(n.severity, "notificationSeverity"),
      word: text(n.severity),
      since: n.created_at ? text(n.created_at) : null,
      place: { module: "notifications", id: text(n.id), ...(entity === "student" && n.entity_id ? { student_id: text(n.entity_id) } : {}) },
    });
  }

  return items.sort(compareItems);
}

/** How many items sit at each level, for the panel's heading. */
export function levelCounts(items: readonly InboxItem[]): Record<Level, number> {
  const out: Record<Level, number> = { act: 0, watch: 0, none: 0, ok: 0 };
  for (const item of items) out[item.level] += 1;
  return out;
}
