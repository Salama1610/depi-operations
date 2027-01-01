import test from "node:test";
import assert from "node:assert/strict";
import {
  adminsOnly, bandsFromTarget, bandsOf, checkAnswers, effectiveWeights, metricByKey, metricsFor, minExampleLength, planEvaluation, questions, questionsFor, resultLabel,
  scorePerson, scoreValue, takesPart, validBands, weightsFor, withoutRatings,
} from "../lib/domain/evaluation.ts";
import { computeNumbers } from "../lib/domain/evaluation-numbers.ts";
import { blankWorkspace, lockKeeps, lockedMessage } from "../lib/domain/evaluation-lock.ts";
import { autoStartFrom, autoStartValue, defaultAutoStart, focusOn, maxViewers, missingTable, startIsDue, viewersFrom } from "../lib/domain/evaluation-start.ts";

// ---------------------------------------------------------------- questions
test("everyone answers six questions, then those of their kind of work", () => {
  const n = (cls, opts) => questionsFor(cls, opts).length;
  assert.deepEqual([n("coach"), n("coordinator"), n("supervisor"), n("quality"), n("lead")], [11, 10, 10, 10, 10]);
  assert.equal(questions.length, 6 + 5 + 5 + 4 + 4 + 4, "the brief's 28 questions");
  assert.deepEqual(questionsFor("lead").slice(0, 6).map((q) => q.key.split(".")[0]), Array(6).fill("everyone"));
});

test("the coordinators' services question reaches only the supervisor of a service group, and never a coach", () => {
  const services = (cls, opts) => questionsFor(cls, opts).some((q) => q.key === "coordinator.services");
  assert.equal(services("coordinator", { serviceSupervisor: true }), true);
  assert.equal(services("coordinator", {}), false, "a peer or a coach is not shown it");
  assert.equal(services("coordinator", { serviceSupervisor: false }), false);
  assert.equal(questionsFor("coordinator", { serviceSupervisor: true }).length, 11);
  // No other kind of person has it, whoever asks.
  for (const cls of ["coach", "supervisor", "quality", "lead"]) assert.equal(services(cls, { serviceSupervisor: true }), false);
});

test("a 1 or a 2 cannot be sent without a comment that gives an example", () => {
  const shown = questionsFor("quality");
  const all = (rating, comment = "") => Object.fromEntries(shown.map((q) => [q.key, { rating, comment }]));
  assert.equal(checkAnswers(shown, all(4), true), null);
  assert.match(checkAnswers(shown, all(1), true), /1 or 2 needs a comment/);
  assert.match(checkAnswers(shown, all(2, "too short"), true), /1 or 2 needs a comment/, "fewer than " + minExampleLength + " characters is no example");
  assert.match(checkAnswers(shown, all(2, "   missed two sessions in a row   "), true) || "ok", /ok/, "a real example passes");
  assert.equal(checkAnswers(shown, all(2, "Missed the 4 Nov session without telling us."), true), null);
  // A draft may be half done, and a low rating may wait for its comment.
  assert.equal(checkAnswers(shown, { [shown[0].key]: { rating: 1, comment: "" } }, false), null);
  assert.match(checkAnswers(shown, { [shown[0].key]: { rating: 4, comment: "" } }, true), /Answer every question/);
  assert.match(checkAnswers(shown, { "coordinator.services": { rating: 3, comment: "" } }, false), /not part of this evaluation/, "an answer to a question they were not shown");
  assert.match(checkAnswers(shown, { [shown[0].key]: { rating: 6, comment: "" } }, false), /1 to 5/);
  assert.match(checkAnswers(shown, { [shown[0].key]: { rating: 3.5, comment: "" } }, false), /1 to 5/);
  assert.match(checkAnswers(shown, { [shown[0].key]: { rating: 3, comment: "x".repeat(1001) } }, false), /1,000/);
});

// ------------------------------------------------------------------ scoring
test("a number's score follows the brief's bands to the point", () => {
  const b = bandsFromTarget(metricByKey.get("graduation_team")); // target 85
  const at = (v) => scoreValue(v, b);
  assert.deepEqual([95, 100, 94.9, 85, 84.9, 75, 74.9, 65, 64.9, 0].map(at), [5, 5, 4, 4, 3, 3, 2, 2, 1, 1]);
  // 10 points or more above = 5; at target up to 10 above = 4; up to 10 below = 3; 10 to 20 below = 2; more than 20 below = 1.
  assert.equal(at(94.96), 5, "read to one decimal, as it is shown (95.0)");
});

test("lower-is-better numbers use bands the manager sets, and none until then", () => {
  const rejected = metricByKey.get("gigs_rejected");
  assert.equal(bandsOf(rejected, {}), null, "no bands, no score");
  assert.equal(bandsOf(metricByKey.get("session_rating"), {}), null);
  const bands = { direction: "lower", cutoffs: [5, 10, 20, 30] };
  assert.equal(validBands(bands), true);
  assert.deepEqual([0, 5, 5.1, 10, 20, 20.1, 30, 30.1].map((v) => scoreValue(v, bands)), [5, 5, 4, 4, 3, 2, 2, 1]);
  const config = { bands: { gigs_rejected: { ...bands, set_by: "m1" } } };
  assert.deepEqual(bandsOf(rejected, config), bands);
  // A band set the wrong way round, or with a repeated step, is not used.
  for (const bad of [{ direction: "lower", cutoffs: [5, 4, 3, 2] }, { direction: "higher", cutoffs: [4, 4, 3, 2] }, { direction: "up", cutoffs: [1, 2, 3, 4] }, { direction: "higher", cutoffs: [4, 3, 2] }, { direction: "higher", cutoffs: [4, 3, 2, "1"] }])
    assert.equal(validBands(bad), false, JSON.stringify(bad));
  assert.equal(bandsOf(rejected, { bands: { gigs_rejected: { direction: "lower", cutoffs: [5, 4, 3, 2] } } }), null, "an invalid band is ignored");
});

