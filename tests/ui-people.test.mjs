// The "My day" and "People" screens (25 December 2026, UI wave, slice D): the small
// decisions in lib/domain/people-ui.ts, the pieces in app/people-ui.tsx, and a few
// checks that the big page still reaches every action it reached before. Made-up
// people and records only.
//
// Run on its own (npm test does not pick it up):
//   node --experimental-strip-types --test tests/ui-people.test.mjs
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { createServer } from "vite";

import {
  figureIsOn,
  figureTarget,
  groupSorts,
  listedTotals,
  mineTasks,
  primaryStep,
  priorityWord,
  servicesSummary,
  sortGroups,
  studentFilterOptions,
  workCounts,
} from "../lib/domain/people-ui.ts";

const read = (path) => readFile(new URL("../" + path, import.meta.url), "utf8");

const now = "2026-12-25T10:00:00.000Z";
const task = (id, owner, extra = {}) => ({ id, owner, student_id: "S1", title: "Call " + id, due: "2026-12-30T10:00:00.000Z", priority: "Normal", status: "Open", ...extra });

// ---- My work ----------------------------------------------------------------------

test("Mine keeps only the signed-in person's actions, and nobody signed in owns nothing", () => {
  const all = [task("T1", "u1"), task("T2", "u2"), task("T3", "u1")];
  assert.deepEqual(mineTasks(all, "u1").map((x) => x.id), ["T1", "T3"]);
  assert.deepEqual(mineTasks(all, undefined), []);
  assert.deepEqual(mineTasks(all, ""), []);
});

test("Everyone shows the page's own tab counts; Mine counts the person's actions the same way", () => {
  const everyone = { all: 9, overdue: 4, dueToday: 2, noContact: 6 };
  const open = [
    task("T1", "u1", { due: "2026-12-20T09:00:00.000Z" }),
    task("T2", "u1", { due: "2026-12-25T18:00:00.000Z", student_id: "S2" }),
    task("T3", "u1", { due: "2026-12-30T10:00:00.000Z", student_id: "S2" }),
    task("T4", "u2", { due: "2026-12-20T09:00:00.000Z" }),
  ];
  const noContactIds = new Set(["S2", "S9"]);
  assert.equal(workCounts({ scope: "everyone", everyone, open, userId: "u1", nowIso: now, noContactIds }), everyone, "the numbers are the page's, untouched");
  assert.deepEqual(workCounts({ scope: "mine", everyone, open, userId: "u1", nowIso: now, noContactIds }), {
    all: 3,
    overdue: 1,
    dueToday: 1,
    noContact: 1,
  });
  assert.deepEqual(workCounts({ scope: "mine", everyone, open, userId: "nobody", nowIso: now, noContactIds }), { all: 0, overdue: 0, dueToday: 0, noContact: 0 });
});

test("a priority gets a word only when it is High or Urgent (Critical reads as Urgent)", () => {
  assert.equal(priorityWord("High"), "High");
  assert.equal(priorityWord("Urgent"), "Urgent");
  assert.equal(priorityWord("Critical"), "Urgent");
  assert.equal(priorityWord("Normal"), null);
  assert.equal(priorityWord(undefined), null);
});

// ---- Students ---------------------------------------------------------------------

test("the Students filter keeps its values and their order; only the words changed", () => {
  assert.deepEqual(
    studentFilterOptions.map((o) => o.value),
    ["All", "At risk in my groups", "No contact this week", "Active", "At Risk", "Critical", "No Contact", "Graduated"],
    "the page and a saved view match on these",
  );
  assert.equal(new Set(studentFilterOptions.map((o) => o.label)).size, studentFilterOptions.length, "no two options read the same");
});

test("a student's service links come from the submission line, and none reads as nothing sent", () => {
  assert.deepEqual(servicesSummary({ links_submitted: 3, links_locked: 2, links_need_correction: 1 }), { sent: 3, approved: 2, toCorrect: 1 });
  assert.deepEqual(servicesSummary(null), { sent: 0, approved: 0, toCorrect: 0 });
  assert.deepEqual(servicesSummary({ links_submitted: "x", links_locked: -4 }), { sent: 0, approved: 0, toCorrect: 0 });
});

