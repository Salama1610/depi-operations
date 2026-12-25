// What every /api/operations action answers today, pinned before the route is
// split into one file per domain (25 December 2026).
//
// app/api/operations/route.ts is one POST handler with a switch over
// `x.action`. Each action is about to move verbatim into its own file. Two
// kinds of test here make sure the move changes nothing:
//
// 1. A golden refusal table. Every action name the handler knows (read from
//    the source with the TypeScript compiler, so a new action cannot be
//    forgotten) is posted with an otherwise empty body by a coordinator with
//    no groups, scope or team, and by an administrator. The status, the
//    message and which tables were written are frozen below. Each post runs
//    inside a savepoint that is rolled back, so the rows do not depend on one
//    another. It runs first, on the freshly seeded pilot, and leaves nothing.
// 2. The order of the shared checks before the switch (origin, sign-in, the
//    request key and its replay, the student's scope, the record ID, the
//    retired gig actions, the upload rule).
// 3. One characterization test for each action that no other test called
//    (lifecycle, milestone, task_bank, refund_credit, case_transition,
//    saved_view, account_repeat_purchases, group_close, group_archive): the
//    rows it writes, its audit row, and its main refusals.
//
// The harness is a small copy of the start of tests/integration.test.mjs: its
// own in-memory SQLite database built from drizzle/, the Supabase session and
// the Cloudflare bindings mocked, the route bundled with esbuild. It shares no
// data with that suite.
//
// Where a row below records something that looks wrong, it pins today's
// behaviour and says so in a comment marked "FINDING": the split must keep it,
// and the fix is a separate decision.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { build } from "esbuild";
import ts from "typescript";

const testDirectory = fs.mkdtempSync(join(tmpdir(), "depi-guard-"));
after(() => fs.rmSync(testDirectory, { recursive: true, force: true }));

const sqlite = new DatabaseSync(":memory:");
sqlite.exec("PRAGMA foreign_keys=ON");
for (const file of fs.readdirSync("drizzle").filter((f) => f.endsWith(".sql")).sort())
  sqlite.exec(fs.readFileSync("drizzle/" + file, "utf8"));

let current = { id: "owner", email: "owner@example.com" };
globalThis.__testSupabaseUser = () => (current ? { id: current.id, email: current.email, user_metadata: { full_name: current.email } } : null);
const supabaseAuthMock = {
  name: "test-supabase-auth",
  setup(b) {
    b.onResolve({ filter: /supabase\/server$/ }, () => ({ path: "supabase-server", namespace: "auth-mock" }));
    b.onLoad({ filter: /.*/, namespace: "auth-mock" }, () => ({
      contents: "export const getSupabaseUser=async()=>globalThis.__testSupabaseUser();export const isSupabaseConfigured=()=>true;",
      loader: "js",
    }));
  },
};
// An undefined value is bound as NULL, as the production transports do
// (lib/data/rpc.ts and lib/data/postgres.ts). node:sqlite, like D1, throws on
// one instead, which would turn into a 500 here that production never gives:
// an empty body leaves fields such as x.request undefined.
const query = (sql, args = []) => ({
  sql,
  args,
  bind(...v) {
    return query(sql, v.map((value) => (value === undefined ? null : value)));
  },
  async first() {
    return sqlite.prepare(sql).get(...args) || null;
  },
  async all() {
    return { results: sqlite.prepare(sql).all(...args) };
  },
  async run() {
    const r = sqlite.prepare(sql).run(...args);
    return { success: true, meta: { changes: r.changes } };
  },
});
// A batch is a savepoint rather than BEGIN, so that a test may wrap a whole
// request in an outer savepoint and roll it back. On its own it commits like
// BEGIN/COMMIT, and a failure inside it undoes all of it, as D1 does.
let batchDepth = 0;
const DB = {
  prepare: query,
  async batch(jobs) {
    const name = "batch_" + ++batchDepth;
    sqlite.exec("SAVEPOINT " + name);
    try {
      const r = [];
      for (const j of jobs) r.push(/^SELECT/i.test(j.sql.trim()) ? await j.all() : await j.run());
      sqlite.exec("RELEASE " + name);
      return r;
    } catch (e) {
      sqlite.exec("ROLLBACK TO " + name);
      sqlite.exec("RELEASE " + name);
      throw e;
    } finally {
      batchDepth--;
    }
  },
};
// The Supabase settings are blanked on purpose: whatever the machine's
// environment holds, these tests never reach a real database or sign-in
// service, and the private-version gate stays off.
globalThis.__testEnv = {
  DB,
  BUCKET: {},
  LOCAL_DATA_FALLBACK: "1",
  SUPABASE_URL: "",
  SUPABASE_SERVICE_ROLE_KEY: "",
  SUPABASE_DB_URL: "",
  SUPABASE_DB_TRANSPORT: "",
  PRIVATE_BUILD: "",
  VERCEL_ENV: "",
};
globalThis.__testHeaders = () => new Headers({ "oai-authenticated-user-id": current?.id || "", "oai-authenticated-user-email": current?.email || "" });
const dbRow = (sql, ...args) => sqlite.prepare(sql).get(...args) || null;
const dbRows = (sql, ...args) => sqlite.prepare(sql).all(...args);
const dbExec = (sql, ...args) => sqlite.prepare(sql).run(...args);

await build({
  entryPoints: ["app/api/operations/route.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: join(testDirectory, "operations.mjs"),
  logLevel: "silent",
  plugins: [
    supabaseAuthMock,
    {
      name: "test-bindings",
      setup(b) {
        b.onResolve({ filter: /^(cloudflare:workers|next\/headers)$/ }, (a) => ({ path: a.path, namespace: "mock" }));
        b.onLoad({ filter: /.*/, namespace: "mock" }, (a) => ({
          contents: a.path === "cloudflare:workers" ? "export const env=globalThis.__testEnv" : "export const headers=async()=>globalThis.__testHeaders()",
          loader: "js",
        }));
      },
    },
  ],
});
const api = await import(pathToFileURL(join(testDirectory, "operations.mjs")).href);

/** Posts one action and answers its HTTP status and body. */
async function send(action, body = {}) {
  const response = await api.POST(
    new Request("https://test.local/api/operations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(action === undefined ? body : { action, ...body }),
    }),
  );
  return { status: response.status, body: await response.json() };
}
async function ok(action, body = {}) {
  const r = await send(action, body);
  assert.equal(r.body.error, undefined, `${action}: ${r.body.error}`);
  assert.equal(r.status, 200);
  return r.body;
}
const as = (person) => {
  current = person;
  dbExec("DELETE FROM rate_limits");
};
const keysOf = (json) => Object.keys(JSON.parse(json)).sort();

// The people. The seeded pilot (lib/seed.ts) brings its own made-up staff:
// staff-sara and staff-omar coordinate the groups, staff-nour supervises them,
// staff-coach coaches them, staff-board is Higher Board.
const owner = { id: "owner", email: "owner@example.com" };
const people = {
  coordinator: { id: "guard-coordinator", email: "guard-coordinator@example.com", roles: ["Operations Coordinator"] },
  admin: { id: "guard-admin", email: "guard-admin@example.com", roles: ["Operations Systems / Admin"] },
  projectOps: { id: "guard-projops", email: "guard-projops@example.com", roles: ["Project Operations"] },
  serviceSupervisor: { id: "guard-service-sup", email: "guard-service-sup@example.com", roles: ["Team Supervisor"], team: "Service Team" },
};
const sara = { id: "staff-sara", email: "staff-sara@example.invalid" };
const omar = { id: "staff-omar", email: "staff-omar@example.invalid" };
const nour = { id: "staff-nour", email: "staff-nour@example.invalid" };
const coach = { id: "staff-coach", email: "staff-coach@example.invalid" };
const board = { id: "staff-board", email: "staff-board@example.invalid" };
const stranger = { id: "not-staff", email: "not-staff@example.com" };

before(async () => {
  as(owner);
  await ok("setup", { mode: "production" });
  await ok("load_demo_data", { request_id: "guard-pilot" });
  for (const p of Object.values(people))
    dbExec("INSERT INTO users(id,email,name,roles,scopes,team) VALUES(?,?,?,?,?,?)", p.id, p.email, "Guard " + p.id, JSON.stringify(p.roles), "[]", p.team || null);
});

