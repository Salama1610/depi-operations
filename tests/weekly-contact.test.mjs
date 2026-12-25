// Weekly contact told apart (25 December 2026): Messaged is any contact
// logged in the programme week; Reached is a one-to-one contact the student
// answered. A group message never reaches anyone. Made-up records only.
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { createServer } from "vite";

import {
  answeredOutcomes,
  contactShares,
  groupMessageColumn,
  groupMessageNote,
  isGroupMessage,
  reachesStudent,
  weekBounds,
  weekContactOf,
  weekOpensAt,
} from "../lib/domain/weekly-contact.ts";
import { addDays, cairoDay } from "../lib/domain/programme-week.ts";
import { validateContact } from "../lib/domain/rules.ts";

test("a group message is told by the words its action adds to every row", () => {
  assert.equal(groupMessageNote, " (group message)");
  const route = fs.readFileSync("app/api/operations/route.ts", "utf8");
  assert.ok(route.includes(`(x.notes || "") + "${groupMessageNote}"`), "group_contact still ends each row's comment with the note");
  assert.equal(isGroupMessage({ notes: "Reminder for Thursday (group message)" }), true);
  assert.equal(isGroupMessage({ notes: "Called, all good" }), false);
  assert.equal(isGroupMessage({ notes: null }), false);
  // The few fields Weekly progress and the dashboard read carry the flag instead of the comment.
  assert.equal(isGroupMessage({ group_message: 1 }), true);
  assert.equal(isGroupMessage({ group_message: "1" }), true);
  assert.equal(isGroupMessage({ group_message: 0, notes: "x (group message)" }), false, "the column wins when it is there");
});

test("reached means one to one, and answered", () => {
  // Every outcome the one-to-one contact accepts (validateContact) except No Response.
  const contact = (outcome) => ({ student_id: "S1", outcome, next_action: "Follow up", owner: "coord-a", due: "2026-12-27T09:00:00Z", occurred_at: "2026-12-20T09:00:00Z", channel: "Phone" });
  for (const outcome of [...answeredOutcomes, "No Response"]) assert.doesNotThrow(() => validateContact(contact(outcome)), outcome);
  assert.throws(() => validateContact(contact("Unreachable")), "the group form's own words are not one-to-one outcomes");
  assert.ok(!answeredOutcomes.includes("No Response"));
  assert.equal(answeredOutcomes.length, 4);
  for (const outcome of answeredOutcomes) assert.equal(reachesStudent({ outcome, notes: "Called" }), true, outcome);
  assert.equal(reachesStudent({ outcome: "No Response", notes: "Called" }), false);
  assert.equal(reachesStudent({ outcome: "Responded", notes: "Weekly reminder (group message)" }), false, "one outcome picked for a whole group says nothing about each student");
  assert.equal(reachesStudent({ outcome: "Responded", group_message: 1 }), false);
  assert.equal(reachesStudent({ outcome: "Unreachable", notes: "Called" }), false, "a word only the group form offers is not an answer");
  assert.equal(reachesStudent({}), false);
});

test("the week opens on Friday at midnight in Cairo, winter and summer", () => {
  assert.equal(new Date(weekOpensAt("2026-12-25")).toISOString(), "2026-12-24T22:00:00.000Z", "UTC+2 in winter");
  assert.equal(new Date(weekOpensAt("2026-07-03")).toISOString(), "2026-07-02T21:00:00.000Z", "UTC+3 in summer");
});

test("one student's week: reached, messaged, or nothing", () => {
  const week = weekBounds("2026-12-25");
  const before = "2026-12-24T21:59:59.000Z";
  const inWeek = "2026-12-26T09:00:00.000Z";
  assert.equal(weekContactOf([], week), undefined);
  assert.equal(weekContactOf([{ occurred_at: before, outcome: "Responded", notes: "Called" }], week), undefined, "last week's contact does not count");
  assert.equal(weekContactOf([{ occurred_at: inWeek, outcome: "Responded", notes: "Reminder (group message)" }], week), "messaged");
  assert.equal(weekContactOf([{ occurred_at: inWeek, outcome: "No Response", notes: "Called twice" }], week), "messaged", "a call nobody answered is a message sent");
  assert.equal(
    weekContactOf(
      [
        { occurred_at: inWeek, outcome: "Responded", group_message: 1 },
        { occurred_at: inWeek, outcome: "Follow-Up Required", group_message: 0 },
      ],
      week,
    ),
    "reached",
  );
  assert.equal(weekContactOf([{ occurred_at: "not a date", outcome: "Responded" }], week), undefined);
});