test("the one total is what is listed, with the split when students of other groups are in it", () => {
  assert.deepEqual(listedTotals(40, 40), { listed: 40, own: 40, others: 0 });
  assert.deepEqual(listedTotals(46, 40), { listed: 46, own: 40, others: 6 });
  assert.deepEqual(listedTotals(3, 9), { listed: 3, own: 3, others: 0 }, "never more of their own than are listed");
});

// ---- Groups -----------------------------------------------------------------------

test("the group sorts: as listed is untouched, the others are stable and numeric", () => {
  const groups = [{ id: "G10" }, { id: "G2" }, { id: "G1" }, { id: "G3" }];
  const stats = { G10: { critical: 1, students: 20 }, G2: { critical: 3, students: 10 }, G1: { critical: 3, students: 30 }, G3: { critical: 0, students: 20 } };
  const measure = (g) => stats[g.id];
  const ids = (sort) => sortGroups(groups, sort, measure).map((g) => g.id);
  assert.deepEqual(ids("listed"), ["G10", "G2", "G1", "G3"]);
  assert.deepEqual(ids("id"), ["G1", "G2", "G3", "G10"], "G2 comes before G10");
  assert.deepEqual(ids("critical"), ["G1", "G2", "G10", "G3"], "ties on critical go to the larger group");
  assert.deepEqual(ids("students"), ["G1", "G10", "G3", "G2"], "ties on size keep the listed order");
  assert.deepEqual(groups.map((g) => g.id), ["G10", "G2", "G1", "G3"], "the list passed in is not reordered");
  assert.deepEqual(groupSorts.map((o) => o.value), ["listed", "id", "critical", "students"]);
});

// ---- Sessions ---------------------------------------------------------------------

test("a Sessions figure sets the schedule to what it counts, and pressing it again clears it", () => {
  const view = { filter: "All", week: 2, day: "All" };
  assert.deepEqual(figureTarget("unconfirmed", view, "Friday"), { view: { filter: "Scheduled", week: 2, day: "All" } });
  assert.deepEqual(figureTarget("cancelled", view, "Friday"), { view: { filter: "Cancelled", week: 2, day: "All" } });
  assert.deepEqual(figureTarget("today", view, "Friday"), { view: { filter: "All", week: 0, day: "Friday" } });
  assert.deepEqual(figureTarget("attendance", view, "Friday"), { tab: "attendance" });
  const on = { filter: "Scheduled", week: 0, day: "All" };
  assert.equal(figureIsOn("unconfirmed", on, "Friday"), true);
  assert.deepEqual(figureTarget("unconfirmed", on, "Friday"), { view: { filter: "All", week: 0, day: "All" } });
  assert.equal(figureIsOn("today", { filter: "All", week: 0, day: "Friday" }, "Friday"), true);
  assert.equal(figureIsOn("today", { filter: "All", week: 1, day: "Friday" }, "Friday"), false, "another week is not today");
  assert.equal(figureIsOn("attendance", on, "Friday"), false, "it opens a tab, so it is never pressed");
});

test("the step in front is confirm, then attendance, then feedback, whichever the person can take", () => {
  assert.equal(primaryStep(["cancel", "feedback", "attendance", "confirm"]), "confirm");
  assert.equal(primaryStep(["cancel", "feedback", "attendance"]), "attendance");
  assert.equal(primaryStep(["cancel", "feedback"]), "feedback");
  assert.equal(primaryStep(["cancel", "reschedule"]), null, "plan changes never go in front");
  assert.equal(primaryStep([]), null);
});

// ---- the pieces -------------------------------------------------------------------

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
const ui = await vite.ssrLoadModule("/app/people-ui.tsx");
const { LocaleProvider } = await vite.ssrLoadModule("/lib/i18n/context.tsx");
const { Inbox } = await vite.ssrLoadModule("/app/inbox.tsx");
const draw = (element, locale = "en") => renderToStaticMarkup(React.createElement(LocaleProvider, { locale }, element));
const h = React.createElement;