/** Every action name POST knows: its case labels, and the names it compares x.action with. */
let parsedActions = null;
function knownActions() {
  parsedActions ??= readActions();
  return parsedActions;
}
function readActions() {
  const source = fs.readFileSync("app/api/operations/route.ts", "utf8");
  const sf = ts.createSourceFile("route.ts", source, ts.ScriptTarget.Latest, true);
  const post = sf.statements.find((s) => ts.isFunctionDeclaration(s) && s.name?.text === "POST");
  assert.ok(post, "route.ts still exports a POST function");
  const isActionRead = (node) =>
    ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "x" && node.name.text === "action";
  const labels = new Set();
  const compared = new Set();
  let switches = 0;
  const visit = (node) => {
    if (ts.isSwitchStatement(node) && isActionRead(node.expression)) {
      switches++;
      for (const clause of node.caseBlock.clauses)
        if (ts.isCaseClause(clause)) {
          assert.ok(ts.isStringLiteral(clause.expression), "every case label is a plain string");
          labels.add(clause.expression.text);
        }
    }
    if (
      ts.isBinaryExpression(node) &&
      [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken].includes(node.operatorToken.kind) &&
      isActionRead(node.left) &&
      ts.isStringLiteral(node.right)
    )
      compared.add(node.right.text);
    ts.forEachChild(node, visit);
  };
  visit(post);
  assert.equal(switches, 1, "POST has one switch over x.action");
  return { labels, all: new Set([...labels, ...compared]) };
}

const ROLE = "Your staff role does not permit this action.";
const RETIRED = "Gigs now come from the portal sheets; they are not recorded here.";
const UNSUPPORTED = "This operation is not supported.";
const SWEEP = "Only the people who keep the accounts can run this.";

// The golden table: [status, error message or null, tables written], posted
// with nothing but the action name, on the seeded pilot of lib/seed.ts.
// Generated from the code of 25 December 2026; GUARD_GOLDEN_PRINT=1 prints
// what the code answers now, to compare. Seventy-one names the route knows
// (69 case labels, setup and demo_refresh) and three it does not.
//
// FINDING (25 December 2026): six actions write when an administrator posts
// them with nothing in the body, because an empty body means "the whole
// queue" or "a full run" for them. Pinned as they are:
// - account_link_sweep: the catch-up sweep; opens correction tasks and their
//   notices, in many separate saves, then writes its audit row on its own.
// - account_repeat_purchases: preview is opt-in (preview: true), so an empty
//   body runs it for real; here nothing is planned but the audit row is still written.
// - demo_refresh: resets every DEMO- record (by design for administrators),
//   one statement at a time and with no audit row at all.
//   Since the inbox slice it also writes this-week contact rows for the demo
//   students it marks as contacted (DEMO- records only), so the table list has contacts.
// - evidence_qc_assign, service_qc_assign: with no reviewer named, hand out
//   the whole open queue. A pure administrator passes the Quality Lead gate.
// - policy_check: the full policy run (tasks, cases, notices), then the
//   service follow-up sweep after its own audit row is saved.
const golden = {
  account: { coordinator: [400, ROLE, []], admin: [400, "Account label, approved controlled platform and nonnegative credits are required.", []] },
  // An administrator is refused too: this gate is the "account-unlock" scope, not a role.
  account_assign: { coordinator: [400, "Only the people allowed to change account assignments can do this.", []], admin: [400, "Only the people allowed to change account assignments can do this.", []] },
  account_coordinator: { coordinator: [400, ROLE, []], admin: [400, "One or more accounts were not found.", []] },
  account_coordinators: { coordinator: [400, "Choose an active client account.", []], admin: [400, "Choose an active client account.", []] },
  account_credit_change: { coordinator: [400, ROLE, []], admin: [400, "Choose an active client account.", []] },
  // FINDING: writes for an administrator with an empty body (see above).
  account_link_sweep: { coordinator: [400, SWEEP, []], admin: [200, null, ["audit_events", "notifications", "tasks"]] },
  account_order: { coordinator: [400, "Account not found.", []], admin: [400, "Account not found.", []] },
  account_order_cost: { coordinator: [400, "Account not found.", []], admin: [400, "Account not found.", []] },
  account_order_status: { coordinator: [400, "Order not found.", []], admin: [400, "Order not found.", []] },
  account_problem: { coordinator: [400, "Choose an active client account.", []], admin: [400, "Choose an active client account.", []] },
  // FINDING: writes an audit row for an administrator with an empty body (see above).
  account_repeat_purchases: { coordinator: [400, SWEEP, []], admin: [200, null, ["audit_events"]] },
  account_request: { coordinator: [400, "Choose the student.", []], admin: [400, "Choose the student.", []] },
  account_service_status: { coordinator: [400, "Account not found.", []], admin: [400, "Account not found.", []] },
  account_state: { coordinator: [400, "Account not found.", []], admin: [400, "Account not found.", []] },
  // An account that does not exist is called "retired or unavailable".
  account_status: { coordinator: [400, ROLE, []], admin: [400, "Account is retired or unavailable.", []] },
  account_students: { coordinator: [400, "Choose an active client account.", []], admin: [400, "Choose an active client account.", []] },
  account_topup: { coordinator: [400, ROLE, []], admin: [400, "Choose an active client account.", []] },
  // An administrator is refused too: "account-unlock" is a scope, not a role.
  account_unlock: { coordinator: [400, "Only the people allowed to unlock accounts can release one.", []], admin: [400, "Only the people allowed to unlock accounts can release one.", []] },
  // On node:sqlite or D1 without the NULL binding above, this row, reserve_account,
  // fx_apply and session answer 500: the empty body's field is bound as undefined.
  allocate: { coordinator: [400, ROLE, []], admin: [400, "Request is not awaiting allocation.", []] },
  // The message names an owner, but the server always fills in the owner itself.
  // A pure administrator reaches it: the role list leaves the administrator
  // out, but permit() lets an administrator through every list.
  case: { coordinator: [400, "Case title, owner and due date are required.", []], admin: [400, "Case title, owner and due date are required.", []] },
  case_transition: { coordinator: [400, "Case not found.", []], admin: [400, "Case not found.", []] },
  complete_task: { coordinator: [400, "Task not found.", []], admin: [400, "Task not found.", []] },
  contact: { coordinator: [400, "Contact is incomplete: student id is required.", []], admin: [400, "Contact is incomplete: student id is required.", []] },
  // FINDING: writes for an administrator with an empty body (by design: the demo reset).
  demo_refresh: {
    coordinator: [400, "Only a demo account or an administrator can refresh the demo.", []],
    admin: [200, null, ["account_credit_ledger", "accounts", "attendance", "contacts", "groups", "service_links", "service_submissions", "session_checks", "session_feedback", "sessions", "students", "tasks", "users"]],
  },
  engagement: { coordinator: [400, ROLE, []], admin: [400, "Student and override reason are required.", []] },
  evidence: { coordinator: [400, RETIRED, []], admin: [400, RETIRED, []] },
  // FINDING: hands out the whole open evidence queue for an administrator with an empty body.
  evidence_qc_assign: { coordinator: [400, ROLE, []], admin: [200, null, ["audit_events", "evidence"]] },
  fx_apply: { coordinator: [400, ROLE, []], admin: [400, "Choose a non-USD gig.", []] },
  fx_rate: { coordinator: [400, ROLE, []], admin: [400, "Currency, positive USD rate, effective date and approved source are required.", []] },
  fx_rate_approve: { coordinator: [400, ROLE, []], admin: [400, "Only a draft FX rate can be approved.", []] },
  gig: { coordinator: [400, RETIRED, []], admin: [400, RETIRED, []] },
  gig_transition: { coordinator: [400, RETIRED, []], admin: [400, RETIRED, []] },
  // A field name rather than a sentence.
  group: { coordinator: [400, ROLE, []], admin: [400, "name is required.", []] },
  group_archive: { coordinator: [400, ROLE, []], admin: [400, "Only a closed group can be archived.", []] },
  group_close: { coordinator: [400, ROLE, []], admin: [400, "An active group and closure reason are required.", []] },
  group_contact: { coordinator: [400, "Group, channel, outcome and time are required.", []], admin: [400, "Group, channel, outcome and time are required.", []] },
  group_gate: { coordinator: [400, ROLE, []], admin: [400, "Group, week, checkpoint, status, owner and due date are required.", []] },
  group_whatsapp: { coordinator: [400, "Group not found.", []], admin: [400, "Group not found.", []] },
  lifecycle: { coordinator: [400, ROLE, []], admin: [400, "Student and lifecycle reason are required.", []] },
  load_demo_data: { coordinator: [400, ROLE, []], admin: [400, "This workspace already contains operational records, so synthetic data was not added.", []] },
  milestone: { coordinator: [400, ROLE, []], admin: [400, "Milestone must be between 0 and 8.", []] },
  policy: { coordinator: [400, ROLE, []], admin: [400, "Policy name and change reason are required.", []] },
  // FINDING: the full policy run for an administrator with an empty body.
  policy_check: { coordinator: [400, ROLE, []], admin: [200, null, ["audit_events", "cases", "notifications", "tasks"]] },
  policy_edit: { coordinator: [400, ROLE, []], admin: [400, "Only draft policy contents can be edited.", []] },
  policy_transition: { coordinator: [400, ROLE, []], admin: [400, "Policy not found.", []] },
  refund_credit: { coordinator: [400, ROLE, []], admin: [400, "Only a cancelled or failed controlled-account gig can be refunded.", []] },
  reserve_account: { coordinator: [400, ROLE, []], admin: [400, "Request is not awaiting reservation.", []] },
  review: { coordinator: [400, "Evidence not found.", []], admin: [400, "Evidence not found.", []] },
  saved_view: { coordinator: [400, "Module, name and filters are required.", []], admin: [400, "Module, name and filters are required.", []] },
  // FINDING: hands out the whole open service queue for an administrator with an empty body.
  service_qc_assign: { coordinator: [400, ROLE, []], admin: [200, null, ["audit_events", "service_links"]] },
  service_qc_review: { coordinator: [400, ROLE, []], admin: [400, "Service link not found.", []] },
  session: { coordinator: [400, ROLE, []], admin: [400, "Group not found.", []] },
  session_attendance: { coordinator: [400, "Session not found.", []], admin: [400, "Session not found.", []] },
  session_cancel: { coordinator: [400, ROLE, []], admin: [400, "Only a scheduled or confirmed session can be cancelled.", []] },
  session_check: { coordinator: [400, "Unknown checklist step.", []], admin: [400, "Unknown checklist step.", []] },
  // A session that does not exist is called cancelled.
  session_coach: { coordinator: [400, ROLE, []], admin: [400, "A cancelled session has no coach to change.", []] },
  session_confirm: { coordinator: [400, "Session not found.", []], admin: [400, "Session not found.", []] },
  session_done: { coordinator: [400, "Session not found.", []], admin: [400, "Session not found.", []] },
  session_note: { coordinator: [400, "Session not found.", []], admin: [400, "Session not found.", []] },
  session_reschedule: { coordinator: [400, ROLE, []], admin: [400, "Only a scheduled or confirmed session can be rescheduled.", []] },
  session_unavailable: { coordinator: [400, "Session not found.", []], admin: [400, "Session not found.", []] },
  session_unconfirm: { coordinator: [400, "Choose whose answer to undo.", []], admin: [400, "Choose whose answer to undo.", []] },
  setup: { coordinator: [400, "Choose a demo or production workspace.", []], admin: [400, "Choose a demo or production workspace.", []] },
  staff: { coordinator: [400, ROLE, []], admin: [400, "Staff name, email and valid roles are required.", []] },
  student: { coordinator: [400, "Student ID, name and group are required.", []], admin: [400, "Student ID, name and group are required.", []] },
  student_revoke: { coordinator: [400, "Only an administrator or the account-owner keeper can revoke a student.", []], admin: [400, "Choose a student.", []] },
  student_signin_reset: { coordinator: [400, ROLE, []], admin: [400, "Choose the student.", []] },
  task: { coordinator: [400, "Title, owner, and due date are required.", []], admin: [400, "Title, owner, and due date are required.", []] },
  task_bank: { coordinator: [400, ROLE, []], admin: [400, "Track, task, controlled platform and positive value are required.", []] },
  task_progress: { coordinator: [400, "Task not found.", []], admin: [400, "Task not found.", []] },
  transfer: { coordinator: [400, ROLE, []], admin: [400, "New group and transfer reason are required.", []] },
  // Names the route does not know, two of them inherited by every object.
  constructor: { coordinator: [400, UNSUPPORTED, []], admin: [400, UNSUPPORTED, []] },
  toString: { coordinator: [400, UNSUPPORTED, []], admin: [400, UNSUPPORTED, []] },
  guard_unknown_action: { coordinator: [400, UNSUPPORTED, []], admin: [400, UNSUPPORTED, []] },
};

