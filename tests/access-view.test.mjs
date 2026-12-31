import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

import { roles } from "../lib/domain/rules.ts";
import { allRoles, tabIds, tabReasons, tabSections, tabsFor, whyThisTab } from "../lib/domain/access.ts";
import { buildAccessMatrix, probes, tabsForRoleAlone } from "../lib/domain/access-matrix-view.ts";

// The v2 menu's shell (31 December 2026): the "Shown because ..." reason behind
// three tabs and the administrators' "Who sees what" table. Both read the one
// rule in lib/domain/access (tabsFor), never a copy of it. Every name and ID
// here is made up, and nothing depends on the clock.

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
const { LocaleProvider } = await vite.ssrLoadModule("/lib/i18n/context.tsx");
const { ar } = await vite.ssrLoadModule("/lib/i18n/ar.ts");
const { WhoSeesWhat } = await vite.ssrLoadModule("/app/who-sees-what.tsx");
const { WhyChip } = await vite.ssrLoadModule("/app/why-chip.tsx");

const source = (path) => readFileSync(join(root, path), "utf8");
const render = (element, locale = "en") => renderToStaticMarkup(React.createElement(LocaleProvider, { locale }, element));

const ADMIN = "Operations Systems / Admin";
const person = (id, held, team = null) => ({ id, roles: held, team, scopes: [] });
const account = (coordinator, second = null) => ({ id: "ACC-1", coordinator_id: coordinator, coordinator_2_id: second });
const group = (coordinator, team) => ({ id: "G-1", coordinator, supervisor_team: team });
const accountTabs = ["accounts", "service-operations"];
const chipTabs = [...accountTabs, "opportunities"];

// ---- whyThisTab ------------------------------------------------------------

test("a supervisor sees the accounts because of the Service Team, or because an account was sent to them", () => {
  const onService = person("u-sup", ["Team Supervisor"], "Service Team");
  for (const tab of accountTabs) assert.equal(whyThisTab(tab, onService, {}), "service-team", tab);
  // Not on the Service Team, but sent a client account.
  const elsewhere = person("u-sup", ["Team Supervisor"], "Target Team");
  const sent = { accounts: [account("u-other")] };
  for (const tab of accountTabs) {
    assert.equal(whyThisTab(tab, elsewhere, {}), null, tab + " is not shown to them without an account");
    assert.equal(whyThisTab(tab, elsewhere, sent), "sent-account", tab);
  }
  // On the Service Team wins over being sent an account: the first condition that holds.
  assert.equal(whyThisTab("accounts", onService, sent), "service-team");
  // Every supervisor has Opportunities by role: no chip.
  assert.equal(whyThisTab("opportunities", onService, {}), null);
});

test("a coordinator sees the accounts because of a Service Team group or a client account written to them", () => {
  const sara = person("u-coord", ["Operations Coordinator"], "Target Team");
  for (const tab of accountTabs) {
    assert.equal(whyThisTab(tab, sara, {}), null, "nothing to show it for");
    assert.equal(whyThisTab(tab, sara, { groups: [group("u-coord", "Service Team")] }), "service-group", tab);
    assert.equal(whyThisTab(tab, sara, { groups: [group("u-coord", "Target Team")] }), null, "a group of another team does not count");
    assert.equal(whyThisTab(tab, sara, { groups: [group("u-other", "Service Team")] }), null, "somebody else's group does not count");
    assert.equal(whyThisTab(tab, sara, { accounts: [account("u-coord")] }), "written-on-account", tab);
    assert.equal(whyThisTab(tab, sara, { accounts: [account("u-other", "u-coord")] }), "written-on-account", "as the second coordinator");
    assert.equal(whyThisTab(tab, sara, { accounts: [account("u-other")] }), null, "an account that is not theirs does not show it to a coordinator");
    assert.equal(whyThisTab(tab, sara, { groups: [group("u-coord", "Service Team")], accounts: [account("u-coord")] }), "service-group");
  }
});

test("Opportunities: a coordinator has it only on the Target Team, and that is the one reason", () => {
  const target = person("u-coord", ["Operations Coordinator"], "Target Team");
  assert.equal(whyThisTab("opportunities", target, {}), "target-team");
  for (const team of [null, "Service Team", "Other Team"]) assert.equal(whyThisTab("opportunities", person("u-coord", ["Operations Coordinator"], team), {}), null, String(team));
  // A coordinator who is also a coach has the tab by role: no chip.
  assert.equal(whyThisTab("opportunities", person("u-coord", ["Operations Coordinator", "Coach"], "Target Team"), {}), null);
});

