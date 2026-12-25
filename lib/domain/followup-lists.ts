/**
 * The order and filters of the Follow-up lists (25 December 2026, UI wave,
 * slice "ui-followup"): the Cases register, the Weekly progress tables and the
 * Round payments table. Nothing here changes a figure: it only decides which
 * rows are shown first and which a filter keeps, so it can be tested without a
 * screen.
 */

type Row = Record<string, any>;

// ---- Cases ------------------------------------------------------------------

/** S1 first: the two urgent severities notify, S3 is the everyday case. */
export const caseSeverities = ["S1 Critical", "S2 High", "S3 Standard", "S4 Low"] as const;

/**
 * The Dashboard's rule (app/dashboard.tsx, and Home): a case is unresolved
 * until it is Resolved or Closed. The Cases tab uses it only for its Overdue
 * and Urgent counts and the Overdue badge, so those match the Dashboard.
 */
export const dashboardClosedStatuses: readonly string[] = ["Resolved", "Closed"];
export const caseIsUnresolved = (c: Row) => !dashboardClosedStatuses.includes(String(c.status));

export type CaseStatusFilter = "open" | "waiting" | "closed" | "all";
export type CaseFilters = { status: CaseStatusFilter; severity: string; owner: string };

/** The Cases tab opens on the open cases, every severity, everyone's. */
export const caseFilterDefaults: CaseFilters = { status: "open", severity: "all", owner: "everyone" };

/**
 * On the Cases tab, where people act on cases, a case is open until it is
 * Closed: a Resolved case still needs someone to verify it and a Verified one
 * still needs closing (the stages in app/api/operations/route.ts). So Open and
 * Closed add up to All.
 */
export const caseIsOpen = (c: Row) => String(c.status) !== "Closed";

/** Past its due time and not yet resolved, the Dashboard's rule for a late case. */
export const caseIsOverdue = (c: Row, now: number) => caseIsUnresolved(c) && Date.parse(c.due) < now;

/** S1 or S2 anywhere in the severity, the test Home and the Dashboard use (imported cases carry odd values). */
export const caseIsUrgent = (c: Row) => /S1|S2/.test(String(c.severity ?? ""));

export function caseInStatus(c: Row, status: CaseStatusFilter) {
  if (status === "all") return true;
  if (status === "closed") return !caseIsOpen(c);
  if (status === "waiting") return c.status === "Waiting";
  return caseIsOpen(c);
}

/** 0 for S1 up to 3 for S4, read from the value as Home reads it; anything else sorts last and is still shown. */
export const caseSeverityRank = (value: unknown) => {
  const m = /S([1-4])/.exec(String(value ?? ""));
  return m ? Number(m[1]) - 1 : caseSeverities.length;
};
const dueTime = (value: unknown) => {
  const at = Date.parse(String(value ?? ""));
  return Number.isNaN(at) ? Infinity : at;
};

/** Most severe first, then the earliest due; a case with no due date goes last of its severity. */
export function sortCases<T extends Row>(rows: readonly T[]): T[] {
  return [...rows].sort(
    (a, b) =>
      caseSeverityRank(a.severity) - caseSeverityRank(b.severity) ||
      dueTime(a.due) - dueTime(b.due) ||
      String(a.id ?? "").localeCompare(String(b.id ?? "")),
  );
}

/**
 * The cases a filter keeps, in the register's order. `describe` adds the words
 * a row does not hold itself (the student's name, the owner's name, the group)
 * so a search by a student's name finds their cases.
 */
export function filterCases<T extends Row>(
  rows: readonly T[],
  f: CaseFilters,
  { userId, query = "", describe = () => "" }: { userId: string; query?: string; describe?: (r: T) => string },
): T[] {
  const q = query.trim().toLowerCase();
  return sortCases(
    rows.filter(
      (c) =>
        caseInStatus(c, f.status) &&
        (f.severity === "all" || caseSeverityRank(c.severity) === caseSeverities.indexOf(f.severity as (typeof caseSeverities)[number])) &&
        (f.owner === "everyone" || c.owner === (f.owner === "mine" ? userId : f.owner)) &&
        (!q || (JSON.stringify(c) + " " + describe(c)).toLowerCase().includes(q)),
    ),
  );
}

/**
 * The counts above the register. Open + Closed = All; Overdue and Urgent are
 * counted the Dashboard's way, over the cases not yet resolved.
 */