/** A fingerprint of every table but the rate limits, to tell which ones a request wrote. */
const tableNames = () =>
  dbRows("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name<>'rate_limits' ORDER BY name").map((r) => r.name);
function fingerprint(tables) {
  const out = {};
  for (const t of tables) out[t] = createHash("sha1").update(JSON.stringify(dbRows(`SELECT * FROM "${t}" ORDER BY rowid`))).digest("hex");
  return out;
}

test("the golden table has a row for every action the route knows, and no other", () => {
  const { labels, all } = knownActions();
  assert.equal(labels.size, 69, "case labels in the switch");
  for (const name of ["setup", "demo_refresh"]) assert.ok(all.has(name), name + " is answered before the switch");
  const extra = ["constructor", "toString", "guard_unknown_action"];
  assert.deepEqual(Object.keys(golden).filter((a) => !extra.includes(a)).sort(), [...all].sort());
  for (const a of extra) assert.ok(a in golden, a);
});

test("each action posted with an empty body: the same answer as on 25 December 2026, for a coordinator and an administrator", async () => {
  const { all } = knownActions();
  const names = [...[...all].sort(), "constructor", "toString", "guard_unknown_action"];
  const tables = tableNames();
  const baseline = fingerprint(tables);
  const seen = {};
  const silence = console.error;
  for (const action of names) {
    seen[action] = {};
    for (const role of ["coordinator", "admin"]) {
      sqlite.exec("SAVEPOINT golden");
      let row;
      try {
        current = people[role];
        console.error = () => {};
        const r = await send(action, {});
        console.error = silence;
        const now = fingerprint(tables);
        row = [r.status, r.body.error ?? null, tables.filter((t) => now[t] !== baseline[t])];
      } finally {
        console.error = silence;
        sqlite.exec("ROLLBACK TO golden");
        sqlite.exec("RELEASE golden");
      }
      seen[action][role] = row;
    }
  }
  if (process.env.GUARD_GOLDEN_PRINT === "1") console.log(JSON.stringify(seen, null, 1));
  for (const action of names) assert.deepEqual(seen[action], golden[action], action);
  // Nothing an empty body does may end in a fault.
  for (const action of names) for (const role of ["coordinator", "admin"]) assert.notEqual(seen[action][role][0], 500, `${action} as ${role}`);
});

// ---------------------------------------------------------------------------
// Row-level changes, to assert every row an action writes or changes.

