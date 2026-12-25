import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  badgeColour,
  cueTone,
  kpiTone,
  percentCutoffs,
  percentLevel,
  sharedWords,
  statusLevel,
  statusLevels,
  taskPriorities,
} from "../lib/domain/levels.ts";

const levels = ["ok", "watch", "act", "none"];

test("every listed status has one of the four levels", () => {
  for (const [kind, table] of Object.entries(statusLevels))
    for (const [value, level] of Object.entries(table)) assert.ok(levels.includes(level), `${kind}: ${value}`);
});

test("the statuses the review named read as they should", () => {
  assert.equal(statusLevel("Non-Graduate Closed"), "none", "closed without graduating is not a success");
  assert.equal(statusLevel("Graduate Closed"), "ok");
  assert.equal(statusLevel("Urgent"), "act");
  assert.equal(statusLevel("At Risk"), "watch");
  assert.equal(statusLevel("Critical"), "act");
  assert.equal(statusLevel("S1 Critical"), "act");
  assert.equal(statusLevel("S2 High"), "act");
  assert.equal(statusLevel("S3 Standard"), "none");
  assert.equal(statusLevel("Present"), "ok");
  assert.equal(statusLevel("Failed"), "act");
});

test("an unknown, empty or non-text value has no level", () => {
  for (const value of ["", "Something new", "graduated", "Graduat", null, undefined, 3, {}, ["Critical"]])
    assert.equal(statusLevel(value), "none");
  assert.equal(statusLevel("Urgent", "lifecycle"), "none", "a word from another kind is unknown in this one");
});

test("a word used by two kinds has the same level in both, or is named as shared", () => {
  const seen = new Map();
  const differing = new Set();
  for (const table of Object.values(statusLevels))
    for (const [value, level] of Object.entries(table)) {
      if (seen.has(value) && seen.get(value) !== level) differing.add(value);
      if (!seen.has(value)) seen.set(value, level);
    }
  assert.deepEqual([...differing].sort(), Object.keys(sharedWords).sort());
  // Asked without a kind, a shared word takes the quieter reading.
  assert.equal(statusLevel("Locked"), "none");
  assert.equal(statusLevel("Locked", "serviceLinkReview"), "ok");
  assert.equal(statusLevel("Locked", "accountStatus"), "none");
  assert.equal(statusLevel("Cancelled"), "none");
  assert.equal(statusLevel("Cancelled", "orderStatus"), "act");
  assert.equal(statusLevel("Cancelled", "sessionStatus"), "none");
  assert.equal(statusLevel("Done"), "none");
  assert.equal(statusLevel("Done", "orderStatus"), "watch");
});

test("task priority is one list, and the older Critical still reads as urgent", () => {
  assert.deepEqual([...taskPriorities], ["Normal", "High", "Urgent"]);
  for (const priority of taskPriorities) assert.ok(priority in statusLevels.taskPriority, priority);
  assert.equal(statusLevel("Normal", "taskPriority"), "none");
  assert.equal(statusLevel("High", "taskPriority"), "watch");
  assert.equal(statusLevel("Urgent", "taskPriority"), "act");
  assert.equal(statusLevel("Critical", "taskPriority"), "act");
});

// ---- The status pill, before and after ------------------------------------
//
// The colour rule Badge used in app/operations.tsx until 25 December 2026,
// word for word: it looked for these English words anywhere inside the value.
const oldColour = (value) =>
  /Critical|Rejected|Overdue|Blocked|S1|S2|Unresponsive|Access Issue|Revoked/.test(value)
    ? "red"
    : /Risk|Pending|Submitted|Review|Waiting|Delayed|Funding|Cooldown|Reserved/.test(value)
      ? "amber"
      : /Accepted|Graduat|Complete|Available|Present|On Track/.test(value)
        ? "green"
        : "neutral";
const newColour = (value) => badgeColour[statusLevel(value)];

// Other text Badge is given on some screen that is not a status in the table:
// role names, the kind of a credit change, a graduation count, a contact's
// outcome, an import row, and labels the screen translates before passing them.
const otherBadgeText = [
  "Project Operations", "Team Supervisor", "Operations Coordinator", "Coach", "Coach Operations", "Quality Member", "Quality Lead", "Higher Board", "Operations Systems / Admin",
  "Refund", "Payment", "Top-up", "Correction", "Opening balance", "Service charged",
  "0/3", "1/3", "2/3",
  "Responded", "No Response", "Follow-Up Required", "Problem Identified", "Escalated",
  "Ready", "Exception", "Round 5 · v1",
  "Checked", "Resubmitted", "Locked: not given out again",
  "Contacted the student", "Could not reach the student", "Student is fixing it",
  "Kafiil service", "Nafezly service", "Khamsat service", "Other site", "Service",
];

