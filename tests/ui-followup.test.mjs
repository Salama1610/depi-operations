import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

// The Follow-up and Administration tabs after the UI wave (25 December 2026,
// slice "ui-followup"): the order and filters of the lists, the markup of the
// new pieces, and a few rules stated as patterns. Every name, id and address
// here is made up.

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

const lists = await vite.ssrLoadModule("/lib/domain/followup-lists.ts");
const { actionName, actionNames } = await vite.ssrLoadModule("/lib/domain/action-names.ts");
const { ar } = await vite.ssrLoadModule("/lib/i18n/ar.ts");
const { LocaleProvider } = await vite.ssrLoadModule("/lib/i18n/context.tsx");
const ui = await vite.ssrLoadModule("/app/followup-ui.tsx");

const source = (path) => readFileSync(join(root, path), "utf8");
const render = (element, locale = "en") => renderToStaticMarkup(React.createElement(LocaleProvider, { locale }, element));
const now = Date.parse("2026-12-25T12:00:00Z");

// ---- Cases: order, defaults, filters and counts ------------------------------

const cases = [
  { id: "C1", title: "Low and late", severity: "S4 Low", status: "Open", due: "2026-12-20T10:00:00Z", owner: "u-1", student_id: "S1" },
  { id: "C2", title: "Critical later", severity: "S1 Critical", status: "Assigned", due: "2026-12-30T10:00:00Z", owner: "u-2", student_id: "S2" },
  { id: "C3", title: "Critical sooner", severity: "S1 Critical", status: "In Progress", due: "2026-12-22T10:00:00Z", owner: "u-2", student_id: "S3" },
  { id: "C4", title: "Standard, no date", severity: "S3 Standard", status: "Waiting", due: "", owner: "u-1", student_id: "S4" },
  { id: "C5", title: "Already closed", severity: "S2 High", status: "Closed", due: "2026-12-01T10:00:00Z", owner: "u-1", student_id: "S1" },
  { id: "C6", title: "Resolved, waiting for a verifier", severity: "S3 Standard", status: "Resolved", due: "2026-12-02T10:00:00Z", owner: "u-2", student_id: "S2" },
  { id: "C7", title: "Verified but not closed", severity: "S3 Standard", status: "Verified", due: "2026-12-28T10:00:00Z", owner: "u-2", group_id: "G9" },
  // Imported cases: a bare "S2" and a severity nobody defined.
  { id: "C8", title: "Imported as S2", severity: "S2", status: "Triaged", due: "", owner: "u-1", student_id: "S3" },
  { id: "C9", title: "Odd severity", severity: "Medium", status: "Open", due: "2026-12-21T10:00:00Z", owner: "u-2", student_id: "S4" },
];
const studentNames = { S1: "Nour Example", S2: "Karim Sample", S3: "Laila Test", S4: "Omar Placeholder" };
const describe = (c) => (c.student_id ? studentNames[c.student_id] : "");

test("the register opens on every case not Closed, most severe first, then the soonest due", () => {
  assert.deepEqual(lists.caseFilterDefaults, { status: "open", severity: "all", owner: "everyone" });
  const shown = lists.filterCases(cases, lists.caseFilterDefaults, { userId: "u-1", describe });
  assert.deepEqual(
    shown.map((c) => c.id),
    ["C3", "C2", "C8", "C6", "C7", "C4", "C1", "C9"],
    "S1 sooner, S1 later, the imported S2, S3 by date (no date last), S4, then the unknown severity, still shown",
  );
});

test("a Resolved and a Verified case are in the default view: someone still has to verify or close them", () => {
  const shown = lists.filterCases(cases, lists.caseFilterDefaults, { userId: "u-1", describe }).map((c) => c.id);
  assert.ok(shown.includes("C6"), "Resolved");
  assert.ok(shown.includes("C7"), "Verified");
  assert.ok(!shown.includes("C5"), "only a Closed case leaves Open");
  assert.equal(lists.caseIsOpen({ status: "Resolved" }), true);
  assert.equal(lists.caseIsOpen({ status: "Verified" }), true);
  assert.equal(lists.caseIsOpen({ status: "Closed" }), false);
});