function rowsByRowid(table) {
  const rows = new Map();
  for (const { __rowid, ...row } of dbRows(`SELECT rowid AS __rowid, * FROM "${table}"`)) rows.set(__rowid, row);
  return rows;
}
/** Runs fn and answers what it added, changed and removed, table by table (rate limits left out). */
async function changesOf(fn) {
  const tables = tableNames();
  const before = Object.fromEntries(tables.map((t) => [t, rowsByRowid(t)]));
  const result = await fn();
  const diff = {};
  for (const t of tables) {
    const now = rowsByRowid(t);
    const added = [];
    const changed = [];
    const removed = [];
    for (const [k, row] of now) {
      const old = before[t].get(k);
      if (!old) added.push(row);
      else if (JSON.stringify(old) !== JSON.stringify(row)) changed.push({ before: old, after: row });
    }
    for (const [k, row] of before[t]) if (!now.has(k)) removed.push(row);
    if (added.length || changed.length || removed.length) diff[t] = { added, changed, removed };
  }
  return { result, diff };
}
/** The tables touched, each as [added, changed, removed] counts. */
const shape = (diff) => Object.fromEntries(Object.entries(diff).map(([t, d]) => [t, [d.added.length, d.changed.length, d.removed.length]]));
const changedColumns = ({ before, after }) => Object.keys(after).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k])).sort();
const isoNow = (value) => {
  assert.match(String(value), /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  assert.ok(Math.abs(Date.parse(value) - Date.now()) < 120000, "written just now: " + value);
};
/** A refusal that writes nothing. */
async function refuses(action, body, message, status = 400) {
  const { result, diff } = await changesOf(() => send(action, body));
  assert.equal(result.body.error, message, `${action} ${JSON.stringify(body)}`);
  assert.equal(result.status, status, action);
  assert.deepEqual(shape(diff), {}, `${action} wrote nothing when refused`);
}
/** Checks the audit row of a successful action and answers its value and previous, parsed. */
function assertAudit(row, { actor, action, entity, valueKeys, previousKeys = null, reason = null, request = null }) {
  assert.equal(row.actor, actor);
  assert.equal(row.action, action);
  if (entity instanceof RegExp) assert.match(row.entity_id, entity);
  else assert.equal(row.entity_id, entity);
  assert.deepEqual(keysOf(row.value), [...valueKeys].sort(), "audit value keys");
  if (previousKeys === null) assert.equal(row.previous, null);
  else assert.deepEqual(keysOf(row.previous), [...previousKeys].sort(), "audit previous keys");
  assert.equal(row.reason, reason);
  if (request) assert.equal(row.request_id, request);
  isoNow(row.created_at);
  return { value: JSON.parse(row.value), previous: row.previous ? JSON.parse(row.previous) : null };
}
const at = (days) => new Date(Date.now() + days * 86400000).toISOString();
/** The keys of the student row the preamble reads (with its group's), as scrubbed for the audit. */
const studentAuditKeys = () =>
  [...Object.keys(dbRow("SELECT * FROM students LIMIT 1")), "track", "coordinator", "supervisor", "coach", "policy_id", "group_status"].filter(
    (k) => !/national_id|password|secret|^iv$|token/i.test(k),
  );

test("the shared checks before the switch answer in the same order as on 25 December 2026", async () => {
  // The origin is checked before anyone is asked who they are.
  current = null;
  const crossSite = await api.POST(
    new Request("https://test.local/api/operations", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://elsewhere.example" },
      body: JSON.stringify({ action: "task" }),
    }),
  );
  assert.deepEqual([crossSite.status, (await crossSite.json()).error], [400, "Cross-site requests are not allowed."]);
  await refuses("task", {}, "Sign in with your DEPI account to continue.");
  // setup is answered before the staff check: a signed-in stranger reaches its own refusals.
  as(stranger);
  await refuses("setup", { mode: "production" }, "Workspace is already initialized.");
  await refuses("task", {}, "Your account has not been added to this staff workspace. Ask an administrator for access.");
  as(people.admin);
  await refuses(undefined, {}, "Choose an operation.");
  await refuses(7, {}, "Choose an operation.");
  await refuses("saved_view", { request_id: "x".repeat(150) }, "Invalid request key.");
  await refuses("saved_view", { request_id: 12 }, "Invalid request key.");

  // A demo sign-in may try only the demo actions, and only on demo records.
  const demo = { id: "DEMO-guard-coordinator", email: "demo-guard@example.com" };
  dbExec("INSERT INTO users(id,email,name,roles,scopes) VALUES(?,?,?,?,?)", demo.id, demo.email, "Demo guard", JSON.stringify(["Operations Coordinator"]), "[]");
  as(demo);
  const elsewhere = "This is not available in the demo. Demo accounts work on the demo groups only.";
  await refuses("task_bank", {}, elsewhere);
  await refuses("lifecycle", { student_id: "S10001" }, elsewhere);

  // The request key: a replay by the same person is answered "replayed" and
  // writes nothing; anyone else is refused, even for an action their role may
  // not perform.
  as(people.admin);
  const views = { module: "students", name: "Guard replay", filters: { risk: "Critical" }, request_id: "guard-replay-1" };
  await ok("saved_view", views);
  for (const body of [views, { ...views, filters: { risk: "Active" } }]) {
    const { result, diff } = await changesOf(() => send("saved_view", body));
    assert.deepEqual(result.body, { ok: true, replayed: true });
    assert.deepEqual(shape(diff), {});
  }
  {
    // FINDING (25 December 2026): the key is not tied to its action. The same
    // key on a different action is answered as a replay and nothing happens.
    const { result, diff } = await changesOf(() =>
      send("task_bank", { request_id: "guard-replay-1", track: "Data Analysis", title: "Replayed", platform: "Kafeel", value: 5 }),
    );
    assert.deepEqual(result.body, { ok: true, replayed: true });
    assert.deepEqual(shape(diff), {});
  }
  as(people.coordinator);
  await refuses("task_bank", { request_id: "guard-replay-1" }, "Request key belongs to a different staff action.");

  // The student is read after the replay check, and a scope refusal comes
  // before any role gate.
  await refuses("lifecycle", { student_id: "S10001" }, "Student not found within your assigned scope.");
  as(people.admin);
  await refuses("lifecycle", { student_id: "S-NOBODY" }, "Student not found within your assigned scope.");
  // The record ID comes next, before the retired gig actions and before "not supported".
  for (const action of ["case_transition", "gig", "guard_unknown_action"]) await refuses(action, { id: "bad id" }, "Invalid record ID.");
  // The retired gig actions come before the upload rule; the upload rule before "not supported".
  await refuses("gig", { proof_id: "PROOF-X" }, RETIRED);
  await refuses("guard_unknown_action", { proof_id: "PROOF-X" }, "Only the POH of a client-account order can be uploaded.");
  await refuses("contact", { payment_proof_id: "PROOF-X" }, "Only the POH of a client-account order can be uploaded.");
});

test("lifecycle: Project Operations moves a student's lifecycle, with its status event and audit", async () => {
  const sid = "S10030"; // G102: staff-omar coordinates it
  assert.equal(dbRow("SELECT lifecycle FROM students WHERE id=?", sid).lifecycle, "Active");
  as(omar);
  await refuses("lifecycle", { student_id: sid, status: "Paused", reason: "Family travel" }, ROLE);
  as(people.projectOps);
  await refuses("lifecycle", { student_id: sid, status: "Paused" }, "Student and lifecycle reason are required.");
  await refuses("lifecycle", { student_id: sid, status: "Graduated", reason: "Typo" }, "Invalid lifecycle status.");
  await refuses("lifecycle", { student_id: sid, status: "Graduate Closed", reason: "Done" }, "Graduate closure requires a calculated qualifying graduation result.");
  await refuses("lifecycle", { student_id: sid, status: "Withdrawn", reason: "Left" }, "Withdrawal requires a recorded approved Ministry decision.");
  // Closing needs every open action resolved: the seeded weekly task is still open.
  await refuses("lifecycle", { student_id: sid, status: "Non-Graduate Closed", reason: "Ended" }, "Resolve every open action before closure.");

  const paused = await changesOf(() => ok("lifecycle", { student_id: sid, status: "Paused", reason: "Family travel", request_id: "guard-lifecycle-1" }));
  assert.deepEqual(shape(paused.diff), { audit_events: [1, 0, 0], student_status_events: [1, 0, 0], students: [0, 1, 0] });
  const [student] = paused.diff.students.changed;
  assert.deepEqual(changedColumns(student), ["lifecycle"]);
  assert.deepEqual([student.before.lifecycle, student.after.lifecycle], ["Active", "Paused"]);
  const [event] = paused.diff.student_status_events.added;
  assert.match(event.id, /^STATUS-/);
  assert.deepEqual(
    [event.student_id, event.dimension, event.previous, event.value, event.actor, event.reason],
    [sid, "Lifecycle", "Active", "Paused", people.projectOps.id, "Family travel"],
  );
  isoNow(event.created_at);
  const audit = assertAudit(paused.diff.audit_events.added[0], {
    actor: people.projectOps.id,
    action: "lifecycle",
    // FINDING (25 December 2026): the audit's entity is a fresh random ID, not
    // the student; the student is only in the value.
    entity: /^EV-/,
    valueKeys: ["action", "student_id", "status", "reason"],
    previousKeys: studentAuditKeys(),
    reason: "Family travel",
    request: "guard-lifecycle-1",
  });
  assert.equal(audit.value.student_id, sid);
  assert.deepEqual([audit.previous.lifecycle, audit.previous.group_status, audit.previous.coordinator], ["Active", "Active", omar.id]);
  assert.ok(!("national_id" in audit.previous), "the national ID never reaches the audit");

  // Withdrawn, with the Ministry's approval: the open tasks close and the
  // student's open services leave the reviewers' queues; an approved one keeps its reviewer.
  dbExec("INSERT INTO withdrawal_decisions VALUES(?,?,?,?,?,?,?,?)", "WD-GUARD-1", sid, "MIN-GUARD-1", "Approved", "Moved abroad", at(-1), "owner", at(-1));
  for (const [id, slot, status] of [["SLK-GUARD-W1", 1, "Pending"], ["SLK-GUARD-W2", 2, "Locked"]])
    dbExec(
      "INSERT INTO service_links(id,student_id,slot,url,normalized_url,platform,qc_status,qc_actor,submitted_at,updated_at) VALUES(?,?,?,?,?,'Kafiil',?,'staff-quality',?,?)",
      id, sid, slot, `https://kafiil.com/services/${id}`, `kafiil.com/services/${id}`, status, at(-3), at(-3),
    );
  const openTasks = dbRows("SELECT id FROM tasks WHERE student_id=? AND status='Open'", sid).map((r) => r.id);
  assert.equal(openTasks.length, 1);
  const withdrawn = await changesOf(() => ok("lifecycle", { student_id: sid, status: "Withdrawn", reason: "Ministry approved the withdrawal" }));
  assert.deepEqual(shape(withdrawn.diff), { audit_events: [1, 0, 0], service_links: [0, 1, 0], student_status_events: [1, 0, 0], students: [0, 1, 0], tasks: [0, 1, 0] });
  assert.deepEqual([withdrawn.diff.students.changed[0].after.lifecycle, withdrawn.diff.student_status_events.added[0].previous], ["Withdrawn", "Paused"]);
  const [task] = withdrawn.diff.tasks.changed;
  assert.deepEqual([task.after.id, changedColumns(task), task.after.status], [openTasks[0], ["status"], "Closed"]);
  const [link] = withdrawn.diff.service_links.changed;
  assert.deepEqual([link.after.id, changedColumns(link), link.after.qc_actor], ["SLK-GUARD-W1", ["qc_actor", "updated_at"], null]);
  assert.equal(dbRow("SELECT qc_actor FROM service_links WHERE id='SLK-GUARD-W2'").qc_actor, "staff-quality");
});