test("the attendance toggle is two pressed-state buttons in a group named for the student", () => {
  const html = draw(h(ui.AttendanceToggle, { name: "Student One", value: "Absent", onChange: () => {} }));
  assert.match(html, /role="group"/);
  assert.match(html, /aria-label="Attendance of Student One"/);
  assert.equal((html.match(/aria-pressed="true"/g) || []).length, 1);
  assert.equal((html.match(/aria-pressed="false"/g) || []).length, 1);
  assert.doesNotMatch(html, /Not marked yet/, "a marked student needs no word");
  assert.match(html, /<svg/, "the chosen state has a mark that does not rely on colour");
  const unmarked = draw(h(ui.AttendanceToggle, { name: "Student One", value: undefined, onChange: () => {} }));
  assert.match(unmarked, /Not marked yet/);
  assert.equal((unmarked.match(/aria-pressed="false"/g) || []).length, 2);
  assert.match(draw(h(ui.AttendanceToggle, { name: "طالب", value: "Present", onChange: () => {} }), "ar"), /aria-label="حضور طالب"/);
});

test("a Sessions figure is a pressed-state button when it does something and plain text when it does not", () => {
  const pressed = draw(h(ui.SessionFigureButton, { value: 4, label: "Cancelled sessions", scope: "all weeks", pressed: true, onPress: () => {} }));
  assert.match(pressed, /^<button type="button" class="people-figure" aria-pressed="true">/);
  assert.match(pressed, /<strong>4<\/strong>/);
  assert.match(pressed, /all weeks/);
  const plain = draw(h(ui.SessionFigureButton, { value: 2, label: "Coverage gaps" }));
  assert.match(plain, /^<span>/);
  assert.doesNotMatch(plain, /button/);
});

test("My work opens on Everyone, shows both switch buttons with counts, and tells Mine from Everyone when empty", () => {
  const rows = [task("T1", "u1"), task("T2", "u2")];
  const props = {
    rows,
    open: rows,
    userId: "u1",
    filter: "All",
    onFilter: () => {},
    everyone: { all: 2, overdue: 0, dueToday: 0, noContact: 0 },
    noContactIds: new Set(),
    nowIso: now,
    searching: false,
    render: (shown) => h("ul", { className: "rows" }, shown.map((r) => h("li", { key: r.id }, r.title))),
    onClear: () => {},
  };
  const html = draw(h(ui.WorkQueue, props));
  assert.match(html, /<button type="button" aria-pressed="false">Mine <span><bdi dir="ltr">1<\/bdi><\/span><\/button>/);
  assert.match(html, /<button type="button" aria-pressed="true">Everyone <span><bdi dir="ltr">2<\/bdi><\/span><\/button>/);
  assert.match(html, /Call T1/);
  assert.match(html, /Call T2/, "Everyone is the page as it was");
  assert.equal((html.match(/class="active"/g) || []).length, 1, "one queue tab is current");

  const nothing = draw(h(ui.WorkQueue, { ...props, rows: [], open: [] }));
  assert.match(nothing, /No open actions/);
  const filtered = draw(h(ui.WorkQueue, { ...props, rows: [], filter: "Overdue" }));
  assert.match(filtered, /No action matches this filter/);
  assert.match(filtered, /Clear filters/);
  const arabic = draw(h(ui.WorkQueue, props), "ar");
  assert.match(arabic, /إجراءاتي/);
  assert.match(arabic, /الجميع/);
});

test("overdue and priority are words on a row, and a normal on-time row says nothing", () => {
  const both = draw(h(ui.TaskFlags, { priority: "Urgent", late: true }));
  assert.match(both, />Overdue</);
  assert.match(both, />Urgent</);
  assert.match(draw(h(ui.TaskFlags, { priority: "High", late: false })), />High</);
  assert.equal(draw(h(ui.TaskFlags, { priority: "Normal", late: false })), "");
  assert.match(draw(h(ui.TaskFlags, { priority: "High", late: true }), "ar"), />متأخر</);
});

