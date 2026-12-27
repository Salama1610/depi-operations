// The sessions sheet names the instructor next to each session (27 December 2026).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { withInstructorNames } from "../lib/domain/export-sessions.ts";
import { toCSV } from "../lib/spreadsheet.ts";

const staff = [
  { id: "u-coach-1", name: "Amira Hassan" },
  { id: "u-coach-2", name: "Omar Said" },
  { id: "u-lead", name: "Lead Person" },
];
const groups = [
  { id: "G1", coach: "u-coach-1", coach_name: "Amira Hassan" },
  { id: "G2", coach: "u-coach-2", coach_name: "Omar Said" },
  { id: "G3", coach: "", coach_name: "" },
];
const session = (over) => ({ id: "S", group_id: "G1", coach_id: "u-coach-2", title: "Week 3", starts_at: "2026-12-26T09:00:00.000Z", status: "Scheduled", week: 3, ...over });

test("a session's own coach is its instructor, named right after coach_id", () => {
  const [row] = withInstructorNames([session({})], staff, groups);
  assert.equal(row.instructor_name, "Omar Said");
  const keys = Object.keys(row);
  assert.equal(keys[keys.indexOf("coach_id") + 1], "instructor_name", "next to the coach's id");
  assert.equal(row.coach_id, "u-coach-2", "the id stays");
});

test("a session with no coach of its own gets its group's coach, as the Sessions tab shows", () => {
  const [row] = withInstructorNames([session({ coach_id: null, group_id: "G2" })], staff, groups);
  assert.equal(row.instructor_name, "Omar Said");
  assert.equal(row.coach_id, null, "the id column is left as it was");
});

test("a group's coach found only by the group's own name still shows", () => {
  const [row] = withInstructorNames([session({ coach_id: "", group_id: "G2" })], [], groups);
  assert.equal(row.instructor_name, "Omar Said");
});

test("nobody known leaves an empty cell, never Unassigned or N/A", () => {
  for (const over of [{ coach_id: null, group_id: "G3" }, { coach_id: "u-gone" }, { coach_id: null, group_id: "G-missing" }]) {
    const [row] = withInstructorNames([session(over)], staff, groups);
    assert.equal(row.instructor_name, "", JSON.stringify(over));
  }
});

test("the app's \"no coach yet\" placeholder is nobody: the cell stays empty", () => {
  const placeholders = [{ id: "system-unassigned-coach", name: "Unassigned coach" }];
  const withPlaceholder = [...staff, ...placeholders];
  const groupsWith = [...groups, { id: "G4", coach: "system-unassigned-coach", coach_name: "Unassigned coach" }];
  const cases = [
    session({ coach_id: "system-unassigned-coach" }),
    session({ coach_id: null, group_id: "G4" }),
    session({ coach_id: "", group_id: "G4" }),
  ];
  for (const row of withPlaceholder.length ? withInstructorNames(cases, withPlaceholder, groupsWith) : []) assert.equal(row.instructor_name, "");
  // Known only by the name the group row carries, with a coach id the staff list does not hold.
  const [byName] = withInstructorNames([session({ coach_id: null, group_id: "G5" })], staff, [{ id: "G5", coach: "someone-else", coach_name: "Unassigned coach" }]);
  assert.equal(byName.instructor_name, "");
  // A real name that merely starts with the letters is still a person.
  const [real] = withInstructorNames([session({ coach_id: "u-nadia" })], [{ id: "u-nadia", name: "Nadia Fouad" }], groups);
  assert.equal(real.instructor_name, "Nadia Fouad");
  // Short or odd real names are not fillers; only the exact filler words and "Unassigned…" are.
  for (const name of ["Na Li", "Nour", "Unas Hamed"]) assert.equal(withInstructorNames([session({ coach_id: "x" })], [{ id: "x", name }], groups)[0].instructor_name, name);
  for (const name of ["N/A", "NA", "none", "-", "Unassigned", "Unassigned coach"]) assert.equal(withInstructorNames([session({ coach_id: "x" })], [{ id: "x", name }], groups)[0].instructor_name, "", name);
});

test("every row has the same columns in the same order, and no input row is changed", () => {
  const rows = [session({ id: "A" }), session({ id: "B", coach_id: null, group_id: "G3" }), session({ id: "C", coach_id: null, group_id: "G1" })];
  const before = JSON.stringify(rows);
  const out = withInstructorNames(rows, staff, groups);
  assert.equal(JSON.stringify(rows), before, "the workspace's own rows are not touched");
  const first = Object.keys(out[0]).join();
  for (const row of out) assert.equal(Object.keys(row).join(), first);
  assert.deepEqual(out.map((r) => r.instructor_name), ["Omar Said", "", "Amira Hassan"]);
});

test("a row with no coach_id column at all still gets the column, at the end", () => {
  const [row] = withInstructorNames([{ id: "S", group_id: "G1", title: "t" }], staff, groups);
  assert.equal(row.instructor_name, "Amira Hassan");
  assert.equal(Object.keys(row).at(-1), "instructor_name");
});

test("the export route uses it for the sessions sheet only, before the search", () => {
  const route = fs.readFileSync(new URL("../app/api/export/route.ts", import.meta.url), "utf8");
  assert.match(route, /import \{ withInstructorNames \} from "@\/lib\/domain\/export-sessions"/);
  const at = route.indexOf('if (name === "sessions") rows = withInstructorNames(');
  assert.ok(at > 0, "the sessions sheet is the one named");
  assert.ok(at < route.indexOf("if (q) rows = rows.filter"), "added before the search, so a search finds an instructor by name");
  assert.equal(route.split("withInstructorNames(").length - 1, 1, "used once");
});

test("a CSV sheet writes a missing value as an empty cell, never as the word null, NaN or undefined", () => {
  const csv = toCSV([
    { id: "S1", coach_id: null, cancel_reason: undefined, week: 3, ratio: Number.NaN, other: Number.POSITIVE_INFINITY, flags: ["a", "b"], note: "kept", zero: 0, off: false, blank: "" },
    { id: "S2", coach_id: "u1", cancel_reason: "Holiday", week: 4, ratio: 0.5, other: 1, flags: [], note: "x", zero: 0, off: false, blank: "" },
  ]);
  const lines = csv.split("\r\n");
  assert.equal(lines[0], '"id","coach_id","cancel_reason","week","ratio","other","flags","note","zero","off","blank"');
  assert.equal(lines[1], '"S1","","","3","","","[""a"",""b""]","kept","0","false",""', "empty cells where nothing is known; real zeros, false and lists kept");
  assert.doesNotMatch(csv, /null|NaN|undefined|Infinity/);
  assert.equal(lines[2], '"S2","u1","Holiday","4","0.5","1","[]","x","0","false",""');
});

test("a sheet with no rows still has its header and nothing else", () => {
  assert.equal(toCSV([]), '"id"');
});