test("milestone: a coach sets a student's coaching milestone, and the coaching state follows", async () => {
  const sid = "S10003"; // G101, coached by staff-coach
  assert.deepEqual(Object.values(dbRow("SELECT milestone,coaching FROM students WHERE id=?", sid)), [3, "In Progress"]);
  as(sara);
  await refuses("milestone", { student_id: sid, milestone: 4 }, ROLE);
  as(coach);
  for (const milestone of [9, -1, 2.5, "four"]) await refuses("milestone", { student_id: sid, milestone }, "Milestone must be between 0 and 8.");
  await refuses("milestone", { milestone: 4 }, "Milestone must be between 0 and 8.");

  const done = await changesOf(() => ok("milestone", { student_id: sid, milestone: 8 }));
  assert.deepEqual(shape(done.diff), { audit_events: [1, 0, 0], student_status_events: [1, 0, 0], students: [0, 1, 0] });
  const [student] = done.diff.students.changed;
  assert.deepEqual(changedColumns(student), ["coaching", "milestone"]);
  assert.deepEqual([student.after.milestone, student.after.coaching], [8, "Coaching Complete"]);
  const [event] = done.diff.student_status_events.added;
  assert.deepEqual(
    [event.student_id, event.dimension, event.previous, event.value, event.actor, event.reason],
    [sid, "Coaching milestone", "3", "8", coach.id, "Coach milestone update"],
  );
  assertAudit(done.diff.audit_events.added[0], { actor: coach.id, action: "milestone", entity: /^EV-/, valueKeys: ["action", "student_id", "milestone"] });

  // Zero, sent as text, with a reason: Not Started, and the reason is kept on the event and the audit.
  const reset = await changesOf(() => ok("milestone", { student_id: sid, milestone: "0", reason: "Restarting after a pause" }));
  assert.deepEqual([reset.diff.students.changed[0].after.milestone, reset.diff.students.changed[0].after.coaching], [0, "Not Started"]);
  assert.deepEqual([reset.diff.student_status_events.added[0].previous, reset.diff.student_status_events.added[0].reason], ["8", "Restarting after a pause"]);
  assertAudit(reset.diff.audit_events.added[0], {
    actor: coach.id,
    action: "milestone",
    entity: /^EV-/,
    valueKeys: ["action", "student_id", "milestone", "reason"],
    reason: "Restarting after a pause",
  });
  dbExec("UPDATE students SET milestone=3,coaching='In Progress' WHERE id=?", sid);
});

test("task_bank: Project Operations adds a task to the bank on a controlled platform", async () => {
  const entry = { id: "TB-GUARD-1", track: "Data Analysis", title: "Pivot table clean-up", platform: "Nafezly", value: 7.5 };
  as(sara);
  await refuses("task_bank", entry, ROLE);
  as(people.projectOps);
  const message = "Track, task, controlled platform and positive value are required.";
  await refuses("task_bank", { ...entry, platform: "Upwork" }, message);
  await refuses("task_bank", { ...entry, value: 0 }, message);
  await refuses("task_bank", { ...entry, track: " " }, message);

  const added = await changesOf(() => ok("task_bank", { ...entry, value: "7.5" }));
  assert.deepEqual(shape(added.diff), { audit_events: [1, 0, 0], task_bank: [1, 0, 0] });
  const [row] = added.diff.task_bank.added;
  isoNow(row.created_at);
  assert.deepEqual({ ...row, created_at: null }, { ...entry, active: 1, created_by: people.projectOps.id, created_at: null });
  const audit = assertAudit(added.diff.audit_events.added[0], {
    actor: people.projectOps.id,
    action: "task_bank",
    entity: "TB-GUARD-1",
    valueKeys: ["action", "id", "track", "title", "platform", "value"],
  });
  assert.equal(audit.value.value, "7.5", "the audit keeps the value as it was sent; the row holds the number");
  // The same track and title again is a duplicate, refused by the database.
  await refuses(
    "task_bank",
    { ...entry, id: "TB-GUARD-2", platform: "Kafeel" },
    "A duplicate record or concurrent assignment was blocked. Refresh and review the existing record.",
    409,
  );
  // Without an ID the row gets the default one, which starts "EV-" whatever the action.
  const unnamed = await changesOf(() => ok("task_bank", { track: "Graphic Design", title: "Story highlight covers", platform: "Khamsat", value: 6 }));
  assert.match(unnamed.diff.task_bank.added[0].id, /^EV-/);
  assert.equal(unnamed.diff.audit_events.added[0].entity_id, unnamed.diff.task_bank.added[0].id);
});

test("refund_credit: Higher Board gives back a cancelled gig's credit once, to the exact amount charged", async () => {
  const student = "S10060"; // G103
  dbExec("INSERT INTO accounts(id,platform,label,status,credits) VALUES(?,?,?,?,?)", "ACC-GUARD-R1", "Kafeel", "guard-refund-1@example.org", "Assigned", 30);
  dbExec("INSERT INTO accounts(id,platform,label,status,credits) VALUES(?,?,?,?,?)", "ACC-GUARD-R2", "Nafezly", "guard-refund-2@example.org", "Available", 5);
  const gig = (id, account, status, value) =>
    dbExec(
      "INSERT INTO gigs(id,student_id,account_id,platform,title,value,currency,status,due,created_at) VALUES(?,?,?,?,?,?,'USD',?,?,?)",
      id, student, account, account === "ACC-GUARD-R2" ? "Nafezly" : "Kafeel", "Guard gig " + id, value, status, at(5), at(-5),
    );
  gig("GIG-GUARD-R1", "ACC-GUARD-R1", "Cancelled", 20);
  gig("GIG-GUARD-R2", "ACC-GUARD-R2", "Failed", 12.5);
  gig("GIG-GUARD-PAID", "ACC-GUARD-R1", "Paid", 20);
  gig("GIG-GUARD-NOCHARGE", "ACC-GUARD-R1", "Failed", 8);
  gig("GIG-GUARD-NOACCOUNT", null, "Cancelled", 8);
  const debit = (id, account, gigId, delta, balance) =>
    dbExec(
      "INSERT INTO account_credit_ledger(id,account_id,assignment_id,gig_id,delta,balance_after,reason,actor,created_at) VALUES(?,?,NULL,?,?,?,?,'owner',?)",
      id, account, gigId, delta, balance, "Gig order charged", at(-4),
    );
  debit("CR-GUARD-1", "ACC-GUARD-R1", "GIG-GUARD-R1", -20, 30);
  debit("CR-GUARD-2", "ACC-GUARD-R2", "GIG-GUARD-R2", -12.5, 5);
  debit("CR-GUARD-3", "ACC-GUARD-R1", "GIG-GUARD-PAID", -20, 30);
  const credits = () => dbRows("SELECT id,credits,status FROM accounts WHERE id LIKE 'ACC-GUARD-R%' ORDER BY id").map((a) => [a.id, a.credits, a.status]);
  const charged = (gigId) => dbRow("SELECT coalesce(sum(delta),0) n FROM account_credit_ledger WHERE gig_id=?", gigId).n;
  assert.deepEqual(credits(), [["ACC-GUARD-R1", 30, "Assigned"], ["ACC-GUARD-R2", 5, "Available"]]);
  assert.deepEqual([charged("GIG-GUARD-R1"), charged("GIG-GUARD-R2")], [-20, -12.5]);

  as(sara);
  await refuses("refund_credit", { id: "GIG-GUARD-R1", reason: "Client cancelled" }, ROLE);
  // Higher Board's alone: Project Operations is refused too.
  as(people.projectOps);
  await refuses("refund_credit", { id: "GIG-GUARD-R1", reason: "Client cancelled" }, ROLE);
  as(board);
  const notRefundable = "Only a cancelled or failed controlled-account gig can be refunded.";
  await refuses("refund_credit", { id: "GIG-GUARD-PAID", reason: "Client cancelled" }, notRefundable);
  await refuses("refund_credit", { id: "GIG-GUARD-NOACCOUNT", reason: "Client cancelled" }, notRefundable);
  await refuses("refund_credit", { id: "GIG-GUARD-R1" }, "Record the approved refund reason.");
  await refuses("refund_credit", { id: "GIG-GUARD-NOCHARGE", reason: "Client cancelled" }, "No account credit charge is linked to this gig.");

  const refund = await changesOf(() => ok("refund_credit", { id: "GIG-GUARD-R1", reason: "  Client cancelled the order  ", request_id: "guard-refund-1" }));
  assert.deepEqual(shape(refund.diff), { account_credit_ledger: [1, 0, 0], accounts: [0, 1, 0], audit_events: [1, 0, 0] });
  const [account] = refund.diff.accounts.changed;
  assert.deepEqual(changedColumns(account), ["credits", "status"]);
  // An Assigned account cools down once its credit is back.
  assert.deepEqual([account.before.credits, account.after.credits, account.before.status, account.after.status], [30, 50, "Assigned", "Cooldown"]);
  const [entry] = refund.diff.account_credit_ledger.added;
  assert.match(entry.id, /^CR-/);
  assert.deepEqual(
    [entry.account_id, entry.assignment_id, entry.gig_id, entry.delta, entry.balance_after, entry.reason, entry.actor],
    ["ACC-GUARD-R1", null, "GIG-GUARD-R1", 20, 50, "Client cancelled the order", board.id],
  );
  const audit = assertAudit(refund.diff.audit_events.added[0], {
    actor: board.id,
    action: "refund_credit",
    entity: "GIG-GUARD-R1",
    valueKeys: ["action", "id", "reason", "amount"],
    // The ledger keeps the reason trimmed; the audit keeps it as it was sent.
    reason: "  Client cancelled the order  ",
    request: "guard-refund-1",
  });
  assert.equal(audit.value.amount, 20);
  assert.equal(charged("GIG-GUARD-R1"), 0);
  // Once only.
  await refuses("refund_credit", { id: "GIG-GUARD-R1", reason: "Again" }, "This gig credit has already been refunded.");

  // A failed gig on an account that is not Assigned: the credit comes back, the status stays.
  const second = await changesOf(() => ok("refund_credit", { id: "GIG-GUARD-R2", reason: "Order failed" }));
  assert.deepEqual(changedColumns(second.diff.accounts.changed[0]), ["credits"]);
  assert.deepEqual([second.diff.account_credit_ledger.added[0].delta, second.diff.account_credit_ledger.added[0].balance_after], [12.5, 17.5]);
  assert.deepEqual(credits(), [["ACC-GUARD-R1", 50, "Cooldown"], ["ACC-GUARD-R2", 17.5, "Available"]]);
  assert.deepEqual([charged("GIG-GUARD-R1"), charged("GIG-GUARD-R2")], [0, 0]);
});