test("a contact dated after the week does not count in it, as on Weekly progress", () => {
  // The week of Friday 25 December 2026 ends on Thursday 31 December, 23:59:59 in Cairo (UTC+2).
  const week = weekBounds("2026-12-25");
  assert.equal(new Date(week.closes).toISOString(), "2026-12-31T22:00:00.000Z");
  // A group message can be dated in the future (group_contact does not call validateContact).
  const nextTuesday = { occurred_at: "2027-01-05T09:00:00.000Z", outcome: "Responded", notes: "Mistyped date (group message)" };
  assert.equal(weekContactOf([nextTuesday], week), undefined, "a message dated next week is not this week's");
  assert.equal(weekContactOf([nextTuesday], weekBounds("2027-01-01")), "messaged", "it counts in its own week");
  // Inside and outside the week, the same answer as Weekly progress's Cairo day.
  const from = "2026-12-25";
  const to = addDays(from, 6);
  for (const at of [
    "2026-12-24T21:59:59.000Z",
    "2026-12-24T22:00:00.000Z",
    "2026-12-31T21:59:59.000Z",
    "2026-12-31T22:00:00.000Z",
    "2026-12-25",
    "2026-12-31",
    "2027-01-01",
  ]) {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(at) ? at : cairoDay(at);
    const inWeekProgress = day >= from && day <= to;
    assert.equal(weekContactOf([{ occurred_at: at, outcome: "Responded" }], week) === "reached", inWeekProgress, at);
  }
});

test("the shares count active students only, and keep the figure shown until now", () => {
  const shares = contactShares([
    { lifecycle: "Active", contact_due: false, week_contact: "reached" },
    { lifecycle: "Active", contact_due: false, week_contact: "messaged" },
    { lifecycle: "Active", contact_due: false, week_contact: "messaged" },
    // Joined this week: not due, never contacted.
    { lifecycle: "Active", contact_due: false },
    { lifecycle: "Active", contact_due: true },
    { lifecycle: "Withdrawn", contact_due: false, week_contact: "reached" },
  ]);
  assert.deepEqual(shares, {
    students: 5,
    messaged: 3,
    reached: 1,
    notDue: 4,
    messagedPct: 60,
    reachedPct: 20,
    notDuePct: 80,
    reachedLevel: "act",
  });
  assert.equal(contactShares([]).reachedLevel, "none", "nothing to divide by is grey");
  assert.equal(contactShares([{ lifecycle: "Active", week_contact: "reached" }]).reachedLevel, "ok");
});

test("the group-message column reads the same on the SQLite mirror", () => {
  const db = new DatabaseSync(":memory:");
  for (const file of fs.readdirSync("drizzle").filter((f) => f.endsWith(".sql")).sort()) db.exec(fs.readFileSync("drizzle/" + file, "utf8"));
  // Only the contacts table is read here, so no student or staff rows are made for it.
  db.exec("PRAGMA foreign_keys=OFF");
  const insert = db.prepare(
    "INSERT INTO contacts(id,student_id,channel,outcome,occurred_at,proof_id,next_action,owner,due,notes,recorder,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
  );
  const at = "2026-12-26T09:00:00.000Z";
  insert.run("CON-1", "S1", "WhatsApp", "Responded", at, null, "Group message", "coord-a", at, "Thursday reminder (group message)", "coord-a", at);
  insert.run("CON-2", "S1", "Phone", "Responded", at, null, "Follow up", "coord-a", at, "Called, all good", "coord-a", at);
  insert.run("CON-3", "S1", "Phone", "No Response", at, null, "Follow up", "coord-a", at, null, "coord-a", at);
  const rows = db.prepare(`SELECT t.id,t.outcome,${groupMessageColumn("t")} FROM contacts t ORDER BY t.id`).all();
  assert.deepEqual(
    rows.map((r) => [r.id, Number(r.group_message), reachesStudent(r)]),
    [
      ["CON-1", 1, false],
      ["CON-2", 0, true],
      ["CON-3", 0, false],
    ],
  );
  db.close();
});

