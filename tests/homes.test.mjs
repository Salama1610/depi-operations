import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

// The role homes of the private version (31 December 2026, slice "homes"):
// the pure rules of lib/domain/homes.ts and the homes drawn for several roles,
// in English and Arabic, with data and with none. The clock is pinned and
// every date is given. Every name, id and address here is made up.

const NOW = Date.parse("2026-12-31T10:00:00Z"); // Thursday, 12:00 in Cairo
const realNow = Date.now;
Date.now = () => NOW;

const root = fileURLToPath(new URL("..", import.meta.url));
const vite = await createServer({
  appType: "custom",
  configFile: false,
  root,
  resolve: { alias: { "@": root } },
  server: { middlewareMode: true },
});
after(async () => {
  Date.now = realNow;
  await vite.close();
});

const homes = await vite.ssrLoadModule("/lib/domain/homes.ts");
const { LocaleProvider, useT, useLocale } = await vite.ssrLoadModule("/lib/i18n/context.tsx");
const ui = await vite.ssrLoadModule("/app/homes/index.tsx");
const common = await vite.ssrLoadModule("/app/homes/common.tsx");
const { buildBoard } = await vite.ssrLoadModule("/app/homes/board.tsx");
const { buildProjectOps } = await vite.ssrLoadModule("/app/homes/project-ops.tsx");
const { buildCoach } = await vite.ssrLoadModule("/app/homes/coach.tsx");
const { buildQualityMember } = await vite.ssrLoadModule("/app/homes/quality-member.tsx");
const { buildCoachOps } = await vite.ssrLoadModule("/app/homes/coach-ops.tsx");

const source = (path) => readFileSync(join(root, path), "utf8");
const render = (element, locale = "en") => renderToStaticMarkup(React.createElement(LocaleProvider, { locale }, element));
const INBOX = '<div id="inbox-stand-in">INBOX</div>';
const withoutInbox = (html) => html.replace(INBOX, "");

// ---- Made-up workspace -------------------------------------------------------------

const people = {
  "u-coord": "Mona Example",
  "u-coach": "Hany Sample",
  "u-coord2": "Rana Test",
  "u-sup": "Tarek Placeholder",
};
const portal = (graduated, approved, extra = {}) => ({
  graduated,
  by_track: false,
  gigs: approved,
  approved,
  rejected: 0,
  coach: 0,
  auditor: 0,
  qc_approved: 0,
  qc_rejected: 0,
  waiting_qc_approved: 0,
  waiting_qc_rejected: 0,
  ...extra,
});
const workspace = (user) => ({
  user,
  serverTime: "2026-12-31T09:00:00Z",
  groups: [
    { id: "G-101", coordinator: "u-coord", supervisor: "u-sup", coach: "u-coach", track: "Web", session_link: "https://meet.example.com/g101" },
    { id: "G-102", coordinator: "u-coord2", supervisor: "u-sup", coach: "u-coach", track: "Design", session_link: "" },
  ],
  students: [
    { id: "S-1", name: "Nour Example", group_id: "G-101", lifecycle: "Active", contact_due: true, last_contact: "", risk: { status: "Critical" }, portal: portal(true, 3) },
    { id: "S-2", name: "Karim Sample", group_id: "G-101", lifecycle: "Active", contact_due: false, risk: { status: "At Risk" }, portal: portal(false, 2, { coach: 2, waiting_qc_approved: 1 }) },
    { id: "S-3", name: "Laila Test", group_id: "G-102", lifecycle: "Active", contact_due: true, last_contact: "2026-12-20T10:00:00Z", risk: { status: "On Track" }, portal: portal(false, 1) },
    { id: "S-4", name: "Omar Placeholder", group_id: "G-102", lifecycle: "Withdrawn", risk: { status: "Critical" }, portal: portal(false, 0) },
  ],
  sessions: [
    // Held yesterday in G-101, the coordinator's steps not ticked.
    { id: "SE-1", group_id: "G-101", week: 7, title: "Week 7", starts_at: "2026-12-30T08:00:00Z", status: "Scheduled", coach_id: "u-coach", coach_confirmed_at: "2026-12-29T08:00:00Z" },
    // Today in G-101, later in the day, not confirmed yet.
    { id: "SE-2", group_id: "G-101", week: 7, title: "Week 7b", starts_at: "2026-12-31T15:00:00Z", status: "Scheduled", coach_id: "u-coach", coach_confirmed_at: null },
    // Tomorrow in G-102 with the placeholder "unassigned" coach.
    { id: "SE-3", group_id: "G-102", week: 8, title: "Week 8", starts_at: "2027-01-01T10:00:00Z", status: "Scheduled", coach_id: "system-unassigned-coach" },
    // Cancelled: never counted.
    { id: "SE-4", group_id: "G-101", week: 8, title: "Cancelled one", starts_at: "2027-01-01T12:00:00Z", status: "Cancelled", coach_id: "" },
  ],
  tasks: [
    { id: "T-1", title: "Call the parents", owner: "u-coord", status: "Open", due: "2026-12-29T10:00:00Z", category: "Follow-up" },
    { id: "T-2", title: "Old follow-up", owner: "u-coord2", status: "Open", due: "2026-12-01T10:00:00Z", category: "Follow-up" },
    { id: "T-3", title: "Done", owner: "u-coord", status: "Done", due: "2026-12-01T10:00:00Z", category: "Follow-up" },
  ],
  cases: [{ id: "C-1", title: "Late register", status: "Open", severity: "S2 High", due: "2026-12-10T10:00:00Z" }],
  accounts: [
    { id: "A-1", credits: 40 },
    { id: "A-2", credits: 0 },
  ],
  accountOrders: [],
  serviceSubmissionStatus: [
    { student_id: "S-1", links_pending: 2, links_need_correction: 1 },
    { student_id: "S-4", links_pending: 5, links_need_correction: 0 },
  ],
  groupCoaches: [],
});

