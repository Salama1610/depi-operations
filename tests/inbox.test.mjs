// "Needs attention" (25 December 2026): one list of what waits on a person,
// from their tasks, cases, notifications, client-account problems and the
// sessions' red flags. Made-up people and records only.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { createServer } from "vite";

import { compareItems, flagsFromReply, handlesFeedbackFlags, inboxItems, levelCounts, raised, resolvesAccountProblems } from "../lib/domain/inbox.ts";

const now = Date.parse("2026-12-25T10:00:00Z");
const past = "2026-12-20T10:00:00Z";
const soon = "2026-12-27T10:00:00Z";
const later = "2026-12-30T10:00:00Z";

const coordinator = { id: "coord-a", roles: ["Operations Coordinator"], team: "Target Team" };
const otherCoordinator = { id: "coord-b", roles: ["Operations Coordinator"], team: "Target Team" };
const projectOps = { id: "po-1", roles: ["Project Operations"] };
const serviceSupervisor = { id: "sup-s", roles: ["Team Supervisor"], team: "Service Team" };
const targetSupervisor = { id: "sup-t", roles: ["Team Supervisor"], team: "Target Team" };
const coachOps = { id: "cops-1", roles: ["Coach Operations"] };
const admin = { id: "admin-1", roles: ["Operations Systems / Admin"] };

const students = [
  { id: "S1", name: "Student One", group_id: "G1" },
  { id: "S2", name: "Student Two", group_id: "G1" },
];
const task = (id, extra = {}) => ({ id, student_id: "S1", title: "Call " + id, owner: "coord-a", due: later, priority: "Normal", status: "Open", source: "manual:" + id, created_at: past, ...extra });
const kase = (id, extra = {}) => ({ id, student_id: "S2", title: "Case " + id, type: "Engagement", severity: "S3 Standard", status: "Open", owner: "coord-a", due: later, source: "case:" + id, created_at: past, ...extra });
const note = (id, extra = {}) => ({ id, recipient: "coord-a", title: "Notice " + id, entity_type: "student", entity_id: "S1", severity: "Information", source: "support:" + id, created_at: past, read_at: null, ...extra });
const account = (id, extra = {}) => ({ id, label: "Kafiil " + id, platform: "Kafiil", status: "Assigned", coordinator_id: "coord-a", coordinator_state: "Does not work", coordinator_note: "Not working: login refused", coordinator_state_at: past, coordinator_state_by: "coord-a", ...extra });
const keys = (items) => items.map((i) => i.key);

test("tasks: the person's own open tasks, and nobody else's", () => {
  const items = inboxItems({
    user: coordinator,
    now,
    students,
    tasks: [task("T1"), task("T2", { status: "Done" }), task("T3", { owner: "coord-b" })],
  });
  assert.deepEqual(keys(items), ["task:T1"]);
  const [t1] = items;
  assert.equal(t1.title, "Call T1");
  assert.deepEqual(t1.about, { type: "student", id: "S1", label: "Student One" });
  assert.equal(t1.due, later);
  assert.equal(t1.level, "none");
  assert.deepEqual(t1.place, { module: "work", id: "T1", student_id: "S1" });
});

test("cases: the person's own cases until they are resolved", () => {
  const items = inboxItems({
    user: coordinator,
    now,
    students,
    cases: [
      kase("C1"),
      kase("C2", { status: "Waiting" }),
      kase("C3", { status: "Resolved" }),
      kase("C4", { status: "Closed" }),
      kase("C5", { status: "Verified", severity: "S2 High" }),
      kase("C6", { owner: "coord-b", severity: "S1 Critical" }),
      kase("C7", { student_id: null, group_id: "G1" }),
    ],
  });
  assert.deepEqual(keys(items).sort(), ["case:C1", "case:C2", "case:C5", "case:C7"]);
  const byKey = Object.fromEntries(items.map((i) => [i.key, i]));
  assert.equal(byKey["case:C2"].level, "watch", "a waiting case is one to watch");
  assert.equal(byKey["case:C5"].level, "act", "S2 High is to act on");
  assert.deepEqual(byKey["case:C7"].about, { type: "group", id: "G1", label: "G1" });
  assert.deepEqual(byKey["case:C1"].place, { module: "cases", id: "C1", student_id: "S2" });
});

