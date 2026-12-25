import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { allRoles, tabIds, tabSections, tabsFor } from "../lib/domain/access.ts";
import {
  Sources,
  buildActions,
  buildDocument,
  buildMatrix,
  buildRoutes,
  buildTabs,
  findRouteFiles,
  renderHtml,
  renderMarkdown,
  summaryLine,
} from "../scripts/access-matrix.mjs";

// The access matrix cannot go stale in silence (25 December 2026).
//
// scripts/access-matrix.mjs reads the code and writes one page that says who
// may see and do what. A page nobody checks drifts: someone adds an action,
// a route or a tab, and the page quietly leaves it out, which is worse than
// having no page. Each check below finds the list again by a different road
// than the script takes, then asks that every item is on the page. A new
// action, route or tab that the page misses fails here, and the fix is to
// teach the script about it, not to edit this file.
//
// What it does NOT pin: who is allowed to do what today. The owner is meant
// to read the page and change those rules, and a test that froze them would
// fail on exactly the change that was wanted.

const root = fileURLToPath(new URL("..", import.meta.url));
const operationsRoute = "app/api/operations/route.ts";
const operationsText = fs.readFileSync(path.join(root, operationsRoute), "utf8");
const ADMIN = "Operations Systems / Admin";

// Built once: reading and parsing the whole project takes a second or two.
const matrix = buildMatrix();
const doc = buildDocument(matrix);
const markdown = renderMarkdown(doc);
const html = renderHtml(doc);

/** The `case` labels of the one `switch (x.action)` in the operations route, read straight from the syntax tree. */
function caseLabelsOf(text) {
  const sf = ts.createSourceFile(operationsRoute, text, ts.ScriptTarget.Latest, true);
  const switches = [];
  const visit = (n) => {
    if (ts.isSwitchStatement(n) && n.expression.getText(sf) === "x.action") switches.push(n);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  assert.equal(switches.length, 1, "The operations route should have exactly one switch on x.action; the matrix reads that one. If a second was added, teach scripts/access-matrix.mjs about it.");
  const labels = [];
  for (const clause of switches[0].caseBlock.clauses) {
    if (!ts.isCaseClause(clause)) continue;
    assert.ok(ts.isStringLiteralLike(clause.expression), `A case label that is not plain text: ${clause.expression.getText(sf)}`);
    labels.push(clause.expression.text);
  }
  return labels;
}

/** Every route file under app/, found by walking the folders (the way tests/route-gates.test.mjs does). */
function routeFilesOnDisk() {
  const found = [];
  const walk = (rel) => {
    for (const entry of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const child = `${rel}/${entry.name}`;
      if (entry.isDirectory()) walk(child);
      else if (/^route\.(ts|tsx|js|mjs)$/.test(entry.name)) found.push(child);
    }
  };
  walk("app");
  return found.sort();
}

/** The HTTP methods a route file exports, as `export function GET` or `export const GET = ...`, read from the syntax tree. */
function exportedMethods(text) {
  const sf = ts.createSourceFile("route.ts", text, ts.ScriptTarget.Latest, true);
  const verbs = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);
  const found = [];
  for (const st of sf.statements) {
    if (!st.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
    if (ts.isFunctionDeclaration(st) && st.name && verbs.has(st.name.text)) found.push(st.name.text);
    else if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name) && verbs.has(d.name.text)) found.push(d.name.text);
  }
  return found;
}

const rowOf = (actions, label) => actions.rows.find((r) => r.labels.includes(label));

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

test("every case label of the operations switch is in the actions table exactly once", () => {
  const labels = caseLabelsOf(operationsText);
  assert.ok(labels.length > 50, "The switch should have dozens of labels; reading it found too few.");
  const counts = new Map();
  for (const row of matrix.actions.rows) for (const label of row.labels) counts.set(label, (counts.get(label) ?? 0) + 1);
  for (const label of labels) assert.equal(counts.get(label), 1, `Action "${label}" should be in the actions table exactly once, found ${counts.get(label) ?? 0} times.`);
  // And nothing on the page that is not in the code.
  const known = new Set(labels);
  for (const label of counts.keys()) assert.ok(known.has(label), `The actions table lists "${label}", which is not a case of the switch.`);
});

