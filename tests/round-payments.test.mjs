import test from "node:test";
import assert from "node:assert/strict";
import { calculatePayments, groupKinds, paymentRates, roundPaymentRoles } from "../lib/domain/round-payments.ts";

// Three made-up groups: O1 and O2 have an Outcome coach (A), S1 a Support coach (B) with a backup (C).
const groups = [
  { id: "O1", coach: "A", coordinator: "K1", supervisor: "V1" },
  { id: "O2", coach: "A", coordinator: "K2", supervisor: "V1" },
  { id: "S1", coach: "B", coordinator: "K1", supervisor: "V1" },
];
const assignments = [
  { group_id: "O1", user_id: "A", coach_type: "Outcome Coach", status: "Active" },
  { group_id: "O2", user_id: "A", coach_type: "Outcome Coach", status: "Active" },
  { group_id: "O2", user_id: "Z", coach_type: "Outcome Coach", status: "Removed" },
  { group_id: "S1", user_id: "B", coach_type: "Support Coach", status: "Active" },
  { group_id: "S1", user_id: "C", coach_type: "Backup Coach", status: "Active" },
];
const names = new Map([["A", "Amal"], ["B", "Bassem"], ["C", "Carim"], ["Z", "Zaki"], ["K1", "Kamal"], ["K2", "Karma"], ["V1", "Vera"]]);
const stu = (id, group_id, lifecycle = "Active", track = "Data Analytics") => ({ id, group_id, lifecycle, track });

test("only the administrators read what each person is owed, and the rates are the report's", () => {
  assert.deepEqual(roundPaymentRoles, ["Operations Systems / Admin"]);
  assert.deepEqual({ ...paymentRates }, { outcomeSession: 300, supportSession: 500, coachGraduate: 400, boostGraduate: 700, coordinatorGraduate: 75, supervisorGraduate: 40 });
});

test("a group with an active Support coach is a Support group, else with an Outcome coach an Outcome group", () => {
  const kinds = groupKinds([...groups, { id: "X" }], assignments);
  assert.deepEqual([kinds.get("O1"), kinds.get("S1"), kinds.get("X")], ["Outcome", "Support", "Other"]);
});

test("sessions: 300 in an Outcome group, 500 in a Support group, and the money moves to whoever held the session", () => {
  const sessions = [
    { group_id: "O1", coach_id: "A", month: "2026-10" },
    { group_id: "O1", coach_id: "A", month: "2026-11" },
    { group_id: "S1", coach_id: "B", month: "2026-10" },
    // A backup covers a Support session: paid at the group's rate, and it is theirs, not the Support coach's.
    { group_id: "S1", coach_id: "C", month: "2026-11" },
    // An earlier Outcome coach, since removed, held a session in O2: paid as an Outcome coach.
    { group_id: "O2", coach_id: "Z", month: "2026-10" },
    // No coach recorded: nobody to pay.
    { group_id: "O1", coach_id: null, month: "2026-10" },
    // A group outside the list (Industry, demo): not counted.
    { group_id: "IND", coach_id: "A", month: "2026-10" },
  ];
  const r = calculatePayments({ groups, assignments, sessions, students: [], graduated: new Set(), boost: new Set(), names });
  const by = Object.fromEntries(r.coaches.map((p) => [p.person_id, p]));
  assert.deepEqual([by.A.sessions, by.A.sessions_pay, by.A.covered], [2, 600, 0]);
  assert.deepEqual([by.B.sessions, by.B.sessions_pay], [1, 500]);
  assert.deepEqual([by.C.sessions, by.C.sessions_pay, by.C.covered], [1, 500, 1]);
  assert.deepEqual([by.Z.sessions, by.Z.sessions_pay], [1, 300]);
  assert.deepEqual(by.A.by_month, { "2026-10": 300, "2026-11": 300 });
  assert.deepEqual([r.held.total, r.held.outcome, r.held.support, r.held.covered, r.held.pay], [5, 3, 2, 1, 1900]);
  assert.equal(r.totals.sessions_pay, 1900);
});

test("commission: 400 a graduate of an Outcome group, 700 for the boost, none for ERP, Support groups or the closed out", () => {
  const students = [
    stu("g1", "O1"), stu("g2", "O1"), stu("g3", "O2"),
    stu("n1", "O1"), // not a graduate
    stu("erp", "O1", "Active", "Management & ERP"), // a graduate by its track, no coach commission
    stu("w1", "O1", "Withdrawn"), // graduated, then withdrawn: left out
    stu("c1", "O1", "Graduate Closed"), // closed as a graduate: still counts
    stu("s1", "S1"), stu("s2", "S1"), stu("s3", "S1"), // a Support group: coordinator and supervisor
    stu("lost", "NOGROUP"), // a group outside the list
  ];
  const graduated = new Set(["g1", "g2", "g3", "w1", "c1", "s1", "s2", "s3", "lost"]);
  const r = calculatePayments({ groups, assignments, sessions: [], students, graduated, boost: new Set(["g1", "w1", "n1"]), names });
  const A = r.coaches.find((p) => p.person_id === "A");
  // g1 boost 700, g2 400, g3 400, c1 400 = 1,900
  assert.deepEqual([A.graduates, A.boost, A.commission, A.total], [4, 1, 1900, 1900]);
  assert.deepEqual(A.groups.map((g) => [g.group_id, g.graduates, g.commission]), [["O1", 3, 1500], ["O2", 1, 400]]);
  assert.equal(r.coaches.find((p) => p.person_id === "B"), undefined, "a Support coach gets no commission");
  const K1 = r.coordinators.find((p) => p.person_id === "K1");
  assert.deepEqual([K1.graduates, K1.commission], [3, 225]);
  assert.deepEqual(r.supervisors.map((p) => [p.person_id, p.graduates, p.commission]), [["V1", 3, 120]]);
  assert.deepEqual({ ...r.graduates }, { coach: 4, boost: 1, boost_listed: 3, support_groups: 3, management_erp: 1, left_out: 1, no_group_type: 0 });
  assert.equal(r.totals.coach_commission + r.totals.coordinator_commission + r.totals.supervisor_commission, 1900 + 225 + 120);
  assert.equal(r.totals.total, 2245);
});

test("everyone is counted once: the people's totals add up to the totals", () => {
  const students = Array.from({ length: 12 }, (_, i) => stu("x" + i, i % 3 ? "O1" : "S1"));
  const sessions = Array.from({ length: 7 }, (_, i) => ({ group_id: i % 2 ? "O1" : "S1", coach_id: i % 2 ? "A" : "C", month: "2026-11" }));
  const r = calculatePayments({ groups, assignments, sessions, students, graduated: new Set(students.map((s) => s.id)), boost: new Set(), names });
  const sum = (list) => list.reduce((n, p) => n + p.total, 0);
  assert.equal(sum(r.coaches) + sum(r.coordinators) + sum(r.supervisors), r.totals.total);
  for (const p of [...r.coaches, ...r.coordinators, ...r.supervisors]) {
    assert.equal(p.groups.reduce((n, g) => n + g.sessions_pay + g.commission, 0), p.total, p.name + "'s groups add up to their total");
  }
});