test("case_transition: a case walks its stages one at a time, and verification is someone else's", async () => {
  const sid = "S10004"; // G101: staff-sara coordinates it, staff-nour supervises it, staff-coach coaches it
  const insertCase = (id, type) =>
    dbExec(
      "INSERT INTO cases(id,student_id,group_id,title,type,severity,status,owner,due,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
      id, sid, "G101", "Guard case " + id, type, "S3 Standard", "Open", sara.id, at(3), at(-1),
    );
  insertCase("CASE-GUARD-1", "Student");
  insertCase("CASE-GUARD-Q", "Quality");
  as(omar);
  await refuses("case_transition", { id: "CASE-GUARD-1", status: "Triaged" }, "Student not found within your assigned scope.");
  as(coach);
  await refuses("case_transition", { id: "CASE-GUARD-1", status: "Triaged" }, "Only the case owner or responsible supervisor can change this case.");
  as(sara);
  await refuses("case_transition", { id: "CASE-GUARD-1", status: "Assigned" }, "Complete the previous case stage first.");
  // A quality case is the Quality Lead's, even for its owner.
  await refuses("case_transition", { id: "CASE-GUARD-Q", status: "Triaged" }, ROLE);

  const triaged = await changesOf(() => ok("case_transition", { id: "CASE-GUARD-1", status: "Triaged", reason: "Called the student", request_id: "guard-case-1" }));
  assert.deepEqual(shape(triaged.diff), { audit_events: [1, 0, 0], case_events: [1, 0, 0], cases: [0, 1, 0] });
  assert.deepEqual(changedColumns(triaged.diff.cases.changed[0]), ["status"]);
  const [event] = triaged.diff.case_events.added;
  assert.match(event.id, /^CASEEV-/);
  assert.deepEqual([event.case_id, event.status, event.actor, event.notes], ["CASE-GUARD-1", "Triaged", sara.id, "Called the student"]);
  const audit = assertAudit(triaged.diff.audit_events.added[0], {
    actor: sara.id,
    action: "case_transition",
    entity: "CASE-GUARD-1",
    valueKeys: ["action", "id", "status", "reason"],
    previousKeys: Object.keys(dbRow("SELECT * FROM cases WHERE id='CASE-GUARD-1'")),
    reason: "Called the student",
    request: "guard-case-1",
  });
  assert.equal(audit.previous.status, "Open");

  for (const status of ["Assigned", "In Progress", "Waiting"]) {
    const step = await changesOf(() => ok("case_transition", { id: "CASE-GUARD-1", status }));
    assert.equal(step.diff.case_events.added[0].notes, "Case stage updated");
  }
  await refuses("case_transition", { id: "CASE-GUARD-1", status: "Resolved", resolution: "Rebooked the session" }, "Resolution, root cause and preventive action are required.");
  const closing = { resolution: "Rebooked the session", root_cause: "Clash with an exam", prevention: "Check the exam calendar first" };
  const resolved = await changesOf(() => ok("case_transition", { id: "CASE-GUARD-1", status: "Resolved", ...closing }));
  assert.deepEqual(changedColumns(resolved.diff.cases.changed[0]), ["prevention", "resolution", "root_cause", "status"]);
  assert.equal(resolved.diff.case_events.added[0].notes, "Rebooked the session");
  await refuses("case_transition", { id: "CASE-GUARD-1", status: "Verified", ...closing }, "Verification requires another authorized staff member.");
  as(nour);
  const verified = await changesOf(() => ok("case_transition", { id: "CASE-GUARD-1", status: "Verified", ...closing }));
  assert.deepEqual(changedColumns(verified.diff.cases.changed[0]), ["status", "verifier"]);
  assert.equal(verified.diff.cases.changed[0].after.verifier, nour.id);
  as(sara);
  // Closing asks for the resolution again, though the case already holds it.
  await refuses("case_transition", { id: "CASE-GUARD-1", status: "Closed" }, "Resolution, root cause and preventive action are required.");
  await ok("case_transition", { id: "CASE-GUARD-1", status: "Closed", ...closing });
  assert.deepEqual(Object.values(dbRow("SELECT status,verifier,resolution FROM cases WHERE id='CASE-GUARD-1'")), ["Closed", nour.id, "Rebooked the session"]);
  await refuses("case_transition", { id: "CASE-GUARD-1", status: "Closed", ...closing }, "Complete the previous case stage first.");
  assert.equal(dbRow("SELECT count(*) n FROM case_events WHERE case_id='CASE-GUARD-1'").n, 7);
});

test("saved_view: anyone on the staff saves a filter under a name, and saving it again replaces the filters", async () => {
  as(stranger);
  await refuses(
    "saved_view",
    { module: "students", name: "Critical students", filters: { risk: "Critical" } },
    "Your account has not been added to this staff workspace. Ask an administrator for access.",
  );
  as(sara);
  const required = "Module, name and filters are required.";
  await refuses("saved_view", { module: "students", name: "Critical students", filters: "risk=Critical" }, required);
  await refuses("saved_view", { module: " ", name: "Critical students", filters: { risk: "Critical" } }, required);
  await refuses("saved_view", { module: "students", name: "Huge", filters: { text: "x".repeat(4000) } }, "Saved view filters are too large.");

  const first = await changesOf(() => ok("saved_view", { module: "students", name: "Critical students", filters: { risk: "Critical", group: "G101" } }));
  assert.deepEqual(shape(first.diff), { audit_events: [1, 0, 0], saved_views: [1, 0, 0] });
  const [view] = first.diff.saved_views.added;
  assert.match(view.id, /^EV-/);
  isoNow(view.created_at);
  assert.deepEqual([view.user_id, view.module, view.name, view.filters], [sara.id, "students", "Critical students", JSON.stringify({ risk: "Critical", group: "G101" })]);
  assertAudit(first.diff.audit_events.added[0], { actor: sara.id, action: "saved_view", entity: view.id, valueKeys: ["action", "module", "name", "filters"] });

  const again = await changesOf(() => ok("saved_view", { module: "students", name: "Critical students", filters: { risk: "At Risk" } }));
  assert.deepEqual(shape(again.diff), { audit_events: [1, 0, 0], saved_views: [0, 1, 0] });
  assert.deepEqual(changedColumns(again.diff.saved_views.changed[0]), ["filters"]);
  // FINDING (25 December 2026): on a replace the audit names a new random ID
  // that no saved view has; the saved view keeps its first ID.
  assert.notEqual(again.diff.audit_events.added[0].entity_id, view.id);
  assert.equal(dbRow("SELECT count(*) n FROM saved_views WHERE id=?", again.diff.audit_events.added[0].entity_id).n, 0);
  // There is no role gate: a coach saves a view of the same name, and it is their own.
  as(coach);
  const theirs = await changesOf(() => ok("saved_view", { module: "students", name: "Critical students", filters: { risk: "Critical" } }));
  assert.deepEqual(shape(theirs.diff), { audit_events: [1, 0, 0], saved_views: [1, 0, 0] });
  assert.equal(theirs.diff.saved_views.added[0].user_id, coach.id);
});