const allTabs = [
  "home", "students", "sessions", "work", "weekly", "portal", "portal-qc", "quality", "reports", "accounts", "service-operations",
  "attendance-check", "coaches", "coach-gigs", "team-activity", "round-report", "round-payments", "dashboard", "cases",
];

const context = (user, overrides = {}) => {
  const calls = [];
  const ctx = {
    data: workspace(user),
    tabs: allTabs,
    owner: (id) => people[id] || "",
    goTo: (m) => calls.push(["goTo", m]),
    search: (s) => calls.push(["search", s]),
    openStudent: (id) => calls.push(["student", id]),
    open: (a, r) => calls.push(["open", a, r]),
    quick: (a, r) => calls.push(["quick", a, r]),
    busy: false,
    may: () => true,
    checklistOf: () => ({ instructor_confirmed: { done: false }, instructor_entered: { done: false }, attendance_taken: { done: false } }),
    takesAttendance: (s) => Date.parse(s.starts_at) <= NOW && s.group_id === "G-101",
    canAttend: (s) => Date.parse(s.starts_at) > NOW && Date.parse(s.starts_at) - NOW <= 48 * 3600000,
    canReassign: true,
    joinKind: () => "coach",
    showJoinLogin: () => {},
    openAttendance: () => {},
    inbox: React.createElement("div", { id: "inbox-stand-in" }, "INBOX"),
    demo: false,
    now: NOW,
    ...overrides,
  };
  return { ctx, calls };
};

const userWith = (roles, id = "u-coord", name = "Mona Example") => ({ id, name, email: id + "@example.com", roles });
const home = (ctx, locale = "en") => render(React.createElement(ui.RoleHome, { ctx, onClassic: () => {} }), locale);

// One hat's tiles and cards, with reads given (in a server render the home's own reads never finish).
function Parts({ build, ctx, reads }) {
  const t = useT();
  const locale = useLocale();
  const parts = build(ctx, t, locale, reads);
  return React.createElement(
    "div",
    null,
    ...Object.entries(parts.tiles).map(([k, v]) => React.createElement("div", { key: "t" + k, "data-tile": k }, v)),
    ...Object.entries(parts.cards).map(([k, v]) => React.createElement("div", { key: "c" + k, "data-card": k }, v)),
  );
}
const parts = (build, ctx, reads, locale = "en") => render(React.createElement(Parts, { build, ctx, reads }), locale);

// ---- Hats and the merged home ------------------------------------------------------