test("notifications: the person's own unread ones", () => {
  const items = inboxItems({
    user: coordinator,
    now,
    students,
    notifications: [
      note("N1", { severity: "Urgent" }),
      note("N2", { read_at: past }),
      note("N3", { recipient: "coord-b" }),
      note("N4", { entity_type: "group", entity_id: "G1", severity: "Action Required" }),
    ],
  });
  assert.deepEqual(keys(items), ["notification:N1", "notification:N4"]);
  assert.equal(items[0].level, "act");
  assert.equal(items[1].level, "watch");
  assert.deepEqual(items[0].place, { module: "notifications", id: "N1", student_id: "S1" });
  assert.deepEqual(items[1].about, { type: "group", id: "G1", label: "G1" });
});

test("client-account problems: for the people the problem is sent to, not the reporter", () => {
  const accounts = [
    account("A1"),
    account("A2", { coordinator_state: "Needs a new account" }),
    account("A3", { coordinator_state: "In use" }),
    account("A4", { status: "Retired" }),
    account("A5", { coordinator_state_by: "po-1" }),
  ];
  const po = inboxItems({ user: projectOps, now, accounts });
  assert.deepEqual(keys(po).sort(), ["account-problem:A1", "account-problem:A2"], "Project Operations resolves them, except the one they reported");
  assert.equal(po[0].level, "act");
  assert.equal(po.find((i) => i.id === "A1").title, "Not working: login refused");
  assert.deepEqual(po.find((i) => i.id === "A1").place, { module: "accounts", id: "A1" });
  assert.deepEqual(po.find((i) => i.id === "A1").about, { type: "account", id: "A1", label: "Kafiil A1" });
  assert.equal(inboxItems({ user: serviceSupervisor, now, accounts }).length, 3, "a Service Team supervisor resolves them too");
  assert.equal(inboxItems({ user: targetSupervisor, now, accounts }).length, 0, "a Target Team supervisor is not told about them");
  assert.equal(inboxItems({ user: coordinator, now, accounts }).length, 0, "the coordinator who reported it waits on someone else");
  assert.equal(inboxItems({ user: admin, now, accounts }).length, 0, "the administrators are not sent these notifications either");
  assert.equal(resolvesAccountProblems({ roles: '["Project Operations"]' }), true, "roles as a users row's JSON text");
});

test("red flags: Coach Operations handles them, nobody else", () => {
  const flags = [{ session_id: "SES1", group_id: "G1", title: "Week 2 coaching", starts_at: past, score: 2.3, responses: 5 }];
  const items = inboxItems({ user: coachOps, now, flags });
  assert.deepEqual(keys(items), ["feedback-flag:SES1"]);
  assert.equal(items[0].level, "act");
  assert.equal(items[0].title, "Week 2 coaching");
  assert.deepEqual(items[0].place, { module: "sessions", id: "SES1" });
  assert.equal(inboxItems({ user: admin, now, flags }).length, 0, "an administrator may record one but it is not theirs to handle");
  assert.equal(inboxItems({ user: coordinator, now, flags }).length, 0);
  assert.equal(handlesFeedbackFlags({ roles: ["Coach Operations", "Team Supervisor"] }), true);
});

test("red flags that could not be read are not taken for none", () => {
  const flag = { session_id: "SES1", group_id: "G1", title: "Week 2 coaching", score: 2.3, responses: 5 };
  assert.deepEqual(flagsFromReply({ open: 1, handles: true, flags: [flag] }), [flag]);
  assert.deepEqual(flagsFromReply({ open: 0, handles: true, flags: [] }), [], "none open is an empty list");
  assert.equal(flagsFromReply({ error: "Something went wrong." }), null, "the route's error");
  assert.equal(flagsFromReply({ error: "Not allowed.", flags: [] }), null, "an error wins over a list");
  assert.equal(flagsFromReply({ open: 3, handles: true }), null, "a reply without the list");
  assert.equal(flagsFromReply({ flags: "SES1" }), null);
  assert.equal(flagsFromReply(null), null);
  assert.equal(flagsFromReply("<html>"), null);
});