test("nobody who sees these tabs by role alone gets a chip, whatever else is true of them", () => {
  const everything = { accounts: [account("u-x")], groups: [group("u-x", "Service Team")] };
  for (const role of ["Project Operations", "Higher Board", ADMIN])
    for (const team of ["Service Team", "Target Team", null]) {
      const user = person("u-x", [role], team);
      for (const tab of accountTabs) {
        assert.ok(tabsFor(user, everything).includes(tab), `${role} sees ${tab}`);
        assert.equal(whyThisTab(tab, user, everything), null, `${role} on ${team}: ${tab}`);
      }
    }
  for (const role of ["Project Operations", ADMIN, "Coach"]) assert.equal(whyThisTab("opportunities", person("u-x", [role], "Target Team"), {}), null, role);
});

test("a person who does not see the tab gets no reason, and tabs without a rule never do", () => {
  const quality = person("u-q", ["Quality Lead"], "Service Team");
  for (const tab of chipTabs) assert.equal(whyThisTab(tab, quality, { accounts: [account("u-q")], groups: [group("u-q", "Service Team")] }), null, tab);
  const coach = person("u-c", ["Coach"], "Service Team");
  for (const tab of accountTabs) assert.equal(whyThisTab(tab, coach, { accounts: [account("u-c")] }), null, tab);
  for (const tab of tabIds.filter((id) => !chipTabs.includes(id)))
    assert.equal(whyThisTab(tab, person("u-sup", ["Team Supervisor", ADMIN], "Service Team"), { accounts: [account("u-sup")] }), null, tab);
  assert.equal(whyThisTab("not-a-tab", person("u-sup", [ADMIN]), {}), null);
  assert.equal(whyThisTab("opportunities", person("u-none", []), {}), null);
});

// Every combination of roles, id, team and records: the chip is there exactly
// when the person sees the tab and would not see it by role alone.
const roleSubsets = Array.from({ length: 1 << roles.length }, (_, bits) => roles.filter((_role, i) => bits & (1 << i)));
const teams = ["Service Team", "Target Team", "Other Team", null];
const accountSets = (id) => [undefined, [], [account("someone-else")], [account(id)], [account("someone-else", id)]];
const groupSets = (id) => [undefined, [], [group(id, "Service Team")], [group(id, "Target Team")], [group("someone-else", "Service Team")]];

test("the chip is shown exactly when a person sees the tab but would not by role alone (all roles, teams and records)", () => {
  let compared = 0;
  const seenReasons = new Set();
  for (const held of roleSubsets)
    for (const id of ["staff-1", "DEMO-STAFF-1"])
      for (const team of teams)
        for (const accounts of accountSets(id))
          for (const groups of groupSets(id)) {
            const user = person(id, held, team);
            const context = { accounts, groups };
            const seen = new Set(tabsFor(user, context));
            const byRoleAlone = new Set(tabsFor(person(id, held, null), {}));
            for (const tab of tabIds) {
              const why = whyThisTab(tab, user, context);
              const expected = chipTabs.includes(tab) && seen.has(tab) && !byRoleAlone.has(tab);
              if ((why !== null) !== expected) assert.fail(`${tab}: reason ${why} but seen ${seen.has(tab)} and by role alone ${byRoleAlone.has(tab)} for ${JSON.stringify({ user, context })}`);
              if (why !== null && !tabReasons.includes(why)) assert.fail("unknown reason " + why);
              if (why) seenReasons.add(why);
              compared++;
            }
          }
  assert.equal(compared, 512 * 2 * 4 * 5 * 5 * 27, "every combination was compared");
  assert.deepEqual([...seenReasons].sort(), [...tabReasons].sort(), "every reason can come up, and no other");
});

// ---- the menu's sections ---------------------------------------------------

test("the eight section headings have an Arabic text, and no heading is the same as another", () => {
  assert.equal(tabSections.length, 8);
  for (const s of tabSections) {
    assert.ok(ar[s.label], `no Arabic for the heading "${s.label}"`);
    assert.ok(s.id && !/\s/.test(s.id), "a section id is one word");
  }
  const arabic = tabSections.map((s) => ar[s.label]);
  assert.equal(new Set(arabic).size, 8, "two headings read the same in Arabic");
  assert.notEqual(ar.Management, ar.Administration, "the Management heading must not read the same as the Administration tab inside it");
});