test("a 100% target cannot be beaten by 10 points: as written its best score is 4, and one switch lifts the scale a step", () => {
  const held = metricByKey.get("sessions_held");
  const asWritten = bandsFromTarget(held, {});
  assert.deepEqual([100, 99.9, 90, 89.9, 80, 79.9].map((v) => scoreValue(v, asWritten)), [4, 3, 3, 2, 2, 1]);
  const lifted = bandsFromTarget(held, { ceilingTop: true });
  assert.deepEqual([100, 99.9, 90, 89.9, 80, 79.9, 70, 69.9].map((v) => scoreValue(v, lifted)), [5, 4, 4, 3, 3, 2, 2, 1]);
  // A target under 100 is unchanged by the switch.
  assert.deepEqual(bandsFromTarget(metricByKey.get("attendance"), { ceilingTop: true }), bandsFromTarget(metricByKey.get("attendance"), {}));
  // A cycle's own target moves the bands with it.
  assert.deepEqual(bandsFromTarget(metricByKey.get("attendance"), { targets: { attendance: 60 } }).cutoffs, [70, 60, 50, 40]);
});

test("a thin group of raters gives its weight to the manager", () => {
  assert.deepEqual(effectiveWeights("coach", { manager: 2, worked_with: 5, team: 5 }), { system: 50, manager: 25, worked_with: 15, team: 10 });
  assert.deepEqual(effectiveWeights("coach", { manager: 2, worked_with: 5, team: 2 }), { system: 50, manager: 35, worked_with: 15, team: 0 });
  assert.deepEqual(effectiveWeights("coach", { manager: 1, worked_with: 2, team: 0 }), { system: 50, manager: 50, worked_with: 0, team: 0 });
  assert.deepEqual(effectiveWeights("supervisor", { manager: 1, worked_with: 9, team: 0 }), { system: 50, manager: 35, worked_with: 15, team: 0 }, "a supervisor with no coordinators");
  assert.deepEqual(weightsFor("quality"), { system: 50, manager: 40, worked_with: 0, team: 10 });
  assert.deepEqual(effectiveWeights("quality", { manager: 1, worked_with: 0, team: 3 }), { system: 50, manager: 40, worked_with: 0, team: 10 });
  assert.deepEqual(effectiveWeights("quality", { manager: 1, worked_with: 0, team: 2 }), { system: 50, manager: 50, worked_with: 0, team: 0 });
  for (const cls of ["coach", "coordinator", "supervisor", "quality", "lead"]) for (const c of [0, 1, 2, 3, 9]) {
    const w = effectiveWeights(cls, { manager: c, worked_with: c, team: c });
    assert.equal(w.system + w.manager + w.worked_with + w.team, 100, "the weights always add to 100");
  }
});

test("the words follow the score as it is shown, to one decimal", () => {
  assert.deepEqual([5, 4.5, 4.46, 4.44, 3.5, 3.46, 3.44, 2.5, 2.46, 2.44, 1].map(resultLabel), [
    "Excellent", "Excellent", "Excellent", "Good", "Good", "Good", "Needs improvement", "Needs improvement", "Needs improvement", "Below standard", "Below standard",
  ]);
});

const config = { bands: { gigs_rejected: { direction: "lower", cutoffs: [5, 10, 20, 30] }, session_rating: { direction: "higher", cutoffs: [4.5, 4, 3.5, 3] } } };
const system = (key, value) => ({ key, value, source: "system" });

test("a whole score: system 50, manager 25 (35 once the thin team's 10 moves), worked with 15", () => {
  const r = scorePerson({
    cls: "coach", kind: "Outcome", config,
    numbers: [system("graduation_outcome", 70), system("sessions_held", 100), system("attendance", 75), system("session_rating", 4.6), system("gigs_rejected", 8)],
    ratings: { manager: [4, 4], worked_with: [4, 4, 4], team: [3, 3] },
  });
  // In the order of the list: graduation 70 is at the contracted 70 -> 4; sessions 100 at target -> 4; gigs 8% rejected -> 4; attendance 75 is 5 above 70 -> 4; rating 4.6 -> 5: mean 3.8.
  assert.deepEqual(r.system.items.map((i) => i.score), [4, 4, 4, 4, 5]);
  assert.equal(r.system.score, 4.2);
  assert.deepEqual(r.ratings.manager, { count: 2, mean: 4, weight: 35 });
  assert.deepEqual(r.ratings.team, { count: 2, mean: 3, weight: 0 }, "two answers are too few: the team's 10 went to the manager");
  // (50 x 4.2 + 35 x 4 + 15 x 4) / 100 = 4.1
  assert.deepEqual([r.status, r.score, r.label], ["complete", 4.1, "Good"]);
});

test("the six numbers a coach is scored on depend on their kind of coaching", () => {
  assert.deepEqual(metricsFor("coach", "Outcome").map((m) => m.key), ["graduation_outcome", "sessions_held", "gigs_rejected", "attendance", "session_rating"]);
  assert.deepEqual(metricsFor("coach", "Support").map((m) => m.key), ["graduation_support", "attendance", "session_rating"]);
  assert.deepEqual(metricsFor("coach", "Management & ERP").map((m) => m.key), ["sessions_held", "attendance", "session_rating"]);
  assert.deepEqual(metricsFor("coordinator").map((m) => m.key), ["graduation_coordinator", "data_accuracy", "attendance_same_day", "overdue_tasks"]);
  assert.deepEqual(metricsFor("supervisor").map((m) => m.key), ["graduation_team", "coordinators_on_target"]);
  assert.deepEqual(metricsFor("quality").map((m) => m.key), ["review_days", "overturned"]);
  assert.deepEqual(metricsFor("lead").map((m) => m.key), [], "the leads have no system number");
  // Outcome 70 (the contracted target the report measures coaches against; the 85 internal target is the supervisors' team number), Support 70, coordinators 75, supervisors 85.
  assert.deepEqual(["graduation_outcome", "graduation_support", "graduation_coordinator", "graduation_team"].map((k) => metricByKey.get(k).target), [70, 70, 75, 85]);
});