test("every action row says who may do it, how it was decided, or that it is retired", () => {
  for (const row of matrix.actions.rows) {
    assert.ok(row.labels.length >= 1);
    assert.ok(["roles", "condition", "delegated", "none"].includes(row.kind), `${row.labels[0]} has no kind`);
    if (row.kind === "roles") {
      assert.ok(row.roles.length >= 1, `${row.labels[0]}: a role list with nobody in it`);
      for (const role of row.roles) assert.ok(allRoles.includes(role), `${row.labels[0]}: "${role}" is not one of the nine roles`);
      // permit() lets the administrator through whatever the list says; the page must say so.
      assert.ok(row.roles.includes(ADMIN), `${row.labels[0]}: the administrator passes every permit, so the list should include it`);
    }
    if (row.kind === "condition") {
      assert.ok(row.conditions.length >= 1, `${row.labels[0]}: decided by a condition, but no condition is quoted`);
      for (const c of row.conditions) assert.ok(String(c.cond || c.listText || "").trim(), `${row.labels[0]}: an empty condition`);
    }
  }
});

test("the summary counts add up to the rows of the table", () => {
  const s = matrix.summary;
  // Counted by action name: every case label falls in exactly one of the five groups.
  assert.equal(s.byRoles + s.byCondition + s.delegated + s.noCheck + s.retired, s.actionLabels, "roles + condition + helper + unchecked + retired should be every action name");
  assert.equal(s.actionLabels, caseLabelsOf(operationsText).length);
  // Counted by check: names that share one body share one check.
  assert.equal(s.actionRows, matrix.actions.rows.length);
  assert.ok(s.liveChecks <= s.actionRows && s.actionRows <= s.actionLabels);
});

test("known facts: staff is for administrators only, and a fall-through group is one gate", () => {
  const staff = rowOf(matrix.actions, "staff");
  assert.ok(staff, "the staff action should be in the table");
  assert.equal(staff.kind, "roles");
  assert.deepEqual(staff.roles, [ADMIN], "adding or changing a member of staff is for administrators only");

  const group = ["account_order", "account_order_status", "account_service_status"];
  const rows = group.map((label) => rowOf(matrix.actions, label));
  assert.ok(rows.every(Boolean), "all three labels should be in the table");
  assert.equal(new Set(rows).size, 1, "the three labels share one body, so they are one row (one gate)");
  assert.deepEqual(rows[0].labels, group);
  assert.equal(rows[0].kind, "condition", "they are decided by a condition, not a role list");

  // A fall-through group that is decided by a plain role list: the list is read once and shared.
  const confirm = rowOf(matrix.actions, "session_confirm");
  assert.equal(confirm, rowOf(matrix.actions, "session_unavailable"));
  assert.equal(confirm.kind, "roles");
  for (const role of ["Coach", "Operations Coordinator", "Project Operations", "Coach Operations", ADMIN]) assert.ok(confirm.roles.includes(role), `${role} should be allowed to confirm a session`);
  assert.ok(!confirm.roles.includes("Higher Board"), "the Higher Board only reads");
});

test("what the route does before the switch and the retired names are listed", () => {
  const names = matrix.actions.preamble.map((p) => p.name);
  assert.deepEqual(names.sort(), ["demo_refresh", "setup"]);
  for (const name of names) assert.equal(rowOf(matrix.actions, name), undefined, `${name} is handled before the switch, so it is not a row of the switch`);
  const retired = matrix.actions.retired.flatMap((r) => r.names);
  assert.deepEqual(retired.sort(), ["evidence", "gig", "gig_transition"]);
  for (const name of retired) assert.ok(rowOf(matrix.actions, name)?.retired, `${name} should be marked retired in the table`);
});

test("an action added to the switch shows up on the page, with its gate read the right way", () => {
  // The real file with five made-up actions put in front of `staff`. Nothing is written to disk.
  const marker = '      case "staff": {';
  assert.ok(operationsText.includes(marker), "the anchor this test inserts before has moved; point it at any other case");
  const inserted = [
    '      case "zz_roles": {\n        permit(u, [...quality, "Coach"]);\n        return Response.json({});\n      }\n',
    '      case "zz_fall_a":\n      case "zz_fall_b": {\n        permit(u, ops);\n        return Response.json({});\n      }\n',
    '      case "zz_cond": {\n        ensure(u.id === x.owner, "Only the owner.");\n        return Response.json({});\n      }\n',
    '      case "zz_none": {\n        return Response.json({});\n      }\n',
  ].join("");
  const patched = operationsText.replace(marker, inserted + marker);
  const actions = buildActions(new Sources(root, { [operationsRoute]: patched }));

  assert.deepEqual(caseLabelsOf(patched).filter((l) => l.startsWith("zz_")), ["zz_roles", "zz_fall_a", "zz_fall_b", "zz_cond", "zz_none"]);
  const roles = rowOf(actions, "zz_roles");
  assert.equal(roles.kind, "roles");
  assert.deepEqual([...roles.roles].sort(), ["Coach", "Quality Lead", "Quality Member", ADMIN].sort(), "the spread of a named list is resolved, and the administrator is added");
  const fall = rowOf(actions, "zz_fall_a");
  assert.equal(fall, rowOf(actions, "zz_fall_b"), "two labels with one body are one row");
  assert.deepEqual([...fall.roles].sort(), ["Operations Coordinator", "Project Operations", ADMIN].sort());
  const cond = rowOf(actions, "zz_cond");
  assert.equal(cond.kind, "condition");
  assert.equal(cond.conditions[0].cond, "u.id === x.owner", "the condition is quoted, not guessed at");
  assert.equal(rowOf(actions, "zz_none").kind, "none");

  // The unpatched table is untouched by the above (nothing is cached across Sources).
  assert.equal(rowOf(matrix.actions, "zz_roles"), undefined);
});

