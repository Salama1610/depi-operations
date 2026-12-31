// The system numbers behind the evaluation (31 December 2026): what the
// system itself can say about each person, worked out from rows the route has
// already read. Pure, so the tests can check every figure.
//
// What is worked out here, and from where:
//   graduation           students who are graduates (the portal's label, or the
//                        Management & ERP track) over students, in the person's
//                        groups; the same rule as every other screen.
//   sessions held        Confirmed sessions over sessions dated up to today that
//                        are not cancelled, by the coach who held them. The ERP
//                        groups' sessions are not closed in the system, so the
//                        EUI Coaching workbook (admin-only settings) stands in.
//   attendance           present over marked students in the coach's sessions
//                        (ERP: the workbook's registers).
//   session rating       the mean of every student rating of the coach's
//                        sessions, the rule the feedback pages use.
//   gigs rejected        of the gigs the coach approved and Quality reviewed,
//                        the share Quality rejected.
//   attendance same day  held sessions of the coordinator's groups whose
//                        register was started on the session's day.
//   overdue tasks        the coordinator's open tasks past their due date.
//   review time          days between a gig review being handed over and given.
// Not worked out, because the system has no record of them: the coordinators'
// weekly data accuracy and the Quality members' verdicts overturned later. A
// manager enters those by hand.

import { scoreOf } from "./feedback.ts";
import { metricsFor, type NumberValue, type PlanGroup, type Ratee } from "./evaluation.ts";

export type Standing = { students: number; graduates: number };

export type NumbersInput = {
  ratees: Ratee[];
  groups: PlanGroup[];
  /** Per group: its students and how many of them are graduates. */
  standing: Map<string, Standing>;
  sessions: { coach_id: string; held: number; scheduled: number }[];
  attendance: { coach_id: string; present: number; marked: number }[];
  ratingRows: { coach_id: string; satisfaction: number | string; clarity: number | string; usefulness: number | string }[];
  /** Per coach: the gigs they approved that Quality reviewed, and how many of those Quality rejected. */
  gigs: { coach_id: string; reviewed: number; rejected: number }[];
  tasks: { owner: string; overdue: number }[];
  sameDay: { coordinator_id: string; held: number; same_day: number }[];
  /** Per Quality member: the reviews they gave and the days those took in all. */
  reviews: { reviewer: string; given: number; days: number }[];
  /** The ERP coaches' sessions and registers from the EUI Coaching workbook, by the person's id. */
  erp: { coach_id: string; scheduled: number; held: number; present: number; possible: number }[];
};

const pct = (a: number, b: number) => (b > 0 ? Math.round((1000 * a) / b) / 10 : null);
const sum = (g: Standing[]) => g.reduce((a, s) => ({ students: a.students + s.students, graduates: a.graduates + s.graduates }), { students: 0, graduates: 0 });