test("the hat order is fixed and hats come from the roles held, not from can()", () => {
  assert.deepEqual(
    [...homes.HAT_ORDER],
    ["admin", "projectOps", "supervisor", "coachOps", "qualityLead", "board", "coordinator", "qualityMember", "coach"],
  );
  assert.deepEqual(homes.hatsOf(userWith(["Coach", "Operations Coordinator"])), ["coordinator", "coach"]);
  assert.deepEqual(homes.hatsOf(userWith(["Higher Board", "Operations Systems / Admin"])), ["admin", "board"]);
  // An administrator passes every can() gate, but wears only the admin hat.
  assert.deepEqual(homes.hatsOf(userWith(["Operations Systems / Admin"])), ["admin"]);
  assert.deepEqual(homes.hatsOf(userWith('["Team Supervisor","Project Operations"]')), ["projectOps", "supervisor"]);
  assert.deepEqual(homes.hatsOf(userWith([])), []);
  assert.deepEqual(homes.hatsOf(userWith("not json")), []);
});

test("a person with two hats gets one merged home in hat order, each card once, and Show only narrows it", () => {
  const plan = homes.homePlan(["supervisor", "projectOps"]);
  assert.deepEqual(plan.hats, ["projectOps", "supervisor"]);
  assert.equal(plan.title, "Reconcile and release");
  assert.deepEqual(plan.strip, homes.HAT_HOME.projectOps.strip);
  assert.deepEqual(plan.cards, [...homes.HAT_HOME.projectOps.cards, ...homes.HAT_HOME.supervisor.cards]);

  // Quality Lead and Quality Member share cards: drawn once, in the lead's place.
  const quality = homes.homePlan(["qualityMember", "qualityLead"]);
  assert.deepEqual(quality.cards, ["start-reviewing", "member-queues", "review-lanes"]);

  const only = homes.homePlan(["supervisor", "projectOps"], { only: "supervisor" });
  assert.deepEqual(only.shown, ["supervisor"]);
  assert.deepEqual(only.hats, ["projectOps", "supervisor"], "the chips still list every hat");
  assert.equal(only.title, "Team load and stuck items");
  // A hat not worn is ignored.
  assert.deepEqual(homes.homePlan(["coach"], { only: "admin" }).shown, ["coach"]);
  // The seam for ordering cards later is called, and its order is kept.
  assert.deepEqual(homes.homePlan(["coach"], { orderCards: (c) => [...c].reverse() }).cards, ["carry-out", "coach-sessions"]);
  assert.deepEqual(homes.homePlan([]), { hats: [], shown: [], title: null, strip: [], cards: [] });
});

test("every hat's home has a strip of 3 or 4 tiles and at least two cards, and only the board is read-only", () => {
  for (const hat of homes.HAT_ORDER) {
    const h = homes.HAT_HOME[hat];
    assert.ok(h.strip.length >= 3 && h.strip.length <= 4, hat);
    assert.ok(h.cards.length >= 2, hat);
  }
  assert.deepEqual([...homes.READ_ONLY_HATS], ["board"]);
  assert.equal(homes.planIsReadOnly(homes.homePlan(["board"])), true);
  assert.equal(homes.planIsReadOnly(homes.homePlan(["board", "coordinator"])), false);
  for (const card of homes.HAT_HOME.board.cards) assert.equal(homes.ACTION_CARDS.has(card), false, card);
});

// ---- Figures -----------------------------------------------------------------------

test("the graduation target is not set: the figure, and no Met or Missed", () => {
  assert.equal(homes.GRADUATION_TARGET, null);
  assert.deepEqual(homes.graduationFigure(3, 10), { graduated: 3, total: 10, pct: 30, target: null, met: null, short: null });
  assert.deepEqual(homes.graduationFigure(0, 0), { graduated: 0, total: 0, pct: null, target: null, met: null, short: null });
  // With a target given, Met or Missed and how many short.
  assert.deepEqual(homes.graduationFigure(3, 10, 85), { graduated: 3, total: 10, pct: 30, target: 85, met: false, short: 6 });
  assert.equal(homes.graduationFigure(9, 10, 85).met, true);
  assert.equal(homes.graduationFigure(1, 3).pct, 33.3);

  const none = render(React.createElement(common.TargetLine, { t: (s) => s, fig: homes.graduationFigure(3, 10) }));
  assert.match(none, /Target not set/);
  assert.doesNotMatch(none, />Met<|>Missed</);
  const set = render(React.createElement(common.TargetLine, { t: (s, v) => s.replace("{v0}", v?.v0 ?? ""), fig: homes.graduationFigure(3, 10, 25) }));
  assert.match(set, /Target 25%/);
  assert.match(set, />Met</);
});