export function caseCounts(rows: readonly Row[], now: number) {
  const open = rows.filter(caseIsOpen);
  const unresolved = rows.filter(caseIsUnresolved);
  return {
    all: rows.length,
    open: open.length,
    waiting: rows.filter((c) => c.status === "Waiting").length,
    closed: rows.length - open.length,
    overdue: unresolved.filter((c) => caseIsOverdue(c, now)).length,
    urgent: unresolved.filter(caseIsUrgent).length,
  };
}

/** How many of the filters differ from the defaults, for "Clear filters". */
export const caseFiltersNarrowing = (f: CaseFilters) =>
  (Object.keys(caseFilterDefaults) as (keyof CaseFilters)[]).filter((k) => f[k] !== caseFilterDefaults[k]).length;

// ---- Weekly progress --------------------------------------------------------

/**
 * Worst first: the lowest share of students reached this week at the top,
 * then the lowest share messaged, then by name. A row with no students has no
 * share at all and goes to the end.
 */
export function worstReachedFirst<T extends { name: string; students: number; reached: number; contacted?: number }>(rows: readonly T[]): T[] {
  const share = (n: number, d: number) => (d > 0 ? n / d : Infinity);
  return [...rows].sort(
    (a, b) =>
      share(a.reached, a.students) - share(b.reached, b.students) ||
      share(a.contacted ?? 0, a.students) - share(b.contacted ?? 0, b.students) ||
      String(a.name).localeCompare(String(b.name)),
  );
}

/**
 * The coaches' table: the lowest attendance first (present ÷ marked), then by
 * name. A coach with nothing marked this week has no figure and goes last.
 */
export function worstAttendanceFirst<T extends { name: string; present: number; marked: number }>(rows: readonly T[]): T[] {
  const share = (r: T) => (r.marked > 0 ? r.present / r.marked : Infinity);
  return [...rows].sort((a, b) => share(a) - share(b) || String(a.name).localeCompare(String(b.name)));
}

// ---- Round payments ---------------------------------------------------------

export type PayeeSort = "total" | "name";

/** Highest total first (the server's own order), or by name. */
// Rows arrive untyped from the server, so the constraint stays loose and the rows keep their own type.
export function sortPayees<T extends Record<string, any>>(rows: readonly T[], by: PayeeSort): T[] {
  return [...rows].sort((a, b) =>
    by === "name"
      ? String(a.name).localeCompare(String(b.name))
      : Number(b.total) - Number(a.total) || String(a.name).localeCompare(String(b.name)),
  );
}

/**
 * What the system works out minus the report's estimate, both already on the
 * page. No estimate, no difference.
 */
export function estimateDifference(value: number, estimate: unknown): number | null {
  if (typeof estimate !== "number" || !Number.isFinite(estimate)) return null;
  return Math.round(Number(value) || 0) - Math.round(estimate);
}

/** A signed amount in Egyptian pounds, with its sign always shown: "+1,250", "−300", "0". */
export function signedAmount(n: number | null): string {
  if (n === null) return "—";
  const body = Math.abs(Math.round(n)).toLocaleString("en-US");
  return n > 0 ? "+" + body : n < 0 ? "−" + body : "0";
}

// ---- Loading ------------------------------------------------------------------

/**
 * What to tell the reader when a load fails: the server's own sentence when it
 * sent one, a plain sentence when the answer did not arrive or could not be
 * read (the browser's parse and network messages mean nothing to them).
 */
export function failureText(e: unknown): string {
  if (e instanceof Error && !(e instanceof SyntaxError) && !(e instanceof TypeError) && e.message.trim()) return e.message;
  return "The answer from the server did not arrive or could not be read. Check the connection and try again.";
}

/**
 * The Reports page while it loads: a failed first load is shown at the top; a
 * failed reload is shown beside the dates, and the counts that use the dates
 * say they are from the dates loaded before whenever the dates on screen differ.
 */
export function reportsLoadView({
  hasData,
  error,
  shown,
  from,
  to,
}: {
  hasData: boolean;
  error: string;
  shown: { from: string; to: string };
  from: string;
  to: string;
}) {
  const failed = Boolean(error);
  return {
    alertAtTop: failed && !hasData,
    alertBesideDates: failed && hasData,
    previousDates: hasData && (shown.from !== from || shown.to !== to),
  };
}