test("Overdue and Urgent follow the Dashboard's rule, which leaves Resolved cases out", () => {
  assert.equal(lists.caseIsUnresolved({ status: "Resolved" }), false);
  assert.equal(lists.caseIsUnresolved({ status: "Verified" }), true, "as on the Dashboard");
  assert.equal(lists.caseIsOverdue(cases[0], now), true, "open and past its due time");
  assert.equal(lists.caseIsOverdue(cases[4], now), false, "a closed case is never overdue");
  assert.equal(lists.caseIsOverdue(cases[5], now), false, "a Resolved case past its date is not overdue on the Dashboard either");
  assert.equal(lists.caseIsOverdue(cases[3], now), false, "no due date, not overdue");
  // The urgent test Home and the Dashboard use.
  assert.equal(lists.caseIsUrgent({ severity: "S2" }), true);
  assert.equal(lists.caseIsUrgent({ severity: "S1 Critical" }), true);
  assert.equal(lists.caseIsUrgent({ severity: "S3 Standard" }), false);
  assert.equal(lists.caseIsUrgent({}), false);
  assert.equal(lists.caseSeverityRank("Medium"), 4, "an unknown severity sorts last");
});

test("status, severity and owner filters each narrow the list", () => {
  const ids = (f) => lists.filterCases(cases, { ...lists.caseFilterDefaults, ...f }, { userId: "u-1", describe }).map((c) => c.id);
  assert.deepEqual(ids({ status: "closed" }), ["C5"]);
  assert.deepEqual(ids({ status: "waiting" }), ["C4"]);
  assert.equal(ids({ status: "all" }).length, cases.length);
  assert.equal(ids({ status: "open" }).length + ids({ status: "closed" }).length, cases.length, "Open and Closed add up to All");
  assert.deepEqual(ids({ severity: "S1 Critical" }), ["C3", "C2"]);
  assert.deepEqual(ids({ severity: "S2 High" }), ["C8"], "the imported S2 is with S2");
  assert.deepEqual(ids({ owner: "mine" }), ["C8", "C4", "C1"], "Mine is the signed-in person's cases");
  assert.deepEqual(ids({ owner: "u-2" }), ["C3", "C2", "C6", "C7", "C9"]);
  assert.equal(lists.caseFiltersNarrowing(lists.caseFilterDefaults), 0);
  assert.equal(lists.caseFiltersNarrowing({ status: "all", severity: "S2 High", owner: "everyone" }), 2);
});

test("the search finds a case by the student's name, which the case row does not hold", () => {
  const found = lists.filterCases(cases, { ...lists.caseFilterDefaults, status: "all" }, { userId: "u-1", query: "nour", describe });
  assert.deepEqual(found.map((c) => c.id), ["C5", "C1"]);
  const byTitle = lists.filterCases(cases, lists.caseFilterDefaults, { userId: "u-1", query: "sooner", describe });
  assert.deepEqual(byTitle.map((c) => c.id), ["C3"]);
});

test("the counts say how many are open, overdue and urgent, and Open + Closed = All", () => {
  const counts = lists.caseCounts(cases, now);
  assert.deepEqual(counts, { all: 9, open: 8, waiting: 1, closed: 1, overdue: 3, urgent: 3 });
  assert.equal(counts.open + counts.closed, counts.all);
});

// ---- Weekly and Round payments: the order ---------------------------------------

test("weekly tables put the lowest share reached first and the empty rows last", () => {
  const rows = [
    { name: "Aya Example", students: 10, reached: 8, contacted: 9 },
    { name: "Bassem Example", students: 10, reached: 2, contacted: 9 },
    { name: "Dina Example", students: 0, reached: 0, contacted: 0 },
    { name: "Hany Example", students: 4, reached: 1, contacted: 1 },
    { name: "Fady Example", students: 4, reached: 1, contacted: 3 },
  ];
  assert.deepEqual(
    lists.worstReachedFirst(rows).map((r) => r.name),
    ["Bassem Example", "Hany Example", "Fady Example", "Aya Example", "Dina Example"],
    "20%, then two at 25% (the one messaged less first), then 80%, then no students",
  );
  const coaches = [
    { name: "Coach One", present: 9, marked: 10 },
    { name: "Coach Two", present: 0, marked: 0 },
    { name: "Coach Three", present: 3, marked: 10 },
  ];
  assert.deepEqual(lists.worstAttendanceFirst(coaches).map((r) => r.name), ["Coach Three", "Coach One", "Coach Two"]);
});