// ---- the Who sees what table ----------------------------------------------

/** Everything a person with this one role can be shown, over every team and every kind of record the rules read. */
function everythingFor(role) {
  const all = new Set();
  const id = "probe-person";
  for (const team of teams)
    for (const accounts of accountSets(id))
      for (const groups of groupSets(id)) for (const tab of tabsFor(person(id, [role], team), { accounts, groups })) all.add(tab);
  return all;
}

test("the table is built from tabsFor: yes is the role alone, conditional is more in some case, no is never", () => {
  const matrix = buildAccessMatrix();
  assert.deepEqual([...matrix.roles], [...allRoles]);
  assert.equal(matrix.roles.length, 9);
  assert.deepEqual(
    matrix.sections.map((s) => [s.id, s.label, s.rows.map((r) => r.tab)]),
    tabSections.map((s) => [s.id, s.label, [...s.tabs]]),
    "the eight sections, in the menu's order, each with its tabs",
  );
  const rows = matrix.sections.flatMap((s) => s.rows);
  assert.equal(rows.length, 27);
  assert.deepEqual([...rows.map((r) => r.tab)].sort(), [...tabIds].sort(), "every tab once");
  for (const role of allRoles) {
    const yes = new Set(tabsForRoleAlone(role));
    const everything = everythingFor(role);
    for (const row of rows) {
      const cell = row.cells[role];
      const what = `${role} / ${row.tab}`;
      if (yes.has(row.tab)) assert.equal(cell.access, "yes", what);
      else if (everything.has(row.tab)) assert.equal(cell.access, "conditional", what);
      else assert.equal(cell.access, "no", what);
      if (cell.access !== "conditional") assert.deepEqual(cell.because, [], what);
      else assert.ok(cell.because.length > 0 && cell.because.every((r) => tabReasons.includes(r)), `${what} names its case`);
    }
    // The role alone, with no team and no records, is exactly tabsFor's answer.
    assert.deepEqual(
      tabIds.filter((tab) => rows.find((r) => r.tab === tab).cells[role].access === "yes"),
      tabsFor(person("someone", [role], null), {}),
      role,
    );
  }
});

test("the probes cover the whole space of situations: nothing the rules show a role is marked no", () => {
  assert.ok(probes.length >= 5);
  const matrix = buildAccessMatrix();
  for (const role of allRoles) for (const tab of everythingFor(role)) assert.notEqual(matrix.sections.flatMap((s) => s.rows).find((r) => r.tab === tab).cells[role].access, "no", `${role} / ${tab}`);
});

test("the table says what the design says: three tabs depend on more than the role", () => {
  const cell = (tab, role) => buildAccessMatrix().sections.flatMap((s) => s.rows).find((r) => r.tab === tab).cells[role];
  for (const tab of accountTabs) {
    for (const role of ["Project Operations", "Higher Board", ADMIN]) assert.equal(cell(tab, role).access, "yes", `${role} / ${tab}`);
    assert.deepEqual(cell(tab, "Team Supervisor"), { access: "conditional", because: ["service-team", "sent-account"] }, tab);
    assert.deepEqual(cell(tab, "Operations Coordinator"), { access: "conditional", because: ["service-group", "written-on-account"] }, tab);
    for (const role of ["Coach", "Coach Operations", "Quality Member", "Quality Lead"]) assert.equal(cell(tab, role).access, "no", `${role} / ${tab}`);
  }
  assert.deepEqual(cell("opportunities", "Operations Coordinator"), { access: "conditional", because: ["target-team"] });
  assert.equal(cell("opportunities", "Team Supervisor").access, "yes");
  assert.equal(cell("opportunities", "Coach").access, "yes");
  assert.equal(cell("administration", ADMIN).access, "yes");
  assert.equal(cell("administration", "Project Operations").access, "no");
  const conditional = buildAccessMatrix().sections.flatMap((s) => s.rows.flatMap((r) => allRoles.filter((role) => r.cells[role].access === "conditional").map((role) => r.tab + "/" + role)));
  assert.equal(conditional.length, 5, "only those five cells are conditional: " + conditional.join(", "));
});