test("Start reviewing goes to the lane with the oldest item, else the fuller one", () => {
  assert.equal(homes.startLane({ links: 5, gigs: 9, gigsLane: false }), "quality", "no portal lane: service links");
  assert.equal(homes.startLane({ links: 3, gigs: 0, gigsLane: true }), "quality");
  assert.equal(homes.startLane({ links: 0, gigs: 2, gigsLane: true }), "portal-qc");
  assert.equal(
    homes.startLane({ links: 9, gigs: 1, oldestLinkAt: "2026-12-30T10:00:00Z", oldestGigAt: "2026-12-20T10:00:00Z", gigsLane: true }),
    "portal-qc",
    "the gig waited longer",
  );
  assert.equal(homes.startLane({ links: 2, gigs: 5, oldestLinkAt: "2026-12-30T10:00:00Z", gigsLane: true }), "portal-qc", "age unknown: the fuller lane");
  assert.equal(homes.startLane({ links: 4, gigs: 4, gigsLane: true }), "quality", "a tie: service links");
  assert.equal(homes.startLane({ links: 0, gigs: 0, gigsLane: true }), "quality");
});

test("Do next holds at most three, one of each kind, worst first", () => {
  const items = homes.doNext(
    {
      contactDue: [
        { id: "S-9", last_contact: "2026-12-20T10:00:00Z" },
        { id: "S-8", last_contact: "" },
      ],
      toConfirm: [{ id: "SE-9", starts_at: "2027-01-01T20:00:00Z" }],
      toCheck: [
        { id: "SE-7", starts_at: "2026-12-30T08:00:00Z" },
        { id: "SE-6", starts_at: "2026-12-29T08:00:00Z" },
      ],
      overdueTasks: [{ id: "T-9", due: "2026-12-30T10:00:00Z" }],
    },
    NOW,
  );
  assert.deepEqual(
    items.map((i) => [i.kind, i.id, i.level]),
    [
      ["task", "T-9", "act"],
      ["confirm", "SE-9", "watch"],
      ["check", "SE-6", "watch"],
    ],
  );
  // A session within a day is to act on, and moves before the task by kind order only when levels tie.
  const soon = homes.doNext({ toConfirm: [{ id: "SE-1", starts_at: "2026-12-31T15:00:00Z" }], contactDue: [{ id: "S-8", last_contact: "" }] }, NOW);
  assert.deepEqual(soon.map((i) => [i.kind, i.level]), [["confirm", "act"], ["contact", "watch"]]);
  assert.equal(soon[1].id, "S-8", "never contacted is the oldest");
  assert.deepEqual(homes.doNext({}, NOW), []);
});

test("the weekly round puts the worst group first; a bar with nothing to count does not count against it", () => {
  const rows = homes.groupRound([
    { id: "G-B", students: 10, contacted: 10, held: 0, checked: 0, saved: 0 },
    { id: "G-A", students: 10, contacted: 5, held: 2, checked: 2, saved: 2 },
    { id: "G-C", students: 10, contacted: 7, held: 2, checked: 2, saved: 2 },
    { id: "G-D", students: 0, contacted: 0, held: 0, checked: 0, saved: 0 },
  ]);
  assert.deepEqual(rows.map((r) => [r.id, r.level]), [["G-A", "act"], ["G-C", "watch"], ["G-B", "ok"], ["G-D", "none"]]);
  assert.equal(rows[2].checkedPct, null);
});

test("stuck items are grouped by cause past 14 days, red past 30", () => {
  const groups = homes.stuckByCause(
    {
      tasks: [
        { status: "Open", category: "Follow-up", due: "2026-12-10T10:00:00Z" },
        { status: "Open", category: "Follow-up", due: "2026-11-20T10:00:00Z" },
        { status: "Open", category: "Follow-up", due: "2026-12-28T10:00:00Z" },
        { status: "Done", category: "Follow-up", due: "2026-11-01T10:00:00Z" },
      ],
      cases: [
        { status: "Open", due: "2026-12-01T10:00:00Z" },
        { status: "Closed", due: "2026-11-01T10:00:00Z" },
      ],
      orders: [{ status: "Buy", updated_at: "2026-12-05T10:00:00Z" }, { status: "Cancelled", updated_at: "2026-11-01T10:00:00Z" }],
    },
    NOW,
  );
  assert.deepEqual(
    groups.map((g) => [g.cause, g.module, g.count, g.level]),
    [
      ["Follow-up", "work", 2, "act"],
      ["Open cases", "cases", 1, "watch"],
      ["Orders on client accounts", "service-operations", 1, "watch"],
    ],
  );
  assert.equal(groups[0].oldestDays, 41);
});