test("a filtered-empty block says what happened and offers the way back only when there is one", () => {
  const html = draw(h(ui.FilteredEmpty, { title: "No student matches these filters", text: "Try less.", clearLabel: "Clear filters", onClear: () => {} }));
  assert.match(html, /role="status"/);
  assert.match(html, /<h3>No student matches these filters<\/h3>/);
  assert.match(html, /<button type="button" class="small-btn">Clear filters<\/button>/);
  assert.doesNotMatch(draw(h(ui.FilteredEmpty, { title: "Nothing yet" })), /button/);
});

test("a student row carries the last contact and the service links, and a correction count only when there is one", () => {
  const day = (iso) => iso.slice(0, 10);
  const full = draw(h(ui.StudentExtras, { lastContact: "2026-12-20T08:00:00Z", services: { sent: 3, approved: 2, toCorrect: 1 }, day }));
  assert.match(full, /Last contact 2026-12-20/);
  assert.match(full, /Service links: 3 submitted, 2 approved/);
  assert.match(full, /1 to correct/);
  const bare = draw(h(ui.StudentExtras, { lastContact: null, services: { sent: 0, approved: 0, toCorrect: 0 }, day }));
  assert.match(bare, /Not contacted yet/);
  assert.doesNotMatch(bare, /to correct/);
  assert.doesNotMatch(draw(h(ui.StudentExtras, { lastContact: null, services: null, day })), /Service links/);
});

test("the group cards come in the listed order, with a sort in front and an empty block when none match", () => {
  const groups = [{ id: "G2" }, { id: "G1" }];
  const html = draw(
    h(ui.SortedGroups, {
      groups,
      before: h("span", { className: "provider-pick" }, "Provider"),
      measure: () => ({ critical: 0, students: 0 }),
      render: (g) => h("article", { className: "group-card" }, g.id),
      empty: h("p", null, "none"),
    }),
  );
  assert.ok(html.indexOf("provider-pick") < html.indexOf("Sort by"), "the page's filter comes first");
  assert.ok(html.indexOf("G2") < html.indexOf("G1"), "As listed is the order the page always used");
  const empty = draw(h(ui.SortedGroups, { groups: [], measure: () => ({ critical: 0, students: 0 }), render: () => null, empty: h("p", null, "none") }));
  assert.match(empty, /<p>none<\/p>/);
  assert.doesNotMatch(empty, /group-grid/);
});

test("Home has Log contact and Log a group message in its heading", () => {
  const html = draw(h(ui.HomeContactButtons, { onContact: () => {}, onGroup: () => {} }));
  assert.match(html, /class="primary"[^>]*>.*Log contact/);
  assert.match(html, /Log a group message/);
});

test("Needs attention opens on five rows, not ten", () => {
  const coordinator = { id: "coord-a", roles: ["Operations Coordinator"], team: "Target Team" };
  const tasks = Array.from({ length: 8 }, (_, i) => task("T" + (i + 1), "coord-a", { source: "manual" }));
  const students = [{ id: "S1", name: "Student One", group_id: "G1" }];
  const nav = { goTo: () => {}, search: () => {}, student: () => {}, bell: () => {}, feedback: () => {} };
  const html = draw(h(Inbox, { data: { user: coordinator, tasks, students, groups: [] }, nav }));
  assert.equal((html.match(/class="student-row"/g) || []).length, 6, "five rows and the Show all line");
  assert.match(html, /Show all \(8\)/);
});

// ---- the big page still reaches everything -----------------------------------------

