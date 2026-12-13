import test from "node:test";
import assert from "node:assert/strict";
import { cleanErpAttendance, cleanErpPay, erpAttendance, erpPay, erpRates } from "../lib/domain/round-payments-erp.ts";

// Two made-up groups over three sessions. Anna trains G1 and Basil trains G2.
// Carla covered Anna's second session; Basil also ran the discussion day.
const payData = {
  dates: ["2026-10-21", "2026-10-28", "2026-11-04"],
  groups: [
    { group: "G1", trainer: "Anna" },
    { group: "G2", trainer: "Basil" },
  ],
  covers: [{ group: "G1", date: "2026-10-28", trainer: "Anna", covered_by: "Carla" }],
  people: [
    { name: "Anna", sheet_sessions: 2000, sheet_discussion: 0, sheet_total: 2000 },
    { name: "Basil ", system_name: "Basel", sheet_sessions: 3000, sheet_discussion: 2000, sheet_total: 5000 },
    { name: "Carla", sheet_sessions: 1000, sheet_discussion: 0, sheet_total: 1000 },
  ],
};

test("the ERP rate is 1,000 for each session held and 2,000 for the discussion day", () => {
  assert.deepEqual({ ...erpRates }, { session: 1000, discussion: 2000 });
});

test("ERP coach pay: each session goes to whoever held it, and every total equals the workbook's", () => {
  const r = erpPay(cleanErpPay(payData), { userNames: new Set(["anna", "basel"]), systemCoach: new Map([["G1", "Anna"], ["G2", "Basil"]]) });
  const by = Object.fromEntries(r.people.map((p) => [p.name, p]));
  assert.deepEqual([by.Anna.sessions, by.Anna.covered, by.Anna.total], [2, 0, 2000]);
  assert.deepEqual([by.Basil.sessions, by.Basil.discussion_pay, by.Basil.total], [3, 2000, 5000]);
  assert.deepEqual([by.Carla.sessions, by.Carla.covered, by.Carla.total], [1, 1, 1000]);
  assert.equal(r.totals.sessions, 6, "two groups of three sessions");
  assert.equal(r.totals.covered, 1);
  assert.deepEqual([r.totals.sessions_pay, r.totals.discussion_pay, r.totals.total, r.totals.sheet_total], [6000, 2000, 8000, 8000]);
  assert.deepEqual(r.mismatches, []);
  assert.equal(r.people.reduce((n, p) => n + p.total, 0), r.totals.total, "everyone counted once");
  // A name is found by the system name when the workbook spells it another way, and Carla has no account.
  assert.deepEqual(r.people.map((p) => [p.name, p.in_system]).sort(), [["Anna", true], ["Basil", true], ["Carla", false]]);
  assert.equal(r.totals.not_in_system, 1);
  assert.deepEqual(r.groups.map((g) => [g.group, g.own, g.covered]), [["G1", 2, 1], ["G2", 3, 0]]);
});

test("a person whose pay differs from the workbook's own total is named", () => {
  const off = { ...payData, people: payData.people.map((p) => (p.name === "Anna" ? { ...p, sheet_total: 3000 } : p)) };
  assert.deepEqual(erpPay(cleanErpPay(off), { userNames: new Set() }).mismatches, ["Anna"]);
  // Someone who held a session but is not in the workbook's pay list is still counted, and flagged.
  const missing = { ...payData, people: payData.people.filter((p) => p.name !== "Carla") };
  const r = erpPay(cleanErpPay(missing), { userNames: new Set() });
  assert.deepEqual(r.mismatches, ["Carla"]);
  assert.equal(r.totals.total, 8000);
});

test("a damaged or half-typed setting is skipped, never half-read", () => {
  assert.equal(cleanErpPay(null), null);
  assert.equal(cleanErpPay({ nonsense: true }), null);
  assert.equal(cleanErpAttendance("x"), null);
  assert.equal(cleanErpAttendance({ dates: [] }), null);
  const c = cleanErpPay({ ...payData, people: [...payData.people, { name: "  ", sheet_total: 5 }], covers: [{ group: "", date: "x", covered_by: "Q" }] });
  assert.equal(c.people.length, 3, "a row with no name is dropped");
  assert.equal(c.covers.length, 0, "a cover with no group is dropped");
});

// Four made-up students over three sessions; "1" means present.
const attData = cleanErpAttendance({
  dates: ["2026-10-21", "2026-10-28", "2026-11-04"],
  students: [
    { tp: "1", group: "G1", type: "graduate", status: "ACTIVE", p: "111" },
    { tp: "2", group: "G1", type: "graduate", status: "ACTIVE", p: "100" },
    { tp: "3", group: "G2", type: "student", status: "ACTIVE", p: "000" },
    { tp: "4", group: "G2", type: "graduate", status: "NOT ACTIVE", p: "10" },
    { tp: "9", group: "G2", type: "graduate", status: "ACTIVE", p: "011" },
  ],
});

test("ERP attendance: by group, by session, and who differs from the system", () => {
  const system = {
    students: new Map([
      ["1", { id: "S1", name: "One", group_id: "G1", lifecycle: "Active" }],
      ["2", { id: "S2", name: "Two", group_id: "G2", lifecycle: "Active" }], // moved
      ["3", { id: "S3", name: "Three", group_id: "G2", lifecycle: "Withdrawn" }], // closed by us, still ACTIVE there
      ["4", { id: "S4", name: "Four", group_id: "G2", lifecycle: "Active" }], // active with us, not at EUI
    ]),
    coach: new Map([["G1", "Anna"], ["G2", "Basil"]]),
    trainer: new Map([["G1", "Anna"], ["G2", "Boris"]]),
  };
  const r = erpAttendance(attData, system);
  assert.equal(attData.students[3].p, "100", "a short row is padded with absences");
  assert.deepEqual([r.summary.students, r.summary.present, r.summary.possible, r.summary.rate], [5, 7, 15, 46.7]);
  assert.deepEqual(r.summary.by_session, [3, 2, 2]);
  assert.deepEqual([r.summary.none, r.summary.once, r.summary.all], [1, 2, 1]);
  assert.equal(r.groups.reduce((n, g) => n + g.students, 0), r.summary.students, "every student is in one group");
  assert.equal(r.groups.reduce((n, g) => n + g.present_total, 0), r.summary.present, "every attendance is counted once");
  assert.deepEqual(r.groups.map((g) => [g.group, g.students, g.present_total, g.rate]), [["G1", 2, 4, 66.7], ["G2", 3, 3, 33.3]]);
  assert.deepEqual(r.differences.group_moved, [{ id: "S2", name: "Two", sheet_group: "G1", system_group: "G2" }]);
  assert.deepEqual([r.differences.closed_but_active, r.differences.closed_but_active_attended], [1, 0]);
  assert.equal(r.differences.active_but_inactive_at_eui, 1);
  assert.deepEqual(r.differences.coach_differs, [{ group: "G2", system_coach: "Basil", eui_trainer: "Boris" }]);
  assert.equal(r.differences.not_in_system, 1, "tp 9 is in no group of ours");
  assert.equal(r.students.find((s) => s.tp === "9").name, null, "a student we do not have is not named");
});
