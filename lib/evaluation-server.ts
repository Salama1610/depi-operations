// Reads for the staff evaluation (31 December 2026): the people and groups the
// lists are built from, the system numbers, and one cycle's scores. Server only;
// the rules themselves are in lib/domain/evaluation and evaluation-numbers.
import { all, auditStmt, db, stmt, uid } from "@/lib/server";
import { cairoDay } from "@/lib/domain/programme-week";
import { coachStatusSql, graduatesByTrack } from "@/lib/domain/portal-figures";
import { cleanErpAttendance, cleanErpPay } from "@/lib/domain/round-payments-erp";
import {
  adminsOnly,
  planEvaluation,
  scorePerson,
  type Decision,
  type EvaluationConfig,
  type NumberValue,
  type PersonScore,
  type Plan,
  type PlanAssignment,
  type PlanGroup,
  type PlanUser,
  type Ratee,
  type Relation,
  relations,
} from "@/lib/domain/evaluation";
import { computeNumbers, erpRows, type Standing } from "@/lib/domain/evaluation-numbers";
import { autoStartFrom, autoStartKey, autoStartValue, focusKey, focusOn, missingTable, startIsDue, viewersFrom, viewersKey, type AutoStart } from "@/lib/domain/evaluation-start";

export type CycleRow = {
  id: string;
  name: string;
  status: "Draft" | "Open" | "Closed";
  config: EvaluationConfig;
  created_by: string;
  created_at: string;
  opened_at: string | null;
  closed_at: string | null;
  results: any | null;
};