test("round payments sort by total or by name, and the difference keeps its sign", () => {
  const people = [
    { name: "Basma Example", total: 1200 },
    { name: "Adel Example", total: 3400 },
    { name: "Camilia Example", total: 1200 },
  ];
  assert.deepEqual(lists.sortPayees(people, "total").map((p) => p.name), ["Adel Example", "Basma Example", "Camilia Example"]);
  assert.deepEqual(lists.sortPayees(people, "name").map((p) => p.name), ["Adel Example", "Basma Example", "Camilia Example"].sort());
  assert.equal(lists.estimateDifference(10250.4, 9000), 1250);
  assert.equal(lists.estimateDifference(700, 1000), -300);
  assert.equal(lists.estimateDifference(700, undefined), null, "no estimate, no difference");
  assert.equal(lists.signedAmount(1250), "+1,250");
  assert.equal(lists.signedAmount(-300), "\u2212300");
  assert.equal(lists.signedAmount(0), "0");
  assert.equal(lists.signedAmount(null), "—");
});

// ---- The new pieces' markup -----------------------------------------------------

const casesElement = (props = {}) =>
  React.createElement(
    ui.CasesRegister,
    {
      cases,
      query: "",
      userId: "u-1",
      describe,
      ownerName: (id) => ({ "u-1": "Sara Owner", "u-2": "Tamer Owner" })[id] || id,
      ...props,
    },
    (rows, pager, at) =>
      React.createElement("ol", { "data-page": pager[0], "data-now": typeof at }, rows.map((r) => React.createElement("li", { key: r.id }, r.id))),
  );

test("the Cases register shows the open cases, its counts and pressed chips", () => {
  // The register reads Date.now() once; the fixture dates are fixed ones, so the clock is pinned to the
  // fixture's own "now" (it used to count C7 overdue from 10:00 UTC on 28 Dec 2026, and fail from then on).
  const realNow = Date.now;
  Date.now = () => now;
  let html;
  try {
    html = render(casesElement());
  } finally {
    Date.now = realNow;
  }
  assert.match(html, /<h2>Open cases<\/h2><span class="count">8<\/span>/);
  assert.match(html, /<ol data-page="1" data-now="number"><li>C3<\/li><li>C2<\/li><li>C8<\/li><li>C6<\/li><li>C7<\/li><li>C4<\/li><li>C1<\/li><li>C9<\/li><\/ol>/, "the table gets the time the counts used");
  assert.match(html, /class="ca-chip is-on" aria-pressed="true">Open <bdi dir="ltr">8<\/bdi>/);
  assert.match(html, /aria-pressed="false">Closed <bdi dir="ltr">1<\/bdi>/);
  assert.match(html, /aria-pressed="false">All <bdi dir="ltr">9<\/bdi>/);
  assert.match(html, /aria-label="Cases in this view"/);
  assert.match(html, /<li class="is-bad"><strong><bdi dir="ltr">3<\/bdi><\/strong> Overdue<\/li>/);
  assert.match(html, /Resolved and Verified cases stay under Open until someone closes them\./);
  assert.doesNotMatch(html, /Clear filters/, "nothing to clear on the defaults");
});

