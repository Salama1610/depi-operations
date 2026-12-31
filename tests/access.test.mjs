import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { can, roles } from "../lib/domain/rules.ts";
import { roundReportRoles } from "../lib/domain/round-report.ts";
import { roundPaymentRoles } from "../lib/domain/round-payments.ts";
import { teamActivityRoles } from "../lib/domain/team-activity.ts";
import { portalUploadRoles } from "../lib/domain/portal-sheets.ts";
import { isDemo } from "../lib/demo.ts";
import {
  ROLE,
  allRoles,
  isDemoAccount,
  isOnlyCoach,
  isQualityOnly,
  keepsAccounts,
  portalCohortReaders,
  portalProofRoles,
  recordsAccountOrders,
  reportReaders,
  sectionsFor,
  seesServiceQueue,
  tabIds,
  tabSections,
  tabsFor,
} from "../lib/domain/access.ts";

// Who sees which tab moved out of app/operations.tsx into lib/domain/access on
// 25 December 2026. Nobody's tabs were meant to change. The functions below
// are the browser's and the server's rules exactly as they were written that
// day, kept here as the answer to compare against.

/** The tab ids of `nav` in app/operations.tsx, read from the file itself. */
function navIds() {
  const source = fs.readFileSync(new URL("../app/operations.tsx", import.meta.url), "utf8");
  const start = source.indexOf("const nav = [");
  assert.ok(start > 0, "app/operations.tsx still declares nav");
  const block = source.slice(start, source.indexOf("] as const;", start));
  return [...block.matchAll(/^\s*\["([a-z-]+)",/gm)].map((m) => m[1]);
}

/** app/operations.tsx, 25 December 2026: the consts shownNav read and the nested condition itself. */
function legacyTabs(nav, user, d, groups) {
  const heldRoles = (s) => {
    try { return (Array.isArray(s.roles) ? s.roles : JSON.parse(s.roles || "[]")); } catch { return []; }
  };
  const canSeeServiceQueue = can(user.roles, [
    "Coach Operations",
    "Quality Member",
    "Quality Lead",
    "Operations Coordinator",
    "Team Supervisor",
    "Project Operations",
    "Operations Systems / Admin",
  ]);
  const demoAccount = String(user.id || "").startsWith("DEMO-");
  const qualityOnly =
    heldRoles(user).length > 0 &&
    heldRoles(user).every((role) => role === "Quality Member" || role === "Quality Lead");
  const onlyCoach = heldRoles(user).length > 0 && heldRoles(user).every((role) => role === "Coach");
  const keepsAccounts =
    can(user.roles, ["Higher Board", "Project Operations", "Operations Systems / Admin"]) ||
    (can(user.roles, ["Team Supervisor"]) && user.team === "Service Team");
  const shownNav = nav.filter(([m]) =>
    qualityOnly
      ? m === "home" || m === "quality" || m === "feedback-review" || m === "attendance-check" || (m === "quality-reports" && !demoAccount) || ((m === "portal" || m === "portal-qc") && !demoAccount)
      : m === "feedback-review"
        ? can(user.roles, ["Quality Lead", "Quality Member", "Operations Systems / Admin", "Coach"])
      : m === "quality-reports"
        ? !demoAccount && can(user.roles, ["Quality Lead", "Quality Member", "Coach Operations", "Project Operations", "Operations Systems / Admin"])
      : m === "work"
        ? !onlyCoach
      : m === "attendance-check"
        ? can(user.roles, ["Quality Lead", "Quality Member", "Coach Operations", "Project Operations", "Operations Systems / Admin"])
      : m === "coach-gigs"
        ? can(user.roles, ["Coach"]) && !demoAccount
      : m === "portal-qc"
        ? !demoAccount && can(user.roles, ["Quality Lead", "Quality Member", "Operations Systems / Admin"])
      : m === "coaches"
        ? can(user.roles, ["Coach Operations", "Operations Systems / Admin"])
      : m === "round-payments"
        ? can(user.roles, roundPaymentRoles) && !demoAccount
      : m === "round-report"
        ? can(user.roles, roundReportRoles) && !demoAccount
      // Added 28 December 2026 with the tab itself (the administrators only), after this record was taken.
      : m === "team-activity"
        ? can(user.roles, teamActivityRoles) && !demoAccount
      : m === "dashboard"
        ? can(user.roles, ["Operations Systems / Admin"]) && !demoAccount
      : m === "administration"
        ? can(user.roles, ["Operations Systems / Admin"])
        : m === "gigs" && onlyCoach
          ? false
        : m === "portal"
          ? !demoAccount && can(user.roles, [
              "Team Supervisor",
              "Project Operations",
              "Coach Operations",
              "Quality Lead",
              "Quality Member",
              "Higher Board",
              "Operations Systems / Admin",
              "Operations Coordinator",
            ])
        : m === "opportunities"
          ? can(user.roles, ["Team Supervisor", "Coach", "Project Operations", "Operations Systems / Admin"]) ||
            (can(user.roles, ["Operations Coordinator"]) && user.team === "Target Team")
        : m === "progress"
          ? can(user.roles, ["Coach"]) && !onlyCoach
        : m === "program"
          ? can(user.roles, ["Project Operations", "Coach Operations", "Operations Systems / Admin"])
        : m === "weekly"
          ? can(user.roles, [
              "Operations Coordinator",
              "Team Supervisor",
              "Project Operations",
              "Coach Operations",
              "Operations Systems / Admin",
              "Higher Board",
            ])
        : m === "reports"
          ? can(user.roles, [
              "Team Supervisor",
              "Project Operations",
              "Coach Operations",
              "Operations Systems / Admin",
              "Higher Board",
            ])
        : m === "quality"
          ? canSeeServiceQueue || can(user.roles, ["Higher Board"])
          : m === "service-operations"
            ? can(user.roles, ["Project Operations", "Operations Systems / Admin"]) ||
              keepsAccounts ||
              (can(user.roles, ["Team Supervisor"]) && (d.accounts || []).length > 0) ||
              (can(user.roles, ["Operations Coordinator"]) &&
                (groups.some((g) => g.coordinator === user.id && g.supervisor_team === "Service Team") ||
                  (d.accounts || []).some((a) => a.coordinator_id === user.id || a.coordinator_2_id === user.id)))
          : m === "accounts"
            ? can(user.roles, ["Higher Board", "Project Operations", "Operations Systems / Admin"]) ||
              keepsAccounts ||
              (can(user.roles, ["Team Supervisor"]) && (d.accounts || []).length > 0) ||
              (can(user.roles, ["Operations Coordinator"]) &&
                (groups.some((g) => g.coordinator === user.id && g.supervisor_team === "Service Team") ||
                  (d.accounts || []).some((a) => a.coordinator_id === user.id || a.coordinator_2_id === user.id)))
            : true,
  );
  return { tabs: shownNav.map(([m]) => m), qualityOnly, onlyCoach, canSeeServiceQueue, keepsAccounts };
}

/** lib/server.ts, 25 December 2026. */
function legacyServerKeepsAccounts(u) {
  return (
    can(u.roles, ["Higher Board", "Project Operations", "Operations Systems / Admin"]) ||
    (can(u.roles, ["Team Supervisor"]) && u.team === "Service Team")
  );
}

/** app/api/operations/route.ts (mayOrder), 25 December 2026, without the part that reads the one account. */
function legacyMayOrderByRole(u) {
  return can(u.roles, ["Project Operations", "Operations Systems / Admin", "Operations Coordinator", "Team Supervisor"]) || legacyServerKeepsAccounts(u);
}

/** Every subset of the nine roles: 512 of them, the empty one included. */
const roleSubsets = Array.from({ length: 1 << roles.length }, (_, bits) => roles.filter((_role, i) => bits & (1 << i)));
const ids = ["staff-1", "DEMO-STAFF-1"];
const teams = ["Service Team", "Target Team", null];
const scopeSets = [[], ["account-owner"], ["revoke-students"], ["account-unlock"]];
/** The client accounts the workspace sent: none loaded, none, somebody else's, theirs as first coordinator, theirs as second. */
const accountSets = (id) => [
  undefined,
  [],
  [{ id: "ACC-1", coordinator_id: "someone-else", coordinator_2_id: null }],
  [{ id: "ACC-1", coordinator_id: id, coordinator_2_id: null }],
  [{ id: "ACC-1", coordinator_id: "someone-else", coordinator_2_id: id }],
];
/** The groups the workspace sent: none, theirs under the Service Team, theirs under another team, the Service Team's but not theirs. */
const groupSets = (id) => [
  [],
  [{ id: "G1", coordinator: id, supervisor_team: "Service Team" }],
  [{ id: "G1", coordinator: id, supervisor_team: "Target Team" }],
  [{ id: "G1", coordinator: "someone-else", supervisor_team: "Service Team" }],
];

/** Every person and workspace the rules can tell apart. */
function* everyone() {
  for (const held of roleSubsets)
    for (const id of ids)
      for (const team of teams)
        for (const scopes of scopeSets)
          for (const accounts of accountSets(id))
            for (const groups of groupSets(id)) yield { user: { id, roles: held, team, scopes }, accounts, groups };
}

test("the role names have one constant each, and the list is the one in rules.ts", () => {
  assert.equal(roles.length, 9);
  assert.deepEqual(Object.values(ROLE), roles, "a role added to rules.ts needs its constant in access.ts, in the same order");
  assert.deepEqual([...allRoles], roles);
});

test("the tab list in access.ts is the console's nav, in the same order", () => {
  assert.deepEqual([...tabIds], navIds());
  // 26 on 25 December 2026; Team activity is the 27th (28 December 2026).
  assert.equal(tabIds.length, 27);
});

test("tabsFor gives every combination of roles exactly the tabs the old condition gave", () => {
  const nav = navIds().map((id) => [id]);
  let compared = 0;
  for (const { user, accounts, groups } of everyone()) {
    const was = legacyTabs(nav, user, { accounts }, groups);
    const now = tabsFor(user, { accounts, groups });
    compared++;
    if (was.tabs.join() !== now.join())
      assert.deepEqual(now, was.tabs, `tabs changed for ${JSON.stringify({ user, accounts, groups })}`);
    // The values the console still reads beside the tabs (the redirect, the account buttons).
    if (was.qualityOnly !== isQualityOnly(user) || was.onlyCoach !== isOnlyCoach(user) || was.canSeeServiceQueue !== seesServiceQueue(user) || was.keepsAccounts !== keepsAccounts(user))
      assert.fail(`a shared rule changed for ${JSON.stringify(user)}`);
  }
  assert.equal(compared, 512 * 2 * 3 * 4 * 5 * 4, "every combination was compared");
});

test("the tabs come in the console's order, home first, so the redirect lands where it did", () => {
  for (const held of roleSubsets) {
    const tabs = tabsFor({ id: "staff-1", roles: held, team: null, scopes: [] });
    assert.equal(tabs[0], "home");
    assert.deepEqual(tabs, tabIds.filter((id) => tabs.includes(id)));
  }
});

test("roles kept as a users row's JSON text read the same as a list", () => {
  const user = { id: "staff-1", roles: ["Team Supervisor"], team: "Service Team" };
  assert.deepEqual(tabsFor({ ...user, roles: JSON.stringify(user.roles) }), tabsFor(user));
  assert.deepEqual(tabsFor({ id: "staff-1", roles: "not json" }), tabsFor({ id: "staff-1", roles: [] }));
});

test("the server and the screen ask one keepsAccounts, and it answers as the server's did", () => {
  for (const held of roleSubsets)
    for (const team of teams) {
      const u = { id: "staff-1", roles: held, team };
      assert.equal(keepsAccounts(u), legacyServerKeepsAccounts(u), JSON.stringify(u));
      assert.equal(recordsAccountOrders(u), legacyMayOrderByRole(u), JSON.stringify(u));
    }
  const server = fs.readFileSync(new URL("../lib/server.ts", import.meta.url), "utf8");
  assert.match(server, /import \{ keepsAccounts \} from "\.\/domain\/access";/);
  assert.doesNotMatch(server, /function keepsAccounts/, "lib/server.ts has no copy of its own");
  const screen = fs.readFileSync(new URL("../app/operations.tsx", import.meta.url), "utf8");
  assert.match(screen, /const keepsAccounts = keepsClientAccounts\(user\);/);
});

test("a demo sign-in is told apart the way lib/demo does", () => {
  for (const id of ["DEMO-PO", "DEMO-", "demo-po", "staff-1", "", null, undefined]) assert.equal(isDemoAccount({ id }), isDemo({ id }), String(id));
});

test("every tab belongs to exactly one section, and the sections are the eight agreed (31 Dec 2026)", () => {
  // Six sections from 25 December 2026; eight from 31 December 2026 (the v2 menu). Only the grouping changed, not who sees a tab.
  assert.deepEqual(
    tabSections.map((s) => [s.id, s.label, [...s.tabs]]),
    [
      ["today", "Today", ["home", "weekly", "coach-gigs"]],
      ["inbox", "Inbox", ["work", "cases"]],
      ["people", "People", ["students", "progress", "groups", "coaches", "portal"]],
      ["delivery", "Delivery", ["sessions", "attendance-check", "feedback-review", "quality-reports"]],
      ["services", "Services", ["gigs", "service-operations", "accounts", "opportunities"]],
      ["quality", "Quality", ["quality", "portal-qc"]],
      ["data", "Data", ["reports"]],
      ["management", "Management", ["dashboard", "program", "round-report", "round-payments", "team-activity", "administration"]],
    ],
  );
  assert.equal(tabSections.length, 8);
  assert.equal(tabSections.flatMap((s) => s.tabs).length, 27, "all 27 tabs have a home");
  for (const id of navIds()) {
    const homes = tabSections.filter((s) => s.tabs.includes(id));
    assert.equal(homes.length, 1, `${id} is in ${homes.length} sections`);
  }
  const placed = tabSections.flatMap((s) => s.tabs);
  assert.equal(placed.length, new Set(placed).size, "no tab is listed twice");
  assert.deepEqual([...placed].sort(), navIds().sort(), "no section names a tab the console does not have");
  assert.equal(new Set(tabSections.map((s) => s.id)).size, tabSections.length);
});

test("the sidebar's sections hold exactly the person's tabs, and an empty section is left out", () => {
  for (const { user, accounts, groups } of everyone()) {
    const tabs = tabsFor(user, { accounts, groups });
    const sections = sectionsFor(tabs);
    const listed = sections.flatMap((s) => s.tabs);
    if (listed.length !== tabs.length || !listed.every((id) => tabs.includes(id)) || sections.some((s) => s.tabs.length === 0))
      assert.fail(`sections differ from tabs for ${JSON.stringify(user)}`);
  }
  // A coach-only account: no Quality, Data or Management at all, and in Inbox only Cases.
  const coach = sectionsFor(tabsFor({ id: "coach-1", roles: ["Coach"] }));
  assert.deepEqual(coach.map((s) => s.label), ["Today", "Inbox", "People", "Delivery", "Services"]);
  assert.deepEqual(coach.find((s) => s.label === "Today").tabs, ["home", "coach-gigs"]);
  assert.deepEqual(coach.find((s) => s.label === "Inbox").tabs, ["cases"]);
  assert.deepEqual(coach.find((s) => s.label === "Services").tabs, ["opportunities"]);
  const admin = sectionsFor(tabsFor({ id: "admin-1", roles: ["Operations Systems / Admin"] }));
  assert.deepEqual(admin.map((s) => s.label), tabSections.map((s) => s.label));
  // An administrator has every tab but the two that are a coach's own.
  assert.deepEqual(tabIds.filter((id) => !admin.some((s) => s.tabs.includes(id))), ["progress", "coach-gigs"]);
});

test("the Reports tab and the /api/reports gate are the same people", () => {
  for (const { user, accounts, groups } of everyone()) {
    const shown = tabsFor(user, { accounts, groups }).includes("reports");
    // permit(): an administrator passes every gate; reportReaders names them anyway.
    const permitted = can(user.roles, ["Operations Systems / Admin"]) || can(user.roles, reportReaders);
    if (shown !== permitted) assert.fail(`Reports tab ${shown} but gate ${permitted} for ${JSON.stringify(user)}`);
  }
});

test("the Team activity tab and the /api/team-activity gate are the same people (28 Dec 2026)", () => {
  const route = fs.readFileSync(new URL("../app/api/team-activity/route.ts", import.meta.url), "utf8");
  assert.match(route, /refuseDemo\(u\);\s*permit\(u, teamActivityRoles\);/, "the route refuses demo sign-ins, then gates on the same list");
  for (const { user, accounts, groups } of everyone()) {
    const shown = tabsFor(user, { accounts, groups }).includes("team-activity");
    // permit(): an administrator passes every gate; refuseDemo(): no demo sign-in.
    const permitted = !isDemoAccount(user) && (can(user.roles, ["Operations Systems / Admin"]) || can(user.roles, teamActivityRoles));
    if (shown !== permitted) assert.fail(`Team activity tab ${shown} but gate ${permitted} for ${JSON.stringify(user)}`);
  }
});

test("whoever has a screen with a portal proof link may open one, and nobody else is named", () => {
  const proofTabs = ["portal", "portal-qc", "coach-gigs"];
  const reached = new Set();
  for (const held of roleSubsets) {
    const user = { id: "staff-1", roles: held, team: null };
    if (!tabsFor(user).some((id) => proofTabs.includes(id))) continue;
    assert.ok(can(held, portalProofRoles), `${held.join(", ")} sees a proof link but may not open it`);
    if (held.length === 1) reached.add(held[0]);
  }
  assert.deepEqual([...portalProofRoles].sort(), [...reached].sort(), "only roles that reach one of those screens");
  // The people who read the whole cohort in /api/portal: its uploaders, Higher Board, the quality team and administrators.
  assert.deepEqual([...portalCohortReaders].sort(), ["Higher Board", "Operations Systems / Admin", "Quality Member", ...portalUploadRoles].sort());
});