test("account_repeat_purchases: the keepers of the accounts buy a service again with spare accounts, and no credit moves", async () => {
  // X is in a service group with one approved Kafiil service, bought through
  // A. B1 and B2 each buy from one student of another group and have a place left.
  const group = dbRow("SELECT * FROM groups WHERE id='G101'"); // staff-sara's
  const cols = Object.keys(group);
  dbExec(`INSERT INTO groups(${cols.join(",")}) VALUES(${cols.map(() => "?").join(",")})`, ...cols.map((c) => (c === "id" ? "DKH5_DRT2_S1" : group[c])));
  const [x, y1, y2] = ["S10101", "S10126", "S10127"]; // y1 and y2 are in G106, staff-omar's
  const profiles = dbRows("SELECT id,group_id,job_profile FROM students WHERE id IN (?,?,?)", x, y1, y2);
  dbExec("UPDATE students SET group_id='DKH5_DRT2_S1',job_profile='Guard repeat X' WHERE id=?", x);
  dbExec("UPDATE students SET job_profile='Guard repeat Y1' WHERE id=?", y1);
  dbExec("UPDATE students SET job_profile='Guard repeat Y2' WHERE id=?", y2);
  // Every other account is out of the pool for this test, so the plan is only these three.
  const parked = dbRows("SELECT id FROM accounts WHERE status='Available'").map((a) => a.id);
  dbExec(`UPDATE accounts SET status='Under Review' WHERE id IN (${parked.map(() => "?").join(",")})`, ...parked);
  const linkedAt = at(-2);
  for (const [account, credits, coordinator] of [["ACC-GUARD-A", 10, sara.id], ["ACC-GUARD-B1", 12.5, omar.id], ["ACC-GUARD-B2", 15, omar.id]])
    dbExec(
      "INSERT INTO accounts(id,platform,label,status,credits,coordinator_id) VALUES(?,?,?,?,?,?)",
      account, "Kafeel", account.toLowerCase() + "@example.org", "Available", credits, coordinator,
    );
  for (const [id, student, account] of [["SLK-GUARD-R1", x, "ACC-GUARD-A"], ["SLK-GUARD-R2", y1, "ACC-GUARD-B1"], ["SLK-GUARD-R3", y2, "ACC-GUARD-B2"]]) {
    dbExec(
      "INSERT INTO service_links(id,student_id,slot,url,normalized_url,platform,auto_status,qc_status,qc_actor,qc_at,account_id,submitted_at,updated_at) VALUES(?,?,1,?,?,'Kafiil','Valid','Locked','staff-quality',?,?,?,?)",
      id, student, `https://kafiil.com/services/${id}`, `kafiil.com/services/${id}`, linkedAt, account, linkedAt, linkedAt,
    );
    dbExec("UPDATE accounts SET student_id=?,service_link_id=?,linked_at=? WHERE id=?", student, id, linkedAt, account);
  }
  const mine = "id IN ('ACC-GUARD-A','ACC-GUARD-B1','ACC-GUARD-B2')";
  const credits = () => dbRows(`SELECT id,credits FROM accounts WHERE ${mine} ORDER BY id`).map((a) => [a.id, a.credits]);
  const ledger = () => dbRow(`SELECT count(*) n FROM account_credit_ledger WHERE account_${mine}`).n;
  const before = [["ACC-GUARD-A", 10], ["ACC-GUARD-B1", 12.5], ["ACC-GUARD-B2", 15]];
  assert.deepEqual([credits(), ledger()], [before, 0]);

  // A coordinator, and a supervisor of another team, may not run it.
  for (const person of [sara, nour]) {
    as(person);
    await refuses("account_repeat_purchases", {}, SWEEP);
    await refuses("account_repeat_purchases", { preview: true }, SWEEP);
  }
  // The Service Team's supervisor keeps the accounts.
  as(people.serviceSupervisor);
  const summary = (planned, students, linked, skipped, kafeel) => ({ planned, students, linked, refused: 0, skipped, on: { Kafeel: kafeel, Nafezly: 0 } });
  // The main rule: a student whose three cannot all be found gets none. With
  // B2 out of the pool, X (short of two) is skipped and nothing is spent.
  dbExec("UPDATE accounts SET status='Under Review' WHERE id='ACC-GUARD-B2'");
  {
    const { result, diff } = await changesOf(() => send("account_repeat_purchases", {}));
    assert.deepEqual(result.body, { ok: true, preview: false, ...summary(0, 0, 0, 1, 0) });
    // FINDING (25 December 2026): a run that links nothing still writes its audit row.
    assert.deepEqual(shape(diff), { audit_events: [1, 0, 0] });
  }
  dbExec("UPDATE accounts SET status='Available' WHERE id='ACC-GUARD-B2'");
  // A preview plans and writes nothing, not even an audit row.
  {
    const { result, diff } = await changesOf(() => send("account_repeat_purchases", { preview: true }));
    assert.deepEqual(result.body, { ok: true, preview: true, ...summary(2, 1, 0, 0, 2) });
    assert.deepEqual(shape(diff), {});
  }
  const run = await changesOf(() => send("account_repeat_purchases", { request_id: "guard-repeat-1" }));
  assert.deepEqual(run.result.body, { ok: true, preview: false, ...summary(2, 1, 2, 0, 2) });
  // Each link is its own save, then the run's audit row: not one batch.
  assert.deepEqual(shape(run.diff), { accounts: [0, 2, 0], audit_events: [3, 0, 0], notifications: [2, 0, 0] });
  for (const change of run.diff.accounts.changed) {
    assert.ok(["ACC-GUARD-B1", "ACC-GUARD-B2"].includes(change.after.id));
    assert.deepEqual(changedColumns(change), ["coordinator_2_id", "coordinator_id", "linked_at", "service_link_id", "student_id"]);
    // X becomes the account's first student; the account's own student keeps
    // their service, and their coordinator moves to the second place.
    assert.deepEqual(
      [change.after.student_id, change.after.service_link_id, change.after.coordinator_id, change.after.coordinator_2_id, change.after.linked_by],
      [x, "SLK-GUARD-R1", sara.id, omar.id, null],
    );
    isoNow(change.after.linked_at);
  }
  assert.deepEqual(
    run.diff.notifications.added.map((n) => [n.recipient, n.entity_type, n.entity_id, n.severity, n.source]).sort(),
    ["ACC-GUARD-B1", "ACC-GUARD-B2"].map((a) => [sara.id, "student", x, "Information", `account-repeat:${a}:SLK-GUARD-R1`]),
  );
  const linkAudits = run.diff.audit_events.added.filter((a) => a.action === "account_link");
  assert.deepEqual(linkAudits.map((a) => a.entity_id).sort(), ["ACC-GUARD-B1", "ACC-GUARD-B2"]);
  for (const a of linkAudits) {
    const { value } = assertAudit(a, {
      actor: people.serviceSupervisor.id,
      action: "account_link",
      entity: a.entity_id,
      valueKeys: ["student_id", "service_link_id", "coordinator_id", "platform", "repeat"],
    });
    assert.deepEqual(value, { student_id: x, service_link_id: "SLK-GUARD-R1", coordinator_id: sara.id, platform: "Kafeel", repeat: true });
  }
  const { value } = assertAudit(run.diff.audit_events.added.find((a) => a.action === "account_repeat_purchases"), {
    actor: people.serviceSupervisor.id,
    action: "account_repeat_purchases",
    entity: "accounts",
    valueKeys: ["planned", "students", "linked", "refused", "skipped", "on"],
    request: "guard-repeat-1",
  });
  assert.deepEqual(value, summary(2, 1, 2, 0, 2));
  // Credit does not move with a repeat purchase: the same figures, no ledger row.
  assert.deepEqual([credits(), ledger()], [before, 0]);
  // Each service keeps the account it had.
  assert.deepEqual(
    dbRows("SELECT account_id FROM service_links WHERE id LIKE 'SLK-GUARD-R%' ORDER BY id").map((l) => l.account_id),
    ["ACC-GUARD-A", "ACC-GUARD-B1", "ACC-GUARD-B2"],
  );
  // X holds three now: nothing more is planned. The same key again is a replay.
  assert.deepEqual((await send("account_repeat_purchases", { preview: true })).body, { ok: true, preview: true, ...summary(0, 0, 0, 0, 0) });
  const replay = await changesOf(() => send("account_repeat_purchases", { request_id: "guard-repeat-1" }));
  assert.deepEqual([replay.result.body, shape(replay.diff)], [{ ok: true, replayed: true }, {}]);

  // Put back what the rest of this file expects: the pool and the students.
  dbExec(`UPDATE accounts SET status='Retired' WHERE ${mine}`);
  dbExec(`UPDATE accounts SET status='Available' WHERE id IN (${parked.map(() => "?").join(",")})`, ...parked);
  for (const p of profiles) dbExec("UPDATE students SET group_id=?,job_profile=? WHERE id=?", p.group_id, p.job_profile, p.id);
});

/** A copy of G101 (staff-sara's) whose learners have all finished: one graduate, one withdrawn, one not graduated. */
function finishedGroup(id) {
  const group = dbRow("SELECT * FROM groups WHERE id='G101'");
  const cols = Object.keys(group);
  dbExec(`INSERT INTO groups(${cols.join(",")}) VALUES(${cols.map(() => "?").join(",")})`, ...cols.map((c) => (c === "id" ? id : c === "name" ? "Guard group " + id : group[c])));
  const learners = [[`${id}-S1`, "Laila Guard", "Graduate Closed"], [`${id}-S2`, "Samy Guard", "Withdrawn"], [`${id}-S3`, "Rana Guard", "Non-Graduate Closed"]];
  for (const [sid, name, lifecycle] of learners)
    dbExec(
      "INSERT INTO students(id,name,group_id,email,phone,lifecycle,engagement,coaching,milestone,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
      sid, name, id, sid.toLowerCase() + "@example.com", "", lifecycle, "Active", "In Progress", 3, at(-30),
    );
  return learners.map(([sid]) => sid);
}

