import { failure } from "@/lib/errors";
import { Refusal, ensure } from "@/lib/domain/rules";
import { actor, all, auditStmt, db, now, rateLimit, refuseDemo, stmt, uid } from "@/lib/server";
import { buysServices } from "@/lib/domain/service-links";
import {
  adminsOnly,
  bandsOf,
  checkAnswers,
  evaluationAdminRoles,
  classLabel,
  maxOverallLength,
  managesEvaluation,
  metricByKey,
  metrics,
  questions,
  questionsFor,
  relationLabel,
  relations,
  serviceSupervisorOf,
  takesPart,
  targetOf,
  validBands,
  withoutRatings,
  type Answer,
  type EvalClass,
  type EvaluationConfig,
  type Relation,
} from "@/lib/domain/evaluation";
import { focusKey, maxViewers, missingTable, viewersKey } from "@/lib/domain/evaluation-start";
import { autoStartSetting, cycleById, focusSetting, latestCycle, loadPeople, openNotices, planFor, saveAutoStart, saveSetting, scoreCycle, startDueEvaluation, viewersSetting, widenStatements, type CycleRow, type People } from "@/lib/evaluation-server";

export const dynamic = "force-dynamic";

// The staff evaluation at the end of the round (31 December 2026).
//
// Every signed-in member of staff may open it: what they find is the people they
// were asked to rate, and nothing about anyone else's answers. The Quality Lead
// (and the administrators) run it: they build the lists, open and close the
// round, set the bands the brief leaves to the managers, enter the two numbers
// the system cannot work out, decide for people with no system number, and read
// the results and each rater's answers. A person never sees their own result
// here. The rules are in lib/domain/evaluation; the answers are never written to
// the audit log, only that someone answered.
//
// Who reads the ratings is narrower still (the owner, 1 January 2027): the Quality Lead and the administrators run the
// evaluation and see who has answered, but only the people named in the readers setting see the scores, the averages,
// each person's answers and comments, and the download. Nobody is named until an administrator names them.
const noStore = { headers: { "Cache-Control": "private, no-store" } };
const clean = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);

type Req = { u: any; people: People; manages: boolean; reads: boolean };

/** The questions this rater is asked about this person. */
function shownFor(a: { ratee_id: string; ratee_class: string }, rater: { id: string; roles: string[] }, people: People) {
  const service = a.ratee_class === "coordinator" && serviceSupervisorOf(people.groups, a.ratee_id, rater, buysServices);
  return questionsFor(a.ratee_class as EvalClass, { serviceSupervisor: service });
}

/** What the signed-in person has been asked to answer. A draft cycle shows nothing: its lists are still being made. */
async function mineFor(cycle: CycleRow, r: Req) {
  const rows = await all(
    `SELECT a.id,a.ratee_id,a.relation,a.ratee_class,a.overall_comment,a.submitted_at,n.name ratee_name
     FROM evaluation_assignments a JOIN users n ON n.id=a.ratee_id WHERE a.cycle_id=? AND a.rater_id=? ORDER BY n.name`,
    cycle.id,
    r.u.id,
  );
  const answers = await all(
    `SELECT x.assignment_id,x.question_key,x.rating,x.comment FROM evaluation_answers x
     JOIN evaluation_assignments a ON a.id=x.assignment_id WHERE a.cycle_id=? AND a.rater_id=?`,
    cycle.id,
    r.u.id,
  );
  return rows.map((a: any) => {
    const shown = shownFor(a, r.u, r.people);
    const mine = answers.filter((x: any) => x.assignment_id === a.id);
    return {
      id: String(a.id),
      ratee_id: String(a.ratee_id),
      ratee_name: String(a.ratee_name),
      relation: a.relation as Relation,
      ratee_class: a.ratee_class,
      class_label: classLabel[a.ratee_class as EvalClass],
      overall_comment: a.overall_comment ?? "",
      submitted_at: a.submitted_at ? String(a.submitted_at) : null,
      questions: shown.map((q) => ({ key: q.key, text: q.text, group: q.group })),
      answers: Object.fromEntries(mine.map((x: any) => [String(x.question_key), { rating: x.rating === null ? null : Number(x.rating), comment: x.comment ?? "" }])),
    };
  });
}

/**
 * For the managers: who reads the ratings, whether the signed-in person may change that list, and who could be added.
 * With no list yet an administrator names the first readers; after that only the readers change it.
 */