test("every action of a session row and of a group card is still in the page", async () => {
  const source = await read("app/operations.tsx");
  for (const key of ["confirm", "message", "unavailable", "attendance", "feedback", "undo-done", "done", "coach", "reschedule", "cancel"]) {
    assert.ok(source.includes(`key: "${key}"`), `session action ${key} is still offered`);
  }
  for (const key of ["coordinator", "coach", "remove-coach"]) assert.ok(source.includes(`key: "${key}"`), `group action ${key} is still offered`);
  assert.match(source, /primaryStep\(/);
  assert.match(source, /<RowActions actions=\{later\}/, "the rest of a session row's actions are behind More");
  assert.match(source, /<RowActions actions=\{manage\}/, "the rare group actions are behind Manage");
  for (const action of ["session_done", "session_unavailable", "session_cancel"]) assert.ok(source.includes(action), action + " is still called");
});

test("My work still has the complete button and its action, and no undo was invented", async () => {
  const source = await read("app/operations.tsx");
  assert.match(source, /complete_task/);
  assert.doesNotMatch(source, /reopen_task|uncomplete_task|undo_task/, "there is no server action to reverse a completed action, so none is offered");
});

test("the heat-map cells of coach availability say what they are and whether they are pressed", async () => {
  const source = await read("app/coach-availability.tsx");
  assert.match(source, /aria-label=\{t\("\{v0\} free coaches on \{v1\} at \{v2\}"/);
  assert.match(source, /aria-pressed=\{on\}/);
});

test("Student progress folds Graduates per group away and its week figures follow the chosen week", async () => {
  const progress = await read("app/coach-progress.tsx");
  assert.match(progress, /<GraduatesByGroup startOpen=\{false\} \/>/);
  assert.match(progress, /t\("Attended in \{v0\}"/);
  assert.match(progress, /t\("Gigs rejected in \{v0\}"/);
  const fold = await read("app/graduates-by-group.tsx");
  assert.match(fold, /startOpen = true/, "everywhere else it still opens");
});

test("the new component file uses only logical CSS directions", async () => {
  const source = await read("app/people-ui.tsx");
  assert.doesNotMatch(source, /\b(text-left|text-right|pl-\d|pr-\d|ml-\d|mr-\d)\b/);
  assert.doesNotMatch(source, /\b(left|right):/);
  const css = await read("app/globals.css");
  const block = css.slice(css.indexOf("/* next: ui-people"), css.indexOf("/* Session feedback"));
  assert.ok(block.length > 500, "the style block is there");
  assert.doesNotMatch(block, /(^|[;{\s])(margin-left|margin-right|padding-left|padding-right|text-align:\s*(left|right)|border-left|border-right)\b/);
});

// ---- Arabic ------------------------------------------------------------------------

test("every string the new pieces show has its Arabic, with the same placeholders", async () => {
  const { ar } = await vite.ssrLoadModule("/lib/i18n/ar.ts");
  const found = new Set();
  const pull = (name, text) => {
    const sf = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const visit = (node) => {
      if (ts.isCallExpression(node) && node.expression.getText(sf) === "t" && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])) found.add(node.arguments[0].text);
      ts.forEachChild(node, visit);
    };
    visit(sf);
  };
  pull("people-ui.tsx", await read("app/people-ui.tsx"));
  // Labels that reach t() through a table are not literal calls.
  for (const o of [...groupSorts, ...studentFilterOptions]) found.add(o.label);
  assert.ok(found.has("Mine") && found.has("Not marked yet") && found.has("Most students"), "the strings were found");
  assert.deepEqual([...found].filter((key) => !(key in ar)), []);

  // The block this slice added: every key has a translation and its own placeholders, and is used.
  const file = await read("lib/i18n/ar.ts");
  const start = file.indexOf("// next: ui-people");
  assert.ok(start > 0, "the block is in lib/i18n/ar.ts");
  const keys = [...file.slice(start).matchAll(/^ {2}("(?:[^"\\]|\\.)*"):\s*("(?:[^"\\]|\\.)*"),\r?$/gm)].map((m) => [JSON.parse(m[1]), JSON.parse(m[2])]);
  assert.ok(keys.length >= 30, "the block holds the slice's strings");
  const sources = (await Promise.all(["app/operations.tsx", "app/people-ui.tsx", "app/coach-progress.tsx", "lib/domain/people-ui.ts"].map(read))).join("\n");
  for (const [key, value] of keys) {
    const holes = (text) => (text.match(/\{v\d+\}/g) || []).sort().join();
    assert.equal(holes(value), holes(key), "placeholders match for " + key);
    assert.ok(sources.includes(JSON.stringify(key).slice(1, -1)), "the key is used somewhere: " + key);
  }
});

test("the style block for this slice is present and keeps the owner visible at every width", async () => {
  const css = await read("app/globals.css");
  assert.match(css, /\.task-row \.task-owner\{display:block/);
  assert.match(css, /\.people-scope button\[aria-pressed="true"\]/);
  assert.match(css, /\.mini-stats \.people-figure\[aria-pressed="true"\]/);
});