test("a number with no value, or no bands yet, is left out and the score says so", () => {
  const r = scorePerson({ cls: "coach", kind: "Support", config: {}, numbers: [system("graduation_support", 80), system("attendance", 70)], ratings: { manager: [4], worked_with: [], team: [] } });
  // Support graduation 80 is 10 above 70 -> 5; attendance 70 at target -> 4; the rating has no value.
  assert.equal(r.system.score, 4.5);
  assert.deepEqual(r.system.items.map((i) => i.missing), [null, null, "value"]);
  assert.equal(r.status, "partial");
  assert.equal(r.score, 4.3, "(50 x 4.5 + 50 x 4) / 100");
  const withValue = scorePerson({ cls: "coach", kind: "Support", config: {}, numbers: [system("session_rating", 4.7)], ratings: { manager: [5], worked_with: [], team: [] } });
  assert.equal(withValue.system.items.find((i) => i.key === "session_rating").missing, "bands", "a rating needs the manager's bands first");
  assert.equal(withValue.system.items.find((i) => i.key === "session_rating").score, null);
});

test("someone with no system number is not scored as a zero: the Quality Lead decides", () => {
  const lead = { cls: "lead", kind: null, config: {}, numbers: [], ratings: { manager: [4], worked_with: [4, 5, 3], team: [5, 5, 4] } };
  const waiting = scorePerson(lead);
  assert.deepEqual([waiting.status, waiting.score, waiting.label], ["needs_decision", null, null]);
  const ratingsOnly = scorePerson({ ...lead, decision: "ratings_only" });
  // Manager 4 (25), worked with 4 (15), team 4.67 (10), no system part: (25 x 4 + 15 x 4 + 10 x 4.666..) / 50 = 4.13 -> 4.1
  assert.deepEqual([ratingsOnly.status, ratingsOnly.score, ratingsOnly.label], ["complete", 4.1, "Good"]);
  assert.equal(ratingsOnly.system.weight, 0);
  const left = scorePerson({ ...lead, decision: "exclude" });
  assert.deepEqual([left.status, left.score], ["excluded", null]);
  // A coach whose numbers all lack bands is in the same position.
  const noBands = scorePerson({ cls: "quality", kind: null, config: {}, numbers: [system("review_days", 2)], ratings: { manager: [4], worked_with: [], team: [4, 4, 4] } });
  assert.equal(noBands.status, "needs_decision");
});

test("Quality members: system 50, the Quality Lead 40, the team 10", () => {
  const withBands = { bands: { review_days: { direction: "lower", cutoffs: [2, 3, 5, 7] }, overturned: { direction: "lower", cutoffs: [0, 2, 5, 10] } } };
  const r = scorePerson({
    cls: "quality", kind: null, config: withBands,
    numbers: [system("review_days", 2.5), { key: "overturned", value: 1, source: "manual" }],
    ratings: { manager: [5], worked_with: [], team: [3, 4, 5] },
  });
  // 2.5 days -> 4; 1% -> 4; system 4. Manager 5 (40), team 4 (10): (50 x 4 + 40 x 5 + 10 x 4) / 100 = 4.4
  assert.deepEqual([r.system.score, r.score, r.label, r.status], [4, 4.4, "Good", "complete"]);
  assert.equal(r.ratings.worked_with.weight, 0);
});

test("with no rating from the manager the score is only a first reading", () => {
  const r = scorePerson({ cls: "coach", kind: "Support", config: {}, numbers: [system("graduation_support", 70), system("attendance", 70), system("session_rating", 4)], ratings: { manager: [], worked_with: [4, 4, 4], team: [4, 4, 4] } });
  assert.equal(r.status, "waiting");
  assert.ok(r.score !== null && r.notes.some((n) => /manager has not rated/.test(n)));
});

// ------------------------------------------------------------ who rates whom
const u = (id, roles, extra = {}) => ({ id, name: id.toUpperCase(), roles, active: 1, ...extra });
const users = [
  u("pm", ["Higher Board"]), u("po", ["Project Operations"]), u("cops", ["Coach Operations"]), u("ql", ["Quality Lead"]), u("admin", ["Operations Systems / Admin"]),
  u("qm1", ["Quality Member"]), u("qm2", ["Quality Member"]), u("qm3", ["Quality Member"]),
  u("sup1", ["Team Supervisor"]), u("sup2", ["Team Supervisor"]), u("sup0", ["Team Supervisor"]),
  u("kor1", ["Operations Coordinator"]), u("kor2", ["Operations Coordinator"]), u("kor3", ["Operations Coordinator"]), u("kor0", ["Operations Coordinator"]),
  u("A", ["Coach"]), u("B", ["Coach"]), u("C", ["Coach"]), u("E", ["Coach"]), u("X", ["Coach"]), u("Z", ["Coach"]), u("idle", ["Coach"]),
  u("DEMO-coach", ["Coach"]), u("gone", ["Coach"], { active: 0 }), u("system-unassigned", ["Coach"]),
];
const groups = [
  { id: "g1", track: "Data Analytics", coach: "A", coordinator: "kor1", supervisor: "sup1" },
  { id: "g2", track: "Data Analytics", coach: "B", coordinator: "kor2", supervisor: "sup1" },
  { id: "g3", track: "Digital Arts", coach: "C", coordinator: "kor3", supervisor: "sup2" },
  { id: "g4", track: "Management & ERP", coach: "E", coordinator: "kor1", supervisor: "sup2" },
  { id: "gi", track: "Data Analytics", coach: "A", coordinator: "kor3", supervisor: "sup2", delivery_model: "Industry" },
  { id: "DEMO-g", track: "Data Analytics", coach: "A", coordinator: "kor0", supervisor: "sup0" },
];
const assignments = [
  { group_id: "g1", user_id: "A", coach_type: "Outcome Coach", status: "Active" },
  { group_id: "g1", user_id: "X", coach_type: "Outcome Coach", status: "Removed" }, // replaced during the round
  { group_id: "g1", user_id: "Z", coach_type: "Backup Coach", status: "Active" }, // backups are not evaluated
  { group_id: "g2", user_id: "B", coach_type: "Outcome Coach", status: "Active" },
  { group_id: "g3", user_id: "C", coach_type: "Support Coach", status: "Active" },
  { group_id: "g4", user_id: "E", coach_type: "Provider Coach", status: "Active" },
];
const plan = planEvaluation(users, groups, assignments, { projectManagers: ["pm"] });
const ids = (cls) => plan.ratees.filter((r) => r.class === cls).map((r) => r.id).sort();
const raters = (ratee, relation) => plan.pairs.filter((p) => p.ratee_id === ratee && p.relation === relation).map((p) => p.rater_id).sort();