function readersFor(u: any, ids: string[], people: People) {
  const names = new Map(people.users.map((p) => [p.id, p.name] as const));
  const admin = evaluationAdminRoles.some((role) => (u.roles ?? []).includes(role));
  return {
    people: ids.map((id) => ({ id, name: names.get(id) ?? id })),
    can_choose: ids.length ? ids.includes(u.id) : admin,
    choices: people.users
      .filter((p) => (Number(p.active) === 1 || (p.active as unknown) === true) && managesEvaluation(p.roles ?? []))
      .map((p) => ({ id: p.id, name: p.name }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}

/**
 * Forms nobody has started that the rules no longer make: a rule changed after the lists were built (the supervisors'
 * manager, 1 January 2027). A form that is sent, or has answers saved, or that a manager added by hand, is never in it.
 */
async function staleFor(cycle: CycleRow, people: People) {
  const plan = planFor(people, cycle.config);
  const key = (ratee: unknown, rater: unknown) => `${ratee}\u0000${rater}`;
  const wanted = new Set(plan.pairs.map((p) => key(p.ratee_id, p.rater_id)));
  const rows = await all(
    `SELECT a.id,a.ratee_id,a.rater_id,a.relation,(SELECT COUNT(*) FROM evaluation_answers x WHERE x.assignment_id=a.id) n
     FROM evaluation_assignments a WHERE a.cycle_id=? AND a.submitted_at IS NULL`,
    cycle.id,
  );
  const added = await all("SELECT value FROM audit_events WHERE action='Evaluation rater added' AND entity_id=?", cycle.id);
  const byHand = new Set(
    (added as any[]).map((r) => {
      try {
        const v = typeof r.value === "string" ? JSON.parse(r.value) : r.value;
        return key(v?.ratee, v?.rater);
      } catch {
        return "";
      }
    }),
  );
  const names = new Map(people.users.map((p) => [p.id, p.name] as const));
  return (rows as any[])
    .filter((a) => Number(a.n) === 0 && !wanted.has(key(a.ratee_id, a.rater_id)) && !byHand.has(key(a.ratee_id, a.rater_id)))
    .map((a) => ({ id: String(a.id), ratee_id: String(a.ratee_id), rater_id: String(a.rater_id), relation: a.relation as Relation, ratee_name: names.get(a.ratee_id) ?? String(a.ratee_id), rater_name: names.get(a.rater_id) ?? String(a.rater_id) }))
    .sort((a, b) => a.rater_name.localeCompare(b.rater_name) || a.ratee_name.localeCompare(b.ratee_name));
}

const publicCycle = (c: CycleRow) => ({ id: c.id, name: c.name, status: c.status, audience: adminsOnly(c.config) ? "admins" : "everyone", opened_at: c.opened_at, closed_at: c.closed_at });

/** Everything the Quality Lead sees: settings, lists, progress, and each person's score. */
async function controlFor(cycle: CycleRow, r: Req) {
  const plan = planFor(r.people, cycle.config);
  // A closed cycle shows what was frozen when it closed; an earlier one is never reworked from today's records.
  const frozen = cycle.status === "Closed" && cycle.results?.people;
  const scored = frozen ? { people: cycle.results.people, assignments: cycle.results.assignments ?? [] } : await scoreCycle(cycle, plan, r.people);
  const names = new Map(r.people.users.map((u) => [u.id, u.name] as const));
  const sent = new Map<string, { assigned: number; sent: number }>();
  for (const a of scored.assignments as any[]) {
    const row = sent.get(a.rater_id) ?? { assigned: 0, sent: 0 };
    row.assigned += 1;
    if (a.submitted_at) row.sent += 1;
    sent.set(a.rater_id, row);
  }
  const manual = await all("SELECT ratee_id,metric_key,value,note FROM evaluation_numbers WHERE cycle_id=?", cycle.id);
  return {
    config: cycle.config,
    metrics: metrics.map((m) => ({
      key: m.key,
      label: m.label,
      class: m.class,
      kinds: m.kinds ?? null,
      unit: m.unit,
      direction: m.direction,
      target: targetOf(m, cycle.config),
      default_target: m.target,
      needs_bands: Boolean(m.needsBands),
      manual: Boolean(m.manual),
      ceiling: Boolean(m.ceiling),
      set_by: m.setBy,
      suggested: m.suggested ?? null,
      bands: bandsOf(m, cycle.config),
    })),
    // Whoever is not a reader sees how far it has got and the system numbers, never the ratings or what they average to.
    people: r.reads ? scored.people : (scored.people as any[]).map(withoutRatings),
    reads: r.reads,
    raters: [...sent.entries()]
      .map(([id, v]) => ({ id, name: names.get(id) ?? id, ...v }))
      .sort((a, b) => b.assigned - b.sent - (a.assigned - a.sent) || a.name.localeCompare(b.name)),
    assignments: (scored.assignments as any[]).map((a) => ({
      id: a.id,
      ratee_id: a.ratee_id,
      ratee_name: names.get(a.ratee_id) ?? a.ratee_id,
      rater_id: a.rater_id,
      rater_name: names.get(a.rater_id) ?? a.rater_id,
      relation: a.relation,
      sent: Boolean(a.submitted_at),
      answered: a.answered ?? 0,
    })),
    manual: (manual as any[]).map((m) => ({ ratee_id: m.ratee_id, metric_key: m.metric_key, value: Number(m.value), note: m.note ?? "" })),
    skipped: plan.skipped.map((s) => ({ ...s, name: names.get(s.id) ?? s.id })),
    notes: plan.notes,
    users: r.people.users
      .filter((u) => Number(u.active) === 1 || u.active === true)
      .map((u) => ({ id: u.id, name: u.name, roles: u.roles }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    frozen: Boolean(frozen),
  };
}

/** One person's answers, rater by rater, for the Quality Lead. Only sent evaluations are read. */
async function detailFor(cycle: CycleRow, rateeId: string) {
  const rows = await all(
    `SELECT a.id,a.relation,a.overall_comment,a.submitted_at,n.name rater_name FROM evaluation_assignments a JOIN users n ON n.id=a.rater_id
     WHERE a.cycle_id=? AND a.ratee_id=? AND a.submitted_at IS NOT NULL ORDER BY a.relation,n.name`,
    cycle.id,
    rateeId,
  );
  const answers = await all(
    `SELECT x.assignment_id,x.question_key,x.rating,x.comment FROM evaluation_answers x JOIN evaluation_assignments a ON a.id=x.assignment_id
     WHERE a.cycle_id=? AND a.ratee_id=? AND a.submitted_at IS NOT NULL`,
    cycle.id,
    rateeId,
  );
  const text = new Map(questions.map((q) => [q.key, q.text] as const));
  return rows.map((a: any) => ({
    relation: a.relation as Relation,
    rater_name: String(a.rater_name),
    overall_comment: a.overall_comment ?? "",
    answers: answers
      .filter((x: any) => x.assignment_id === a.id)
      .map((x: any) => ({ key: String(x.question_key), text: text.get(String(x.question_key)) ?? String(x.question_key), rating: x.rating === null ? null : Number(x.rating), comment: x.comment ?? "" })),
  }));
}

/**
 * Every sent evaluation of the cycle, one row per answered question (and one for the overall comment), for the Quality
 * Lead to take to the Google Sheet. Drafts are never in it. Read by managers only, and the read is logged (how many rows,
 * never what they say).
 */
async function responsesFor(cycle: CycleRow) {
  const rows = await all(
    `SELECT a.id,a.relation,a.ratee_class,a.overall_comment,a.submitted_at,r.name rater_name,e.name ratee_name
     FROM evaluation_assignments a JOIN users r ON r.id=a.rater_id JOIN users e ON e.id=a.ratee_id
     WHERE a.cycle_id=? AND a.submitted_at IS NOT NULL ORDER BY e.name,a.relation,r.name`,
    cycle.id,
  );
  const answers = await all(
    `SELECT x.assignment_id,x.question_key,x.rating,x.comment FROM evaluation_answers x JOIN evaluation_assignments a ON a.id=x.assignment_id
     WHERE a.cycle_id=? AND a.submitted_at IS NOT NULL`,
    cycle.id,
  );
  const order = new Map(questions.map((q, i) => [q.key, i] as const));
  const text = new Map(questions.map((q) => [q.key, q.text] as const));
  const out: { cycle: string; sent_at: string; rater: string; ratee: string; kind_of_work: string; relation: string; question: string; rating: number | null; comment: string }[] = [];
  for (const a of rows as any[]) {
    const base = {
      cycle: cycle.name,
      sent_at: a.submitted_at ? String(a.submitted_at) : "",
      rater: String(a.rater_name),
      ratee: String(a.ratee_name),
      kind_of_work: classLabel[a.ratee_class as EvalClass] ?? String(a.ratee_class),
      relation: relationLabel[a.relation as Relation] ?? String(a.relation),
    };
    const mine = (answers as any[]).filter((x) => x.assignment_id === a.id).sort((x, y) => (order.get(String(x.question_key)) ?? 99) - (order.get(String(y.question_key)) ?? 99));
    for (const x of mine) out.push({ ...base, question: text.get(String(x.question_key)) ?? String(x.question_key), rating: x.rating === null ? null : Number(x.rating), comment: x.comment ?? "" });
    if (a.overall_comment) out.push({ ...base, question: "Anything to add about this person (overall)", rating: null, comment: String(a.overall_comment) });
  }
  return out;
}

export async function GET(req: Request) {
  try {
    const u = await actor({ whileLocked: true });
    refuseDemo(u);
    await rateLimit("evaluation:" + u.id, 40, 60);
    const url = new URL(req.url);
    const manages = managesEvaluation(u.roles);
    const readerIds = manages ? await viewersSetting().catch(() => [] as string[]) : [];
    const reads = manages && readerIds.includes(u.id);
    let loaded: Promise<People> | null = null;
    const peopleOnce = () => {
      loaded = loaded ?? loadPeople();
      return loaded;
    };
    let cycle: CycleRow | null = null;
    let ready = true;
    try {
      cycle = await latestCycle();
    } catch (e) {
      // The evaluation's tables are not created yet: say so quietly instead of showing every member of staff a broken screen.
      if (!missingTable(e)) throw e;
      ready = false;
    }
    // The start the owner asked for (00:00 on 1 January 2027, Cairo): the first request after the time opens the evaluation.
    if (ready && (!cycle || cycle.status === "Draft" || (cycle.status === "Open" && adminsOnly(cycle.config)))) {
      try {
        if ((await startDueEvaluation()).started) cycle = await latestCycle();
      } catch (e: any) {
        console.error("evaluation automatic start failed:", e?.message ?? e);
      }
    }
    // While it is a trial for the administrators only, nobody else is told it exists (the managers see it, to run it).
    const trial = Boolean(cycle && cycle.status === "Open" && adminsOnly(cycle.config));
    if (cycle && !manages && !takesPart(cycle.config, u.roles)) cycle = null;
    const waiting = !cycle || cycle.status === "Draft" || trial ? await autoStartSetting().catch(() => null) : null;
    const out: Record<string, unknown> = {
      me: { id: u.id, manages, reads },
      cycle: cycle ? publicCycle(cycle) : null,
      mine: [],
      control: null,
      starts: waiting?.on ? { at: waiting.opensAtIso, name: waiting.name } : null,
      ...(manages && !ready ? { not_ready: true } : {}),
      // Whether every other page is hidden while the evaluation is open: the managers see it, and can switch it.
      ...(manages ? { focus: { on: await focusSetting().catch(() => true) } } : {}),
      ...(manages ? { readers: readersFor(u, readerIds, await peopleOnce()) } : {}),
    };
    if (!cycle) return Response.json(out, noStore);
    const people = await peopleOnce();
    const r: Req = { u, people, manages, reads };
    if (cycle.status !== "Draft" && takesPart(cycle.config, u.roles)) out.mine = await mineFor(cycle, r);
    if (manages && url.searchParams.get("view") === "control") out.control = await controlFor(cycle, r);
    if (manages && url.searchParams.get("view") === "tidy") out.tidy = cycle.status === "Open" ? await staleFor(cycle, people) : [];
    if (manages && url.searchParams.get("view") === "responses") {
      if (!reads) throw new Refusal("Only the people chosen to read the ratings can download them.", 403);
      const responses = await responsesFor(cycle);
      await db().batch([auditStmt(u, "Evaluation responses exported", cycle.id, { rows: responses.length })]);
      out.responses = responses;
    }
    if (manages && url.searchParams.get("person")) {
      if (!reads) throw new Refusal("Only the people chosen to read the ratings can open the answers.", 403);
      const person = clean(url.searchParams.get("person"), 80);
      await db().batch([auditStmt(u, "Evaluation answers read", cycle.id, { ratee: person })]);
      out.detail = await detailFor(cycle, person);
    }
    return Response.json(out, noStore);
  } catch (e: any) {
    return failure(e, "evaluation");
  }
}

const needCycle = (cycle: CycleRow | null, ...statuses: CycleRow["status"][]) => {
  ensure(cycle, "There is no evaluation yet.");
  ensure(statuses.includes(cycle!.status), `This only works while the evaluation is ${statuses.map((s) => s.toLowerCase()).join(" or ")}.`);
  return cycle!;
};

/** The answers a client sent, in the shape the rules check. Anything else in the body is ignored. */
function answersOf(raw: unknown): Record<string, Answer> {
  const out: Record<string, Answer> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [key, v] of Object.entries(raw as Record<string, any>)) {
    const rating = v?.rating === null || v?.rating === undefined || v?.rating === "" ? null : Number(v.rating);
    out[key] = { rating, comment: clean(v?.comment, 5000) };
  }
  return out;
}

export async function POST(req: Request) {
  try {
    const u = await actor({ whileLocked: true });
    refuseDemo(u);
    await rateLimit("evaluation-write:" + u.id, 90, 60);
    ensure(!req.headers.get("origin") || req.headers.get("origin") === new URL(req.url).origin, "Cross-site requests are not allowed.");
    const x = await req.json();
    const t = now();
    const manages = managesEvaluation(u.roles);
    const action = String(x.action || "");

    // ---- a rater's own answers --------------------------------------------------
    if (action === "save" || action === "submit") {
      const a: any = await stmt("SELECT * FROM evaluation_assignments WHERE id=?", String(x.assignment_id || "")).first();
      ensure(a && a.rater_id === u.id, "This evaluation is not yours to fill in.");
      const cycle = needCycle(await cycleById(String(a.cycle_id)), "Open");
      if (!takesPart(cycle.config, u.roles)) throw new Refusal("The evaluation is open to the administrators only for now. You will be told when it opens to you.", 403);
      ensure(!a.submitted_at, "You already sent this one. Ask the Quality Lead to reopen it if it needs a change.");
      const people = await loadPeople();
      const shown = shownFor(a, u, people);
      const posted = answersOf(x.answers);
      const send = action === "submit";
      // A send is checked on everything saved so far plus what came with it.
      const stored = await all("SELECT question_key,rating,comment FROM evaluation_answers WHERE assignment_id=?", a.id);
      const merged: Record<string, Answer> = Object.fromEntries(stored.map((s: any) => [String(s.question_key), { rating: s.rating === null ? null : Number(s.rating), comment: s.comment ?? "" }]));
      for (const [k, v] of Object.entries(posted)) merged[k] = v;
      const problem = checkAnswers(shown, merged, send);
      if (problem) throw new Refusal(problem);
      const overall = clean(x.overall_comment ?? a.overall_comment, maxOverallLength + 1);
      ensure(overall.length <= maxOverallLength, "Keep the overall comment under 2,000 characters.");
      const writes = Object.entries(posted).map(([key, v]) =>
        v.rating === null && v.comment === ""
          ? stmt("DELETE FROM evaluation_answers WHERE assignment_id=? AND question_key=?", a.id, key)
          : stmt(
              `INSERT INTO evaluation_answers(id,assignment_id,question_key,rating,comment,updated_at) VALUES(?,?,?,?,?,?)
               ON CONFLICT(assignment_id,question_key) DO UPDATE SET rating=excluded.rating,comment=excluded.comment,updated_at=excluded.updated_at`,
              uid("EVA"), a.id, key, v.rating, v.comment || null, t,
            ),
      );
      await db().batch([
        ...writes,
        stmt("UPDATE evaluation_assignments SET overall_comment=?,updated_at=?,submitted_at=? WHERE id=?", overall || null, t, send ? t : null, a.id),
        // Only that it happened: never the ratings or the comments.
        auditStmt(u, send ? "Evaluation sent" : "Evaluation saved", a.id, { cycle: cycle.id, ratee: a.ratee_id }),
      ]);
      return Response.json({ ok: true, sent: send });
    }

    // ---- everything else is the Quality Lead's ----------------------------------
    if (!manages) throw new Refusal("Only the Quality Lead and the administrators run the evaluation.", 403);

    // Switch the automatic start off or back on (it opens the evaluation by itself at the time set, once).
    if (action === "auto_start") {
      ensure(typeof x.on === "boolean", "Choose on or off.");
      const setting = await autoStartSetting();
      ensure(!setting.done, "The automatic start has already been used.");
      await db().batch([
        saveAutoStart(setting, { off: !x.on }, u.id, t),
        auditStmt(u, "Evaluation automatic start changed", "evaluation-auto-start", { on: x.on === true, opens_at: setting.opensAtIso }),
      ]);
      return Response.json({ ok: true });
    }

    // Hide the other pages from everyone while the evaluation is open, or show them again (the owner, 31 December 2026).
    if (action === "focus") {
      ensure(typeof x.on === "boolean", "Choose on or off.");
      await db().batch([
        saveSetting(focusKey, { off: !x.on }, u.id, t),
        auditStmt(u, "Evaluation hiding of the other pages changed", "evaluation-focus", { on: x.on === true }),
      ]);
      return Response.json({ ok: true });
    }

    // Who may read the ratings. With no list yet an administrator names the first readers; after that only the readers
    // change the list. The people chosen must be accounts that run the evaluation, so a reader can also run it.
    if (action === "readers_set") {
      const current = await viewersSetting();
      const admin = evaluationAdminRoles.some((role) => u.roles.includes(role));
      if (!(current.length ? current.includes(u.id) : admin)) throw new Refusal("Only the people who can read the ratings choose who else can.", 403);
      const ids = [...new Set((Array.isArray(x.ids) ? x.ids : []).map((v: unknown) => clean(v, 80)).filter(Boolean))] as string[];
      ensure(ids.length >= 1 && ids.length <= maxViewers, `Choose between 1 and ${maxViewers} people.`);
      const everyone = await loadPeople();
      for (const id of ids) {
        const p = everyone.users.find((q) => q.id === id);
        ensure(
          p && (Number(p.active) === 1 || (p.active as unknown) === true) && managesEvaluation(p.roles ?? []),
          "Each person chosen must be an active account that runs the evaluation (the Quality Lead or an administrator).",
        );
      }
      await db().batch([saveSetting(viewersKey, { ids }, u.id, t), auditStmt(u, "Evaluation readers changed", "evaluation-readers", { ids })]);
      return Response.json({ ok: true });
    }

    const cycle0 = await latestCycle();

    if (action === "cycle_create") {
      ensure(!cycle0 || cycle0.status === "Closed", "Finish or close the evaluation that is running first.");
      const name = clean(x.name, 120);
      ensure(name.length >= 3, "Give the evaluation a name.");
      const id = uid("EVC");
      await db().batch([
        stmt("INSERT INTO evaluation_cycles(id,name,status,config,created_by,created_at) VALUES(?,?,?,?,?,?)", id, name, "Draft", JSON.stringify({}), u.id, t),
        auditStmt(u, "Evaluation created", id, { name }),
      ]);
      return Response.json({ ok: true, id });
    }

    if (action === "settings") {
      const cycle = needCycle(cycle0, "Draft", "Open");
      const config: EvaluationConfig = { ...cycle.config };
      if (x.project_managers !== undefined) {
        const ids = [...new Set((Array.isArray(x.project_managers) ? x.project_managers : []).map((v: unknown) => clean(v, 80)).filter(Boolean))] as string[];
        const people = await loadPeople();
        const live = new Set(people.users.filter((p) => Number(p.active) === 1).map((p) => p.id));
        ensure(ids.every((id) => live.has(id)), "Choose people with an active account.");
        config.projectManagers = ids;
      }
      if (x.supervisor_managers !== undefined) {
        const ids = [...new Set((Array.isArray(x.supervisor_managers) ? x.supervisor_managers : []).map((v: unknown) => clean(v, 80)).filter(Boolean))] as string[];
        ensure(ids.length <= 5, "Name at most 5 people.");
        const people = await loadPeople();
        const live = new Set(people.users.filter((p) => Number(p.active) === 1).map((p) => p.id));
        ensure(ids.every((id) => live.has(id)), "Choose people with an active account.");
        config.supervisorManagers = ids;
      }
      if (x.ceiling_top !== undefined) config.ceilingTop = x.ceiling_top === true;
      if (x.coach_team !== undefined) {
        ensure(x.coach_team === "track" || x.coach_team === "kind", "Choose track or kind.");
        config.coachTeam = x.coach_team;
      }
      await db().batch([
        stmt("UPDATE evaluation_cycles SET config=? WHERE id=?", JSON.stringify(config), cycle.id),
        auditStmt(u, "Evaluation settings changed", cycle.id, { project_managers: config.projectManagers?.length ?? 0, supervisor_managers: config.supervisorManagers?.length ?? 0, ceiling_top: Boolean(config.ceilingTop), coach_team: config.coachTeam ?? "track" }, { config: cycle.config }),
      ]);
      return Response.json({ ok: true });
    }

    if (action === "set_target") {
      const cycle = needCycle(cycle0, "Draft", "Open");
      const m = metricByKey.get(String(x.metric_key || ""));
      ensure(m && !m.needsBands && m.direction === "higher", "That number's target is not changed here.");
      const v = Number(x.target);
      ensure(Number.isFinite(v) && v >= 0 && v <= 100, "A target is a percentage from 0 to 100.");
      const config = { ...cycle.config, targets: { ...(cycle.config.targets ?? {}), [m!.key]: v } };
      await db().batch([
        stmt("UPDATE evaluation_cycles SET config=? WHERE id=?", JSON.stringify(config), cycle.id),
        auditStmt(u, "Evaluation target changed", cycle.id, { metric: m!.key, target: v }, { target: targetOf(m!, cycle.config) }),
      ]);
      return Response.json({ ok: true });
    }

    if (action === "set_bands") {
      const cycle = needCycle(cycle0, "Draft", "Open");
      const m = metricByKey.get(String(x.metric_key || ""));
      ensure(m && m.needsBands, "That number's bands come from its target.");
      const bands = { direction: m!.direction, cutoffs: (Array.isArray(x.cutoffs) ? x.cutoffs : []).map(Number) };
      ensure(validBands(bands), m!.direction === "higher" ? "Each step must be lower than the one before it (5, 4, 3, 2)." : "Each step must be higher than the one before it (5, 4, 3, 2).");
      const config = { ...cycle.config, bands: { ...(cycle.config.bands ?? {}), [m!.key]: { ...bands, set_by: u.id, set_at: t } } };
      await db().batch([
        stmt("UPDATE evaluation_cycles SET config=? WHERE id=?", JSON.stringify(config), cycle.id),
        auditStmt(u, "Evaluation bands set", cycle.id, { metric: m!.key, bands }, { bands: cycle.config.bands?.[m!.key] ?? null }),
      ]);
      return Response.json({ ok: true });
    }

    if (action === "build_lists") {
      const cycle = needCycle(cycle0, "Draft", "Open");
      const people = await loadPeople();
      const plan = planFor(people, cycle.config);
      const existing = await all("SELECT ratee_id,rater_id FROM evaluation_assignments WHERE cycle_id=?", cycle.id);
      const have = new Set(existing.map((e: any) => `${e.ratee_id}\u0000${e.rater_id}`));
      const classOf = new Map(plan.ratees.map((p) => [p.id, p.class] as const));
      const fresh = plan.pairs.filter((p) => !have.has(`${p.ratee_id}\u0000${p.rater_id}`));
      // Drafts are rebuilt from nothing; once open, only people the lists missed are added, so nothing already answered is touched.
      const clear = cycle.status === "Draft" ? [stmt("DELETE FROM evaluation_assignments WHERE cycle_id=?", cycle.id)] : [];
      const rows = cycle.status === "Draft" ? plan.pairs : fresh;
      await db().batch([
        ...clear,
        ...rows.map((p) =>
          stmt(
            "INSERT OR IGNORE INTO evaluation_assignments(id,cycle_id,ratee_id,rater_id,relation,ratee_class,created_at) VALUES(?,?,?,?,?,?,?)",
            uid("EVR"), cycle.id, p.ratee_id, p.rater_id, p.relation, classOf.get(p.ratee_id)!, t,
          ),
        ),
        auditStmt(u, "Evaluation lists built", cycle.id, { people: plan.ratees.length, pairs: rows.length, skipped: plan.skipped.length }),
      ]);
      return Response.json({ ok: true, people: plan.ratees.length, added: rows.length, skipped: plan.skipped.length, notes: plan.notes });
    }

    // Take out the forms nobody has started that the rules no longer make. The client sends what it was shown; only those that are still stale go.
    if (action === "tidy_lists") {
      const cycle = needCycle(cycle0, "Open");
      const wanted = new Set((Array.isArray(x.ids) ? x.ids : []).map((v: unknown) => clean(v, 80)));
      const gone = (await staleFor(cycle, await loadPeople())).filter((s) => wanted.has(s.id));
      ensure(gone.length > 0, "There is nothing to remove.");
      await db().batch([
        ...gone.map((s) => stmt("DELETE FROM evaluation_assignments WHERE id=? AND submitted_at IS NULL", s.id)),
        auditStmt(u, "Evaluation forms removed by the rules", cycle.id, { removed: gone.length, pairs: gone.map((s) => ({ ratee: s.ratee_id, rater: s.rater_id })) }),
      ]);
      return Response.json({ ok: true, removed: gone.length });
    }

    if (action === "add_rater") {
      const cycle = needCycle(cycle0, "Draft", "Open");
      const people = await loadPeople();
      const plan = planFor(people, cycle.config);
      const ratee = plan.ratees.find((p) => p.id === String(x.ratee_id || ""));
      ensure(ratee, "That person is not part of the evaluation.");
      ensure(relations.includes(x.relation), "Choose how they know them.");
      const rater = people.users.find((p) => p.id === String(x.rater_id || "") && Number(p.active) === 1);
      ensure(rater, "Choose a rater with an active account.");
      ensure(rater!.id !== ratee!.id, "Nobody rates themselves.");
      await db().batch([
        stmt(
          "INSERT OR IGNORE INTO evaluation_assignments(id,cycle_id,ratee_id,rater_id,relation,ratee_class,created_at) VALUES(?,?,?,?,?,?,?)",
          uid("EVR"), cycle.id, ratee!.id, rater!.id, x.relation, ratee!.class, t,
        ),
        auditStmt(u, "Evaluation rater added", cycle.id, { ratee: ratee!.id, rater: rater!.id, relation: x.relation }),
      ]);
      return Response.json({ ok: true });
    }

    if (action === "remove_rater") {
      const cycle = needCycle(cycle0, "Draft", "Open");
      const a: any = await stmt("SELECT * FROM evaluation_assignments WHERE id=? AND cycle_id=?", String(x.assignment_id || ""), cycle.id).first();
      ensure(a, "That assignment is not in this evaluation.");
      ensure(!a.submitted_at, "They already sent this one. Reopen it first if it must go.");
      await db().batch([
        stmt("DELETE FROM evaluation_answers WHERE assignment_id=?", a.id),
        stmt("DELETE FROM evaluation_assignments WHERE id=?", a.id),
        auditStmt(u, "Evaluation rater removed", cycle.id, { ratee: a.ratee_id, rater: a.rater_id }),
      ]);
      return Response.json({ ok: true });
    }

    if (action === "cycle_open") {
      const cycle = needCycle(cycle0, "Draft");
      ensure(x.audience === undefined || x.audience === "everyone" || x.audience === "admins", "Choose who it opens for.");
      const trial = x.audience === "admins";
      const rows = await all("SELECT rater_id,COUNT(*) n FROM evaluation_assignments WHERE cycle_id=? GROUP BY rater_id", cycle.id);
      ensure(rows.length > 0, "Build the lists first: nobody has anyone to rate yet.");
      // A trial is told to the administrators only; nobody else hears of it until it opens to everyone.
      const config: EvaluationConfig = trial ? { ...cycle.config, audience: "admins" } : cycle.config;
      const told = trial ? new Set((await loadPeople()).users.filter((p) => takesPart(config, p.roles)).map((p) => p.id)) : null;
      const toTell = told ? rows.filter((r: any) => told.has(String(r.rater_id))) : rows;
      await db().batch([
        stmt("UPDATE evaluation_cycles SET status='Open',opened_at=?,config=? WHERE id=?", t, JSON.stringify(config), cycle.id),
        // Each rater hears once that it is open and how many people they have.
        ...openNotices(cycle.id, toTell as any[], t),
        auditStmt(u, trial ? "Evaluation opened to the administrators only" : "Evaluation opened", cycle.id, { raters: rows.length, told: toTell.length }),
      ]);
      return Response.json({ ok: true, raters: rows.length, told: toTell.length });
    }

    // The trial for the administrators only becomes the real thing: every other rater is told once.
    if (action === "cycle_widen") {
      const cycle = needCycle(cycle0, "Open");
      ensure(adminsOnly(cycle.config), "This evaluation is already open to everyone.");
      const wide = await widenStatements(cycle, u, t);
      await db().batch(wide.statements);
      return Response.json({ ok: true, raters: wide.raters });
    }

    if (action === "reopen") {
      const cycle = needCycle(cycle0, "Open");
      const a: any = await stmt("SELECT * FROM evaluation_assignments WHERE id=? AND cycle_id=?", String(x.assignment_id || ""), cycle.id).first();
      ensure(a && a.submitted_at, "That evaluation has not been sent.");
      await db().batch([
        stmt("UPDATE evaluation_assignments SET submitted_at=NULL,updated_at=? WHERE id=?", t, a.id),
        auditStmt(u, "Evaluation reopened", cycle.id, { ratee: a.ratee_id, rater: a.rater_id }),
      ]);
      return Response.json({ ok: true });
    }

    if (action === "set_number" || action === "clear_number") {
      const cycle = needCycle(cycle0, "Draft", "Open");
      const m = metricByKey.get(String(x.metric_key || ""));
      ensure(m && m.manual, "The system works that number out itself.");
      const people = await loadPeople();
      const ratee = planFor(people, cycle.config).ratees.find((p) => p.id === String(x.ratee_id || ""));
      ensure(ratee && ratee.class === m!.class, "That number is not part of this person's evaluation.");
      if (action === "clear_number") {
        await db().batch([stmt("DELETE FROM evaluation_numbers WHERE cycle_id=? AND ratee_id=? AND metric_key=?", cycle.id, ratee!.id, m!.key), auditStmt(u, "Evaluation number cleared", cycle.id, { ratee: ratee!.id, metric: m!.key })]);
        return Response.json({ ok: true });
      }
      const v = Number(x.value);
      ensure(Number.isFinite(v) && v >= 0 && v <= (m!.unit === "percent" ? 100 : 100000), m!.unit === "percent" ? "Enter a percentage from 0 to 100." : "Enter a number.");
      const note = clean(x.note, 500);
      await db().batch([
        stmt(
          `INSERT INTO evaluation_numbers(id,cycle_id,ratee_id,metric_key,value,note,entered_by,entered_at) VALUES(?,?,?,?,?,?,?,?)
           ON CONFLICT(cycle_id,ratee_id,metric_key) DO UPDATE SET value=excluded.value,note=excluded.note,entered_by=excluded.entered_by,entered_at=excluded.entered_at`,
          uid("EVN"), cycle.id, ratee!.id, m!.key, v, note || null, u.id, t,
        ),
        auditStmt(u, "Evaluation number entered", cycle.id, { ratee: ratee!.id, metric: m!.key, value: v }),
      ]);
      return Response.json({ ok: true });
    }

    if (action === "decide") {
      const cycle = needCycle(cycle0, "Draft", "Open");
      const people = await loadPeople();
      const ratee = planFor(people, cycle.config).ratees.find((p) => p.id === String(x.ratee_id || ""));
      ensure(ratee, "That person is not part of the evaluation.");
      if (x.decision === "clear") {
        await db().batch([stmt("DELETE FROM evaluation_decisions WHERE cycle_id=? AND ratee_id=?", cycle.id, ratee!.id), auditStmt(u, "Evaluation decision cleared", cycle.id, { ratee: ratee!.id })]);
        return Response.json({ ok: true });
      }
      ensure(x.decision === "ratings_only" || x.decision === "exclude", "Choose to score them from the ratings alone, or to leave them out.");
      const note = clean(x.note, 500);
      await db().batch([
        stmt(
          `INSERT INTO evaluation_decisions(id,cycle_id,ratee_id,decision,note,decided_by,decided_at) VALUES(?,?,?,?,?,?,?)
           ON CONFLICT(cycle_id,ratee_id) DO UPDATE SET decision=excluded.decision,note=excluded.note,decided_by=excluded.decided_by,decided_at=excluded.decided_at`,
          uid("EVD"), cycle.id, ratee!.id, x.decision, note || null, u.id, t,
        ),
        auditStmt(u, "Evaluation decision made", cycle.id, { ratee: ratee!.id, decision: x.decision }),
      ]);
      return Response.json({ ok: true });
    }

    if (action === "cycle_close") {
      const cycle = needCycle(cycle0, "Open");
      const people = await loadPeople();
      const scored = await scoreCycle(cycle, planFor(people, cycle.config), people);
      // Frozen: the closed results are these, whatever the records say later. Only counts and scores, never an answer.
      const results = { computed_at: t, people: scored.people, assignments: scored.assignments };
      await db().batch([
        stmt("UPDATE evaluation_cycles SET status='Closed',closed_at=?,results=? WHERE id=?", t, JSON.stringify(results), cycle.id),
        auditStmt(u, "Evaluation closed", cycle.id, { people: scored.people.length }),
      ]);
      return Response.json({ ok: true });
    }

    throw new Refusal("Choose an evaluation action.");
  } catch (e: any) {
    return failure(e, "evaluation");
  }
}