test("sessions that need a decision: no coach, a coach who cannot come, or no confirmation inside 48 hours", () => {
  const coachOf = (s) => s.coach_id;
  const rows = homes.sessionsNeedingDecision(
    [
      { id: "A", starts_at: "2027-01-01T10:00:00Z", coach_id: "system-unassigned-x" },
      { id: "B", starts_at: "2027-01-03T10:00:00Z", coach_id: "u-1", coach_unavailable: true },
      { id: "C", starts_at: "2026-12-31T20:00:00Z", coach_id: "u-1" },
      { id: "D", starts_at: "2027-01-01T20:00:00Z", coach_id: "u-1" },
      { id: "E", starts_at: "2027-01-05T10:00:00Z", coach_id: "u-1" }, // not confirmed, but confirming is not open yet
      { id: "F", starts_at: "2027-01-01T10:00:00Z", coach_id: "u-1", coach_confirmed_at: "2026-12-30T10:00:00Z" },
      { id: "G", starts_at: "2027-01-01T10:00:00Z", coach_id: "", status: "Cancelled" },
      { id: "H", starts_at: "2027-01-20T10:00:00Z", coach_id: "" }, // beyond seven days
      { id: "I", starts_at: "2026-12-30T10:00:00Z", coach_id: "" }, // already started
    ],
    coachOf,
    NOW,
  );
  assert.deepEqual(rows.map((r) => [r.session.id, r.reason, r.level]), [
    ["C", "not-confirmed", "act"],
    ["A", "no-coach", "act"],
    ["D", "not-confirmed", "watch"],
    ["B", "unavailable", "act"],
  ]);
});

test("sheet freshness and review age use the decided limits; no time, no level", () => {
  assert.deepEqual(homes.sheetFreshness(null, NOW), { hours: null, level: "none" });
  assert.equal(homes.sheetFreshness("2026-12-31T08:00:00Z", NOW).level, "ok");
  assert.equal(homes.sheetFreshness("2026-12-31T02:00:00Z", NOW).level, "watch");
  assert.equal(homes.sheetFreshness("2026-12-29T02:00:00Z", NOW).level, "act");
  assert.equal(homes.reviewAge("2026-12-30T08:00:00Z", NOW).level, "watch");
  assert.equal(homes.portalFreshness({ students_at: "2026-12-31T08:00:00Z", gigs_at: "2026-12-29T02:00:00Z" }, NOW).level, "act");
  assert.equal(homes.portalFreshness({ students_at: null, gigs_at: null }, NOW), null);
  assert.deepEqual(homes.riskByLevel([{ risk: { status: "Critical" } }, { risk: { status: "At Risk" } }, { risk: null }]), { act: 1, watch: 1, atRisk: 2, total: 3 });
  assert.deepEqual(homes.gigLadder([{ portal: { graduated: true, approved: 1 } }, { portal: { approved: 2 } }, { portal: null }]), { three: 1, two: 1, one: 0, none: 1, total: 3 });
  assert.equal(homes.firstName("  Mona  Example "), "Mona");
  assert.equal(homes.firstName("someone@example.com"), "", "never greet by an email address");
});

// ---- Homes drawn -------------------------------------------------------------------

test("the coordinator's home: greeting, strip, Do next, the weekly round, today's sessions and the inbox", () => {
  const { ctx } = context(userWith(["Operations Coordinator"]));
  const html = home(ctx);
  assert.match(html, /Hello, Mona/);
  assert.match(html, /The weekly round/);
  assert.match(html, /Classic home/);
  assert.equal((html.match(/hm-strip-cell/g) || []).length, 4);
  assert.match(html, /data-card="do-next"/);
  assert.match(html, /Open in My work/, "the overdue task");
  assert.match(html, /Confirm attending/, "today's session within a day");
  assert.match(html, /Open in Sessions/, "yesterday's session to check");
  assert.match(html, /data-card="weekly-round"/);
  assert.match(html, /G-101/);
  assert.doesNotMatch(html, /G-102/, "only the coordinator's own group");
  assert.match(html, /data-card="today-sessions"/);
  assert.ok(html.indexOf("data-card=\"do-next\"") < html.indexOf("inbox-stand-in"), "the inbox comes last");
  assert.doesNotMatch(html, /Show only/, "one hat, no chips");
});