test("the lists are taken from the group assignments: replaced coaches stay, backups and unassigned coaches do not", () => {
  assert.deepEqual(ids("coach"), ["A", "B", "C", "E", "X"], "X was replaced during the round and is still evaluated; the backup Z is not");
  assert.deepEqual(ids("coordinator"), ["kor1", "kor2", "kor3"], "kor0 has only a demo group");
  assert.deepEqual(ids("supervisor"), ["sup1", "sup2"]);
  assert.deepEqual(ids("quality"), ["qm1", "qm2", "qm3"]);
  assert.deepEqual(ids("lead"), ["admin", "cops", "po", "ql"]);
  assert.ok(!plan.ratees.some((r) => ["pm", "Z", "idle", "DEMO-coach", "gone", "system-unassigned"].includes(r.id)), "the Project Manager only rates; demo, inactive and placeholder accounts are never in");
  assert.deepEqual(plan.skipped.map((s) => s.id).sort(), ["Z", "idle", "kor0", "sup0"], "a backup only, a coach with no group, a coordinator and a supervisor whose only group is a demo one");
  assert.equal(plan.ratees.find((r) => r.id === "A").kind, "Outcome");
  assert.equal(plan.ratees.find((r) => r.id === "C").kind, "Support");
  assert.equal(plan.ratees.find((r) => r.id === "E").kind, "Management & ERP");
  assert.deepEqual(plan.ratees.find((r) => r.id === "A").groups, ["g1"], "the Industry group is not part of it");
});

test("coaches are rated by Coach Operations, the coordinators of their groups and the coaches of their track", () => {
  assert.deepEqual(raters("A", "manager"), ["cops"]);
  assert.deepEqual(raters("A", "worked_with"), ["kor1"]);
  assert.deepEqual(raters("A", "team"), ["B", "X"], "the coaches of the Data Analytics track, the replaced one included");
  assert.deepEqual(raters("E", "team"), [], "the only ERP coach has no team");
  assert.deepEqual(raters("C", "team"), []);
  const byKind = planEvaluation(users, groups, assignments, { projectManagers: ["pm"], coachTeam: "kind" });
  assert.deepEqual(byKind.pairs.filter((p) => p.ratee_id === "A" && p.relation === "team").map((p) => p.rater_id).sort(), ["B", "X"], "by kind: the other Outcome coaches");
  assert.deepEqual(byKind.pairs.filter((p) => p.ratee_id === "C" && p.relation === "team").map((p) => p.rater_id), []);
});

test("coordinators are rated by their supervisors, the coaches of their groups and the coordinators who share a supervisor", () => {
  assert.deepEqual(raters("kor1", "manager"), ["sup1", "sup2"]);
  assert.deepEqual(raters("kor1", "worked_with"), ["A", "E", "X"], "the replaced coach worked with them; the backup did not count");
  assert.deepEqual(raters("kor1", "team"), ["kor2", "kor3"]);
  assert.deepEqual(raters("kor3", "manager"), ["sup2"]);
  assert.deepEqual(raters("kor3", "team"), ["kor1"]);
});

test("supervisors, Quality members and leads", () => {
  assert.deepEqual(raters("sup1", "manager"), ["po"]);
  assert.deepEqual(raters("sup1", "worked_with"), ["A", "B", "X"], "the coaches of their groups");
  assert.deepEqual(raters("sup1", "team"), ["kor1", "kor2"], "their coordinators");
  // Only the Quality team rates a Quality member.
  assert.deepEqual(raters("qm1", "manager"), ["ql"]);
  assert.deepEqual(raters("qm1", "team"), ["qm2", "qm3"]);
  assert.deepEqual(plan.pairs.filter((p) => p.ratee_id === "qm1").map((p) => p.rater_id).sort(), ["ql", "qm2", "qm3"]);
  // Leads: the Project Manager, the other leads, their own team.
  assert.deepEqual(raters("cops", "manager"), ["pm"]);
  assert.deepEqual(raters("cops", "worked_with"), ["admin", "po", "ql"]);
  assert.deepEqual(raters("cops", "team"), ["A", "B", "C", "E", "X"], "Coach Operations' team is the coaches");
  assert.deepEqual(raters("po", "team"), ["sup1", "sup2"]);
  assert.deepEqual(raters("ql", "team"), ["qm1", "qm2", "qm3"]);
  assert.deepEqual(raters("admin", "team"), [], "no team is defined for Operations Systems");
});