// ---------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------

test("every tab id of access.ts is in the tabs table once, with a name and a section", () => {
  const listed = matrix.tabs.tabs.map((t) => t.id);
  assert.deepEqual(listed, [...tabIds], "the table should list the tab ids in the order access.ts gives them");
  const sections = new Set(tabSections.map((s) => s.label));
  for (const t of matrix.tabs.tabs) {
    assert.ok(t.label && t.label !== t.id, `${t.id}: no readable name was found in the console's tab list`);
    assert.ok(sections.has(t.section), `${t.id}: not under a section of tabSections`);
  }
  // A tab id on no section would never be shown to anybody.
  const inSections = new Set(tabSections.flatMap((s) => s.tabs));
  for (const id of tabIds) assert.ok(inSections.has(id), `${id} is in tabIds but in no section`);
});

test("the tabs table is exactly what tabsFor says, for each of the nine roles on each team", () => {
  assert.deepEqual(matrix.tabs.roles.map((r) => r.role), [...allRoles]);
  for (const r of matrix.tabs.roles) {
    for (const { team, tabs } of r.byTeam) {
      const probe = { id: "probe-person", roles: [r.role], team, scopes: [] };
      assert.deepEqual(tabs, tabsFor(probe, {}), `${r.role} on ${team ?? "no team"}`);
    }
  }
  const built = buildTabs(new Sources(root));
  assert.deepEqual(built.roles.map((r) => r.byTeam.map((b) => b.tabs)), matrix.tabs.roles.map((r) => r.byTeam.map((b) => b.tabs)));
});

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

test("every route file under app/ is in the routes table exactly once", () => {
  const onDisk = routeFilesOnDisk();
  assert.ok(onDisk.length > 30, "the walk should find dozens of routes");
  const listed = matrix.routes.map((r) => r.file).sort();
  assert.deepEqual(listed, onDisk);
  assert.equal(new Set(listed).size, listed.length);
  assert.deepEqual(findRouteFiles(new Sources(root)).sort(), onDisk);
});

test("every route has its handlers listed, and each handler says who may call it", () => {
  for (const r of matrix.routes) {
    const methods = exportedMethods(fs.readFileSync(path.join(root, r.file), "utf8"));
    assert.ok(methods.length >= 1, `${r.file}: no exported handler was found; the walk or this check is wrong`);
    assert.deepEqual(r.handlers.map((h) => h.method).sort(), [...new Set(methods)].sort(), `${r.file}: handlers on the page differ from those in the file`);
    for (const h of r.handlers) {
      // A route open on purpose has nobody to identify; the page gives its reason instead.
      assert.ok(h.callers.length >= 1 || r.openReason, `${r.file} ${h.method}: no word on how the caller is identified, and no reason it is open`);
      for (const c of h.checks) if (c.kind === "permit" && c.roles) for (const role of c.roles) assert.ok(allRoles.includes(role), `${r.file}: "${role}" is not a role`);
    }
  }
});

test("a route that is open on purpose carries the reason written in tests/route-gates.test.mjs", () => {
  const gateTest = fs.readFileSync(path.join(root, "tests/route-gates.test.mjs"), "utf8");
  const named = [...gateTest.matchAll(/^\s+"([^"]+route\.[a-z]+)":\s*"/gm)].map((m) => `app/${m[1]}`).sort();
  assert.ok(named.length >= 5, "the gate test names its open routes; the pattern in this test should still find them");
  const withReason = matrix.routes.filter((r) => r.openReason).map((r) => r.file).sort();
  assert.deepEqual(withReason, named);
});

