/**
 * The small decisions behind the "My day" and "People" screens (25 December 2026,
 * UI wave, slice D): which actions belong to a person, how the work queue is
 * counted for them, the order of the group cards, what one figure on the
 * Sessions page opens, and which button of a session row goes in front.
 *
 * Nothing here reads or changes a record. Each function takes the lists the
 * page already holds and answers a question about how to show them, so the
 * answers can be tested without drawing a screen.
 */

type Row = Record<string, any>;

// ---- My work ----------------------------------------------------------------

/** "Everyone" is the page as it was; "My actions" (scope "mine") keeps the actions the signed-in person owns. */
export type WorkScope = "mine" | "everyone";

/** The actions whose owner is this person. Nobody signed in owns nothing. */
export function mineTasks<T extends Row>(tasks: readonly T[], userId: unknown): T[] {
  const me = String(userId ?? "");
  return me ? tasks.filter((task) => String(task.owner ?? "") === me) : [];
}

export type QueueCounts = { all: number; overdue: number; dueToday: number; noContact: number };

/**
 * The counts on the four queue tabs. "Everyone" is the figures the page always
 * showed (the caller passes them: the "No Contact" one counts students, not
 * actions). For "My actions" the counts are worked out from the person's own open
 * actions the same way the page works them out for everyone: late is a due time
 * before now, due today is the same UTC day, and "No Contact" is how many
 * students whose weekly contact is due have an action of this person's.
 */
export function workCounts(input: {
  scope: WorkScope;
  everyone: QueueCounts;
  open: readonly Row[];
  userId: unknown;
  nowIso: string;
  noContactIds: ReadonlySet<string>;
}): QueueCounts {
  if (input.scope === "everyone") return input.everyone;
  const own = mineTasks(input.open, input.userId);
  const day = input.nowIso.slice(0, 10);
  const students = new Set<string>();
  for (const task of own) if (task.student_id && input.noContactIds.has(String(task.student_id))) students.add(String(task.student_id));
  return {
    all: own.length,
    overdue: own.filter((task) => String(task.due) < input.nowIso).length,
    dueToday: own.filter((task) => String(task.due).slice(0, 10) === day).length,
    noContact: students.size,
  };
}

/**
 * Whether a row says "Overdue": the action is still open and its due time has passed.
 * A done or cancelled action keeps its date but is not late any more. (The same rule
 * as the page's Overdue count: open and due before now.)
 */
export function taskIsLate(task: Row, nowIso: string): boolean {
  return task.status === "Open" && String(task.due) < nowIso;
}

/** The priorities that get a word on a row. Normal is the everyday case and stays silent. */
export function priorityWord(priority: unknown): "High" | "Urgent" | null {
  // The bulk-task form once stored "Critical"; it reads as Urgent (lib/domain/levels.ts).
  if (priority === "Urgent" || priority === "Critical") return "Urgent";
  return priority === "High" ? "High" : null;
}

// ---- Students ---------------------------------------------------------------

/**
 * The Students filter, in the order it always had. The values are what the page
 * (and a saved view) matches on and have not changed; only the words people read
 * did. "Active" meant no risk flags, not a lifecycle; "At risk in my groups"
 * never looked at the person's groups; and the last "No Contact" is the same
 * list as "No contact this week" (both are the students whose weekly contact is
 * due). Removing it is the owner's decision, so it stays, and says so.
 */
export const studentFilterOptions: readonly { value: string; label: string }[] = [
  { value: "All", label: "All" },
  { value: "At risk in my groups", label: "At risk or critical" },
  { value: "No contact this week", label: "Not contacted this week" },
  { value: "Active", label: "No risk flags" },
  { value: "At Risk", label: "At Risk" },
  { value: "Critical", label: "Critical" },
  { value: "No Contact", label: "Contact due (same students as above)" },
  { value: "Graduated", label: "Graduated" },
];

/** The numbers of a student's service links shown on the row. */
export type ServicesSummary = { sent: number; approved: number; toCorrect: number };