test("the board's briefing has no button anywhere and says the target is not set", () => {
  const { ctx } = context(userWith(["Higher Board"], "u-board", "Salma Example"));
  const html = withoutInbox(home(ctx));
  assert.doesNotMatch(html, /<button/);
  assert.match(html, /Board briefing/);
  assert.match(html, /Read-only/);
  assert.match(html, /Target not set/);
  assert.doesNotMatch(html, />Met<|>Missed</);
  assert.match(html, /\$40/, "credit from the accounts in view");
  // 1 of 3 active students graduated (the withdrawn one is left out).
  assert.match(html, /1 of 3 active students graduated/);
  // With the sheets read in, still no button.
  const drawn = parts(buildBoard, ctx, { portal: { releaseWaiting: 2, studentsAt: "2026-12-31T08:00:00Z", gigsAt: "2026-12-29T08:00:00Z", canUpload: true } });
  assert.doesNotMatch(drawn, /<button/);
  assert.doesNotMatch(drawn, /Upload/);
  assert.match(drawn, /Stale/);
});

test("a merged home (Admin and Higher Board) shows both hats' cards in order with Show only chips", () => {
  const { ctx } = context(userWith(["Higher Board", "Operations Systems / Admin"], "u-adm", "Ali Example"));
  const html = home(ctx);
  assert.match(html, /Programme health/);
  assert.match(html, /Show only:/);
  assert.match(html, /aria-pressed="true"[^>]*>Every role/);
  assert.ok(html.indexOf("Operations Systems / Admin") < html.indexOf("Higher Board"));
  assert.ok(html.indexOf('data-card="management-readings"') < html.indexOf('data-card="graduation-goal"'));
  assert.doesNotMatch(html, /Read-only/, "not every hat shown is read-only");
});

test("the coach's phone home: Join, the login reveal, Confirm and Attendance; the carry-out list from the Gigs read", () => {
  const { ctx } = context(userWith(["Coach"], "u-coach", "Hany Sample"));
  const html = home(ctx);
  assert.match(html, /Your sessions today/);
  assert.match(html, /href="https:\/\/meet\.example\.com\/g101"/);
  assert.match(html, /Coach login/);
  assert.match(html, /hm-tap/);
  const drawn = parts(buildCoach, ctx, {
    coachGigs: [
      { id: "GG-1", title: "Logo design", waiting: true, qc_status: "Approved", student: { name: "Nour Example", group_id: "G-101" } },
      { id: "GG-2", title: "Landing page", waiting: true, qc_status: "Pending", student: { name: "Karim Sample", group_id: "G-101" } },
    ],
  });
  assert.match(drawn, /Logo design/);
  assert.doesNotMatch(drawn, /Landing page/, "not decided by our team yet");
  assert.match(drawn, /Our verdict: approve/);
  // Today's own session, with the register taken after it starts.
  const at = Date.parse("2026-12-31T15:30:00Z");
  const later = context(userWith(["Coach"], "u-coach", "Hany Sample"), {
    now: at,
    takesAttendance: (s) => Date.parse(s.starts_at) <= at && s.group_id === "G-101",
    canAttend: () => false,
  }).ctx;
  const live = parts(buildCoach, later, { coachGigs: [] });
  assert.match(live, /<button type="button" class="primary hm-tap hm-wide-tap">.*?Attendance<\/button>/s);
  assert.match(live, /Live now/);
});

test("the quality member's home counts waiting links of active students and sends Start reviewing to a lane", () => {
  const { ctx } = context(userWith(["Quality Member"], "u-q", "Dina Example"));
  const html = home(ctx);
  assert.match(html, /Review line/);
  assert.match(html, /Start reviewing/);
  const drawn = parts(buildQualityMember, ctx, { linkAges: { oldestPending: "2026-12-29T10:00:00Z" } });
  // 2 links of S-1 (S-4 is withdrawn); 2 coach gigs of S-2 less 1 already decided.
  assert.match(drawn, /data-tile="links-waiting".*?>2</s);
  assert.match(drawn, /2 hours ago|48 hours ago|Late/);
});