// Every value whose colour changes, and why. Anything not here keeps the colour
// the old rule gave it.
const changes = {
  // Wrong before: the old rule matched a word inside a longer one.
  "Non-Graduate Closed": ["green", "neutral"], // matched "Graduat"; the student did not graduate
  // Had no colour because no word in the old rule fitted.
  Urgent: ["neutral", "red"],
  Failed: ["neutral", "red"], // the automatic check on a service link failed
  Approved: ["neutral", "green"], // a service link's review: Rejected was red, Approved was grey
  Lock: ["neutral", "green"], // the same decision in a link's review history, read as "Approved"
  "Needs Correction": ["neutral", "red"], // read as "Rejected"
  "Coordinator L1": ["neutral", "amber"], // a review stage like Coach Review and Quality Review
  "Awaiting QC": ["neutral", "amber"], // the old rule knew "Waiting", not "Awaiting"
  "Not submitted": ["neutral", "amber"], // the old rule knew "Submitted" with a capital only
  Incomplete: ["neutral", "amber"], // fewer than three approved links: grey beside a green "Complete"
  Ahead: ["neutral", "green"], // a group ahead of plan was grey beside a green "On Track"
  Effective: ["neutral", "green"], // a policy in force, beside a green "Approved"
  Absent: ["neutral", "amber"], // one absence is to watch, as on the registers
  // In the table but not shown through Badge on any screen today.
  High: ["neutral", "amber"],
  "Action Required": ["neutral", "amber"],
  Major: ["neutral", "amber"],
  Blocking: ["neutral", "red"],
  "Proof Uploaded": ["neutral", "green"],
  // A coordinator's word on a client account (Client accounts table). The pill
  // is given the stored word, so it is red in Arabic as well as English.
  "Needs a new account": ["neutral", "red"],
  "Does not work": ["neutral", "red"],
};

test("the status pill keeps every colour except the ones listed", () => {
  const values = new Set(otherBadgeText);
  for (const [kind, table] of Object.entries(statusLevels)) if (kind !== "feedback") for (const value of Object.keys(table)) values.add(value);
  const found = {};
  for (const value of values) {
    const before = oldColour(value);
    const after = newColour(value);
    if (before !== after) found[value] = [before, after];
  }
  assert.deepEqual(
    Object.fromEntries(Object.entries(found).sort()),
    Object.fromEntries(Object.entries(changes).sort()),
  );
});

test("text that is not a status was grey and stays grey", () => {
  for (const value of otherBadgeText) assert.equal(oldColour(value), "neutral", `${value} was grey and stays grey`);
  for (const value of otherBadgeText) assert.equal(newColour(value), "neutral", value);
});

// ---- Percentages ----------------------------------------------------------

test("one pair of cut-offs colours a percentage: 80 and up good, 60 to 79 to watch, below 60 a problem", () => {
  assert.deepEqual(percentCutoffs, { ok: 80, watch: 60 });
  assert.equal(percentLevel(100), "ok");
  assert.equal(percentLevel(80), "ok");
  assert.equal(percentLevel(79), "watch");
  assert.equal(percentLevel(60), "watch");
  assert.equal(percentLevel(59), "act");
  assert.equal(percentLevel(0), "act");
  assert.equal(percentLevel(null), "none", "nothing to divide by is no figure, not a bad one");
  assert.equal(percentLevel(undefined), "none");
  assert.equal(percentLevel(NaN), "none");
});

test("a figure with its own cut-offs passes them", () => {
  assert.equal(percentLevel(90, { ok: 95, watch: 85 }), "watch");
  assert.equal(percentLevel(40, { ok: 60, watch: 30 }), "watch");
  assert.equal(percentLevel(20, { ok: 60, watch: 30 }), "act");
});

test("the figures that moved to 80 and 60", () => {
  // Today's KPI cards and the coordinator table used 85 and 65.
  const old = (v) => (v === null ? "neutral" : v >= 85 ? "green" : v >= 65 ? "amber" : "red");
  const now = (v) => badgeColour[percentLevel(v)];
  for (let v = 0; v <= 100; v++) {
    const changed = old(v) !== now(v);
    assert.equal(changed, (v >= 80 && v < 85) || (v >= 60 && v < 65), `${v}%`);
  }
  assert.equal(now(82), "green");
  assert.equal(now(62), "amber");
  assert.equal(now(null), "neutral");
});

test("each level has one class on a pill, one tone on a cue and one on a dashboard figure", () => {
  assert.deepEqual(badgeColour, { ok: "green", watch: "amber", act: "red", none: "neutral" });
  assert.deepEqual(cueTone, { ok: "ok", watch: "warn", act: "bad", none: "info" });
  assert.deepEqual(kpiTone, { ok: "good", watch: "warn", act: "bad", none: undefined });
});

// ---- The screens read the table --------------------------------------------

const source = (path) => fs.readFileSync(path, "utf8");

test("the status pill takes its colour from the table, not from words inside the value", () => {
  const operations = source("app/operations.tsx");
  assert.ok(operations.includes('"badge " + badgeColour[statusLevel(value)]'));
  assert.ok(!operations.includes("Graduat|Complete"), "the old word-matching rule is gone");
});

test("percentages take their colour from the one pair of cut-offs", () => {
  assert.ok(source("app/operations.tsx").includes("const rateTone = (pct: number | null) => cueTone[percentLevel(pct)];"));
  const today = source("app/today.tsx");
  assert.ok(today.includes("good: number = percentCutoffs.ok, fair: number = percentCutoffs.watch"));
  assert.ok(!/good = 85|fair = 65/.test(today));
  const dashboard = source("app/dashboard.tsx");
  assert.ok(dashboard.includes("kpiTone[percentLevel(p)]"));
  assert.ok(!/>= (50|60|80|90) \? "(good|warn)"/.test(dashboard), "no cut-off written into a tile");
});

test("both forms that create a task offer the same three priorities", () => {
  assert.ok(source("app/program-flow.tsx").includes('select("priority", "Priority", [...taskPriorities])'));
  const taskForm = source("app/operations.tsx").match(/choice\("priority", t\("Priority"\), \[([^\]]*)\]/);
  assert.ok(taskForm, "the task form's priority list");
  assert.deepEqual(taskForm[1].match(/"[^"]+"/g).map((word) => word.slice(1, -1)), [...taskPriorities]);
});