test("nobody rates themselves, a pair is kept once at its strongest relation, and only live accounts rate", () => {
  assert.ok(plan.pairs.every((p) => p.ratee_id !== p.rater_id));
  assert.equal(new Set(plan.pairs.map((p) => p.ratee_id + "|" + p.rater_id)).size, plan.pairs.length);
  assert.ok(plan.pairs.every((p) => !["DEMO-coach", "gone", "system-unassigned", "Z"].includes(p.rater_id)));
  // Someone who qualifies twice is kept once, at the relation that weighs most.
  const twice = planEvaluation(users, groups, assignments, { projectManagers: ["pm", "ql"] });
  const of = (ratee, relation) => twice.pairs.filter((p) => p.ratee_id === ratee && p.relation === relation).map((p) => p.rater_id).sort();
  assert.deepEqual(of("cops", "manager"), ["pm", "ql"]);
  assert.deepEqual(of("cops", "worked_with"), ["admin", "po"], "the Quality Lead is already the manager, so not also 'worked with'");
  // A person who is both a coordinator and a coach is evaluated once, as a coordinator.
  const both = planEvaluation([...users, u("dual", ["Operations Coordinator", "Coach"])], [{ id: "d1", track: "T", coach: "dual", coordinator: "dual", supervisor: "sup1" }, { id: "d2", track: "T", coach: "A", coordinator: "kor1", supervisor: "sup1" }], [{ group_id: "d2", user_id: "A", coach_type: "Outcome Coach", status: "Active" }]);
  assert.equal(both.ratees.find((r) => r.id === "dual").class, "coordinator", "one class per person, the coordinator's before the coach's");
  assert.equal(both.pairs.filter((p) => p.ratee_id === "kor1" && p.rater_id === "sup1").length, 1);
  // The Project Manager has to be named, as they are not a role of the system.
  assert.deepEqual(planEvaluation(users, groups, assignments, {}).notes, ["No Project Manager is named, so the leads have no manager to rate them."]);
  assert.deepEqual(plan.notes, []);
});

// ---------------------------------------------------------- the system numbers
test("the system numbers are worked out from the rows read, person by person", () => {
  const ratees = plan.ratees;
  const standing = new Map([["g1", { students: 20, graduates: 16 }], ["g2", { students: 10, graduates: 5 }], ["g3", { students: 10, graduates: 8 }], ["g4", { students: 12, graduates: 12 }]]);
  const out = computeNumbers({
    ratees, groups, standing,
    sessions: [{ coach_id: "A", held: 7, scheduled: 8 }, { coach_id: "B", held: 8, scheduled: 8 }],
    attendance: [{ coach_id: "A", present: 105, marked: 140 }],
    ratingRows: [{ coach_id: "A", satisfaction: 5, clarity: 4, usefulness: 5 }, { coach_id: "A", satisfaction: 4, clarity: 4, usefulness: "x" }, { coach_id: "C", satisfaction: 3, clarity: 3, usefulness: 3 }],
    gigs: [{ coach_id: "A", reviewed: 25, rejected: 3 }],
    tasks: [{ owner: "kor1", overdue: 7 }],
    sameDay: [{ coordinator_id: "kor1", held: 16, same_day: 12 }],
    reviews: [{ reviewer: "qm1", given: 40, days: 100 }],
    erp: [{ coach_id: "E", scheduled: 12, held: 11, present: 90, possible: 144 }],
  });
  const of = (id, key) => out.get(id)?.find((n) => n.key === key);
  assert.deepEqual(of("A", "graduation_outcome"), { key: "graduation_outcome", value: 80, source: "system", detail: "16 / 20" });
  assert.equal(of("A", "sessions_held").value, 87.5);
  assert.equal(of("A", "attendance").value, 75);
  assert.equal(of("A", "session_rating").value, 4.4, "the mean of 5, 4, 5, 4, 4 (a rating that is not 1 to 5 is skipped)");
  assert.equal(of("A", "gigs_rejected").value, 12);
  assert.equal(of("B", "sessions_held").value, 100);
  assert.equal(of("B", "attendance"), undefined, "no register read, no number");
  assert.equal(of("C", "graduation_support").value, 80);
  assert.equal(of("C", "sessions_held"), undefined, "a Support coach is not scored on it");
  assert.equal(of("C", "session_rating").value, 3);
  // The ERP coach comes from the workbook's sessions and registers.
  assert.equal(of("E", "sessions_held").value, 91.7);
  assert.equal(of("E", "attendance").value, 62.5);
  assert.equal(of("E", "graduation_outcome"), undefined);
  // Coordinators.
  assert.equal(of("kor1", "graduation_coordinator").value, 87.5, "(16 + 12) of (20 + 12) over their two groups");
  assert.equal(of("kor1", "attendance_same_day").value, 75);
  assert.equal(of("kor1", "overdue_tasks").value, 7);
  assert.equal(of("kor2", "overdue_tasks").value, 0, "no overdue task is a real zero");
  assert.equal(of("kor1", "data_accuracy"), undefined, "the system cannot work it out");
  // Supervisors: team graduation, and how many of their coordinators are at 75% or more (over each coordinator's whole caseload).
  assert.equal(of("sup1", "graduation_team").value, 70);
  assert.equal(of("sup1", "coordinators_on_target").value, 50, "kor1 at 87.5% yes, kor2 at 50% no");
  assert.equal(of("sup2", "coordinators_on_target").value, 100);
  // Quality members: days per review.
  assert.equal(of("qm1", "review_days").value, 2.5);
  assert.equal(of("qm2", "review_days"), undefined);
  assert.equal(of("po", "graduation_team"), undefined, "a lead has none");
});

// ------------------------------------------- the pieces the route builds on
import { erpRows } from "../lib/domain/evaluation-numbers.ts";
import { serviceSupervisorOf } from "../lib/domain/evaluation.ts";