test("group_close: Project Operations closes a finished group with a reconciliation snapshot", async () => {
  const [graduate, withdrawn, other] = finishedGroup("GUARD-G1");
  dbExec("INSERT INTO certificates VALUES(?,?,?,?,?,?,?,?)", "CERT-GUARD-1", graduate, "Completion", "Issued", "CERT-GUARD-REF-1", "owner", at(-2), at(-2));
  const close = { id: "GUARD-G1", reason: "Round finished" };
  as(sara);
  await refuses("group_close", close, ROLE);
  as(people.projectOps);
  await refuses("group_close", { id: "GUARD-G1" }, "An active group and closure reason are required.");
  // Every learner, action, case and gig must be finished first, in this order.
  dbExec("UPDATE students SET lifecycle='Paused' WHERE id=?", other);
  await refuses("group_close", close, "Close or transfer every active or paused learner before group closure.");
  dbExec("UPDATE students SET lifecycle='Non-Graduate Closed' WHERE id=?", other);
  dbExec("INSERT INTO tasks VALUES(?,?,?,?,?,?,?,?,?,?)", "TSK-GUARD-G1", withdrawn, "Return the laptop", sara.id, at(2), "Follow-up", "Normal", "Open", "guard-task-g1", at(-1));
  await refuses("group_close", close, "Resolve all open student actions before group closure.");
  dbExec("UPDATE tasks SET status='Completed' WHERE id='TSK-GUARD-G1'");
  dbExec(
    "INSERT INTO cases(id,student_id,group_id,title,type,severity,status,owner,due,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
    "CASE-GUARD-G1", graduate, "GUARD-G1", "Certificate name spelling", "Student", "S3 Standard", "Open", sara.id, at(2), at(-1),
  );
  await refuses("group_close", close, "Close all student cases before group closure.");
  dbExec("UPDATE cases SET status='Closed' WHERE id='CASE-GUARD-G1'");
  dbExec(
    "INSERT INTO gigs(id,student_id,platform,title,value,currency,status,due,created_at) VALUES(?,?,?,?,?,'USD',?,?,?)",
    "GIG-GUARD-G1", graduate, "Kafeel", "Logo refresh", 15, "Gig Opened", at(3), at(-3),
  );
  await refuses("group_close", close, "Resolve all active gigs before group closure.");
  dbExec("UPDATE gigs SET status='Cancelled' WHERE id='GIG-GUARD-G1'");

  const closed = await changesOf(() => ok("group_close", { id: "GUARD-G1", reason: "  Round finished  ", request_id: "guard-close-1" }));
  assert.deepEqual(shape(closed.diff), { audit_events: [1, 0, 0], group_closures: [1, 0, 0], groups: [0, 1, 0] });
  assert.deepEqual([changedColumns(closed.diff.groups.changed[0]), closed.diff.groups.changed[0].after.status], [["status"], "Closed"]);
  const [closure] = closed.diff.group_closures.added;
  assert.match(closure.id, /^GCL-/);
  assert.deepEqual([closure.group_id, closure.action, closure.reason, closure.actor], ["GUARD-G1", "Closed", "Round finished", people.projectOps.id]);
  isoNow(closure.created_at);
  const snapshot = JSON.parse(closure.snapshot);
  isoNow(snapshot.captured_at);
  assert.deepEqual({ ...snapshot, captured_at: null }, { students: 3, graduates: 1, non_graduates: 1, withdrawn: 1, certificates: 1, captured_at: null });
  assertAudit(closed.diff.audit_events.added[0], {
    actor: people.projectOps.id,
    action: "group_close",
    entity: "GUARD-G1",
    valueKeys: ["action", "id", "reason"],
    // The closure keeps the reason trimmed; the audit keeps it as it was sent.
    reason: "  Round finished  ",
    request: "guard-close-1",
  });

  // After closing: the group cannot be closed again nor given a session. Its
  // students are not read-only yet: a task can still be opened for one.
  await refuses("group_close", close, "An active group and closure reason are required.");
  await refuses("session", { group_id: "GUARD-G1", title: "Week 1", starts_at: at(3), week: 1 }, "Choose an active group.");
  const late = await changesOf(() => ok("task", { student_id: graduate, title: "Send the certificate copy", due: at(4) }));
  assert.deepEqual(shape(late.diff), { audit_events: [1, 0, 0], tasks: [1, 0, 0] });
});

test("group_archive: a closed group is archived, and its students become read-only", async () => {
  const [graduate, , other] = finishedGroup("GUARD-G2");
  as(people.projectOps);
  await ok("group_close", { id: "GUARD-G2", reason: "Round finished" });
  // A task opened after closing, to try completing once the group is archived.
  await ok("task", { student_id: graduate, title: "Send the certificate copy", due: at(4), request_id: "guard-g2-task" });
  const taskId = dbRow("SELECT entity_id FROM audit_events WHERE request_id='guard-g2-task'").entity_id;
  // A group set to Closed by hand, with no closure snapshot.
  finishedGroup("GUARD-G3");
  dbExec("UPDATE groups SET status='Closed' WHERE id='GUARD-G3'");

  as(sara);
  await refuses("group_archive", { id: "GUARD-G2", reason: "Filed" }, ROLE);
  as(people.projectOps);
  await refuses("group_archive", { id: "G101", reason: "Filed" }, "Only a closed group can be archived.");
  // A missing reason gets the same message as a group that is not closed.
  await refuses("group_archive", { id: "GUARD-G2" }, "Only a closed group can be archived.");
  await refuses("group_archive", { id: "GUARD-G3", reason: "Filed" }, "The closure reconciliation snapshot is missing.");

  const archived = await changesOf(() => ok("group_archive", { id: "GUARD-G2", reason: " Filed for the Ministry ", request_id: "guard-archive-1" }));
  assert.deepEqual(shape(archived.diff), { audit_events: [1, 0, 0], group_closures: [1, 0, 0], groups: [0, 1, 0] });
  assert.deepEqual([changedColumns(archived.diff.groups.changed[0]), archived.diff.groups.changed[0].after.status], [["status"], "Archived"]);
  const [archive] = archived.diff.group_closures.added;
  assert.match(archive.id, /^GCL-/);
  assert.deepEqual([archive.group_id, archive.action, archive.reason, archive.actor], ["GUARD-G2", "Archived", "Filed for the Ministry", people.projectOps.id]);
  const snapshot = JSON.parse(archive.snapshot);
  isoNow(snapshot.captured_at);
  assert.deepEqual({ ...snapshot, captured_at: null }, { archived_from: "Closed", captured_at: null });
  assertAudit(archived.diff.audit_events.added[0], {
    actor: people.projectOps.id,
    action: "group_archive",
    entity: "GUARD-G2",
    valueKeys: ["action", "id", "reason"],
    reason: " Filed for the Ministry ",
    request: "guard-archive-1",
  });
  await refuses("group_archive", { id: "GUARD-G2", reason: "Again" }, "Only a closed group can be archived.");

  // After archiving: any action that names one of its students is refused,
  // for everyone who can see them and before any role gate (a coordinator is
  // told "read-only", not "your role"); someone out of scope is told the
  // student is not found.
  const readOnly = "Archived groups are read-only.";
  for (const person of [people.projectOps, people.admin, sara]) {
    as(person);
    await refuses("task", { student_id: graduate, title: "One more", due: at(4) }, readOnly);
    await refuses("lifecycle", { student_id: other, status: "Paused", reason: "Back for a resit" }, readOnly);
    await refuses("contact", { student_id: graduate }, readOnly);
    await refuses("milestone", { student_id: graduate, milestone: 4 }, readOnly);
  }
  as(omar);
  await refuses("task", { student_id: graduate, title: "One more", due: at(4) }, "Student not found within your assigned scope.");
  as(people.projectOps);
  await refuses("session", { group_id: "GUARD-G2", title: "Week 1", starts_at: at(3), week: 1 }, "Choose an active group.");
  await refuses("group_close", { id: "GUARD-G2", reason: "Again" }, "An active group and closure reason are required.");
  // FINDING (25 December 2026): "read-only" is checked only for a student_id
  // in the body. A task of an archived student can still be completed by its
  // record ID, and a case can still be opened on the archived group itself.
  const completed = await changesOf(() => ok("complete_task", { id: taskId }));
  assert.deepEqual(shape(completed.diff), { audit_events: [1, 0, 0], tasks: [0, 1, 0] });
  assert.equal(completed.diff.tasks.changed[0].after.status, "Completed");
  const opened = await changesOf(() => ok("case", { group_id: "GUARD-G2", title: "Archive follow-up", due: at(5), notes: "Check the archived files" }));
  assert.equal(opened.diff.cases.added[0].group_id, "GUARD-G2");
});