test("project operations: reconcile counts go to the existing flows, and missing data is said, not invented", () => {
  const { ctx } = context(userWith(["Project Operations"], "u-po", "Yara Example"));
  const drawn = parts(buildProjectOps, ctx, { portal: { releaseWaiting: 3, studentsAt: "2026-12-31T08:00:00Z", gigsAt: "2026-12-31T08:00:00Z", canUpload: true } });
  assert.match(drawn, /Graduates still holding account places/);
  assert.match(drawn, /Review and release/);
  assert.match(drawn, /Not here yet: differences with the ministry list and revocation requests/);
  assert.match(drawn, /Exports and reports/);
  assert.match(drawn, /Upload/);
});

test("coach operations: the session with no coach gets Reassign", () => {
  const { ctx } = context(userWith(["Coach Operations"], "u-co", "Samir Example"));
  const drawn = parts(buildCoachOps, ctx, { looks: { count: 0, listed: [] }, portal: null });
  assert.match(drawn, /No coach yet/);
  assert.match(drawn, /Reassign/);
  const withoutRight = parts(buildCoachOps, context(userWith(["Coach Operations"]), { canReassign: false }).ctx, { looks: null, portal: null });
  assert.doesNotMatch(withoutRight, />Reassign</);
});

test("every home renders with no data at all, in English and Arabic, with real empty states", () => {
  const roles = [
    "Operations Systems / Admin",
    "Project Operations",
    "Team Supervisor",
    "Coach Operations",
    "Quality Lead",
    "Higher Board",
    "Operations Coordinator",
    "Quality Member",
    "Coach",
  ];
  for (const role of roles) {
    for (const locale of ["en", "ar"]) {
      const ctx = { ...context(userWith([role], "u-x", "")).ctx, data: { user: userWith([role], "u-x", "") }, tabs: ["home"] };
      const html = home(ctx, locale);
      assert.match(html, /hm-home/, role);
      assert.match(html, /inbox-stand-in/, role);
      if (locale === "en") assert.match(html, />Hello</, role);
      else assert.match(html, /مرحبًا/, role);
    }
  }
  const { ctx } = context(userWith(["Operations Coordinator"]));
  const empty = home({ ...ctx, data: { user: ctx.data.user } });
  assert.match(empty, /No groups are assigned to you yet\./);
  assert.match(empty, /Nothing to do next/);
  const nobody = home({ ...ctx, data: { user: userWith([]) } });
  assert.match(nobody, /No home is set up for your role yet/);
});

test("the Arabic home is translated: no English title or greeting is left", () => {
  const { ctx } = context(userWith(["Operations Coordinator"]));
  const html = home(ctx, "ar");
  assert.match(html, /مرحبًا، Mona/);
  assert.match(html, /الجولة الأسبوعية/);
  assert.match(html, /الرئيسية الكلاسيكية/);
  for (const english of ["The weekly round", "Do next", "Hello", "Classic home", "This week's round", "Today's sessions"]) assert.doesNotMatch(html, new RegExp(english), english);
  const board = withoutInbox(home(context(userWith(["Higher Board"])).ctx, "ar"));
  assert.match(board, /لم يُحدَّد الهدف/);
  assert.doesNotMatch(board, /<button/);
});

test("the classic home stays reachable: ?home=classic, a Classic home link and the console's one call", () => {
  assert.equal(ui.wantsClassic("?home=classic"), true);
  assert.equal(ui.wantsClassic("?home=new"), false);
  assert.equal(ui.wantsClassic(""), false);
  const { ctx } = context(userWith(["Coach"], "u-coach"));
  const html = render(React.createElement(ui.HomeSwitch, { ctx, classic: React.createElement("p", null, "CLASSIC") }));
  assert.match(html, /Classic home/, "the new home is the default");
  assert.doesNotMatch(html, /CLASSIC/);
  const ops = source("app/operations.tsx");
  assert.match(ops, /if \(module === "home"\) content = <HomeSwitch ctx=\{homeContext\(\)\} classic=\{content\} \/>;/);
  assert.equal((ops.match(/<HomeSwitch/g) || []).length, 1);
  assert.match(source("app/layout.tsx"), /import "\.\/homes\.css";/);
});

test("the homes' style sheet uses logical properties only", () => {
  const css = source("app/homes.css");
  assert.doesNotMatch(css, /(margin|padding|border)-(left|right)\b|(^|[\s;{])(left|right)\s*:|text-align:\s*(left|right)/m);
});