test("only the supervisor of a service group is shown the coordinators' services question", () => {
  const groups = [
    { id: "ALX5_DRT1_S1", coordinator: "kor1", supervisor: "sup1" },
    { id: "G-plain", coordinator: "kor1", supervisor: "sup2" },
    { id: "G-other", coordinator: "kor2", supervisor: "sup2" },
  ];
  const service = (id) => id === "ALX5_DRT1_S1";
  const sup = (id, roles = ["Team Supervisor"]) => ({ id, roles });
  assert.equal(serviceSupervisorOf(groups, "kor1", sup("sup1"), service), true);
  assert.equal(serviceSupervisorOf(groups, "kor1", sup("sup2"), service), false, "supervises only a group that buys no services");
  assert.equal(serviceSupervisorOf(groups, "kor2", sup("sup2"), service), false);
  assert.equal(serviceSupervisorOf(groups, "kor1", { id: "sup1", roles: ["Coach"] }, service), false, "holding the group's name is not holding the role");
  assert.equal(serviceSupervisorOf(groups, "kor1", sup("A", ["Coach"]), service), false, "a coach never");
});

test("the Management & ERP coaches' numbers come from the workbook's sessions and registers", () => {
  const pay = {
    dates: ["d1", "d2", "d3", "d4", "d5", "d6"],
    groups: [{ group: "E1", trainer: "Sheet Name" }, { group: "E2", trainer: "Sheet Name" }, { group: "E3", trainer: "Nobody Here" }],
    covers: [{ group: "E1", covered_by: "Someone Else" }, { group: "E1", covered_by: "Sheet Name" }, { group: "E2", covered_by: "Someone Else" }],
    people: [{ name: "Sheet Name", system_name: "Account Name" }],
  };
  const attendance = {
    dates: ["d1", "d2", "d3", "d4", "d5", "d6"],
    students: [{ group: "E1", p: "111000" }, { group: "E1", p: "000000" }, { group: "E2", p: "101010" }, { group: "E3", p: "111111" }],
  };
  const rows = erpRows(pay, attendance, new Map([["account name", "U-ERP"]]));
  // Two groups of six sessions; two handed to someone else (the cover by the trainer themselves is not a hand-over).
  assert.deepEqual(rows, [{ coach_id: "U-ERP", scheduled: 12, held: 10, present: 6, possible: 18 }], "a trainer with no account here gets no row");
  assert.deepEqual(erpRows(null, attendance, new Map()), []);
  assert.deepEqual(erpRows(pay, null, new Map([["account name", "U-ERP"]])), [{ coach_id: "U-ERP", scheduled: 12, held: 10, present: 0, possible: 0 }]);
  // Which turns into a score only where there is something to divide.
  const numbers = computeNumbers({
    ratees: [{ id: "U-ERP", class: "coach", kind: "Management & ERP", groups: ["E1", "E2"], team: "Management & ERP" }],
    groups: [], standing: new Map(), sessions: [], attendance: [], ratingRows: [], gigs: [], tasks: [], sameDay: [], reviews: [], erp: rows,
  });
  assert.deepEqual(numbers.get("U-ERP").map((n) => [n.key, n.value]), [["sessions_held", 83.3], ["attendance", 33.3]]);
});

// --------------------------------------------------------- the two readings the 31 December audit corrected
test("a coach who was replaced and whose account is now closed is still evaluated, but cannot rate", () => {
  const withClosed = planEvaluation(
    [...users, u("X2", ["Coach"], { active: 0 })],
    groups,
    [...assignments, { group_id: "g1", user_id: "X2", coach_type: "Outcome Coach", status: "Removed" }],
    { projectManagers: ["pm"] },
  );
  const x2 = withClosed.ratees.find((r) => r.id === "X2");
  assert.ok(x2 && x2.class === "coach" && x2.kind === "Outcome" && x2.groups.join() === "g1", "evaluated like any replaced coach");
  const raterIds = new Set(withClosed.pairs.map((p) => p.rater_id));
  assert.ok(!raterIds.has("X2"), "a closed account is never asked to rate");
  assert.deepEqual(withClosed.pairs.filter((p) => p.ratee_id === "X2" && p.relation === "manager").map((p) => p.rater_id), ["cops"]);
  assert.ok(withClosed.pairs.some((p) => p.ratee_id === "X2" && p.relation === "worked_with" && p.rater_id === "kor1"), "the coordinator of their group rates them");
  // A closed account with no group of its own is still left out, and so is a closed lead or supervisor.
  const others = planEvaluation([...users, u("oldpo", ["Project Operations"], { active: 0 }), u("oldsup", ["Team Supervisor"], { active: 0 })], groups, assignments, { projectManagers: ["pm"] });
  assert.ok(!others.ratees.some((r) => ["gone", "oldpo", "oldsup"].includes(r.id)));
});

test("coordinators in the same team are those with the same Team field; the shared supervisor is the fallback", () => {
  const team = (id, name) => u(id, ["Operations Coordinator"], { team: name });
  const teamUsers = [
    u("po", ["Project Operations"]), u("cops", ["Coach Operations"]), u("ql", ["Quality Lead"]), u("pm", ["Higher Board"]),
    u("s1", ["Team Supervisor"]), u("s2", ["Team Supervisor"]),
    team("k1", "Target Team"), team("k2", "Target Team"), team("k3", "Service Team"), team("k4", "Target Team"), u("k5", ["Operations Coordinator"]), u("k6", ["Operations Coordinator"]),
    u("c1", ["Coach"]),
  ];
  const teamGroups = [
    { id: "t1", track: "T", coach: "c1", coordinator: "k1", supervisor: "s1" },
    { id: "t2", track: "T", coach: "c1", coordinator: "k2", supervisor: "s2" }, // another supervisor, same team as k1
    { id: "t3", track: "T", coach: "c1", coordinator: "k3", supervisor: "s1" }, // the same supervisor, another team
    { id: "t4", track: "T", coach: "c1", coordinator: "k4", supervisor: "s2" },
    { id: "t5", track: "T", coach: "c1", coordinator: "k5", supervisor: "s1" }, // no team set: placed by supervisor
    { id: "t6", track: "T", coach: "c1", coordinator: "k6", supervisor: "s1" },
  ];
  const pl = planEvaluation(teamUsers, teamGroups, [], { projectManagers: ["pm"] });
  const peers = (id) => pl.pairs.filter((p) => p.ratee_id === id && p.relation === "team").map((p) => p.rater_id).sort();
  assert.deepEqual(peers("k1"), ["k2", "k4"], "the Target Team, whoever supervises them; not k3 (Service Team) though they share a supervisor");
  assert.deepEqual(peers("k3"), [], "alone in the Service Team");
  assert.deepEqual(peers("k5"), ["k1", "k3", "k6"], "no team set: the coordinators who share a supervisor");
});