test("overdue raises the level one step", () => {
  assert.equal(raised("none"), "watch");
  assert.equal(raised("ok"), "watch");
  assert.equal(raised("watch"), "act");
  assert.equal(raised("act"), "act");
  const items = inboxItems({
    user: coordinator,
    now,
    tasks: [task("T1", { due: past }), task("T2", { due: past, priority: "High" }), task("T3")],
    cases: [kase("C1", { due: past })],
  });
  const level = Object.fromEntries(items.map((i) => [i.key, i.level]));
  assert.equal(level["task:T1"], "watch", "a normal task gone overdue is one to watch");
  assert.equal(level["task:T2"], "act", "a high-priority task gone overdue is to act on");
  assert.equal(level["task:T3"], "none");
  assert.equal(level["case:C1"], "watch");
  assert.ok(items.find((i) => i.key === "task:T1").overdue);
});

test("the list is sorted by level, then due date, then age", () => {
  const items = inboxItems({
    user: coordinator,
    now,
    tasks: [
      task("T-normal-later", { due: later }),
      task("T-normal-soon", { due: soon }),
      task("T-urgent-later", { due: later, priority: "Urgent" }),
      task("T-high-later", { due: later, priority: "High" }),
    ],
    notifications: [
      note("N-old", { created_at: "2026-12-01T10:00:00Z" }),
      note("N-new", { created_at: "2026-12-24T10:00:00Z" }),
      note("N-urgent", { severity: "Urgent", created_at: "2026-12-24T10:00:00Z" }),
    ],
  });
  assert.deepEqual(keys(items), [
    "task:T-urgent-later",
    "notification:N-urgent",
    "task:T-high-later",
    "task:T-normal-soon",
    "task:T-normal-later",
    "notification:N-old",
    "notification:N-new",
  ]);
  assert.deepEqual(levelCounts(items), { act: 2, watch: 1, none: 4, ok: 0 });
  // Something with a date comes before something without one at the same level.
  const dated = { key: "a", level: "none", due: later, since: null };
  const undated = { key: "b", level: "none", due: null, since: "2026-01-01T00:00:00Z" };
  assert.ok(compareItems(dated, undated) < 0);
});

test("a notification that only announces something already in the list is left out", () => {
  const items = inboxItems({
    user: coordinator,
    now,
    students,
    tasks: [
      task("T1", { source: "policy-contact:S1:2026-12-19" }),
      task("T2", { due: past }),
      task("T3", { source: "service-fix:L1:2" }),
      task("T4", { source: "account-assigned:R1" }),
      task("T9", { status: "Done", source: "policy-attendance:S2" }),
    ],
    cases: [kase("C1")],
    notifications: [
      note("N1", { source: "policy:policy-contact:S1:2026-12-19", severity: "Action Required" }),
      note("N2", { source: `due:T2:${past}`, title: "Overdue: Call T2", severity: "Action Required" }),
      note("N3", { source: "case-new:C1:coord-a", entity_type: "student", entity_id: "S2", severity: "Urgent" }),
      note("N4", { source: "service-fix-notice:service-fix:L1:2" }),
      note("N5", { source: "account-assigned:R1:coord-a" }),
      note("N6", { source: "policy:policy-attendance:S2" }),
      note("N7", { source: "policy:policy-unknown:S2" }),
      note("N8", { source: "quality-report:Q1", entity_type: "group", entity_id: "G1" }),
    ],
  });
  assert.deepEqual(
    keys(items).filter((k) => k.startsWith("notification:")).sort(),
    ["notification:N7", "notification:N8"],
    "the tasks and case stay; the notices about them, and the one about a task already done, go; notices about records this person was not sent stay",
  );
  for (const k of ["task:T1", "task:T2", "task:T3", "task:T4", "case:C1"]) assert.ok(keys(items).includes(k), k + " stays");
  assert.equal(new Set(keys(items)).size, items.length, "nothing appears twice");
});