test("the Overdue badge and the count strip use one time", () => {
  const src = source("app/operations.tsx");
  const block = src.slice(src.indexOf("<CasesRegister"), src.indexOf("</CasesRegister>"));
  assert.match(block, /\{\(rows, pager, now\) =>/);
  assert.match(block, /caseIsOverdue\(r, now\)/);
  assert.doesNotMatch(src, /caseNow/);
  const register = source("app/followup-ui.tsx");
  assert.equal((register.match(/Date\.now\(\)/g) || []).length, 1, "one Date.now() in the register");
  assert.match(register, /children\(rows, \[page, setPage\], now\)/);
});

test("the Cases register reads in Arabic and has an empty state", () => {
  const html = render(casesElement(), "ar");
  assert.match(html, /الحالات المفتوحة/);
  assert.match(html, /كل درجات الخطورة/);
  assert.doesNotMatch(html, /Every severity|Cases in this view/);
  const none = render(casesElement({ query: "nobody-matches-this" }));
  assert.match(none, /No cases match these filters/);
  const empty = render(casesElement({ cases: [] }));
  assert.match(empty, /No cases yet/);
});

test("a list search says how many it shows; loading and failure are announced", () => {
  const rows = [{ name: "Rana Example" }, { name: "Samir Example" }, { name: "Yara Example" }];
  const html = render(
    React.createElement(ui.LocalSearch, { rows, label: "Search staff", empty: "Nobody", match: () => true }, (shown) =>
      React.createElement("p", null, shown.length + " rows"),
    ),
  );
  assert.match(html, /<label class="field">Search staff<input type="search"/);
  assert.match(html, /aria-live="polite">3 of 3<\/small>/);
  assert.match(html, /<p>3 rows<\/p>/);

  const failed = render(React.createElement(ui.FollowupState, { kind: "error", title: "It failed", text: "Request failed", onRetry: () => {} }));
  assert.match(failed, /class="followup-state is-error" role="alert" aria-live="assertive"/);
  assert.match(failed, /<button type="button" class="small-btn">.*Try again<\/button>/);
  const loading = render(React.createElement(ui.FollowupState, { kind: "loading", title: "Loading" }), "ar");
  assert.match(loading, /role="status" aria-live="polite"/);
  assert.doesNotMatch(loading, /<button/);
});

test("weekly rows open from a real button, worst first, in two labelled rows of figures", async () => {
  const { WeeklyProgress, weekStart } = await vite.ssrLoadModule("/app/weekly-progress.tsx");
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date());
  const inWeek = weekStart(today) + "T10:00:00Z";
  const data = {
    user: { id: "lead-1", roles: ["Project Operations"] },
    staff: [
      { id: "co-1", name: "Aya Example", roles: '["Operations Coordinator"]' },
      { id: "co-2", name: "Bassem Example", roles: '["Operations Coordinator"]' },
      { id: "su-1", name: "Supervisor Example", roles: '["Team Supervisor"]' },
    ],
    groups: [
      { id: "G1", status: "Active", coordinator: "co-1", supervisor: "su-1", track: "Web Development" },
      { id: "G2", status: "Active", coordinator: "co-2", supervisor: "su-1", track: "Web Development" },
    ],
    students: [
      { id: "S1", name: "Student One", group_id: "G1", lifecycle: "Active", risk: { status: "On Track" } },
      { id: "S2", name: "Student Two", group_id: "G1", lifecycle: "Active", risk: { status: "On Track" } },
      { id: "S3", name: "Student Three", group_id: "G2", lifecycle: "Active", risk: { status: "On Track" } },
    ],
    sessions: [],
    groupCoaches: [],
    attendance: [],
    // Aya messaged one of her two students this week; Bassem nobody.
    contacts: [{ student_id: "S1", occurred_at: inWeek }],
    serviceLinks: [],
    evidence: [],
    tasks: [],
  };
  const html = render(React.createElement(WeeklyProgress, { data, onStudent: () => {} }));
  assert.match(html, /<button type="button" class="weekly-toggle" aria-expanded="false">/, "collapsed, it names no element that is not there");
  for (const [, id] of html.matchAll(/aria-controls="([^"]+)"/g)) {
    if (!id.startsWith("_R_")) assert.match(html, new RegExp('id="' + id + '"'), "aria-controls " + id + " points at an element");
  }
  assert.doesNotMatch(html, /<tr[^>]*\saria-expanded=/, "the row itself no longer claims to be a button");
  const order = [...html.matchAll(/class="weekly-toggle"[^>]*>.*?<span class="table-name">([^<]+)/g)].map((m) => m[1]);
  assert.ok(order.indexOf("Bassem Example") < order.indexOf("Aya Example"), "nobody reached and fewer messaged comes first");
  assert.match(html, /<h2 class="weekly-tiles-title">Contact and sessions<\/h2>/);
  assert.match(html, /<h2 class="weekly-tiles-title">Links and actions<\/h2>/);
  assert.match(html, /old process: recording stopped on 12 November 2026/);
});