// ---------------------------------------------------------------- the automatic start (31 Dec 2026)
test("the evaluation opens at 00:00 on 1 January 2027 in Cairo unless the schedule says otherwise", () => {
  const s = autoStartFrom(null);
  assert.equal(s.opensAtIso, "2026-12-31T22:00:00.000Z", "00:00 in Cairo is 22:00 UTC in winter");
  assert.equal(s.id, "EVC-AUTO-20270101", "the cycle it makes is named after the day, so two triggers make one");
  assert.equal(s.name, defaultAutoStart.name);
  assert.equal(s.on, true);
  assert.equal(startIsDue(s, Date.parse("2026-12-31T21:59:59Z")), false);
  assert.equal(startIsDue(s, Date.parse("2026-12-31T22:00:00Z")), true);
  assert.equal(startIsDue(s, Date.parse("2027-02-01T00:00:00Z")), true, "late is still due: the first request after the time opens it");
});

test("the stored schedule is read from text or from an object, and anything unreadable falls back to the default", () => {
  assert.equal(autoStartFrom(JSON.stringify({ opens_at: "2027-01-02T00:00:00+02:00" })).opensAtIso, "2027-01-01T22:00:00.000Z");
  assert.equal(autoStartFrom({ opens_at: "2027-01-02T00:00:00+02:00" }).id, "EVC-AUTO-20270102");
  for (const bad of ["", "not json", "[]", 42, { opens_at: "yesterday-ish" }, { name: "x" }]) {
    const s = autoStartFrom(bad);
    assert.equal(s.opensAtIso, "2026-12-31T22:00:00.000Z", String(bad));
    assert.equal(s.name, defaultAutoStart.name);
  }
  assert.equal(autoStartFrom({ name: "Round 5 evaluation" }).name, "Round 5 evaluation");
});

test("switching the start off, and using it up, both stop it, and a used schedule cannot be switched back on", () => {
  const base = autoStartFrom(null);
  const off = autoStartFrom(autoStartValue(base, { off: true }));
  assert.equal(off.on, false);
  assert.equal(startIsDue(off, Date.parse("2030-01-01T00:00:00Z")), false);
  const on = autoStartFrom(autoStartValue(off, { off: false }));
  assert.equal(on.on, true);
  const used = autoStartFrom(autoStartValue(on, { done: "EVC-AUTO-20270101" }));
  assert.equal(used.on, false);
  assert.equal(used.done, "EVC-AUTO-20270101");
  assert.equal(autoStartFrom(autoStartValue(used, {})).done, "EVC-AUTO-20270101", "a later write keeps the mark");
  assert.equal(autoStartFrom({ off: true }).on, false);
});

test("a table that does not exist yet is recognised in SQLite and PostgreSQL, and other errors are not hidden", () => {
  assert.equal(missingTable(new Error("no such table: evaluation_cycles")), true);
  assert.equal(missingTable(new Error('relation "public.evaluation_cycles" does not exist')), true);
  assert.equal(missingTable({ message: "failed", code: "42P01" }), true);
  assert.equal(missingTable(new Error("syntax error at or near SELECT")), false);
  assert.equal(missingTable(new Error("connection refused")), false);
  assert.equal(missingTable(null), false);
});

test("the other pages are hidden while an evaluation is open, unless a manager switched that off", () => {
  assert.equal(focusOn(null), true, "on by default");
  assert.equal(focusOn(undefined), true);
  assert.equal(focusOn({}), true);
  assert.equal(focusOn("not json"), true);
  assert.equal(focusOn(JSON.stringify({ off: false })), true);
  assert.equal(focusOn({ off: true }), false);
  assert.equal(focusOn(JSON.stringify({ off: true })), false);
});

// ---------------------------------------------------------------- the trial for the administrators only
test("a trial is open to the administrators only; anything else is open to everyone", () => {
  const admin = ["Operations Systems / Admin"];
  const staff = [["Coach"], ["Quality Lead"], ["Project Operations"], ["Operations Coordinator", "Coach"], []];
  assert.equal(adminsOnly({ audience: "admins" }), true);
  for (const config of [{}, null, undefined, { audience: "everyone" }, { audience: "" }]) {
    assert.equal(adminsOnly(config), false);
    for (const roles of [admin, ...staff]) assert.equal(takesPart(config, roles), true, "an ordinary cycle is for everyone");
  }
  assert.equal(takesPart({ audience: "admins" }, admin), true);
  assert.equal(takesPart({ audience: "admins" }, ["Coach", "Operations Systems / Admin"]), true, "an administrator who is also a coach takes part");
  for (const roles of staff) assert.equal(takesPart({ audience: "admins" }, roles), false, roles.join("+") + " waits for the real start");
});

// ---------------------------------------------------------------- who reads the ratings (1 January 2027)
test("the ratings can be read only by the people named, and by nobody until someone is named", () => {
  assert.deepEqual(viewersFrom(undefined), []);
  assert.deepEqual(viewersFrom("not json"), []);
  assert.deepEqual(viewersFrom({ ids: "U1" }), [], "a list that is not a list names nobody");
  assert.deepEqual(viewersFrom(JSON.stringify({ ids: ["U1", "U2", "U1", "", 7, null] })), ["U1", "U2"], "stored as text, without repeats or junk");
  assert.equal(viewersFrom({ ids: Array.from({ length: 20 }, (_, i) => "U" + i) }).length, maxViewers, "a short list");
});