const json = (v: unknown): any => {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v !== "string") return v;
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
};
export const rolesOf = (v: unknown): string[] => {
  const r = json(v);
  return Array.isArray(r) ? r.map(String) : [];
};
/** A date column as YYYY-MM-DD, whether the driver sent text or a Date at local midnight. */
const dayOf = (v: unknown) =>
  v instanceof Date ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, "0")}-${String(v.getDate()).padStart(2, "0")}` : String(v ?? "").slice(0, 10);
const iso = (v: unknown) => (v === null || v === undefined || v === "" ? null : v instanceof Date ? v.toISOString() : String(v));

function cycleFrom(r: any): CycleRow {
  const config = json(r.config);
  return {
    id: String(r.id),
    name: String(r.name),
    status: r.status,
    config: config && typeof config === "object" ? config : {},
    created_by: String(r.created_by),
    created_at: iso(r.created_at) as string,
    opened_at: iso(r.opened_at),
    closed_at: iso(r.closed_at),
    results: json(r.results),
  };
}

/** The most recent cycle (there is one at a time), or null. */
export async function latestCycle(): Promise<CycleRow | null> {
  const row = (await all("SELECT * FROM evaluation_cycles ORDER BY created_at DESC LIMIT 1"))[0];
  return row ? cycleFrom(row) : null;
}
export async function cycleById(id: string): Promise<CycleRow | null> {
  const row: any = await stmt("SELECT * FROM evaluation_cycles WHERE id=?", id).first();
  return row ? cycleFrom(row) : null;
}

export type People = { users: (PlanUser & { name: string; team: string | null })[]; groups: PlanGroup[]; assignments: PlanAssignment[] };

/** Every account, group and coach assignment of the round that the lists are drawn from. Demo accounts are left out. */
export async function loadPeople(): Promise<People> {
  const [users, groups, assignments] = await Promise.all([
    all("SELECT id,name,roles,team,active FROM users WHERE id NOT LIKE 'DEMO-%'"),
    all("SELECT id,track,coach,coordinator,supervisor,delivery_model FROM groups WHERE id NOT LIKE 'DEMO-%'"),
    all("SELECT group_id,user_id,coach_type,status FROM group_coaches"),
  ]);
  return {
    users: users.map((u: any) => ({ id: String(u.id), name: String(u.name || u.id), roles: rolesOf(u.roles), team: u.team ?? null, active: u.active === true ? 1 : u.active === false ? 0 : Number(u.active) })),
    groups: groups.map((g: any) => ({ id: String(g.id), track: g.track, coach: g.coach, coordinator: g.coordinator, supervisor: g.supervisor, delivery_model: g.delivery_model })),
    assignments: assignments.map((a: any) => ({ group_id: String(a.group_id), user_id: String(a.user_id), coach_type: String(a.coach_type), status: a.status })),
  };
}

export const planFor = (people: People, config: EvaluationConfig): Plan =>
  planEvaluation(people.users, people.groups, people.assignments, { projectManagers: config.projectManagers, supervisorManagers: config.supervisorManagers, coachTeam: config.coachTeam });

/** The system numbers of everyone in the plan, worked out from the records as they are now. */
export async function loadNumbers(plan: Plan, people: People): Promise<Map<string, NumberValue[]>> {
  const today = cairoDay(Date.now());
  const regular = "COALESCE(g.delivery_model,'Regular')<>'Industry' AND g.id NOT LIKE 'DEMO-%'";
  const latest = async (sheet: string) =>
    (await all("SELECT batch_id FROM portal_uploads WHERE sheet=? AND status='Active' ORDER BY committed_at DESC LIMIT 1", sheet))[0]?.batch_id as string | undefined;
  const [studentsBatch, gigsBatch] = await Promise.all([latest("students"), latest("gigs")]);
  const setting = async (key: string) => json((await all("SELECT value FROM system_configuration WHERE key=?", key))[0]?.value);
  const [students, graduated, sessions, attendance, ratingRows, gigs, tasks, marks, reviews, erpPay, erpAtt] = await Promise.all([
    all(`SELECT s.id,s.group_id,g.track FROM students s JOIN groups g ON g.id=s.group_id WHERE s.lifecycle IN ('Active','Graduate Closed') AND ${regular}`),
    studentsBatch
      ? all("SELECT student_id FROM portal_students WHERE batch_id=? AND student_id IS NOT NULL AND LOWER(TRIM(final_status))='graduated'", studentsBatch)
      : Promise.resolve([] as any[]),
    all(
      `SELECT s.coach_id,COUNT(*) scheduled,SUM(CASE WHEN s.status='Confirmed' THEN 1 ELSE 0 END) held
       FROM sessions s JOIN groups g ON g.id=s.group_id WHERE s.status<>'Cancelled' AND s.session_day<=? AND ${regular} GROUP BY s.coach_id`,
      today,
    ),
    all(
      `SELECT s.coach_id,COUNT(*) marked,SUM(CASE WHEN a.status='Present' THEN 1 ELSE 0 END) present
       FROM attendance a JOIN sessions s ON s.id=a.session_id JOIN groups g ON g.id=s.group_id
       WHERE s.status='Confirmed' AND a.status IN ('Present','Absent') AND ${regular} GROUP BY s.coach_id`,
    ),
    all(
      `SELECT s.coach_id,f.satisfaction,f.clarity,f.usefulness FROM session_feedback f JOIN sessions s ON s.id=f.session_id
       JOIN groups g ON g.id=s.group_id WHERE ${regular} LIMIT 200000`,
    ),
    gigsBatch
      ? all(
          `SELECT g.coach coach_id,COUNT(*) reviewed,SUM(CASE WHEN r.status='Rejected' THEN 1 ELSE 0 END) rejected
           FROM portal_gig_reviews r JOIN portal_gigs z ON z.proof_key=r.proof_key AND z.batch_id=?
           JOIN students st ON st.id=r.student_id JOIN groups g ON g.id=st.group_id
           WHERE r.status IN ('Approved','Rejected') AND lower(trim(${coachStatusSql("z")}))='approved' AND ${regular} GROUP BY g.coach`,
          gigsBatch,
        )
      : Promise.resolve([] as any[]),
    all("SELECT owner,COUNT(*) overdue FROM tasks WHERE status='Open' AND due<? GROUP BY owner", new Date().toISOString()),
    all(
      `SELECT s.id,s.session_day,g.coordinator coordinator_id,MIN(a.updated_at) first_mark
       FROM sessions s JOIN groups g ON g.id=s.group_id LEFT JOIN attendance a ON a.session_id=s.id
       WHERE s.status='Confirmed' AND s.session_day<=? AND ${regular} GROUP BY s.id,s.session_day,g.coordinator`,
      today,
    ),
    all("SELECT coalesce(reviewed_by,reviewer) reviewer,assigned_at,reviewed_at FROM portal_gig_reviews WHERE status IN ('Approved','Rejected') AND reviewed_at IS NOT NULL AND assigned_at IS NOT NULL LIMIT 200000"),
    setting("payroll:erp-pay"),
    setting("payroll:erp-attendance"),
  ]);

  const done = new Set(graduated.map((r: any) => String(r.student_id)));
  const standing = new Map<string, Standing>();
  for (const s of students as any[]) {
    const row = standing.get(String(s.group_id)) ?? { students: 0, graduates: 0 };
    row.students += 1;
    if (done.has(String(s.id)) || graduatesByTrack(s.track)) row.graduates += 1;
    standing.set(String(s.group_id), row);
  }

  const sameDay = new Map<string, { coordinator_id: string; held: number; same_day: number }>();
  for (const m of marks as any[]) {
    const row = sameDay.get(String(m.coordinator_id)) ?? { coordinator_id: String(m.coordinator_id), held: 0, same_day: 0 };
    row.held += 1;
    if (m.first_mark && cairoDay(iso(m.first_mark) as string) <= dayOf(m.session_day)) row.same_day += 1;
    sameDay.set(row.coordinator_id, row);
  }

  const taken = new Map<string, { reviewer: string; given: number; days: number }>();
  for (const r of reviews as any[]) {
    const days = (new Date(iso(r.reviewed_at) as string).getTime() - new Date(iso(r.assigned_at) as string).getTime()) / 86_400_000;
    if (!Number.isFinite(days) || days < 0) continue;
    const row = taken.get(String(r.reviewer)) ?? { reviewer: String(r.reviewer), given: 0, days: 0 };
    row.given += 1;
    row.days += days;
    taken.set(row.reviewer, row);
  }

  const key = (v: unknown) => String(v ?? "").trim().replace(/\s+/g, " ").toLowerCase();
  const idByName = new Map(people.users.map((u) => [key(u.name), u.id] as const));
  return computeNumbers({
    ratees: plan.ratees,
    groups: people.groups,
    standing,
    sessions: (sessions as any[]).map((r) => ({ coach_id: String(r.coach_id), scheduled: Number(r.scheduled), held: Number(r.held) })),
    attendance: (attendance as any[]).map((r) => ({ coach_id: String(r.coach_id), marked: Number(r.marked), present: Number(r.present) })),
    ratingRows: ratingRows as any[],
    gigs: (gigs as any[]).map((r) => ({ coach_id: String(r.coach_id), reviewed: Number(r.reviewed), rejected: Number(r.rejected) })),
    tasks: (tasks as any[]).map((r) => ({ owner: String(r.owner), overdue: Number(r.overdue) })),
    sameDay: [...sameDay.values()],
    reviews: [...taken.values()],
    erp: erpRows(cleanErpPay(erpPay), cleanErpAttendance(erpAtt), idByName),
  });
}

export type AssignmentRow = { id: string; ratee_id: string; rater_id: string; relation: Relation; ratee_class: string; submitted_at: string | null; answered: number };

/** Each person's score for a cycle: the system numbers, the numbers a manager entered, and the submitted ratings. */
export async function scoreCycle(cycle: CycleRow, plan: Plan, people: People) {
  const [numbers, manual, decisions, assignments, answers] = await Promise.all([
    loadNumbers(plan, people),
    all("SELECT ratee_id,metric_key,value,note FROM evaluation_numbers WHERE cycle_id=?", cycle.id),
    all("SELECT ratee_id,decision,note FROM evaluation_decisions WHERE cycle_id=?", cycle.id),
    all("SELECT id,ratee_id,rater_id,relation,ratee_class,submitted_at FROM evaluation_assignments WHERE cycle_id=?", cycle.id),
    all(
      `SELECT x.assignment_id,x.rating FROM evaluation_answers x JOIN evaluation_assignments a ON a.id=x.assignment_id
       WHERE a.cycle_id=? AND x.rating IS NOT NULL`,
      cycle.id,
    ),
  ]);

  const ratings = new Map<string, number[]>();
  for (const x of answers as any[]) ratings.set(String(x.assignment_id), [...(ratings.get(String(x.assignment_id)) ?? []), Number(x.rating)]);
  const rows: AssignmentRow[] = (assignments as any[]).map((a) => ({
    id: String(a.id),
    ratee_id: String(a.ratee_id),
    rater_id: String(a.rater_id),
    relation: a.relation,
    ratee_class: String(a.ratee_class),
    submitted_at: iso(a.submitted_at),
    answered: ratings.get(String(a.id))?.length ?? 0,
  }));
  const manualBy = new Map<string, NumberValue[]>();
  for (const m of manual as any[]) {
    manualBy.set(String(m.ratee_id), [...(manualBy.get(String(m.ratee_id)) ?? []), { key: String(m.metric_key), value: Number(m.value), source: "manual", detail: m.note ? String(m.note) : undefined }]);
  }
  const decided = new Map((decisions as any[]).map((d) => [String(d.ratee_id), { decision: d.decision as Decision, note: d.note ? String(d.note) : null }]));
  const names = new Map(people.users.map((u) => [u.id, u.name] as const));

  // A person the lists name but the groups no longer do keeps the class they were rated as.
  const known = new Set(plan.ratees.map((r) => r.id));
  const extra: Ratee[] = [];
  for (const a of rows) {
    if (known.has(a.ratee_id)) continue;
    known.add(a.ratee_id);
    extra.push({ id: a.ratee_id, class: a.ratee_class as Ratee["class"], kind: null, groups: [], team: null });
  }

  const people_ = [...plan.ratees, ...extra].map((r) => {
    const mine = rows.filter((a) => a.ratee_id === r.id);
    const byRelation = Object.fromEntries(relations.map((rel) => [rel, mine.filter((a) => a.relation === rel)])) as Record<Relation, AssignmentRow[]>;
    const submitted = Object.fromEntries(
      relations.map((rel) => [rel, byRelation[rel].filter((a) => a.submitted_at).map((a) => mean(ratings.get(a.id) ?? [])).filter((n): n is number => n !== null)]),
    ) as Record<Relation, number[]>;
    const score: PersonScore = scorePerson({
      cls: r.class,
      kind: r.kind,
      config: cycle.config,
      // A number the manager entered by hand replaces the system's, if it has one.
      numbers: mergeNumbers(numbers.get(r.id) ?? [], manualBy.get(r.id) ?? []),
      ratings: submitted,
      decision: decided.get(r.id)?.decision ?? null,
    });
    return {
      id: r.id,
      name: names.get(r.id) ?? r.id,
      class: r.class,
      kind: r.kind,
      groups: r.groups,
      score,
      decision: decided.get(r.id) ?? null,
      raters: Object.fromEntries(relations.map((rel) => [rel, { assigned: byRelation[rel].length, sent: byRelation[rel].filter((a) => a.submitted_at).length }])) as Record<Relation, { assigned: number; sent: number }>,
    };
  });
  return { people: people_, assignments: rows };
}

const mean = (n: number[]) => (n.length ? n.reduce((a, b) => a + b, 0) / n.length : null);
function mergeNumbers(system: NumberValue[], manual: NumberValue[]) {
  const keys = new Set(manual.map((m) => m.key));
  return [...system.filter((s) => !keys.has(s.key)), ...manual];
}

// ---- the automatic start (31 December 2026) ----------------------------------------------------------------------

/** The schedule as stored, or the default (00:00 on 1 January 2027, Cairo) when nothing is stored. */
export async function autoStartSetting(): Promise<AutoStart> {
  const row = (await all("SELECT value FROM system_configuration WHERE key=?", autoStartKey))[0];
  return autoStartFrom(row?.value);
}

/** Each rater hears once that the evaluation is open and how many people they have. */
export const openNotices = (cycleId: string, rows: { rater_id: unknown; n: unknown }[], t: string) =>
  rows.map((r) =>
    stmt(
      "INSERT OR IGNORE INTO notifications VALUES(?,?,?,?,?,?,?,?,?)",
      uid("NTF"), r.rater_id, `The staff evaluation is open: ${Number(r.n)} ${Number(r.n) === 1 ? "person" : "people"} to rate`.slice(0, 300), "evaluation", cycleId, "Action Required", `evaluation-open:${cycleId}:${r.rater_id}`, t, null,
    ),
  );

/**
 * What opens an evaluation that is a trial for the administrators only to everyone: the trial flag is dropped from the
 * cycle, and every rater who has not been told yet hears once (the administrators already told are not told twice).
 * Returned as statements so the caller can write them together with its own.
 */
export async function widenStatements(cycle: CycleRow, by: { id: string }, t: string, how: Record<string, unknown> = {}) {
  const rows = await all("SELECT rater_id,COUNT(*) n FROM evaluation_assignments WHERE cycle_id=? GROUP BY rater_id", cycle.id);
  const { audience: _trial, ...config } = cycle.config;
  return {
    raters: rows.length,
    statements: [
      stmt("UPDATE evaluation_cycles SET config=? WHERE id=? AND status='Open'", JSON.stringify(config), cycle.id),
      ...openNotices(cycle.id, rows as any[], t),
      auditStmt(by, "Evaluation opened to all staff", cycle.id, { raters: rows.length, ...how }),
    ],
  };
}

/** One setting of the evaluation written to system_configuration (a new row, or the old one replaced). */
export const saveSetting = (key: string, value: unknown, by: string, t: string) =>
  stmt(
    "INSERT INTO system_configuration(key,value,classification,updated_by,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,classification=excluded.classification,updated_by=excluded.updated_by,updated_at=excluded.updated_at",
    key, JSON.stringify(value), "Restricted", by, t,
  );

/** The schedule written back: switched off or on by a manager, or marked as used by the cycle it started. */
export const saveAutoStart = (setting: AutoStart, patch: { off?: boolean; done?: string }, by: string, t: string) => saveSetting(autoStartKey, autoStartValue(setting, patch), by, t);

/** Whether the hiding of the operations is switched on (it is, unless a manager switched it off). */
export async function focusSetting(): Promise<boolean> {
  const row = (await all("SELECT value FROM system_configuration WHERE key=?", focusKey))[0];
  return focusOn(row?.value);
}

/** The accounts that may read the ratings: the ones an administrator named. Nobody until then. */
export async function viewersSetting(): Promise<string[]> {
  const row = (await all("SELECT value FROM system_configuration WHERE key=?", viewersKey))[0];
  return viewersFrom(row?.value);
}

/**
 * Whether the operations are hidden from everyone right now: an evaluation is open and the hiding has not been switched
 * off. It is read for every load of the workspace, so it is one small query; and when the evaluation's time has come and
 * nothing has started it yet, it starts it, so the hiding and the opening happen together. It never throws: if the
 * evaluation's tables are not created yet, nothing is hidden.
 */
export async function evaluationFocus(nowMs = Date.now()): Promise<boolean> {
  try {
    const row: any = (
      await all(
        `SELECT (SELECT status FROM evaluation_cycles ORDER BY created_at DESC LIMIT 1) status,
                (SELECT config FROM evaluation_cycles ORDER BY created_at DESC LIMIT 1) config,
                (SELECT value FROM system_configuration WHERE key=?) auto,
                (SELECT value FROM system_configuration WHERE key=?) focus`,
        autoStartKey,
        focusKey,
      )
    )[0];
    let status: string | null = row?.status ?? null;
    // While the evaluation is a trial for the administrators only nothing is hidden; the time that opens it to everyone also ends the trial.
    let trial = status === "Open" && adminsOnly(json(row?.config));
    const due = startIsDue(autoStartFrom(row?.auto), nowMs);
    if ((!status || status === "Draft") && due && (await startDueEvaluation(nowMs)).started) status = "Open";
    else if (trial && due && (await startDueEvaluation(nowMs)).started) trial = false;
    return status === "Open" && !trial && focusOn(row?.focus);
  } catch (e: any) {
    if (!missingTable(e)) console.error("evaluation focus check failed:", e?.message ?? e);
    return false;
  }
}

/**
 * Starts the evaluation if its time has come and nothing has started it yet: builds the lists from the group
 * assignments (demo accounts are never in them), opens the cycle and tells each rater once. A draft the Quality Lead
 * made is opened as she left it, and a trial for the administrators only opens to everyone, whenever they were made:
 * the owner, 1 January 2027, "start now for everyone". Safe to call as often as you like: once the schedule is used
 * or switched off, or the evaluation is open to everyone or closed, it does nothing, and it says which in its reason.
 */
export async function startDueEvaluation(nowMs = Date.now()): Promise<{ started: boolean; reason: string }> {
  const no = (reason: string) => ({ started: false, reason });
  const setting = await autoStartSetting();
  if (!startIsDue(setting, nowMs)) return no(setting.done ? "the schedule is already used" : setting.on ? "not yet" : "switched off");
  let cycle: CycleRow | null;
  try {
    cycle = await latestCycle();
  } catch (e) {
    if (missingTable(e)) return no("the evaluation's tables are not created yet");
    throw e;
  }
  // A trial for the administrators only opens to everyone at the time, and the schedule is used up by it. Until the
  // schedule is used, a trial waiting after the time opens at the next request, however late it was opened.
  if (cycle && cycle.status === "Open" && adminsOnly(cycle.config)) {
    const t = new Date(nowMs).toISOString();
    const how = { automatic: true, scheduled_for: setting.opensAtIso };
    const wide = await widenStatements(cycle, { id: "system" }, t, how);
    await db().batch([...wide.statements, saveAutoStart(setting, { done: cycle.id }, cycle.created_by, t)]);
    return { started: true, reason: "opened to everyone" };
  }
  if (cycle && cycle.status !== "Draft") return no(cycle.status === "Open" ? "it is already open to everyone" : "the evaluation is closed");

  const people = await loadPeople();
  const plan = planFor(people, cycle?.config ?? {});
  const existing = cycle ? await all("SELECT rater_id,COUNT(*) n FROM evaluation_assignments WHERE cycle_id=? GROUP BY rater_id", cycle.id) : [];
  const fresh = existing.length ? [] : plan.pairs;
  const raters: { rater_id: unknown; n: unknown }[] = existing.length ? existing : [...fresh.reduce((m, p) => m.set(p.rater_id, (m.get(p.rater_id) ?? 0) + 1), new Map<string, number>())].map(([rater_id, n]) => ({ rater_id, n }));
  if (!raters.length) return no("nobody has anyone to rate");

  // The person the cycle is filed under: the Quality Lead who will run it, or an administrator.
  const live = people.users.filter((u) => Number(u.active) === 1);
  const starter = live.find((u) => u.roles.includes("Quality Lead")) ?? live.find((u) => u.roles.includes("Operations Systems / Admin"));
  if (!starter) return no("nobody is there to run it");

  const t = new Date(nowMs).toISOString();
  const id = cycle?.id ?? setting.id;
  const classOf = new Map(plan.ratees.map((p) => [p.id, p.class] as const));
  const system = { id: "system" };
  const how = { automatic: true, scheduled_for: setting.opensAtIso };
  await db().batch([
    cycle
      ? stmt("UPDATE evaluation_cycles SET status='Open',opened_at=? WHERE id=? AND status='Draft'", t, id)
      : stmt("INSERT INTO evaluation_cycles(id,name,status,config,created_by,created_at,opened_at) VALUES(?,?,?,?,?,?,?)", id, setting.name, "Open", JSON.stringify({}), starter.id, t, t),
    ...fresh.map((p) =>
      stmt(
        "INSERT OR IGNORE INTO evaluation_assignments(id,cycle_id,ratee_id,rater_id,relation,ratee_class,created_at) VALUES(?,?,?,?,?,?,?)",
        uid("EVR"), id, p.ratee_id, p.rater_id, p.relation, classOf.get(p.ratee_id)!, t,
      ),
    ),
    ...openNotices(id, raters, t),
    saveAutoStart(setting, { done: id }, starter.id, t),
    ...(cycle ? [] : [auditStmt(system, "Evaluation created", id, { name: setting.name, ...how })]),
    ...(fresh.length ? [auditStmt(system, "Evaluation lists built", id, { people: plan.ratees.length, pairs: fresh.length, skipped: plan.skipped.length, ...how })] : []),
    auditStmt(system, "Evaluation opened", id, { raters: raters.length, ...how }),
  ]);
  return { started: true, reason: "opened" };
}