test("a notice about a client-account problem gives way to the problem itself", () => {
  const items = inboxItems({
    user: projectOps,
    now,
    accounts: [account("A1"), account("A2", { coordinator_state: "In use" })],
    notifications: [
      note("N1", { recipient: "po-1", entity_type: "account", entity_id: "A1", source: `account-problem:A1:${past}:po-1`, severity: "Action Required" }),
      note("N2", { recipient: "po-1", entity_type: "account", entity_id: "A2", source: `account-state:A2:${past}:po-1`, severity: "Action Required" }),
      note("N3", { recipient: "po-1", entity_type: "account", entity_id: "A9", source: `account-problem:A9:${past}:po-1`, severity: "Action Required" }),
    ],
  });
  assert.deepEqual(keys(items), ["account-problem:A1", "notification:N3"], "A1 is listed once; A2 is fixed; A9 was not sent with the workspace, so its notice stays");
});

test("a supervisor sent their coordinators' work sees only their own items", () => {
  const supervisor = { id: "sup-t", roles: ["Team Supervisor"], team: "Target Team" };
  const workspace = {
    tasks: [task("T1"), task("T2", { owner: "coord-b" }), task("T3", { owner: "sup-t" })],
    cases: [kase("C1"), kase("C2", { owner: "sup-t" })],
    accounts: [account("A1")],
    notifications: [note("N1"), note("N2", { recipient: "sup-t" })],
    flags: [{ session_id: "SES1", group_id: "G1", title: "Week 2", score: 2 }],
  };
  assert.deepEqual(keys(inboxItems({ user: supervisor, now, ...workspace })).sort(), ["case:C2", "notification:N2", "task:T3"]);
  assert.deepEqual(keys(inboxItems({ user: otherCoordinator, now, ...workspace })), ["task:T2"], "coord-b sees their own task and none of coord-a's or the supervisor's");
  assert.deepEqual(keys(inboxItems({ user: coordinator, now, ...workspace })).sort(), ["case:C1", "notification:N1", "task:T1"], "and coord-a sees theirs, without the account problem they reported or the red flag");
  assert.deepEqual(inboxItems({ user: {}, now, ...workspace }), [], "nobody signed in, nothing listed");
});

// ---- the panel ---------------------------------------------------------------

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
const { FlagsUnavailable, Inbox } = await vite.ssrLoadModule("/app/inbox.tsx");
const { LocaleProvider } = await vite.ssrLoadModule("/lib/i18n/context.tsx");
const nav = { goTo: () => {}, search: () => {}, student: () => {}, bell: () => {}, feedback: () => {} };
// The sample dates are fixed (25 to 30 December 2026), so the component renders at the fixed `now` above; with the real clock the "later" tasks
// became overdue on 31 December 2026 and the level counts changed under the test (28 to 31 December).
const render = (data, locale = "en") => {
  const real = Date.now;
  Date.now = () => now;
  try {
    return renderToStaticMarkup(React.createElement(LocaleProvider, { locale }, React.createElement(Inbox, { data, nav })));
  } finally {
    Date.now = real;
  }
};

// 25 December 2026: the panel opens with five rows, so Home has room for the rest of the page.
test("the panel shows the first five, a count per level and Show all", () => {
  const tasks = Array.from({ length: 12 }, (_, i) => task("T" + String(i + 1).padStart(2, "0"), { priority: i < 2 ? "Urgent" : "Normal" }));
  const html = render({ user: coordinator, tasks, students, groups: [] });
  assert.match(html, /Needs attention/);
  assert.match(html, /Act now: 2/);
  assert.match(html, /No warning: 10/);
  assert.match(html, /Show all \(12\)/);
  assert.equal((html.match(/class="student-row"/g) || []).length, 6, "five rows and the Show all line");
  assert.doesNotMatch(html, /Call T06/, "the sixth waits behind Show all");
  assert.doesNotMatch(html, /Call T12/, "the twelfth waits behind Show all");
  assert.match(html, /Student One/);
});