test("the admin dashboard's members export keeps its columns where they were, with reached added last", () => {
  // downloadCsv in app/dashboard.tsx takes its columns from the keys of the
  // first row, in the order the members' rows are built.
  const source = fs.readFileSync("app/dashboard.tsx", "utf8");
  const sf = ts.createSourceFile("dashboard.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let keys;
  const visit = (node) => {
    if (keys) return;
    if (ts.isVariableDeclaration(node) && node.name.getText(sf) === "members") {
      const find = (n) => {
        if (keys) return;
        if (ts.isReturnStatement(n) && n.expression && ts.isObjectLiteralExpression(n.expression)) keys = n.expression.properties.map((p) => p.name.getText(sf));
        else ts.forEachChild(n, find);
      };
      find(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  const before = ["id", "name", "role", "groups", "students", "inactive", "revoked", "assigned", "contacted", "present", "marks", "services", "gigs", "graduated"];
  assert.deepEqual(keys, [...before, "reached"]);
  assert.match(source, /exportButton\("members", members\.map\(\(m: Row\) => \(\{ \.\.\.m, role: t\(m\.role\) \}\)\)\)/, "the export keeps that order");
});

// ---- Weekly progress ------------------------------------------------------------

const root = fileURLToPath(new URL("..", import.meta.url));
const vite = await createServer({
  appType: "custom",
  configFile: false,
  root,
  resolve: { alias: { "@": root } },
  server: { middlewareMode: true },
});
after(async () => {
  await vite.close();
});
const { weekStart, WeeklyProgress } = await vite.ssrLoadModule("/app/weekly-progress.tsx");
const { LocaleProvider } = await vite.ssrLoadModule("/lib/i18n/context.tsx");

test("Weekly progress shows Messaged and Reached apart", () => {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date());
  const inWeek = weekStart(today) + "T10:00:00Z";
  const data = {
    user: { id: "coord-a", roles: ["Operations Coordinator"] },
    staff: [{ id: "coord-a", name: "Aya Coordinator", roles: '["Operations Coordinator"]' }],
    groups: [{ id: "G1", status: "Active", coordinator: "coord-a", supervisor: "sup-a", track: "Web Development" }],
    students: [
      { id: "S1", name: "Student One", group_id: "G1", coordinator: "coord-a", lifecycle: "Active", risk: { status: "On Track" } },
      { id: "S2", name: "Student Two", group_id: "G1", coordinator: "coord-a", lifecycle: "Active", risk: { status: "On Track" } },
      { id: "S3", name: "Student Three", group_id: "G1", coordinator: "coord-a", lifecycle: "Active", risk: { status: "On Track" } },
    ],
    sessions: [],
    attendance: [],
    // The lean rows of ?part=weekly: S1 and S2 had the group message; S1 also answered a call.
    contacts: [
      { student_id: "S1", occurred_at: inWeek, outcome: "Responded", group_message: 1 },
      { student_id: "S2", occurred_at: inWeek, outcome: "Responded", group_message: 1 },
      { student_id: "S1", occurred_at: inWeek, outcome: "Responded", group_message: 0 },
    ],
    serviceLinks: [],
    evidence: [],
    tasks: [],
  };
  const html = renderToStaticMarkup(React.createElement(LocaleProvider, { locale: "en" }, React.createElement(WeeklyProgress, { data, onStudent: () => {} })));
  // The figure sits in a left-to-right <bdi> so it reads the same in Arabic (Follow-up slice, 25 December 2026).
  assert.match(html, /Students messaged<\/span><strong><bdi dir="ltr">2 \/ 3<\/bdi><\/strong><small>67%<\/small>/);
  assert.match(html, /Students reached<\/span><strong><bdi dir="ltr">1 \/ 3<\/bdi><\/strong><small><span class="badge red">33%<\/span><\/small>/);
  assert.match(html, /Messaged, no answer logged/, "S2 was only in the group message");
  assert.doesNotMatch(html, /Students contacted/);
});