test("Reports puts the current position first and labels the old process", async () => {
  const { ReportsPanel } = await vite.ssrLoadModule("/app/control-center.tsx");
  const html = render(
    React.createElement(ReportsPanel, {
      canExport: true,
      current: [
        { label: "Contact compliance", value: "40%" },
        { label: "Graduation rate", value: "12%" },
      ],
      retired: [{ label: "Quality backlog", value: 4, detail: "Proofs still in the old review stages" }],
      coordinators: React.createElement("p", null, "coordinators table"),
    }),
  );
  const at = (text) => html.indexOf(text);
  assert.ok(at("Exports") > -1 && at("Exports") < at("Current position"), "the exports sit together at the top");
  assert.ok(at("Current position") < at("Graduation rate") && at("Graduation rate") < at("Coordinator performance"), "graduation is a current figure");
  assert.ok(at("Current position") < at("Coordinator performance"));
  assert.ok(at("Coordinator performance") < at("Activity in a period"));
  assert.ok(at("Activity in a period") < at("Proof reviews of the old service-recording process"));
  assert.ok(at("Proof reviews of the old service-recording process") < at("Quality backlog"));
  assert.match(html, /Stopped on 12 November 2026/);
  assert.match(html, /<details class="panel reports-definitions"><summary>Metric definitions<\/summary>/, "the definitions are folded away");
  assert.match(html, /href="\/api\/export\?module=students&amp;format=xlsx&amp;search="/);
  assert.match(html, /role="status" aria-live="polite"><strong>Loading the report figures…<\/strong>/);
  const noExport = render(React.createElement(ReportsPanel, { canExport: false }));
  assert.doesNotMatch(noExport, /reports-exports/, "no export buttons for those who may not export");
});

test("the post-round report and the payments page announce loading", async () => {
  const { RoundReport } = await vite.ssrLoadModule("/app/round-report.tsx");
  const { RoundPayments } = await vite.ssrLoadModule("/app/round-payments.tsx");
  assert.match(render(React.createElement(RoundReport)), /role="status"[^>]*><strong>Loading the report…<\/strong>/);
  assert.match(render(React.createElement(RoundPayments), "ar"), /جارٍ تحميل المدفوعات…/);
});

test("graduation is the portal's, so its three figures are current and the old panel names only the old ones", () => {
  // The portal decides graduation (lib/server.ts), the figures below read that field.
  assert.match(source("lib/server.ts"), /s\.graduation = portalGraduation\(s\.portal\)/);
  const cc = source("app/control-center.tsx");
  const panelAt = cc.indexOf('<section className="panel reports-retired">');
  const oldPanel = cc.slice(panelAt, cc.indexOf("</section>", panelAt));
  const current = cc.slice(cc.indexOf('t("Current position")'), panelAt);
  assert.match(current, /graduation_scenarios\.confirmed/, "confirmed graduates sit with the current figures");
  assert.doesNotMatch(oldPanel, /graduation_scenarios\.confirmed|Graduation rate/);
  assert.match(oldPanel, /with_all_pending_evidence_accepted/, "the would-qualify half of the scenario is the old process's");
  for (const old of ["Current SLA breaches", "Accepted in period", "Graduation policy", "3 services × \$5 minimum"]) assert.ok(oldPanel.includes(old), old);
  const heading = /<h2>\{t\("([^"]+)"\)\}<\/h2>/.exec(oldPanel)[1];
  assert.equal(heading, "Proof reviews of the old service-recording process");
  assert.doesNotMatch(heading, /[Gg]raduat/);
  const note = /<p className="footnote reports-note">\s*\{t\("([^"]+)"\)\}/.exec(oldPanel)[1];
  assert.doesNotMatch(note, /[Gg]raduat/, "the note does not claim graduation is old");
  assert.match(cc, /t\("Students meeting the applicable graduation policy ÷ active students in the selected scope\."\)/, "the original definition");

  const ops = source("app/operations.tsx");
  const reports = ops.slice(ops.indexOf("<ReportsPanel"), ops.indexOf('} else if (module === "administration")'));
  const currentList = reports.slice(reports.indexOf("current={["), reports.indexOf("retired={["));
  const retiredList = reports.slice(reports.indexOf("retired={["), reports.indexOf("coordinators={"));
  assert.match(currentList, /t\("Graduation rate"\)/);
  assert.doesNotMatch(retiredList, /Graduation|graduates/);
  assert.match(reports, /\{ key: "graduates", label: t\("Graduated"\) \}/, "the column keeps its name");
  assert.doesNotMatch(ops, /Graduated \(old process\)/);
});