test("the panel says when nothing waits, and renders in Arabic", () => {
  assert.match(render({ user: coordinator, tasks: [], students }), /Nothing is waiting on you right now\./);
  const ar = render({ user: coordinator, tasks: [task("T1", { due: past })], students }, "ar");
  assert.match(ar, /يحتاج إلى انتباهك/);
  assert.match(ar, /متأخر/);
  assert.equal(render({ user: {} }), "", "nothing to show before the workspace knows who is signed in");
});

test("a row nothing would open is plain text, not a button", () => {
  // A quality-only person has no Work or Cases page. Their case on a student in
  // their workspace opens the student's sheet; one on a student who is not
  // there opens nothing.
  const quality = { id: "q-1", roles: ["Quality Lead"] };
  const html = render({ user: quality, students, groups: [], cases: [kase("C1", { owner: "q-1", student_id: "S9" }), kase("C2", { owner: "q-1", due: soon })] });
  assert.match(html, /<div class="student-row"><span class="student-identity"><strong>Case C1<\/strong>/);
  assert.match(html, /<button type="button" class="student-row"><span class="student-identity"><strong>Case C2<\/strong>/);
  assert.doesNotMatch(html, /disabled/, "no row is a button that does nothing");
  // A coordinator has the Cases page, so the same case opens there.
  assert.match(render({ user: coordinator, students, cases: [kase("C1", { student_id: "S9" })] }), /<button type="button" class="student-row"><span class="student-identity"><strong>Case C1<\/strong>/);
});

test("a client-account problem says when it was reported", () => {
  const html = render({ user: projectOps, accounts: [account("A1")] });
  assert.match(html, /Not working: login refused/);
  assert.match(html, /reported 20 Dec/);
  assert.match(render({ user: projectOps, accounts: [account("A1")] }, "ar"), /أُبلغ عنه في 20/);
});

test("when the red flags could not be read the panel says so, with Try again", () => {
  const html = renderToStaticMarkup(React.createElement(LocaleProvider, { locale: "en" }, React.createElement(FlagsUnavailable, { onRetry: () => {} })));
  assert.match(html, /role="alert"/);
  assert.match(html, /The sessions&#x27; red flags could not be loaded\./);
  assert.match(html, /<button type="button" class="text-link">Try again<\/button>/);
  const ar = renderToStaticMarkup(React.createElement(LocaleProvider, { locale: "ar" }, React.createElement(FlagsUnavailable, { onRetry: () => {} })));
  assert.match(ar, /تعذّر تحميل الإنذارات الحمراء للجلسات\./);
  assert.match(ar, /حاول مرة أخرى/);
});

test("every string the panel shows has its Arabic", async () => {
  const { ar } = await vite.ssrLoadModule("/lib/i18n/ar.ts");
  const source = await readFile(new URL("../app/inbox.tsx", import.meta.url), "utf8");
  const sf = ts.createSourceFile("inbox.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found = new Set();
  const visit = (node) => {
    if (ts.isCallExpression(node) && node.expression.getText(sf) === "t" && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])) found.add(node.arguments[0].text);
    // The level and kind words are looked up through two small tables.
    if (ts.isPropertyAssignment(node) && ts.isStringLiteralLike(node.initializer) && /Words$/.test(node.parent?.parent?.name?.getText?.(sf) || "")) found.add(node.initializer.text);
    ts.forEachChild(node, visit);
  };
  visit(sf);
  assert.ok(found.has("Needs attention") && found.has("Act now") && found.has("Feedback red flag"), "the strings were found");
  assert.deepEqual([...found].filter((key) => !(key in ar)), []);
});
