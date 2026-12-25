// Weekly contact, told apart (25 December 2026).
//
// The weekly contact figure counted a student as contacted as soon as any
// contact was logged for them in the programme week. One group message (the
// group_contact action in app/api/operations) logs a contact for every active
// student of the group, so the figure could read 100% before a single student
// had answered.
//
// What a contact row keeps (supabase/migrations/202609180001_core_schema.sql,
// table contacts): the channel, the outcome, when it happened, the next action
// with its owner and due date, a comment (notes) and who logged it (recorder).
// There is no column for "valid" and none for "group message", yet the two can
// be told apart from what is stored:
//   - the outcome. One to one, the coordinator picks Responded, No Response,
//     Follow-Up Required, Problem Identified or Escalated (validateContact in
//     rules.ts, also used by the spreadsheet import); risk() counts No Response
//     as a failed attempt.
//   - a group message's comment always ends with " (group message)": the
//     action has added it to every row it writes since group messages began
//     (5 October 2026). Its outcome is one word picked once for the whole group
//     (the form starts on Responded), so it cannot say which student answered.
//
// Messaged: at least one contact logged for the student in the week, of any
// kind and with any outcome, one to one or a group message. This is what the
// weekly figure has always counted.
// Reached: at least one one-to-one contact in the week whose outcome says the
// student answered: Responded, Follow-Up Required, Problem Identified or
// Escalated. A group message never counts as reaching a student.
//
// This changes what is shown only. Nothing here is stored, and the weekly
// contact task still follows contact_due (lib/server.ts), which is unchanged.
//
// Pure on purpose, so the server, the screens and the tests all load it.
import { addDays, programmeWeekEnd } from "./programme-week.ts";
import { percentLevel, type Level } from "./levels.ts";

/** The words app/api/operations (group_contact) adds to the comment of every contact a group message writes. */
export const groupMessageNote = " (group message)";

/** One-to-one outcomes that mean the student answered: every outcome validateContact accepts except No Response. */
export const answeredOutcomes: readonly string[] = ["Responded", "Follow-Up Required", "Problem Identified", "Escalated"];

/**
 * A column for a contacts query: 1 when the row was written by a group
 * message, 0 otherwise. The screens that count contacts get this instead of
 * the comment itself. SQLite text; the PostgreSQL adapter turns LIKE into ILIKE.
 */
export const groupMessageColumn = (alias: string) => `CASE WHEN ${alias}.notes LIKE '%${groupMessageNote}' THEN 1 ELSE 0 END group_message`;

export type ContactRow = {
  student_id?: unknown;
  occurred_at?: unknown;
  outcome?: unknown;
  /** The comment, when the whole row was read. */
  notes?: unknown;
  /** groupMessageColumn's 1 or 0, when only the few fields were read. */
  group_message?: unknown;
};

/** Whether a contact row was written by one message to a whole group. */
export function isGroupMessage(contact: ContactRow): boolean {
  if (contact.group_message !== undefined && contact.group_message !== null) return Number(contact.group_message) === 1;
  return typeof contact.notes === "string" && contact.notes.endsWith(groupMessageNote);
}

/** Whether a contact says the student was actually reached: one to one, and they answered. */
export function reachesStudent(contact: ContactRow): boolean {
  return !isGroupMessage(contact) && answeredOutcomes.includes(String(contact.outcome ?? ""));
}

export type WeekContact = "reached" | "messaged";

/** The instant a programme week opens: its Friday at midnight, Cairo time. `weekStart` is that Friday, YYYY-MM-DD. */
export function weekOpensAt(weekStart: string): number {
  const thursday = new Date(Date.parse(weekStart + "T12:00:00Z") - 86400000).toISOString();
  return Date.parse(programmeWeekEnd(thursday)) + 1000;
}

/** A programme week as two instants: `opens` is its Friday at midnight in Cairo, `closes` the next Friday's (not part of the week). */
export type WeekBounds = { opens: number; closes: number };

/** The programme week that starts on `weekStart` (that Friday, YYYY-MM-DD), Friday to Thursday in Cairo. */
export function weekBounds(weekStart: string): WeekBounds {
  return { opens: weekOpensAt(weekStart), closes: weekOpensAt(addDays(weekStart, 7)) };
}

/**
 * One student's contact in the programme week `week`: "reached", "messaged",
 * or nothing. Only contacts dated inside the week count, Friday to Thursday in
 * Cairo, as Weekly progress counts them: one dated before it or after it is
 * left out. A one-to-one contact cannot be dated in the future
 * (validateContact), but a group message can.
 */
export function weekContactOf(rows: readonly ContactRow[], week: WeekBounds): WeekContact | undefined {
  let found: WeekContact | undefined;
  for (const row of rows) {
    const at = Date.parse(String(row.occurred_at ?? ""));
    if (!(at >= week.opens && at < week.closes)) continue;
    if (reachesStudent(row)) return "reached";
    found = "messaged";
  }
  return found;
}

export type ContactShares = {
  /** Active students counted. */
  students: number;
  messaged: number;
  reached: number;
  /** Students the weekly contact task no longer asks about (contact_due false): the number the screens showed until 25 December 2026. */
  notDue: number;
  messagedPct: number | null;
  reachedPct: number | null;
  notDuePct: number | null;
  /** The colour of Reached, on the app's one pair of cut-offs. */
  reachedLevel: Level;
};

/**
 * This week's contact across a set of students, from the fields the
 * workspace sends with each one: `week_contact` (lib/server.ts) and
 * `contact_due`. Only active students are counted.
 */
export function contactShares(students: readonly { lifecycle?: unknown; contact_due?: unknown; week_contact?: unknown }[]): ContactShares {
  let total = 0;
  let messaged = 0;
  let reached = 0;
  let notDue = 0;
  for (const s of students) {
    if (s.lifecycle !== "Active") continue;
    total += 1;
    if (s.week_contact === "reached" || s.week_contact === "messaged") messaged += 1;
    if (s.week_contact === "reached") reached += 1;
    if (!s.contact_due) notDue += 1;
  }
  const pct = (n: number) => (total ? Math.round((100 * n) / total) : null);
  return {
    students: total,
    messaged,
    reached,
    notDue,
    messagedPct: pct(messaged),
    reachedPct: pct(reached),
    notDuePct: pct(notDue),
    reachedLevel: percentLevel(pct(reached)),
  };
}