test("a failed reload of Reports is shown, beside the dates, and the period's counts say they are older", () => {
  const view = (o) => lists.reportsLoadView({ hasData: false, error: "", shown: { from: "", to: "" }, from: "", to: "", ...o });
  assert.deepEqual(view({ error: "Refused" }), { alertAtTop: true, alertBesideDates: false, previousDates: false }, "the first load failed");
  assert.deepEqual(
    view({ hasData: true, error: "Refused", from: "2026-12-01" }),
    { alertAtTop: false, alertBesideDates: true, previousDates: true },
    "new dates failed: the message shows and the old period's counts are marked",
  );
  assert.deepEqual(view({ hasData: true, error: "Refused" }), { alertAtTop: false, alertBesideDates: true, previousDates: false }, "the same dates failed again");
  assert.deepEqual(view({ hasData: true }), { alertAtTop: false, alertBesideDates: false, previousDates: false });
  const cc = source("app/control-center.tsx");
  assert.match(cc, /const failure = \(\s*<div className="followup-state is-error" role="alert"/);
  assert.match(cc, /\{view\.alertAtTop && failure\}/);
  assert.match(cc, /\{view\.alertBesideDates && failure\}/);
  assert.match(cc, /\{t\("Contacts in period"\)\} \{previous\}/);
  assert.match(cc, /view\.previousDates \? t\("From the dates loaded before"\)/);
  assert.match(cc, /setShown\(range\)/, "the dates of the figures on screen are kept");
});

test("a broken answer is reported in plain words, the server's own sentence as it is", () => {
  const plain = "The answer from the server did not arrive or could not be read. Check the connection and try again.";
  assert.equal(lists.failureText(new SyntaxError("Unexpected token '<'")), plain);
  assert.equal(lists.failureText(new TypeError("Failed to fetch")), plain);
  assert.equal(lists.failureText(new Error("You can only see your own groups.")), "You can only see your own groups.");
  assert.equal(lists.failureText(undefined), plain);
  assert.ok(ar[plain]);
  assert.match(source("app/operations.tsx"), /loadError: failureText\(e\)/);
});

test("a link to another tab goes through the console's goTo, so search and filter are reset", () => {
  const ops = source("app/operations.tsx");
  assert.match(ops, /window\.addEventListener\(openModuleEvent, onOpen\)/);
  assert.match(ops, /goTo\(String\(\(e as CustomEvent\)\.detail\)\)/);
  assert.match(ops, /function goTo\(id: string, event\?: React\.MouseEvent\) \{[\s\S]*?setFilter\("All"\);\s*setSearch\(""\);/);
  const calls = [];
  const saved = { window: globalThis.window, PopStateEvent: globalThis.PopStateEvent };
  globalThis.window = Object.assign(new EventTarget(), {
    location: { pathname: "/round-report" },
    history: { pushState: (_s, _t, href) => calls.push("push " + href) },
    scrollTo: () => calls.push("scroll"),
  });
  globalThis.PopStateEvent = class extends Event {};
  try {
    const answer = (e) => {
      e.preventDefault();
      calls.push("goTo " + e.detail);
    };
    window.addEventListener(ui.openModuleEvent, answer);
    ui.openModule("round-payments");
    assert.deepEqual(calls, ["goTo round-payments"], "the console's goTo did the work");
    window.removeEventListener(ui.openModuleEvent, answer);
    calls.length = 0;
    ui.openModule("round-payments");
    assert.deepEqual(calls, ["push /round-payments", "scroll"], "with nobody answering, the address still changes");
  } finally {
    globalThis.window = saved.window;
    globalThis.PopStateEvent = saved.PopStateEvent;
  }
});

// ---- Rules stated as patterns ----------------------------------------------------

test("the post-round report follows the reader's direction and can be printed", () => {
  const src = source("app/round-report.tsx");
  assert.doesNotMatch(src, /className="report-view"[^>]*dir=/, "the page around the report is no longer forced left to right");
  assert.match(src, /window\.print\(\)/);
  assert.match(src, /href="\/round-payments"/);
  const css = source("app/globals.css");
  assert.match(css, /@media print\{\r?\nbody\.print-report \.app-sidebar/);
});

test("the Overview has eight figures in two labelled rows, the rest of the filters fold away", () => {
  const src = source("app/dashboard.tsx");
  const overview = src.slice(src.indexOf('<TabsContent value="overview">'), src.indexOf("</TabsContent>", src.indexOf('<TabsContent value="overview">')));
  assert.equal((overview.match(/<Kpi /g) || []).length, 8);
  assert.equal((overview.match(/className="dash-kpi-title"/g) || []).length, 2);
  assert.match(src, /aria-expanded=\{moreFilters\}\s*aria-controls=\{moreFilters \? "dash-more-filters" : undefined\}/, "it names the folded filters only while they are there");
  assert.match(src, /className="dash-more" id="dash-more-filters"/);
  assert.match(src, /t\("Person \(activity tables only\)"\)/);
  assert.doesNotMatch(src, /const actionNames/, "one list of action names, in lib/domain/action-names.ts");
});

test("Administration names the person on Edit access, searches staff and states the 200-row cap", () => {
  const src = source("app/operations.tsx");
  assert.match(src, /aria-label=\{t\("Edit access for \{v0\}", \{ v0: r\.name \}\)\}/);
  assert.match(src, /<LocalSearch\s+rows=\{staff\}/);
  assert.match(src, /The list stops at 200/);
  assert.match(src, /t\(actionName\(r\.action\)\)/);
  // The cap stated is the server's: the audit list is the latest 200 rows.
  assert.match(source("lib/server.ts"), /FROM audit_events WHERE \$\{sameSide\(u, "actor"\)\} ORDER BY created_at DESC LIMIT 200/);
});

/** Every action an audit row is written with: route switch codes and the literal phrases. */
function auditActions() {
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(join(root, dir))) {
      const path = join(dir, name);
      if (statSync(join(root, path)).isDirectory()) walk(path);
      else if (/\.tsx?$/.test(name)) files.push(path);
    }
  };
  walk("app");
  walk("lib");
  const codes = new Set();
  const phrases = new Set();
  for (const file of ["app/api/operations/route.ts", "app/api/program/route.ts"]) {
    for (const m of source(file).matchAll(/case\s+"([a-z0-9_]+)"\s*:/g)) codes.add(m[1]);
  }
  for (const file of files) {
    const src = source(file);
    for (const m of src.matchAll(/\bauditStmt\(\s*[\w.]+\s*,\s*([^,]+),/g)) {
      for (const s of m[1].matchAll(/"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'/g)) phrases.add(s[1] ?? s[2]);
    }
  }
  // `Portal gig ${status.toLowerCase()} by quality`, for the two verdicts that close a review.
  phrases.add("Portal gig approved by quality");
  phrases.add("Portal gig rejected by quality");
  return { codes, phrases };
}

test("every audit action code has a readable name, and every name an Arabic entry", () => {
  const { codes, phrases } = auditActions();
  assert.ok(codes.size > 60, "the route switches were found");
  assert.ok(phrases.size > 40, "the literal audit phrases were found");
  assert.deepEqual([...codes].filter((c) => !actionNames[c]), [], "codes with no name");
  for (const p of phrases) {
    const shown = actionName(p);
    assert.ok(!/^[a-z0-9_]+$/.test(shown), `"${p}" would be shown as a raw code`);
    assert.ok(ar[shown], `no Arabic for the audit action "${shown}"`);
  }
  for (const name of Object.values(actionNames)) assert.ok(ar[name], `no Arabic for "${name}"`);
  assert.equal(actionName("session_confirm_new_kind"), "Session confirm new kind", "an unnamed code still reads as words");
  assert.equal(actionName(""), "—");
});

test("every string of the new file and of its labels has an Arabic entry", () => {
  const src = source("app/followup-ui.tsx");
  const literals = [...src.matchAll(/\bt\(\s*"((?:[^"\\]|\\.)*)"/g)].map((m) => JSON.parse('"' + m[1] + '"'));
  const labels = [...src.matchAll(/label: "([^"]+)"/g), ...src.matchAll(/^\s+\w+: "([A-Z][^"]+)",$/gm)].map((m) => m[1]);
  const keys = [...new Set([...literals, ...labels, ...lists.caseSeverities])];
  assert.ok(keys.length > 15);
  assert.deepEqual(keys.filter((k) => !ar[k]), []);
});

test("the slice's styles and new files use logical directions only", () => {
  const css = source("app/globals.css");
  const start = css.indexOf('/* Follow-up and Administration (25 December 2026, UI wave, slice "ui-followup").');
  assert.ok(start > -1, "the block is there");
  // The block ends at the first blank line after its heading.
  const end = css.slice(start).search(/\r?\n\r?\n/);
  const slice = css.slice(start, end === -1 ? undefined : start + end);
  assert.ok(slice.includes("@media print"), "the whole block was read");
  assert.doesNotMatch(slice, /\b(margin|padding|border)-(left|right)\b|text-align:\s*(left|right)|\b(left|right):/);
  for (const file of ["app/followup-ui.tsx", "lib/domain/followup-lists.ts"]) {
    assert.doesNotMatch(source(file), /\b(text-left|text-right|ml-\d|mr-\d|pl-\d|pr-\d)\b/, file);
  }
});

// ---- Contrast -------------------------------------------------------------------------

const rgb = (hex) => [0, 2, 4].map((i) => parseInt(hex.replace("#", "").slice(i, i + 2), 16));
const lin = (v) => {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const luminance = (hex) => {
  const [r, g, b] = rgb(hex).map(lin);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** WCAG 2.x contrast ratio of two #rrggbb colours. */
function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
const hue = (hex) => {
  const [r, g, b] = rgb(hex).map((v) => v / 255);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  if (!d) return 0;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
};
const hueGap = (a, b) => {
  const d = Math.abs(hue(a) - hue(b));
  return Math.min(d, 360 - d);
};
/** selector -> its declarations in the slice's CSS block, the last one winning. */
function sliceRules() {
  const css = source("app/globals.css");
  const start = css.indexOf('/* Follow-up and Administration (25 December 2026, UI wave, slice "ui-followup").');
  const end = css.slice(start).search(/\r?\n\r?\n/);
  const block = css.slice(start, start + end).replace(/\/\*[\s\S]*?\*\//g, "").replace(/@media[^{]*\{([\s\S]*?\})\s*\}/g, "$1");
  const out = new Map();
  for (const [, selectors, body] of block.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const decls = Object.fromEntries(
      body
        .split(";")
        .map((d) => d.split(":"))
        .filter((d) => d.length >= 2)
        .map(([k, ...v]) => [k.trim(), v.join(":").trim()]),
    );
    for (const sel of selectors.split(",")) {
      const key = sel.trim().replace(/\s+/g, " ");
      out.set(key, { ...(out.get(key) || {}), ...decls });
    }
  }
  return out;
}

test("the contrast function gives the WCAG figures", () => {
  assert.equal(contrast("#000000", "#ffffff").toFixed(2), "21.00");
  assert.equal(contrast("#8a98ae", "#ffffff").toFixed(2), "2.92");
});

test("the colours the review measured below AA now pass, each keeping its hue", () => {
  const rules = sliceRules();
  // [selector, the colour it had]; all sit on white panels.
  for (const [selector, before] of [
    [".followup-state p", "#8a98ae"],
    [".local-search-count", "#8a98ae"],
    [".cases-counts .is-bad strong", "#b2635d"],
    [".pay-headline-label", "#6f7e98"],
  ]) {
    const now = rules.get(selector)?.color;
    assert.ok(now, selector + " sets a colour");
    assert.ok(contrast(before, "#ffffff") < 4.5, selector + " was below AA");
    assert.ok(contrast(now, "#ffffff") >= 4.5, selector + ": " + now + " is " + contrast(now, "#ffffff").toFixed(2));
    assert.ok(hueGap(before, now) <= 8, selector + " keeps its hue");
  }
});

test("every text colour of the slice passes 4.5:1 on white, its one icon 3:1", () => {
  let seen = 0;
  for (const [selector, decls] of sliceRules()) {
    if (!/^#[0-9a-f]{6}$/i.test(decls.color || "")) continue;
    seen++;
    const needed = selector === ".weekly-toggle-icon" ? 3 : 4.5;
    assert.ok(contrast(decls.color, "#ffffff") >= needed, selector + ": " + decls.color + " is " + contrast(decls.color, "#ffffff").toFixed(2));
  }
  assert.ok(seen >= 15, "the block's colours were read (" + seen + ")");
});