test("the note under the table is true: two roles see what both allow, and a Coach with another role gets more", () => {
  const alone = (held) => new Set(tabsFor(person("someone", held, null), {}));
  for (const a of roles)
    for (const b of roles) {
      const both = alone([a, b]);
      for (const tab of [...alone([a]), ...alone([b])]) assert.ok(both.has(tab), `${a} + ${b} lost ${tab}`);
    }
  const coach = alone(["Coach"]);
  const coachPlus = alone(["Coach", "Operations Coordinator"]);
  for (const tab of ["work", "progress", "gigs"]) {
    assert.ok(!coach.has(tab), `a Coach alone has ${tab}`);
    assert.ok(coachPlus.has(tab), `a Coach with another role lacks ${tab}`);
  }
});

const tabName = (id) => ({ home: "Overview", gigs: "Services", "coach-gigs": "Gigs", accounts: "Accounts" })[id] || id;

test("the table renders: a caption, nine role columns, eight sections, 27 rows, a text mark in every cell", () => {
  const html = render(React.createElement(WhoSeesWhat, { tabLabel: tabName }));
  assert.match(html, /<caption>Same table the server uses<\/caption>/);
  assert.equal((html.match(/<th scope="col">/g) || []).length, 10, "the tab column and nine roles");
  for (const role of allRoles) assert.ok(html.includes(`<th scope="col">${role}</th>`), role);
  assert.equal((html.match(/<th scope="colgroup"/g) || []).length, 8);
  for (const s of tabSections) assert.ok(html.includes(`<span>${s.label}</span>`), s.label);
  assert.equal((html.match(/<th scope="row">/g) || []).length, 27);
  assert.equal((html.match(/<td class="access-cell/g) || []).length, 27 * 9);
  const marks = (html.match(/<td class="access-cell is-(yes|conditional|no)"/g) || []).length;
  assert.equal(marks, 27 * 9, "each cell is yes, conditional or no");
  // The text marks, not only the colour: Yes and Conditional as words, and a dash with a hidden "Not shown".
  const matrix = buildAccessMatrix();
  const count = (kind) => matrix.sections.flatMap((s) => s.rows).reduce((n, r) => n + allRoles.filter((role) => r.cells[role].access === kind).length, 0);
  assert.equal((html.match(/<span class="access-mark">Yes<\/span>/g) || []).length, count("yes"));
  assert.equal((html.match(/<span class="access-mark">Conditional<\/span>/g) || []).length, count("conditional"));
  assert.equal((html.match(/<span aria-hidden="true">—<\/span><span class="access-sr">Not shown<\/span>/g) || []).length, count("no"));
  // A conditional cell names its case.
  assert.match(html, /<li>On the Service Team<\/li><li>Sent a client account<\/li>/);
  assert.match(html, /<li>Coordinates a Service Team group<\/li><li>Written on a client account<\/li>/);
  assert.match(html, /<li>On the Target Team<\/li>/);
  // Its own scrolling card, reachable by keyboard; a tab's address is shown beside its name.
  assert.match(html, /class="access-scroll" role="region" aria-label="[^"]+" tabindex="0"/);
  assert.ok(html.includes('<small dir="ltr">/service-operations</small>'));
  assert.ok(html.includes('<small dir="ltr">/</small>'), "the home tab's address is /");
  assert.ok(html.includes("Overview") && html.includes(">Services<"), "the tab names come from the console's own list");
});

test("the table renders in Arabic: the headings, the roles, the marks and the caption", () => {
  const html = render(React.createElement(WhoSeesWhat, { tabLabel: tabName }), "ar");
  assert.ok(html.includes("<caption>الجدول نفسه الذي يستخدمه الخادم</caption>"));
  assert.doesNotMatch(html, /Same table the server uses/);
  for (const s of tabSections) assert.ok(html.includes(`<span>${ar[s.label]}</span>`), s.label);
  for (const role of allRoles) assert.ok(html.includes(`<th scope="col">${ar[role]}</th>`), role);
  assert.ok(html.includes("نعم") && html.includes("مشروط") && html.includes("لا يظهر"));
  assert.ok(html.includes("من يرى ماذا"));
  // No English mark is left in the cells.
  assert.doesNotMatch(html, /class="access-mark">(Yes|Conditional)</);
  assert.doesNotMatch(html, /On the Service Team|Sent a client account/);
});

test("the table is a panel of the Administration tab, once, and the tab is not otherwise changed", () => {
  const screen = source("app/operations.tsx");
  assert.equal((screen.match(/<WhoSeesWhat\b/g) || []).length, 1);
  const admin = screen.indexOf('} else if (module === "administration") {');
  assert.ok(admin > 0);
  const next = screen.indexOf("\n  } else if (module ===", admin + 10);
  const adminBlock = screen.slice(admin, next > 0 ? next : undefined);
  assert.ok(adminBlock.includes("<WhoSeesWhat"), "it sits in the Administration module, which only administrators see");
  assert.ok(adminBlock.includes('<TabsTrigger value="who-sees-what">'));
  assert.ok(adminBlock.includes('<TabsContent value="who-sees-what">'));
  // The staff directory's own tab is where it was.
  assert.ok(adminBlock.indexOf('<TabsTrigger value="staff">') < adminBlock.indexOf('<TabsTrigger value="who-sees-what">'));
  assert.ok(adminBlock.indexOf('<TabsTrigger value="who-sees-what">') < adminBlock.indexOf('<TabsTrigger value="logins">'));
});

// ---- the chip --------------------------------------------------------------

const chip = (props, locale = "en") => render(React.createElement(WhyChip, props), locale);

test("the chip names the reason in English and Arabic, and a person with the tab by role alone sees none", () => {
  const coordinator = person("u-coord", ["Operations Coordinator"], "Target Team");
  const english = chip({ tab: "accounts", user: coordinator, groups: [group("u-coord", "Service Team")] });
  assert.match(english, /class="why-chip" role="note"/);
  assert.ok(english.includes("Shown because you coordinate a Service Team group"));
  assert.ok(chip({ tab: "service-operations", user: coordinator, accounts: [account("u-coord")] }).includes("Shown because you are written on a client account"));
  assert.ok(chip({ tab: "opportunities", user: coordinator }).includes("Shown because you are on the Target Team"));
  assert.ok(chip({ tab: "accounts", user: person("u-sup", ["Team Supervisor"], "Service Team") }).includes("Shown because you are on the Service Team"));
  assert.ok(chip({ tab: "accounts", user: person("u-sup", ["Team Supervisor"], "Target Team"), accounts: [account("u-other")] }).includes("Shown because a client account was sent to you as a supervisor"));
  const arabic = chip({ tab: "accounts", user: coordinator, groups: [group("u-coord", "Service Team")] }, "ar");
  assert.ok(arabic.includes("يظهر لأنك تنسّق مجموعة تابعة لفريق الخدمات"));
  assert.doesNotMatch(arabic, /Shown because/);
  for (const key of tabReasons) {
    const sentence = { "service-team": "Shown because you are on the Service Team", "service-group": "Shown because you coordinate a Service Team group", "written-on-account": "Shown because you are written on a client account", "sent-account": "Shown because a client account was sent to you as a supervisor", "target-team": "Shown because you are on the Target Team" }[key];
    assert.ok(ar[sentence], `no Arabic for ${key}`);
  }
  // By role alone, or no rule for the tab, or not allowed to see it: nothing drawn.
  for (const role of ["Project Operations", "Higher Board", ADMIN]) assert.equal(chip({ tab: "accounts", user: person("u-x", [role], "Service Team"), accounts: [account("u-x")] }), "", role);
  assert.equal(chip({ tab: "opportunities", user: person("u-x", ["Team Supervisor"]) }), "");
  assert.equal(chip({ tab: "students", user: coordinator }), "");
  assert.equal(chip({ tab: "accounts", user: person("u-c", ["Coach"], "Service Team"), accounts: [account("u-c")] }), "");
});

test("the chip sits beside the page title in the module heading, once", () => {
  const screen = source("app/operations.tsx");
  assert.equal((screen.match(/<WhyChip\b/g) || []).length, 1);
  const heading = screen.indexOf('<h1>{t(pageName(module))}</h1>');
  assert.ok(heading > 0);
  const chipAt = screen.indexOf("<WhyChip", heading);
  assert.ok(chipAt > heading && chipAt - heading < 3500, "within the page heading, after the title");
  assert.ok(screen.slice(chipAt, chipAt + 160).includes("user={user}"));
});

test("the new styles use logical properties only and are loaded by the layout", () => {
  const css = source("app/shell.css");
  assert.doesNotMatch(css, /(margin|padding|border)-(left|right)\b/);
  assert.doesNotMatch(css, /(^|[;{\s])(left|right)\s*:/);
  assert.doesNotMatch(css, /text-align:\s*(left|right)/);
  assert.match(source("app/layout.tsx"), /import "\.\/shell\.css";/);
});