/** From the student's line in the service-submission list; no line reads as nothing sent. */
export function servicesSummary(line: Row | null | undefined): ServicesSummary {
  const n = (value: unknown) => Math.max(0, Number(value) || 0);
  return { sent: n(line?.links_submitted), approved: n(line?.links_locked), toCorrect: n(line?.links_need_correction) };
}

/**
 * How the Students list splits. The list can hold students of other groups that
 * the person reaches through a client account or a coach role. The panel heading
 * counts only the person's own students and the pager counts everything listed,
 * and both stay as they were: this only works out the split the note under the
 * filters gives (listed, the person's own, and the others), shown when there are
 * others.
 */
export function listedTotals(listed: number, own: number): { listed: number; own: number; others: number } {
  const mine = Math.min(Math.max(0, own), listed);
  return { listed, own: mine, others: listed - mine };
}

// ---- Groups -----------------------------------------------------------------

export type GroupSort = "listed" | "id" | "critical" | "students";

/** The sorts offered on the group cards. "As listed" is the order the page always used. */
export const groupSorts: readonly { value: GroupSort; label: string }[] = [
  { value: "listed", label: "As listed" },
  { value: "id", label: "Group number" },
  { value: "critical", label: "Most critical students" },
  { value: "students", label: "Most students" },
];

/** A copy of the groups in the chosen order; ties keep the listed order. */
export function sortGroups<T extends Row>(
  groups: readonly T[],
  sort: GroupSort,
  measure: (group: T) => { critical: number; students: number },
): T[] {
  const listed = [...groups];
  if (sort === "listed") return listed;
  const keyed = listed.map((group, at) => ({ group, at, ...measure(group) }));
  const byId = (a: { group: T }, b: { group: T }) => String(a.group.id).localeCompare(String(b.group.id), "en", { numeric: true });
  keyed.sort((a, b) => {
    const order =
      sort === "id"
        ? byId(a, b)
        : sort === "critical"
          ? b.critical - a.critical || b.students - a.students
          : b.students - a.students || b.critical - a.critical;
    return order || a.at - b.at;
  });
  return keyed.map((k) => k.group);
}

// ---- Sessions ---------------------------------------------------------------

export type SessionFigure = "today" | "unconfirmed" | "attendance" | "cancelled";

/** What the Sessions schedule is showing: the status filter, the week (0 is this one) and the day filter. */
export type ScheduleView = { filter: string; week: number; day: string };

/** A figure's status filter, for the two that are one. */
const figureStatus: Partial<Record<SessionFigure, string>> = { unconfirmed: "Scheduled", cancelled: "Cancelled" };

/** Whether the schedule is already showing what a figure counts. */
export function figureIsOn(figure: SessionFigure, view: ScheduleView, todayName: string): boolean {
  if (figure === "today") return view.week === 0 && view.day === todayName;
  const status = figureStatus[figure];
  return status ? view.filter === status : false;
}

/**
 * What pressing a figure does. The ones with a filter of their own set it (and
 * pressing again clears it). "Sessions today" sets the week and the day and leaves
 * the status filter alone. "Missing attendance" opens the Attendance tab, which
 * lists every held register (not only the incomplete ones), so the figure is a
 * way in, not a filter.
 */
export function figureTarget(figure: SessionFigure, view: ScheduleView, todayName: string): { view: ScheduleView } | { tab: "attendance" } {
  if (figure === "attendance") return { tab: "attendance" };
  const on = figureIsOn(figure, view, todayName);
  if (figure === "today") return { view: { ...view, week: 0, day: on ? "All" : todayName } };
  return { view: { ...view, filter: on ? "All" : figureStatus[figure]! } };
}

/** The steps a person can take on a session row, most urgent first. */
export const primarySteps = ["confirm", "attendance", "feedback"] as const;

/** The one step that goes in front: the first of confirm, take attendance, write feedback that the person can take. */
export function primaryStep(available: readonly string[]): string | null {
  return primarySteps.find((step) => available.includes(step)) ?? null;
}