export function computeNumbers(i: NumbersInput): Map<string, NumberValue[]> {
  const out = new Map<string, NumberValue[]>();
  const put = (id: string, key: string, value: number | null, detail?: string) => {
    if (value === null || !Number.isFinite(value)) return;
    if (!out.has(id)) out.set(id, []);
    out.get(id)!.push({ key, value, source: "system", detail });
  };
  const standingOf = (groupIds: string[]) => sum(groupIds.map((g) => i.standing.get(g)).filter((s): s is Standing => Boolean(s)));
  const by = <T,>(rows: T[], key: (r: T) => string) => new Map(rows.map((r) => [key(r), r]));
  const sessions = by(i.sessions, (r) => r.coach_id);
  const attendance = by(i.attendance, (r) => r.coach_id);
  const gigs = by(i.gigs, (r) => r.coach_id);
  const tasks = by(i.tasks, (r) => r.owner);
  const sameDay = by(i.sameDay, (r) => r.coordinator_id);
  const reviews = by(i.reviews, (r) => r.reviewer);
  const erp = by(i.erp, (r) => r.coach_id);
  const ratings = new Map<string, typeof i.ratingRows>();
  for (const r of i.ratingRows) ratings.set(r.coach_id, [...(ratings.get(r.coach_id) ?? []), r]);

  // Each coordinator's whole caseload, for the supervisors' "coordinators at 75% or more".
  const caseload = new Map<string, string[]>();
  for (const g of i.groups) if (g.coordinator) caseload.set(String(g.coordinator), [...(caseload.get(String(g.coordinator)) ?? []), String(g.id)]);

  for (const r of i.ratees) {
    const wants = new Set(metricsFor(r.class, r.kind).map((m) => m.key));
    const s = standingOf(r.groups);
    if (r.class === "coach") {
      const own = r.kind === "Management & ERP" ? erp.get(r.id) : undefined;
      if (wants.has("graduation_outcome")) put(r.id, "graduation_outcome", pct(s.graduates, s.students), `${s.graduates} / ${s.students}`);
      if (wants.has("graduation_support")) put(r.id, "graduation_support", pct(s.graduates, s.students), `${s.graduates} / ${s.students}`);
      if (wants.has("sessions_held")) {
        const held = own ? { held: own.held, scheduled: own.scheduled } : sessions.get(r.id);
        if (held) put(r.id, "sessions_held", pct(held.held, held.scheduled), `${held.held} / ${held.scheduled}`);
      }
      if (wants.has("attendance")) {
        const a = own ? { present: own.present, marked: own.possible } : attendance.get(r.id);
        if (a) put(r.id, "attendance", pct(a.present, a.marked), `${a.present} / ${a.marked}`);
      }
      if (wants.has("session_rating")) {
        const rows = ratings.get(r.id) ?? [];
        put(r.id, "session_rating", rows.length ? scoreOf(rows) : null, `n=${rows.length}`);
      }
      if (wants.has("gigs_rejected")) {
        const g = gigs.get(r.id);
        if (g) put(r.id, "gigs_rejected", pct(g.rejected, g.reviewed), `${g.rejected} / ${g.reviewed}`);
      }
    } else if (r.class === "coordinator") {
      put(r.id, "graduation_coordinator", pct(s.graduates, s.students), `${s.graduates} / ${s.students}`);
      const d = sameDay.get(r.id);
      if (d) put(r.id, "attendance_same_day", pct(d.same_day, d.held), `${d.same_day} / ${d.held}`);
      put(r.id, "overdue_tasks", tasks.get(r.id)?.overdue ?? 0);
    } else if (r.class === "supervisor") {
      put(r.id, "graduation_team", pct(s.graduates, s.students), `${s.graduates} / ${s.students}`);
      const coordinators = [...new Set(r.groups.map((g) => String(i.groups.find((x) => x.id === g)?.coordinator ?? "")).filter(Boolean))];
      const rated = coordinators.map((c) => ({ c, st: standingOf(caseload.get(c) ?? []) })).filter((x) => x.st.students > 0);
      const onTarget = rated.filter((x) => (100 * x.st.graduates) / x.st.students >= 75).length;
      put(r.id, "coordinators_on_target", pct(onTarget, rated.length), `${onTarget} / ${rated.length}`);
    } else if (r.class === "quality") {
      const v = reviews.get(r.id);
      if (v && v.given > 0) put(r.id, "review_days", Math.round((10 * v.days) / v.given) / 10, `n=${v.given}`);
    }
  }
  return out;
}

/** The Cairo calendar day an instant falls on, as YYYY-MM-DD. */
export function cairoDate(at: string | number | Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
}

const nameKey = (v: unknown) => String(v ?? "").trim().replace(/\s+/g, " ").toLowerCase();

/**
 * The Management & ERP coaches' sessions and registers, from the two
 * administrator-only settings loaded from the EUI Coaching workbook, as one row
 * per coach the system knows (`idByName`: a user's name, lower-cased and with
 * single spaces, to their id; a coach with no account here gets no row).
 * Scheduled is every date of each group the person is the trainer of; held is
 * those they did not hand to someone who covered; present and possible are the
 * registers of those groups.
 */
export function erpRows(
  pay: { dates: string[]; groups: { group: string; trainer: string }[]; covers: { group: string; covered_by: string }[]; people: { name: string; system_name?: string }[] } | null,
  attendance: { students: { group: string; p: string }[]; dates: string[] } | null,
  idByName: Map<string, string>,
): NumbersInput["erp"] {
  if (!pay) return [];
  const out = new Map<string, NumbersInput["erp"][number]>();
  for (const g of pay.groups) {
    const person = pay.people.find((p) => nameKey(p.name) === nameKey(g.trainer));
    const id = idByName.get(nameKey(person?.system_name || g.trainer));
    if (!id) continue;
    const handedOver = pay.covers.filter((c) => c.group === g.group && nameKey(c.covered_by) !== nameKey(g.trainer)).length;
    const students = attendance ? attendance.students.filter((s) => s.group === g.group) : [];
    const row = out.get(id) ?? { coach_id: id, scheduled: 0, held: 0, present: 0, possible: 0 };
    row.scheduled += pay.dates.length;
    row.held += Math.max(0, pay.dates.length - handedOver);
    row.present += students.reduce((n, s) => n + [...s.p].filter((c) => c === "1").length, 0);
    row.possible += students.length * (attendance?.dates.length ?? 0);
    out.set(id, row);
  }
  return [...out.values()];
}