test("someone who may not read the ratings still sees how far it has got and the system numbers, but no score or average", () => {
  const full = scorePerson({ cls: "coach", kind: "Support", config: {}, numbers: [system("graduation_support", 80)], ratings: { manager: [4, 5], worked_with: [3], team: [] } });
  assert.ok(full.score !== null && full.ratings.manager.mean !== null, "the person has a score to hide");
  const person = { id: "U1", name: "Someone", score: full };
  const masked = withoutRatings(person);
  assert.equal(masked.score.score, null);
  assert.equal(masked.score.label, null);
  for (const r of ["manager", "worked_with", "team"]) assert.equal(masked.score.ratings[r].mean, null, r + " average is hidden");
  assert.equal(masked.score.ratings.manager.count, 2, "how many have answered stays");
  assert.equal(masked.score.ratings.manager.weight, full.ratings.manager.weight, "the weights stay");
  assert.equal(masked.score.status, full.status);
  assert.equal(masked.score.system.score, full.system.score, "a system number is not a rating");
  assert.deepEqual(masked.score.system.items, full.system.items);
  assert.equal(masked.name, "Someone");
  assert.notEqual(person.score.score, null, "the original is not changed");
  assert.equal(JSON.stringify(masked).includes(String(full.score)), false, "the score appears nowhere in what is sent");
});

// ---------------------------------------------------------------- the supervisors' manager (1 January 2027)
test("the supervisors are under Project Operations, never under an administrator who also holds that role", () => {
  const both = planEvaluation([...users, u("poadm", ["Project Operations", "Operations Systems / Admin"])], groups, assignments, { projectManagers: ["pm"] });
  const of = (ratee, relation) => both.pairs.filter((p) => p.ratee_id === ratee && p.relation === relation).map((p) => p.rater_id).sort();
  assert.deepEqual(of("sup1", "manager"), ["po"], "only Project Operations who is not an administrator manages the supervisors");
  assert.deepEqual(of("sup2", "manager"), ["po"]);
  assert.ok(!both.pairs.some((p) => p.rater_id === "poadm" && ["sup1", "sup2"].includes(p.ratee_id)), "the administrator rates no supervisor");
  assert.ok(!both.pairs.some((p) => p.ratee_id === "poadm" && ["sup1", "sup2"].includes(p.rater_id)), "no supervisor rates the administrator as their Project Operations");
  assert.ok(both.pairs.some((p) => p.ratee_id === "po" && p.rater_id === "sup1" && p.relation === "team"), "the supervisors still rate Project Operations");
  assert.ok(both.pairs.some((p) => p.ratee_id === "poadm" && p.rater_id === "po" && p.relation === "worked_with"), "the administrator is still a lead, rated by the other leads");
});

test("a named supervisors' manager is the only one: another Project Operations account neither rates them nor is rated by them", () => {
  const more = [...users, u("po2", ["Project Operations"]), u("taha", ["Higher Board"])];
  const plan = (names) => planEvaluation(more, groups, assignments, { projectManagers: ["pm"], supervisorManagers: names });
  const of = (p, ratee, relation) => p.pairs.filter((x) => x.ratee_id === ratee && x.relation === relation).map((x) => x.rater_id).sort();
  const named = plan(["po2"]);
  assert.deepEqual(of(named, "sup1", "manager"), ["po2"], "only the named person manages them");
  assert.deepEqual(of(named, "sup2", "manager"), ["po2"]);
  assert.ok(!named.pairs.some((x) => x.rater_id === "po" && ["sup1", "sup2"].includes(x.ratee_id)), "Project Operations who is not named does not manage them");
  assert.ok(named.pairs.some((x) => x.rater_id === "sup1" && x.ratee_id === "po2" && x.relation === "team"), "the supervisors rate the named person, a lead");
  assert.ok(!named.pairs.some((x) => ["sup1", "sup2"].includes(x.rater_id) && x.ratee_id === "po"), "and not the Project Operations account that is not named");
  const outsider = plan(["taha"]);
  assert.deepEqual(of(outsider, "sup1", "manager"), ["taha"], "whoever is named, whatever role they hold");
  assert.ok(!outsider.pairs.some((x) => ["po", "po2"].includes(x.rater_id) && ["sup1", "sup2"].includes(x.ratee_id)), "and no Project Operations account beside them");
  assert.ok(!outsider.pairs.some((x) => x.ratee_id === "taha"), "someone who is not a lead only rates, as the Project Manager does");
  const empty = plan([]);
  assert.deepEqual(of(empty, "sup1", "manager"), ["po", "po2"], "nobody named: the Project Operations accounts that are not administrators");
  const gone = plan(["nobody-here"]);
  assert.deepEqual(of(gone, "sup1", "manager"), ["po", "po2"], "a name that is not an account is ignored");
});

// ---------------------------------------------------------------- the stronger lock (1 January 2027)
test("a locked workspace carries the account and the programme's settings, and no record of any kind", () => {
  const full = {
    user: { id: "u1" }, lite: true, workspaceMode: "production", serverTime: "now", teamCoordinators: null,
    students: [{ id: "S1" }], groups: [{ id: "G1" }], tasks: [1], audit: [1], staff: [1], accounts: [1], purchasedStudents: ["S1"], aListAddedLater: [1],
    tracks: [{ id: "T" }], taskBank: [1], gates: [1], fxRates: [1], policies: [1], roles: ["Coach"],
  };
  const blank = blankWorkspace(full);
  for (const key of ["students", "groups", "tasks", "audit", "staff", "accounts", "purchasedStudents", "aListAddedLater"]) assert.deepEqual(blank[key], [], key + " is emptied, a list added later included");
  for (const key of lockKeeps) assert.deepEqual(blank[key], full[key], key + " is the programme's setting, so it stays");
  assert.deepEqual(blank.user, { id: "u1" });
  assert.equal(blank.lite, true);
  assert.equal(blank.teamCoordinators, null);
  assert.equal(full.students.length, 1, "the original is not changed");
  assert.match(lockedMessage, /Everything else is closed/);
});