test("a permit() in a route handler shows up as a role list on the page", () => {
  // A made-up route stands in for the health check: GET has a role check, POST has none.
  const rel = "app/api/health/route.ts";
  const source = [
    'import { actor, permit } from "@/lib/server";',
    'const leads = ["Quality Lead", "Project Operations"];',
    "export async function GET() {",
    "  const u = await actor();",
    "  permit(u, leads);",
    "  return Response.json({});",
    "}",
    "export async function POST() {",
    "  const u = await actor();",
    "  return Response.json({});",
    "}",
    "",
  ].join("\n");
  const route = buildRoutes(new Sources(root, { [rel]: source })).find((r) => r.file === rel);
  const get = route.handlers.find((h) => h.method === "GET");
  const post = route.handlers.find((h) => h.method === "POST");
  assert.deepEqual(get.checks.map((c) => c.kind), ["permit"]);
  assert.deepEqual([...get.checks[0].roles].sort(), ["Project Operations", "Quality Lead", ADMIN].sort());
  assert.deepEqual(post.checks, [], "no role check: any staff member, limited to their own records");
});

test("the route walk finds route files at any depth and nothing else", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "matrix-walk-"));
  try {
    for (const file of ["app/api/a/route.ts", "app/api/b/c/route.mjs", "app/auth/callback/route.ts", "app/page.tsx", "app/api/d/routes.ts", "app/api/e/route.test.ts"]) {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      fs.writeFileSync(path.join(dir, file), "export {};\n");
    }
    assert.deepEqual(findRouteFiles(new Sources(dir)).sort(), ["app/api/a/route.ts", "app/api/b/c/route.mjs", "app/auth/callback/route.ts"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------

test("the page names every action, every tab and every route", () => {
  for (const row of matrix.actions.rows) for (const label of row.labels) assert.ok(markdown.includes(label), `the page does not name action ${label}`);
  for (const p of matrix.actions.preamble) assert.ok(markdown.includes(p.name), `the page does not name ${p.name}`);
  for (const t of matrix.tabs.tabs) assert.ok(markdown.includes(t.label), `the page does not name the tab ${t.label}`);
  for (const role of allRoles) assert.ok(markdown.includes(role), `the page does not name the role ${role}`);
  for (const r of matrix.routes) assert.ok(markdown.includes(r.url), `the page does not name the route ${r.url}`);
  assert.ok(/Tabs and server that disagree/i.test(markdown), "the disagreement section is missing");
});

test("the web page is one file with no outside assets and a phone-sized layout", () => {
  assert.ok(html.startsWith("<!DOCTYPE html>") || html.startsWith("<!doctype html>"));
  assert.match(html, /<meta name="viewport"[^>]*width=device-width/);
  assert.match(html, /<style>/);
  assert.ok(!/<script\b/i.test(html), "no script");
  assert.ok(!/<link\b/i.test(html), "no linked stylesheet or font");
  assert.ok(!/<img\b|<iframe\b|<object\b|<embed\b/i.test(html), "no picture or frame");
  assert.ok(!/(?:src|href)\s*=\s*["'](?:https?:)?\/\//i.test(html), "no link to another site");
  assert.ok(!/url\(\s*["']?(?:https?:)?\/\//i.test(html), "no style that fetches something");
  assert.ok(!/@import/i.test(html), "no imported style");
  assert.match(html, /@media[^{]*max-width/, "a rule for narrow screens");
  const opens = (html.match(/<table\b/g) ?? []).length;
  const closes = (html.match(/<\/table>/g) ?? []).length;
  assert.equal(opens, closes, "every table opened is closed");
  assert.ok(opens >= 3, "the page should hold several tables");
});

test("the summary is one line", () => {
  const line = summaryLine(matrix, "somewhere");
  assert.ok(!/[\r\n]/.test(line));
  assert.ok(line.startsWith("access-matrix:"));
  assert.ok(line.includes(`${allRoles.length} roles`));
  assert.ok(line.includes(`${tabIds.length} tabs`));
});

test("the command line writes both files and prints one line", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "matrix-out-"));
  try {
    const printed = execFileSync(process.execPath, ["--experimental-strip-types", "--no-warnings", path.join(root, "scripts/access-matrix.mjs"), "--out", out], {
      cwd: root,
      encoding: "utf8",
      // No environment file, database or network is read; an empty environment proves it.
      env: { PATH: process.env.PATH ?? "", SystemRoot: process.env.SystemRoot ?? "" },
    });
    assert.equal(printed.trim().split(/\r?\n/).length, 1, "prints one line and nothing else");
    assert.ok(printed.startsWith("access-matrix:"));
    assert.equal(fs.readFileSync(path.join(out, "access-matrix.md"), "utf8"), markdown, "the file is the same page the functions build");
    assert.equal(fs.readFileSync(path.join(out, "access-matrix.html"), "utf8"), html);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test("running it with no folder says how to use it and writes nothing", () => {
  assert.throws(
    () => execFileSync(process.execPath, ["--experimental-strip-types", "--no-warnings", path.join(root, "scripts/access-matrix.mjs")], { cwd: root, encoding: "utf8", stdio: "pipe" }),
    (error) => error.status === 1 && /--out <folder>/.test(String(error.stderr)),
  );
});
