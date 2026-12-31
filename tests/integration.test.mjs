import test, { after } from "node:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import { build } from "esbuild";
import { startPostgresTestDatabase } from "./helpers/postgres-test-db.mjs";
const testDirectory = fs.mkdtempSync(join(tmpdir(), "depi-test-"));
after(() => fs.rmSync(testDirectory, { recursive: true, force: true }));
// DEPI_TEST_BACKEND=postgres runs the same service tests against a disposable
// PostgreSQL server with the Supabase migrations applied; the default keeps the
// fast in-memory SQLite mirror of the D1 schema.
const backend = ["postgres", "postgres-rpc"].includes(process.env.DEPI_TEST_BACKEND)
  ? process.env.DEPI_TEST_BACKEND
  : "sqlite";
const onPostgres = backend !== "sqlite";
let sqlite = null;
let postgresHandle = null;
if (backend === "sqlite") {
  sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys=ON");
  for (const file of fs
    .readdirSync("drizzle")
    .filter((f) => f.endsWith(".sql"))
    .sort())
    sqlite.exec(fs.readFileSync("drizzle/" + file, "utf8"));
} else {
  postgresHandle = await startPostgresTestDatabase({ transport: backend === "postgres-rpc" ? "rpc" : "postgres" });
  after(() => postgresHandle.stop());
}
let current = { id: "owner", email: "owner@example.com" };
globalThis.__testSupabaseUser = () => ({
  id: current.id,
  email: current.email,
  user_metadata: { full_name: current.email },
});
const supabaseAuthMock = {
  name: "test-supabase-auth",
  setup(build) {
    build.onResolve({ filter: /supabase\/server$/ }, () => ({
      path: "supabase-server",
      namespace: "auth-mock",
    }));
    build.onLoad({ filter: /.*/, namespace: "auth-mock" }, () => ({
      // The sign-in route's client too, answered by a test's own function (globalThis.__testSignIn).
      contents:
        "export const getSupabaseUser=async()=>globalThis.__testSupabaseUser();export const isSupabaseConfigured=()=>true;export const createSupabaseServerClient=async()=>({auth:{signInWithPassword:async(a)=>globalThis.__testSignIn(a)}})",
      loader: "js",
    }));
  },
};
const query = (sql, args = []) => ({
  sql,
  args,
  bind(...v) {
    return query(sql, v);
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
const sqliteDatabase = {
    prepare: query,
    async batch(jobs) {
      sqlite.exec("BEGIN");
      try {
        const r = [];
        for (const j of jobs)
          r.push(/^SELECT/i.test(j.sql.trim()) ? await j.all() : await j.run());
        sqlite.exec("COMMIT");
        return r;
      } catch (e) {
        sqlite.exec("ROLLBACK");
        throw e;
      }
    },
};
const DB = backend === "sqlite" ? sqliteDatabase : postgresHandle.db;
globalThis.__testEnv = { DB, BUCKET: {}, LOCAL_DATA_FALLBACK: "1" };
const dbRow = async (sql, ...args) => DB.prepare(sql).bind(...args).first();
const dbRows = async (sql, ...args) => (await DB.prepare(sql).bind(...args).all()).results;
const dbExec = async (sql, ...args) => DB.prepare(sql).bind(...args).run();
const ROWID = onPostgres ? "ctid" : "rowid";
globalThis.__testHeaders = () =>
  new Headers({
    "oai-authenticated-user-id": current.id,
    "oai-authenticated-user-email": current.email,
  });
await build({
  entryPoints: ["app/api/operations/route.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: join(testDirectory, "operations.mjs"),
  plugins: [
    supabaseAuthMock,
    {
      name: "test-bindings",
      setup(b) {
        b.onResolve(
          { filter: /^(cloudflare:workers|next\/headers)$/ },
          (a) => ({ path: a.path, namespace: "mock" }),
        );
        b.onLoad({ filter: /.*/, namespace: "mock" }, (a) => ({
          contents:
            a.path === "cloudflare:workers"
              ? "export const env=globalThis.__testEnv"
              : "export const headers=async()=>globalThis.__testHeaders()",
          loader: "js",
        }));
      },
    },
  ],
});
const api = await import(pathToFileURL(join(testDirectory, "operations.mjs")).href);
await build({
  entryPoints: ["app/api/program/route.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: join(testDirectory, "program.mjs"),
  plugins: [
    supabaseAuthMock,
    {
      name: "test-bindings",
      setup(b) {
        b.onResolve(
          { filter: /^(cloudflare:workers|next\/headers)$/ },
          (a) => ({ path: a.path, namespace: "mock" }),
        );
        b.onLoad({ filter: /.*/, namespace: "mock" }, (a) => ({
          contents:
            a.path === "cloudflare:workers"
              ? "export const env=globalThis.__testEnv"
              : "export const headers=async()=>globalThis.__testHeaders()",
          loader: "js",
        }));
      },
    },
  ],
});
const programApi = await import(pathToFileURL(join(testDirectory, "program.mjs")).href);
await build({
  entryPoints: ["app/api/import/route.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: join(testDirectory, "import.mjs"),
  plugins: [
    supabaseAuthMock,
    {
      name: "test-bindings",
      setup(b) {
        b.onResolve(
          { filter: /^(cloudflare:workers|next\/headers)$/ },
          (a) => ({ path: a.path, namespace: "mock" }),
        );
        b.onLoad({ filter: /.*/, namespace: "mock" }, (a) => ({
          contents:
            a.path === "cloudflare:workers"
              ? "export const env=globalThis.__testEnv"
              : "export const headers=async()=>globalThis.__testHeaders()",
          loader: "js",
        }));
      },
    },
  ],
});
const importApi = await import(pathToFileURL(join(testDirectory, "import.mjs")).href);
const post = async (action, x = {}) => {
  const r = await api.POST(
    new Request("https://test.local/api/operations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...x }),
    }),
  );
  return await r.json();
};
const check = async (action, x = {}) => {
  const r = await post(action, x);
  assert.equal(r.error, undefined, r.error);
  return r;
};
const programPost = async (action, x = {}) => {
  const response = await programApi.POST(
    new Request("https://test.local/api/program", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...x }),
    }),
  );
  return await response.json();
};
const programCheck = async (action, x = {}) => {
  const result = await programPost(action, x);
  assert.equal(result.error, undefined, result.error);
  return result;
};
const importGet = async (query) => {
  const response = await importApi.GET(new Request("https://test.local/api/import?" + query));
  return await response.json();
};
const importPost = async (payload) => {
  const response = await importApi.POST(
    new Request("https://test.local/api/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  );
  return await response.json();
};
test("full seeded backend workflow and permission gates", async () => {
  await check("setup", { mode: "production" });
  assert.equal((await dbRow("SELECT count(*) n FROM students")).n, 0);
  await check("load_demo_data", { request_id: "load-synthetic-pilot-once" });
  await check("load_demo_data", { request_id: "load-synthetic-pilot-once" });
  assert.equal((await dbRow("SELECT count(*) n FROM students")).n, 1000);
  assert.equal((await dbRow("SELECT count(*) n FROM tasks")).n, 1000);
  const data = await (await api.GET()).json();
  assert.equal(data.students.length, 1000);
  assert.equal(data.workspaceMode, "demo");
  assert.equal(data.students[0].graduation, "0/3");
  assert.ok(data.students[0].next_task);
  let r = await post("contact", { student_id: "S10001" });
  assert.match(r.error, /incomplete/);
  await dbExec("INSERT INTO attachments VALUES(?,?,?,?,?,?,?,?,?)", 
      "PROOF-1",
      "S10001",
      "key1",
      "proof.png",
      "image/png",
      100,
      "hash1",
      "owner",
      new Date().toISOString(),
    );
  await dbExec("INSERT INTO attachments VALUES(?,?,?,?,?,?,?,?,?)", 
      "PROOF-2",
      "S10001",
      "key2",
      "payment.png",
      "image/png",
      100,
      "hash2",
      "owner",
      new Date().toISOString(),
    );
  await dbExec("INSERT INTO attachment_context VALUES(?,?,?,?,?,?,?,?,?,?)", 
      "PROOF-1",
      "G101",
      null,
      null,
      "Supporting evidence",
      "WhatsApp",
      new Date().toISOString(),
      "Test upload",
      "STAFF",
      null,
    );
  const c = {
    student_id: "S10001",
    outcome: "Responded",
    next_action: "Next contact",
    owner: "owner",
    due: "2027-01-01T00:00:00Z",
    occurred_at: new Date().toISOString(),
    channel: "WhatsApp",
    notes: "Talked about the first gig",
    request_id: "contact-once",
  };
  // Neither the comment (2 Nov 2026) nor the screenshot (10 Oct 2026) is required,
  // and since 12 November 2026 a screenshot is refused: only an order's POH is uploaded.
  assert.match((await post("contact", { ...c, proof_id: "PROOF-1", request_id: "contact-with-screenshot" })).error, /Only the POH/);
  await check("contact", { ...c, notes: "", proof_id: "", request_id: "contact-no-comment" });
  assert.equal((await dbRow("SELECT count(*) n FROM contacts WHERE student_id='S10001' AND notes IS NULL")).n, 1, "no comment is stored as none");
  const noShot = { ...c, proof_id: "", request_id: "contact-no-screenshot" };
  await check("contact", noShot);
  assert.equal((await dbRow("SELECT proof_id FROM contacts WHERE notes=? AND proof_id IS NULL LIMIT 1", "Talked about the first gig")).proof_id, null);
  await check("contact", c);
  await check("contact", c);
  assert.equal(
    (await dbRow("SELECT count(*) n FROM contacts WHERE student_id='S10001'")).n,
    3,
    "the contact without a comment, then the two with one, the last recorded once despite the retry",
  );
  // The recorder owns the action, whatever name the form sent.
  const someoneElse = (await dbRow("SELECT id FROM users WHERE id<>'owner' AND active=1")).id;
  await check("task", { student_id: "S10001", title: "Owned by the recorder", owner: someoneElse, due: "2027-01-01T00:00:00Z", request_id: "task-owner" });
  assert.equal((await dbRow("SELECT owner FROM tasks WHERE title='Owned by the recorder'")).owner, "owner");
  assert.equal((await dbRow("SELECT owner FROM tasks WHERE title='Next contact'")).owner, "owner");
  await check("account_request", {
    id: "REQ1",
    student_id: "S10001",
    task_bank_id: "TB-DM-1",
    job_profile: "Digital marketing specialist",
    gig_number: 1,
  });
  // Role gates are probed with a Project Operations member who does not hold
  // the admin role, because Operations Systems / Admin may perform any action.
  await check("staff", {
    name: "Ops Only",
    email: "ops-only@example.com",
    roles: ["Project Operations"],
    reason: "Probe role gates without the admin role",
  });
  const opsOnly = { id: "ops-only-login", email: "ops-only@example.com" };
  current = opsOnly;
  r = await post("allocate", {
    request: "REQ1",
    account: "ACC-102",
    task_fit: true,
  });
  assert.match(r.error, /role/);
  current = { id: "owner", email: "owner@example.com" };
  await check("staff", {
    name: "Owner",
    email: "owner@example.com",
    roles: ["Project Operations", "Operations Systems / Admin", "Higher Board"],
    reason: "Explicit test allocation role",
  });
  await check("reserve_account", {
    request: "REQ1",
    account: "ACC-102",
  });
  await check("allocate", {
    request: "REQ1",
    task_fit: true,
  });
  assert.equal(
    (await dbRow("SELECT status FROM accounts WHERE id='ACC-102'"))
      .status,
    "Assigned",
  );
  // What happens next: the group's coordinator gets a task to place the order.
  const handover = await dbRow("SELECT t.owner,t.status,g.coordinator FROM tasks t JOIN students s ON s.id=t.student_id JOIN groups g ON g.id=s.group_id WHERE t.source='account-assigned:REQ1'");
  assert.ok(handover, "the coordinator gets a task once an account is assigned");
  assert.equal(handover.owner, handover.coordinator);
  assert.equal(handover.status, "Open");
  await check("account_request", {
    id: "REQ2",
    student_id: "S10002",
    task_bank_id: "TB-DM-1",
    job_profile: "Digital marketing specialist",
    gig_number: 1,
  });
  r = await post("reserve_account", {
    request: "REQ2",
    account: "ACC-102",
  });
  assert.match(r.error, /unavailable|assigned/);
  // Gigs and their screenshots are no longer recorded (12 November 2026): they
  // come from the portal sheets, and an order's POH is the only upload.
  const gig = (await dbRow("SELECT * FROM gigs WHERE student_id='S10001'"));
  for (const [action, body] of [
    ["gig_transition", { id: gig.id, status: "Gig Opened", proof_id: "PROOF-1", occurred_at: new Date().toISOString() }],
    ["evidence", { id: "EV1", gig_id: gig.id, proof_id: "PROOF-1", payment_proof_id: "PROOF-2", source: "WhatsApp" }],
    ["gig", { student_id: "S10001", platform: "Upwork", value: 50 }],
  ])
    assert.match((await post(action, body)).error, /portal sheets/, action);
  assert.equal((await dbRow("SELECT count(*) n FROM evidence WHERE id='EV1'")).n, 0);
  current = { id: "coordinator-login", email: "staff-omar@example.invalid" };
  r = await post("contact", c);
  assert.ok(r.error);
  r = await post("review", {
    id: "EV1",
    decision: "Reopen",
    notes: "Unauthorized",
  });
  assert.ok(r.error);
  await assert.rejects(dbExec("UPDATE audit_events SET action='tampered'"), /immutable/);
  await assert.rejects(dbExec("DELETE FROM evidence_reviews"), /immutable/);
});
test("Depi Industry groups and their students are hidden from everyone", async () => {
  current = { id: "owner", email: "owner@example.com" };
  const g = await dbRow("SELECT * FROM groups WHERE id='G101'");
  await dbExec(
    "INSERT INTO groups(id,name,track,provider,coordinator,supervisor,coach,pathway,delivery_model,start_date,status,policy_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
    "IND-HIDDEN", "IND-HIDDEN", g.track, g.provider, g.coordinator, g.supervisor, g.coach, g.pathway, "Industry", g.start_date, "Closed", g.policy_id,
  );
  const s = await dbRow("SELECT * FROM students LIMIT 1");
  await dbExec("UPDATE students SET group_id='IND-HIDDEN' WHERE id=?", s.id);
  try {
    const data = await (await api.GET()).json();
    assert.ok(data.groups.length > 0);
    assert.ok(!data.groups.some((x) => x.id === "IND-HIDDEN"), "the group is not listed");
    assert.ok(!data.students.some((x) => x.id === s.id), "nor are its students");
  } finally {
    await dbExec("UPDATE students SET group_id=? WHERE id=?", s.group_id, s.id);
    await dbExec("DELETE FROM groups WHERE id='IND-HIDDEN'");
  }
});
test("a leader schedules a group's session; its coordinator and coach confirm it", async () => {
  const group = await dbRow("SELECT g.id,u.id uid,u.email FROM groups g JOIN users u ON u.id=g.coordinator WHERE g.status='Active' AND g.id NOT IN (SELECT group_id FROM sessions WHERE week=7) LIMIT 1");
  const slot = { title: "Week 7 coaching", starts_at: new Date(Date.now() + 120 * 86400000).toISOString(), week: 7, duration_minutes: 180 };
  // The schedule is the leaders': the group's own coordinator may not set or cancel it.
  current = { id: group.uid, email: group.email };
  assert.match((await post("session", { ...slot, id: "SES-COORD-1", group_id: group.id })).error, /role/);
  current = { id: "coach-ops-login", email: "staff-coach-ops@example.invalid" };
  await check("session", { ...slot, id: "SES-COORD-1", group_id: group.id });
  const created = await dbRow("SELECT * FROM sessions WHERE id='SES-COORD-1'");
  assert.equal(created.coach_id, null, "the coach can be named later");
  const kase = await dbRow("SELECT * FROM cases WHERE source='session-SES-COORD-1'");
  assert.equal(kase.owner, "staff-coach-ops", "the case belongs to whoever scheduled it");
  current = { id: group.uid, email: group.email };
  assert.match((await post("session_cancel", { id: "SES-COORD-1", reason: "Coordinator cancel" })).error, /role/);
  assert.equal(kase.type, "Session");
  // Another coordinator does not see this group's session case.
  const outsider = await dbRow("SELECT id,email FROM users WHERE roles LIKE '%Operations Coordinator%' AND id<>?", group.uid);
  current = { id: outsider.id, email: outsider.email };
  const theirs = await (await api.GET()).json();
  if (!theirs.groups.some((g) => g.id === group.id))
    assert.ok(!theirs.cases.some((c) => c.source === "session-SES-COORD-1"), "a session case stays with its group");
  current = { id: group.uid, email: group.email };
  assert.match((await post("session_confirm", { id: "SES-COORD-1" })).error, /48 hours before/, "a session months away cannot be confirmed yet");
  // Confirming opens 48 hours before the session.
  await dbExec("UPDATE sessions SET starts_at=? WHERE id=?", new Date(Date.now() + 24 * 3600000).toISOString(), "SES-COORD-1");
  await check("session_confirm", { id: "SES-COORD-1" });
  await dbExec(
    "INSERT INTO group_coaches(id,group_id,user_id,coach_type,status,onboarding_status,assigned_by,assigned_at) VALUES(?,?,?,?,?,?,?,?)",
    "GC-COORD-1", group.id, "staff-support-coach", "Outcome Coach", "Active", "Pending", "owner", new Date().toISOString(),
  );
  current = { id: "support-coach-login", email: "staff-support-coach@example.invalid" };
  await check("session_confirm", { id: "SES-COORD-1" });
  const done = await dbRow("SELECT * FROM sessions WHERE id='SES-COORD-1'");
  assert.equal(done.status, "Confirmed");
  assert.equal(done.coach_id, "staff-support-coach", "the confirming coach is attached");
  await dbExec("DELETE FROM group_coaches WHERE id='GC-COORD-1'");
  current = { id: "owner", email: "owner@example.com" };
});
test("verified Supabase email recovers staff identity when the auth id changes", async () => {
  current = { id: "supabase-new-id", email: "owner@example.com" };
  const data = await (await api.GET()).json();
  assert.equal(data.user.email, "owner@example.com");
  assert.equal(data.error, undefined);
  current = { id: "owner", email: "owner@example.com" };
});
test("session delivery enforces model limits, coach coverage and lifecycle controls", async () => {
  current = { id: "owner", email: "owner@example.com" };
  const startsAt = new Date(Date.now() + 90 * 86400000).toISOString();
  const rescheduledAt = new Date(Date.now() + 92 * 86400000).toISOString();
  await check("session", {
    id: "SES-RULE-1",
    group_id: "G101",
    coach_id: "staff-coach",
    title: "Coaching session 1",
    starts_at: startsAt,
    week: 1,
    duration_minutes: 180,
  });
  const created = (await dbRow("SELECT * FROM sessions WHERE id='SES-RULE-1'"));
  assert.equal(created.status, "Scheduled");
  assert.equal(created.coach_id, "staff-coach");
  assert.equal(created.duration_minutes, 180);
  let r = await post("session", {
    id: "SES-DUPLICATE-WEEK",
    group_id: "G101",
    coach_id: "staff-support-coach",
    title: "Duplicate week",
    starts_at: new Date(Date.now() + 91 * 86400000).toISOString(),
    week: 1,
    duration_minutes: 180,
  });
  assert.match(r.error, /already has an active session/);
  r = await post("session", {
    id: "SES-COACH-CONFLICT",
    group_id: "G102",
    coach_id: "staff-coach",
    title: "Conflicting coach day",
    starts_at: startsAt,
    week: 1,
    duration_minutes: 180,
  });
  assert.match(r.error, /already has a group session/);
  await check("session", {
    id: "SES-RULE-2",
    group_id: "G102",
    coach_id: "staff-support-coach",
    title: "Regular coaching session 1",
    starts_at: startsAt,
    week: 1,
    duration_minutes: 180,
  });
  r = await post("session", {
    id: "SES-BAD-WEEK",
    group_id: "G101",
    coach_id: "staff-support-coach",
    title: "Week outside policy",
    starts_at: new Date(Date.now() + 94 * 86400000).toISOString(),
    week: 9,
    duration_minutes: 180,
  });
  assert.match(r.error, /weeks 1–8/);
  r = await post("session", {
    id: "SES-BAD-DURATION",
    group_id: "G103",
    coach_id: "staff-support-coach",
    title: "Wrong duration",
    starts_at: new Date(Date.now() + 95 * 86400000).toISOString(),
    week: 1,
    duration_minutes: 60,
  });
  assert.match(r.error, /180 minutes/);
  // Scheduling opened a case that follows the session until both confirm.
  const sessionCase = () => dbRow("SELECT * FROM cases WHERE source='session-SES-RULE-1'");
  assert.equal((await sessionCase()).status, "Open");
  assert.equal((await sessionCase()).group_id, "G101");
  current = { id: "coach-login", email: "staff-coach@example.invalid" };
  // Confirming opens 48 hours before the session.
  await dbExec("UPDATE sessions SET starts_at=? WHERE id=?", new Date(Date.now() + 24 * 3600000).toISOString(), "SES-RULE-1");
  await check("session_confirm", { id: "SES-RULE-1" });
  let confirmed = await dbRow("SELECT * FROM sessions WHERE id='SES-RULE-1'");
  assert.ok(confirmed.coach_confirmed_at);
  assert.equal(confirmed.status, "Scheduled", "the coach alone does not confirm a session");
  assert.equal(confirmed.confirmed_at, null);
  assert.equal((await sessionCase()).status, "In Progress");
  assert.match((await post("session_confirm", { id: "SES-RULE-1" })).error, /already confirmed/);
  const coordinatorOf = async (groupId) =>
    (await dbRow("SELECT u.id,u.email FROM groups g JOIN users u ON u.id=g.coordinator WHERE g.id=?", groupId));
  const otherCoordinator = await dbRow(
    "SELECT u.id,u.email FROM users u WHERE u.roles LIKE '%Operations Coordinator%' AND u.id<>(SELECT coordinator FROM groups WHERE id='G101')",
  );
  current = { id: otherCoordinator.id, email: otherCoordinator.email };
  assert.match((await post("session_confirm", { id: "SES-RULE-1" })).error, /coordinator or the session's coach/);
  current = await coordinatorOf("G101");
  await check("session_confirm", { id: "SES-RULE-1" });
  confirmed = await dbRow("SELECT * FROM sessions WHERE id='SES-RULE-1'");
  assert.equal(confirmed.status, "Confirmed", "confirmed once the coordinator and the coach both have");
  assert.ok(confirmed.confirmed_at && confirmed.coordinator_confirmed_at);
  assert.equal((await sessionCase()).status, "Resolved");
  current = { id: "coach-login", email: "staff-coach@example.invalid" };
  r = await post("session_reschedule", {
    id: "SES-RULE-1",
    starts_at: rescheduledAt,
    reason: "Coach availability changed",
  });
  assert.match(r.error, /role/);
  // Only the leaders move a session: not the group's coordinator, not a supervisor.
  for (const who of [
    { id: "coordinator-login", email: "staff-sara@example.invalid" },
    { id: "supervisor-login", email: "staff-nour@example.invalid" },
  ]) {
    current = who;
    r = await post("session_reschedule", { id: "SES-RULE-1", starts_at: rescheduledAt, reason: "Coach availability changed" });
    assert.match(r.error, /role/, who.email + " rescheduled a session");
  }
  current = { id: "owner", email: "owner@example.com" };
  await check("session_reschedule", {
    id: "SES-RULE-1",
    coach_id: "staff-coach",
    starts_at: rescheduledAt,
    reason: "Coach availability changed",
  });
  const moved = (await dbRow("SELECT * FROM sessions WHERE id='SES-RULE-1'"));
  assert.equal(moved.status, "Scheduled");
  assert.equal(moved.confirmed_at, null);
  assert.equal(moved.coach_confirmed_at, null, "a new time needs both confirmations again");
  assert.equal(moved.coordinator_confirmed_at, null);
  assert.equal((await sessionCase()).status, "Open", "and the case reopens");
  assert.equal(moved.starts_at, rescheduledAt);
  await check("session_cancel", {
    id: "SES-RULE-1",
    reason: "Group requested a replacement date",
  });
  assert.equal(
    (await dbRow("SELECT status FROM sessions WHERE id='SES-RULE-1'"))
      .status,
    "Cancelled",
  );
  assert.equal((await sessionCase()).status, "Closed");
  r = await post("session_attendance", { id: "SES-RULE-1", marks: { S10001: "Present" } });
  assert.match(r.error, /once a session has started/);
  assert.match((await post("attendance", { session_id: "SES-RULE-1", student_id: "S10001", status: "Present" })).error, /not supported/, "the per-student action is gone");
  const deliveredAt = new Date(Date.now() - 86400000).toISOString();
  await check("session", {
    id: "SES-RULE-COMPLETE",
    group_id: "G103",
    coach_id: "staff-support-coach",
    title: "Completed delivery control",
    starts_at: deliveredAt,
    week: 2,
    duration_minutes: 180,
  });
  current = {
    id: "support-coach-login",
    email: "staff-support-coach@example.invalid",
  };
  await check("session_confirm", { id: "SES-RULE-COMPLETE" });
  current = await coordinatorOf("G103");
  await check("session_confirm", { id: "SES-RULE-COMPLETE" });
  current = {
    id: "support-coach-login",
    email: "staff-support-coach@example.invalid",
  };
  r = await programPost("complete_session", {
    session_id: "SES-RULE-COMPLETE",
    notes: "Delivery completed with documented follow-up actions.",
  });
  assert.match(r.error, /attendance/i);
  current = { id: "owner", email: "owner@example.com" };
  const activeStudents = (await dbRows("SELECT id FROM students WHERE group_id='G103' AND lifecycle='Active'"));
  await check("session_attendance", {
    id: "SES-RULE-COMPLETE",
    marks: Object.fromEntries(activeStudents.map((student) => [student.id, "Present"])),
  });
  current = {
    id: "support-coach-login",
    email: "staff-support-coach@example.invalid",
  };
  await programCheck("complete_session", {
    session_id: "SES-RULE-COMPLETE",
    notes: "Delivery completed with documented follow-up actions.",
  });
  assert.equal(
    (await dbRow("SELECT status FROM sessions WHERE id='SES-RULE-COMPLETE'")).status,
    "Completed",
  );
  assert.equal(
    (await dbRow("SELECT attendance_reconciled FROM session_reports WHERE session_id='SES-RULE-COMPLETE'")).attendance_reconciled,
    1,
  );
  current = { id: "owner", email: "owner@example.com" };
});
test("session spreadsheet preview and commit retain the governed controls", async () => {
  current = { id: "owner", email: "owner@example.com" };
  const row = {
    id: "SES-IMPORT-1",
    group_id: "G104",
    coach_id: "staff-support-coach",
    title: "Imported governed session",
    starts_at: new Date(Date.now() + 110 * 86400000).toISOString(),
    week: 1,
    duration_minutes: 180,
  };
  const incomplete = await importPost({
    module: "sessions",
    rows: [{ ...row, coach_id: "" }],
  });
  assert.equal(incomplete.rows[0].status, "Rejected");
  assert.ok(
    incomplete.rows[0].errors.some((error) => error.field === "coach_id"),
  );
  const preview = await importPost({ module: "sessions", rows: [row] });
  assert.equal(preview.rows[0].status, "Ready");
  const committed = await importPost({
    module: "sessions",
    rows: [row],
    confirm: true,
    batch_id: "IMPORT-SESSION-CONTROL",
  });
  assert.equal(committed.created, 1);
  assert.equal(
    (await dbRow("SELECT coach_id FROM sessions WHERE id='SES-IMPORT-1'"))
      .coach_id,
    "staff-support-coach",
  );
  const replay = await importPost({
    module: "sessions",
    rows: [row],
    confirm: true,
    batch_id: "IMPORT-SESSION-CONTROL",
  });
  assert.deepEqual(replay, committed);
});
test("student roster preview reports missing and duplicate emails and handles 1,000 rows", async () => {
  current = { id: "owner", email: "owner@example.com" };
  const invalid = await importPost({ module: "students", rows: [
    { id: "S-ROSTER-MISSING", name: "Missing Email", group_id: "G101", email: "" },
    { id: "S-ROSTER-DUP-1", name: "Duplicate One", group_id: "G101", email: "duplicate@example.com" },
    { id: "S-ROSTER-DUP-2", name: "Duplicate Two", group_id: "G101", email: "DUPLICATE@example.com" },
  ] });
  assert.equal(invalid.rows[0].status, "Rejected");
  assert.ok(invalid.rows[0].errors.some((error) => error.field === "email"));
  assert.equal(invalid.rows[2].status, "Rejected");
  assert.ok(invalid.rows[2].errors.some((error) => /Duplicate/.test(error.error)));
  const rows = Array.from({ length: 1000 }, (_, index) => ({
    id: `S-ROSTER-${String(index + 1).padStart(4, "0")}`,
    name: `Roster Student ${index + 1}`,
    group_id: "G101",
    email: `roster-${index + 1}@example.com`,
    lifecycle: "Active",
  }));
  const preview = await importPost({ module: "students", rows });
  assert.equal(preview.rows.length, 1000);
  assert.equal(preview.rows.filter((row) => row.status === "Ready").length, 1000);
});
test("update-mode spreadsheets merge partial columns into existing records under the workflow rules", async () => {
  current = { id: "owner", email: "owner@example.com" };
  await dbExec("DELETE FROM rate_limits");
  const inG101 = await dbRow("SELECT id, email FROM students WHERE group_id='G101' ORDER BY id LIMIT 1");
  const inG102 = await dbRow("SELECT id, email FROM students WHERE group_id='G102' ORDER BY id LIMIT 1");
  const other = await dbRow("SELECT id FROM students WHERE group_id='G103' ORDER BY id LIMIT 1");
  const untouched = await dbRow("SELECT id, name FROM students WHERE group_id='G104' ORDER BY id LIMIT 1");
  const fifth = await dbRow("SELECT id FROM students WHERE group_id='G105' ORDER BY id LIMIT 1");

  // Preview: matched by id and by email, governed fields refused, duplicates caught.
  const preview = await importPost({
    module: "students",
    mode: "update",
    rows: [
      { id: inG101.id, phone: "01000000001", national_id: "29901011234567", name_ar: "طالب", lifecycle: "", risk: "High" },
      { email: inG102.email.toUpperCase(), job_profile: "Frontend developer", group_id: "G101" },
      { id: other.id, national_id: "29901011234567" },
      { id: inG101.id, phone: "01000000001" },
      { id: "S-NOBODY", phone: "0100" },
      { id: untouched.id, name: untouched.name, phone: "" },
      { id: fifth.id, national_id: "1234" },
    ],
  });
  assert.equal(preview.mode, "update");
  assert.deepEqual(preview.ignored, ["risk"], "derived and foreign columns are ignored and reported");
  assert.equal(preview.rows[0].status, "Ready");
  assert.deepEqual(
    preview.rows[0].changes.map((c) => c.field).sort(),
    ["name_ar", "national_id", "phone"],
    "empty cells are not changes",
  );
  assert.equal(preview.rows[1].status, "Rejected");
  assert.match(preview.rows[1].errors[0].error, /Transfer action/, "group moves stay with the transfer workflow");
  assert.equal(preview.rows[2].status, "Rejected");
  assert.match(preview.rows[2].errors[0].error, /Already used/, "uniqueness is checked inside the batch");
  assert.equal(preview.rows[3].status, "Rejected");
  assert.match(preview.rows[3].errors[0].error, /appears twice/);
  assert.equal(preview.rows[4].status, "Rejected");
  assert.match(preview.rows[4].errors[0].error, /No existing record/);
  assert.equal(preview.rows[5].status, "Unchanged");
  assert.equal(preview.rows[6].status, "Rejected");
  assert.match(preview.rows[6].errors[0].error, /14 digits/);

  // Commit applies only the ready rows, audits each change and replays safely.
  const batch = "update-batch-" + Date.now();
  const rows = [
    { id: inG101.id, phone: "01000000001", national_id: "29901011234567", name_ar: "طالب" },
    { email: inG102.email, job_profile: "Frontend developer" },
    { id: untouched.id, name: untouched.name, phone: "" },
    { id: "S-NOBODY", phone: "0100" },
  ];
  const committed = await importPost({ module: "students", mode: "update", rows, confirm: true, batch_id: batch });
  assert.equal(committed.updated, 2);
  assert.equal(committed.skipped, 1);
  assert.equal(committed.rejected, 1);
  const after = await dbRow("SELECT phone, national_id, name_ar, lifecycle FROM students WHERE id=?", inG101.id);
  assert.equal(after.phone, "01000000001");
  assert.equal(after.national_id, "29901011234567");
  assert.equal(after.name_ar, "طالب");
  assert.equal(after.lifecycle, "Active");
  assert.equal((await dbRow("SELECT job_profile FROM students WHERE id=?", inG102.id)).job_profile, "Frontend developer");
  const audit = await dbRow(
    "SELECT value, previous FROM audit_events WHERE action='Spreadsheet update' AND entity_id=? ORDER BY created_at DESC LIMIT 1",
    inG101.id,
  );
  assert.equal(JSON.parse(audit.value).phone, "01000000001");
  assert.ok("phone" in JSON.parse(audit.previous));
  const replay = await importPost({ module: "students", mode: "update", rows, confirm: true, batch_id: batch });
  assert.equal(replay.updated, 2, "a replayed batch returns the recorded summary without applying again");
  assert.equal((await dbRow("SELECT count(*) n FROM import_rows WHERE import_id=?", batch)).n, 4);

  // Coordinators work on records in place: spreadsheets are for the leaders,
  // the supervisors and the administrators.
  current = { id: "coordinator-login", email: "staff-sara@example.invalid" };
  const byCoordinator = await importPost({ module: "students", mode: "update", rows: [{ id: inG101.id, phone: "01000000002" }] });
  assert.match(byCoordinator.error, /limited to leaders, supervisors and administrators/);

  // A supervisor may only touch students in the groups they supervise.
  await dbExec("UPDATE groups SET supervisor='staff-omar' WHERE id='G102'");
  current = { id: "supervisor-login", email: "staff-nour@example.invalid" };
  const scoped = await importPost({
    module: "students",
    mode: "update",
    rows: [
      { id: inG101.id, phone: "01000000002" },
      { id: inG102.id, phone: "01000000003" },
    ],
  });
  await dbExec("UPDATE groups SET supervisor='staff-nour' WHERE id='G102'");
  assert.equal(scoped.rows[0].status, "Ready");
  assert.equal(scoped.rows[1].status, "Rejected");
  assert.match(scoped.rows[1].errors[0].error, /outside your scope/);
  const groupsBySupervisor = await importPost({ module: "groups", mode: "update", rows: [{ id: "G101", name: "Renamed" }] });
  assert.match(groupsBySupervisor.error, /not permitted/, "group data is Project Operations work");

  // Groups: staff references must be active staff IDs; status stays with its actions.
  current = { id: "ops-only-login", email: "ops-only@example.com" };
  const groups = await importPost({
    module: "groups",
    mode: "update",
    rows: [
      { id: "G101", coordinator: "staff-omar@example.invalid", account_manager: "Nour El Din", start_date: "2026-10-01" },
      { id: "G102", coordinator: "Nobody Known" },
      { id: "G103", status: "Closed" },
      { id: "G104", pathway: "Elsewhere" },
    ],
  });
  assert.deepEqual(
    groups.rows[0].changes.map((c) => [c.field, c.to, c.stored]).sort(),
    [
      ["account_manager", "Nour El Din", "staff-nour"],
      ["coordinator", "staff-omar@example.invalid", "staff-omar"],
      ["start_date", "2026-10-01", "2026-10-01"],
    ],
    "an email or a name is shown as written and stored as the reference",
  );
  assert.equal(groups.rows[0].status, "Ready");
  assert.equal(groups.rows[0].changes.length, 3);
  assert.equal(groups.rows[1].status, "Rejected");
  assert.match(groups.rows[1].errors[0].error, /Not an active member of staff/);
  assert.equal(groups.rows[2].status, "Rejected");
  assert.match(groups.rows[2].errors[0].error, /close, gate and archive/);
  assert.equal(groups.rows[3].status, "Rejected");
  assert.match(groups.rows[3].errors[0].error, /Outcome or Support/);
  const groupBatch = "update-groups-" + Date.now();
  const groupCommit = await importPost({
    module: "groups",
    mode: "update",
    rows: [{ id: "G101", coordinator: "staff-omar@example.invalid", account_manager: "Nour El Din", start_date: "2026-10-01" }],
    confirm: true,
    batch_id: groupBatch,
  });
  assert.equal(groupCommit.updated, 1);
  const g = await dbRow("SELECT coordinator, account_manager, start_date FROM groups WHERE id='G101'");
  assert.equal(g.coordinator, "staff-omar");
  assert.equal(g.account_manager, "staff-nour");
  assert.equal(String(g.start_date).slice(0, 10), "2026-10-01");

  // Accounts: a label changes; credit moves only through the ledger (12 Nov
  // 2026), and status is an audited decision elsewhere.
  const creditBefore = Number((await dbRow("SELECT credits FROM accounts WHERE id='ACC-101'")).credits);
  const accounts = await importPost({
    module: "accounts",
    mode: "update",
    rows: [
      { id: "ACC-101", credits: "75", label: "Renamed workspace" },
      { id: "ACC-102", status: "Blocked" },
      { id: "ACC-103", platform: "Fiverr" },
    ],
    confirm: true,
    batch_id: "update-accounts-" + Date.now(),
  });
  assert.equal(accounts.updated, 1);
  assert.equal(accounts.rejected, 2);
  assert.equal(Number((await dbRow("SELECT credits FROM accounts WHERE id='ACC-101'")).credits), creditBefore, "a sheet never sets a balance");
  assert.equal((await dbRow("SELECT label FROM accounts WHERE id='ACC-101'")).label, "Renamed workspace");

  // Modules without update support and roles without the right are refused.
  const unsupported = await importPost({ module: "contacts", mode: "update", rows: [{ student_id: inG101.id }] });
  assert.match(unsupported.error, /students, groups and accounts/);
  current = { id: "coach-login", email: "staff-coach@example.invalid" };
  const coach = await importPost({ module: "students", mode: "update", rows: [{ id: inG101.id, phone: "0" }] });
  assert.match(coach.error, /limited to leaders, supervisors and administrators/);
  current = { id: "owner", email: "owner@example.com" };
});

test("a quality reviewer sees and decides only the work assigned to them", async () => {
  current = { id: "owner", email: "owner@example.com" };
  await dbExec("DELETE FROM rate_limits");
  const member = await dbRow("SELECT id, email FROM users WHERE id='staff-quality'");
  const lead = { id: "staff-quality-lead", email: "staff-quality-lead@example.invalid" };
  const created = new Date().toISOString();

  // A service that nobody holds yet: the member may not take it themselves.
  const student = await dbRow("SELECT id FROM students WHERE group_id='G120' ORDER BY id LIMIT 1");
  await dbExec(
    "INSERT INTO service_links(id,student_id,slot,url,normalized_url,platform,auto_status,auto_result,auto_checked_at,qc_status,qc_comment,qc_actor,qc_at,revision,account_id,submitted_at,updated_at) VALUES(?,?,1,?,?,'Khamsat','Needs Review','{}',?,'Pending',NULL,NULL,NULL,1,NULL,?,?)",
    "SLK-UNASSIGNED", student.id, "https://khamsat.com/x/9001-a", "https://khamsat.com/x/9001-a", created, created, created,
  );
  current = { id: member.id, email: member.email };
  assert.match((await post("service_qc_review", { service_id: "SLK-UNASSIGNED", decision: "Lock" })).error, /not been assigned to you/);
  let view = await (await api.GET()).json();
  assert.ok(!view.students.some((s) => s.id === student.id), "an unassigned student is not in the reviewer's view");

  // The Quality Lead assigns the student; now the member sees and decides it.
  current = lead;
  await check("service_qc_assign", { student_id: student.id, reviewer_id: member.id, request_id: "quality-hand-over-1" });
  current = { id: member.id, email: member.email };
  view = await (await api.GET()).json();
  assert.ok(view.students.some((s) => s.id === student.id), "the assigned student appears");
  await check("service_qc_review", { service_id: "SLK-UNASSIGNED", decision: "Lock" });

  // Gig evidence works the same way, even for a student whose services sit elsewhere.
  current = { id: "owner", email: "owner@example.com" };
  const other = await dbRow("SELECT id FROM students WHERE group_id='G121' ORDER BY id LIMIT 1");
  await dbExec("INSERT INTO attachments VALUES(?,?,?,?,?,?,?,?,?)", "QA-PROOF-1", other.id, "qa-proof-1", "qa.png", "image/png", 120, "qahash1", "owner", created);
  await dbExec("INSERT INTO gigs(id,student_id,platform,title,value,currency,status,due,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
    "GIG-QA", other.id, "Upwork", "Assignment test", 15, "USD", "Paid", "2027-01-01T00:00:00Z", created);
  await dbExec("INSERT INTO evidence(id,student_id,gig_id,proof_id,source,status,rejections,code,requirements,recorder,stage_at,created_at,policy_id) VALUES(?,?,?,?,?, 'Quality Review',0,NULL,NULL,'owner',?,?,?)",
    "EV-QA", other.id, "GIG-QA", "QA-PROOF-1", "Platform", created, created, "R5-v1");
  current = { id: member.id, email: member.email };
  assert.match((await post("review", { id: "EV-QA", decision: "Escalate L3", notes: "Needs a second look" })).error, /not found within your assigned scope/);
  current = lead;
  await check("evidence_qc_assign", { item_id: "EV-QA", reviewer_id: member.id, request_id: "quality-hand-over-2" });
  current = { id: member.id, email: member.email };
  view = await (await api.GET()).json();
  assert.ok(view.students.some((s) => s.id === other.id), "a student whose evidence is assigned appears");
  await check("review", { id: "EV-QA", decision: "Escalate L3", notes: "Needs a second look" });
  assert.equal((await dbRow("SELECT status FROM evidence WHERE id='EV-QA'")).status, "L3 Review");

  // Evidence of the same student, assigned to someone else, stays out of reach.
  current = { id: "owner", email: "owner@example.com" };
  await dbExec("INSERT INTO gigs(id,student_id,platform,title,value,currency,status,due,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
    "GIG-QA2", other.id, "Upwork", "Held by another reviewer", 15, "USD", "Paid", "2027-01-01T00:00:00Z", created);
  await dbExec("INSERT INTO evidence(id,student_id,gig_id,proof_id,source,status,rejections,code,requirements,recorder,stage_at,created_at,policy_id,qc_actor) VALUES(?,?,?,?,?, 'Quality Review',0,NULL,NULL,'owner',?,?,?,?)",
    "EV-QA2", other.id, "GIG-QA2", "QA-PROOF-1", "Platform", created, created, "R5-v1", lead.id);
  current = { id: member.id, email: member.email };
  assert.match((await post("review", { id: "EV-QA2", decision: "Escalate L3", notes: "x" })).error, /assigned to another reviewer/);
  current = { id: "owner", email: "owner@example.com" };
});

test("Program flow and its downloads are for the leaders and administrators", async () => {
  await dbExec("DELETE FROM rate_limits");
  const view = () => programApi.GET(new Request("https://test.local/api/program"));
  const download = () => programApi.GET(new Request("https://test.local/api/program?format=csv&dataset=lifecycle"));
  // Coordinators, quality reviewers and supervisors do not reach the programme view at all.
  for (const who of [
    { id: "coordinator-login", email: "staff-sara@example.invalid" },
    { id: "quality-login", email: "staff-quality@example.invalid" },
    { id: "supervisor-login", email: "staff-nour@example.invalid" },
  ]) {
    current = who;
    assert.match((await (await view()).json()).error, /role/, who.email + " sees Program flow");
    assert.match((await (await download()).json()).error, /role/, who.email + " downloads from Program flow");
  }
  // A leader does, and may download it.
  current = { id: "coach-ops-login", email: "staff-coach-ops@example.invalid" };
  assert.equal((await view()).status, 200);
  const allowed = await download();
  assert.equal(allowed.status, 200);
  assert.match(allowed.headers.get("content-type") || "", /csv/);
  current = { id: "owner", email: "owner@example.com" };
});
test("only administrators create groups and record the weekly gate", async () => {
  await dbExec("DELETE FROM rate_limits");
  const ops = await dbRow("SELECT id, email FROM users WHERE email='ops-only@example.com'");
  current = { id: ops.id, email: ops.email };
  assert.match((await post("group", { id: "G-NEW", name: "New group", track: "Web Development", provider: "YAT" })).error, /role/);
  assert.match((await post("group_gate", { group_id: "G101", week: 1, check_key: "Current statuses recorded", status: "Pass" })).error, /role/);
  current = { id: "supervisor-login", email: "staff-nour@example.invalid" };
  assert.match((await post("group_gate", { group_id: "G101", week: 1, check_key: "Current statuses recorded", status: "Pass" })).error, /role/);
  current = { id: "owner", email: "owner@example.com" };
});

test("a supervisor adds no students, sessions or groups", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "supervisor-login", email: "staff-nour@example.invalid" };
  assert.match((await post("student", { id: "S-SUP", name: "Supervisor Added", group_id: "G101", email: "sup-added@example.invalid" })).error, /role/);
  assert.match((await post("session", { group_id: "G101", title: "Session", starts_at: "2027-01-07T17:00:00Z", week: 1 })).error, /role/);
  const session = await dbRow("SELECT id FROM sessions WHERE status IN ('Scheduled','Confirmed') LIMIT 1");
  if (session) {
    assert.match((await post("session_reschedule", { id: session.id, starts_at: "2027-01-08T17:00:00Z", reason: "Supervisor move" })).error, /role/);
    assert.match((await post("session_cancel", { id: session.id, reason: "Supervisor cancel" })).error, /role/);
  }
  assert.match((await post("group", { id: "G-SUP", name: "Supervisor group", track: "Web Development", provider: "YAT" })).error, /role/);
  current = { id: "owner", email: "owner@example.com" };
});

test("coaches and backup coaches are assigned by Coach Operations, who assign no coordinators", async () => {
  await dbExec("DELETE FROM rate_limits");
  const coach = { group_id: "G101", user_id: "staff-support-coach", coach_type: "Support Coach", checklist: [] };
  // Project Operations no longer matches coaches, neither directly nor in bulk.
  current = { id: "ops-only-login", email: "ops-only@example.com" };
  assert.match((await programPost("assign_coach", coach)).error, /role/);
  assert.match((await programPost("bulk_group_owner", { group_ids: ["G101"], owner_type: "Coach", owner: "staff-coach", reason: "Cover" })).error, /role/);
  // Coach Operations does, for a main coach and a backup (Support) coach.
  current = { id: "coach-ops-login", email: "staff-coach-ops@example.invalid" };
  const assigned = await programPost("assign_coach", coach);
  assert.equal(assigned.error, undefined, assigned.error);
  // But hands no group to a coordinator.
  assert.match((await programPost("bulk_group_owner", { group_ids: ["G101"], owner_type: "Coordinator", owner: "staff-omar", reason: "Swap" })).error, /role/);
  current = { id: "owner", email: "owner@example.com" };
});

test("coordinators, coaches and reviewers know only themselves and the people around their work", async () => {
  await dbExec("DELETE FROM rate_limits");
  const everyone = Number((await dbRow("SELECT count(*) n FROM users")).n);
  const peopleIn = (view) => {
    const ids = new Set([view.user.id]);
    const add = (...v) => v.forEach((x) => x && ids.add(String(x)));
    for (const g of view.groups) add(g.coordinator, g.supervisor, g.coach, g.account_manager);
    for (const c of view.groupCoaches) add(c.user_id);
    for (const t of view.tasks) add(t.owner);
    for (const c of view.cases) add(c.owner);
    for (const c of view.contacts) add(c.owner, c.recorder);
    for (const e of view.evidence) add(e.qc_actor, e.recorder);
    for (const l of view.serviceLinks) add(l.qc_actor);
    for (const r of view.serviceLinkReviews) add(r.reviewed_by);
    for (const x of view.sessions) add(x.coach_id);
    return ids;
  };
  for (const who of [
    { id: "coordinator-login", email: "staff-sara@example.invalid" },
    { id: "coach-login", email: "staff-coach@example.invalid" },
  ]) {
    current = who;
    const view = await (await api.GET()).json();
    const allowed = peopleIn(view);
    assert.ok(view.staff.length < everyone, who.email + " receives the whole staff directory");
    assert.ok(view.staff.every((p) => allowed.has(p.id)), who.email + " sees someone their work does not involve");
    assert.ok(view.staff.some((p) => p.id === view.user.id), "they still see themselves");
    assert.ok(view.staff.every((p) => !("national_id" in p)), "no national IDs");
  }
  // A quality reviewer also knows their leader.
  current = { id: "quality-login", email: "staff-quality@example.invalid" };
  const reviewer = await (await api.GET()).json();
  assert.ok(reviewer.staff.some((p) => p.id === "staff-quality-lead"));
  // A supervisor keeps the directory they hand work out from.
  current = { id: "supervisor-login", email: "staff-nour@example.invalid" };
  const supervisor = await (await api.GET()).json();
  assert.equal(supervisor.staff.length, everyone);
  current = { id: "owner", email: "owner@example.com" };
});

test("a sheet from another source links on the national ID through a saved mapping", async () => {
  current = { id: "owner", email: "owner@example.com" };
  await dbExec("DELETE FROM rate_limits");
  const NID = "\u0627\u0644\u0631\u0642\u0645 \u0627\u0644\u0642\u0648\u0645\u064a";
  const [one, two, three] = await dbRows(
    "SELECT id, email FROM students WHERE group_id='G101' ORDER BY id LIMIT 3",
  );
  // The roster carries no national IDs yet, so they are set the way an export
  // is edited and sent back: matched on the record reference.
  const seeded = await importPost({
    module: "students",
    mode: "update",
    rows: [
      { id: one.id, national_id: "29911260104731" },
      { id: two.id, national_id: "30105120102345" },
    ],
    confirm: true,
    batch_id: "seed-national-ids",
  });
  assert.equal(seeded.updated, 2);

  // The ministry sheet: Arabic headings, an ID damaged by Excel, one for a
  // student nobody has registered, and a column this workspace has no field for.
  const sheet = [
    { [NID]: "2.9911260104731E+13", "\u0627\u0644\u0627\u0633\u0645": "Updated Name", "\u0631\u0642\u0645 \u0627\u0644\u0645\u0648\u0628\u0627\u064a\u0644": "01000000111", "\u0645\u0644\u0627\u062d\u0638\u0627\u062a": "ignore" },
    { [NID]: "\u0663\u0660\u0661\u0660\u0665\u0661\u0662\u0660\u0661\u0660\u0662\u0663\u0664\u0665", "\u0627\u0644\u0627\u0633\u0645": "", "\u0631\u0642\u0645 \u0627\u0644\u0645\u0648\u0628\u0627\u064a\u0644": "01000000222", "\u0645\u0644\u0627\u062d\u0638\u0627\u062a": "" },
    { [NID]: "29900000000000", "\u0627\u0644\u0627\u0633\u0645": "Unknown Person", "\u0631\u0642\u0645 \u0627\u0644\u0645\u0648\u0628\u0627\u064a\u0644": "0100", "\u0645\u0644\u0627\u062d\u0638\u0627\u062a": "" },
    { [NID]: "123", "\u0627\u0644\u0627\u0633\u0645": "Broken Key", "\u0631\u0642\u0645 \u0627\u0644\u0645\u0648\u0628\u0627\u064a\u0644": "", "\u0645\u0644\u0627\u062d\u0638\u0627\u062a": "" },
  ];
  const mapping = { [NID]: "national_id", "\u0627\u0644\u0627\u0633\u0645": "name", "\u0631\u0642\u0645 \u0627\u0644\u0645\u0648\u0628\u0627\u064a\u0644": "phone" };
  const preview = await importPost({
    module: "students",
    mode: "update",
    rows: sheet,
    mapping,
    key_field: "national_id",
  });
  assert.equal(preview.key_field, "national_id");
  assert.deepEqual(preview.ignored, ["\u0645\u0644\u0627\u062d\u0638\u0627\u062a"], "an unmapped column is reported, not rejected");
  assert.equal(preview.rows[0].status, "Ready");
  assert.equal(preview.rows[0].id, one.id, "Excel's scientific notation still finds the student");
  assert.deepEqual(preview.rows[0].changes.map((c) => c.field).sort(), ["name", "phone"]);
  assert.equal(preview.rows[1].status, "Ready");
  assert.equal(preview.rows[1].id, two.id, "Arabic-Indic digits still find the student");
  assert.deepEqual(preview.rows[1].changes.map((c) => c.field), ["phone"], "the empty name cell changes nothing");
  assert.equal(preview.rows[2].status, "Rejected");
  assert.match(preview.rows[2].errors[0].error, /No student has this national ID/);
  assert.equal(preview.rows[3].status, "Rejected");
  assert.match(preview.rows[3].errors[0].error, /14 digits/);

  const applied = await importPost({
    module: "students",
    mode: "update",
    rows: sheet,
    mapping,
    key_field: "national_id",
    confirm: true,
    batch_id: "ministry-sheet-1",
  });
  assert.equal(applied.updated, 2);
  assert.equal(applied.rejected, 2);
  assert.equal((await dbRow("SELECT name, phone FROM students WHERE id=?", one.id)).phone, "01000000111");
  assert.equal((await dbRow("SELECT name FROM students WHERE id=?", one.id)).name, "Updated Name");
  assert.equal((await dbRow("SELECT phone FROM students WHERE id=?", two.id)).phone, "01000000222");
  assert.equal((await dbRow("SELECT national_id FROM students WHERE id=?", three.id)).national_id, null, "an untouched student is untouched");

  // The same sheet arrives every month, so the mapping is kept by source name.
  const saved = await importPost({
    action: "save_mapping",
    module: "students",
    name: "Ministry monthly list",
    key_field: "national_id",
    mapping,
  });
  assert.equal(saved.ok, true);
  const listed = await importGet("module=students");
  assert.equal(listed.mappings.length, 1);
  assert.equal(listed.mappings[0].name, "Ministry monthly list");
  assert.equal(listed.mappings[0].key_field, "national_id");
  assert.deepEqual(listed.mappings[0].mapping, mapping);
  assert.ok(listed.fields.includes("phone"), "the fields a sheet may fill come back with it");
  const renamed = await importPost({
    action: "save_mapping",
    module: "students",
    name: "Ministry monthly list",
    key_field: "national_id",
    mapping: { ...mapping, "\u0645\u0644\u0627\u062d\u0638\u0627\u062a": "job_profile" },
  });
  assert.equal(renamed.ok, true);
  assert.equal((await importGet("module=students")).mappings.length, 1, "saving again replaces the mapping");
  assert.match(
    (await importPost({ action: "save_mapping", module: "students", name: "Bad", mapping: { A: "made_up" } })).error,
    /not a field/,
  );
  assert.equal((await importPost({ action: "delete_mapping", module: "students", name: "Ministry monthly list" })).removed, "Ministry monthly list");
  assert.equal((await importGet("module=students")).mappings.length, 0);

  // Mapping mistakes are refused before anything is written.
  assert.match(
    (await importPost({ module: "students", mode: "update", rows: sheet, mapping: { [NID]: "national_id", "\u0627\u0644\u0627\u0633\u0645": "national_id" } })).error,
    /same field/,
  );
  assert.match(
    (await importPost({ module: "students", mode: "update", rows: sheet, mapping, key_field: "phone" })).error,
    /cannot be matched/,
  );
});

// A service link for a slot: 1 is Nafezly, 2 and 3 Kafiil, which together meet
// the three Kafiil or Nafezly links a submission needs.
const slotLink = (slot, id) =>
  slot === 1
    ? `https://nafezly.com/service/${id}-service-${slot}`
    : `https://kafiil.com/service/${id}-service-${slot}`;
test("a student's services go to one quality reviewer, spread evenly, and the leader can move them", async () => {
  current = { id: "owner", email: "owner@example.com" };
  await dbExec("DELETE FROM rate_limits");
  const servicesApi = await route("student-services");
  const submit = (services) =>
    servicesApi.POST(
      new Request("https://test.local/api/student-services", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "submit_services", services }),
      }),
    );

  // A team of four reviewers under one leader: the seeded Quality Member plus
  // three more. The leader hands work out and carries none of it.
  for (const [name, email] of [
    ["Sagda Saad", "sagda.test@example.org"],
    ["Dunia Hekal", "dunia.test@example.org"],
    ["Marwa Hammam", "marwa.test@example.org"],
  ])
    await check("staff", { name, email, roles: ["Quality Member"], reason: "Round 5 quality team" });
  const pool = (
    await dbRows(
      "SELECT id FROM users WHERE active=1 AND roles LIKE '%Quality Member%' AND roles NOT LIKE '%Quality Lead%' ORDER BY id",
    )
  ).map((r) => r.id);
  assert.equal(pool.length, 4);

  const students = await dbRows("SELECT id, email FROM students WHERE group_id='G110' ORDER BY id LIMIT 4");
  assert.equal(students.length, 4);
  const ids = students.map((s) => s.id);
  const list = ids.map(() => "?").join(",");
  for (const [index, student] of students.entries()) {
    current = { id: student.id, email: student.email };
    const response = await submit(
      [1, 2, 3].map((slot) => slotLink(slot, 8100 + index * 10 + slot)),
    );
    assert.equal(response.status, 200, await response.clone().text());
  }
  current = { id: "owner", email: "owner@example.com" };

  // Each student is one piece of work: three links, one reviewer, never the leader.
  const perStudent = await dbRows(
    `SELECT student_id, count(*) links, count(DISTINCT qc_actor) reviewers, min(qc_actor) actor
       FROM service_links WHERE student_id IN (${list}) GROUP BY student_id`,
    ...ids,
  );
  assert.equal(perStudent.length, 4);
  for (const row of perStudent) {
    assert.equal(Number(row.links), 3, "three services");
    assert.equal(Number(row.reviewers), 1, "one reviewer holds all three");
    assert.ok(pool.includes(row.actor), `${row.actor} is on the team`);
  }

  // Evenly: nobody holds two more open students than anybody else.
  const loads = await Promise.all(
    pool.map(async (id) =>
      Number(
        (await dbRow("SELECT count(DISTINCT student_id) n FROM service_links WHERE qc_actor=? AND qc_status<>'Locked'", id)).n,
      ),
    ),
  );
  assert.ok(Math.max(...loads) - Math.min(...loads) <= 1, `load spread ${JSON.stringify(loads)}`);

  // The reviewer who holds the student decides; another member cannot.
  const subject = perStudent[0];
  const holder = await dbRow("SELECT id, email FROM users WHERE id=?", subject.actor);
  const other = await dbRow("SELECT id, email FROM users WHERE id=? ", pool.find((id) => id !== subject.actor));
  const firstLink = await dbRow(
    "SELECT id, slot FROM service_links WHERE student_id=? AND qc_status='Pending' ORDER BY slot LIMIT 1",
    subject.student_id,
  );
  current = { id: other.id, email: other.email };
  assert.match(
    (await post("service_qc_review", { service_id: firstLink.id, decision: "Lock" })).error,
    /assigned to another reviewer/,
  );
  current = { id: holder.id, email: holder.email };
  await check("service_qc_review", {
    service_id: firstLink.id,
    decision: "Needs Correction",
    comment: "Send the direct public service page.",
    request_id: "quality-correction-1",
  });
  assert.equal((await dbRow("SELECT qc_status FROM service_links WHERE id=?", firstLink.id)).qc_status, "Needs Correction");

  // A resubmission goes back to the reviewer who asked for the correction.
  const student = students.find((s) => s.id === subject.student_id);
  current = { id: student.id, email: student.email };
  const again = await submit(
    [1, 2, 3].map((slot) =>
      slot === Number(firstLink.slot)
        ? slotLink(slot, 8199)
        : slotLink(slot, 8100 + slot),
    ),
  );
  assert.equal(again.status, 200, await again.clone().text());
  current = { id: "owner", email: "owner@example.com" };
  const returned = await dbRows(
    "SELECT DISTINCT qc_actor FROM service_links WHERE student_id=? AND qc_status<>'Locked'",
    subject.student_id,
  );
  assert.deepEqual(returned.map((r) => r.qc_actor), [subject.actor], "the same reviewer keeps the student");

  // The leader moves a student; the member cannot.
  current = { id: holder.id, email: holder.email };
  assert.match(
    (await post("service_qc_assign", { student_id: subject.student_id, reviewer_id: other.id })).error,
    /role/,
  );
  current = { id: "staff-quality-lead", email: "staff-quality-lead@example.invalid" };
  await check("service_qc_assign", {
    student_id: subject.student_id,
    reviewer_id: other.id,
    request_id: "quality-reassign-1",
  });
  const moved = await dbRows(
    "SELECT DISTINCT qc_actor FROM service_links WHERE student_id=? AND qc_status<>'Locked'",
    subject.student_id,
  );
  assert.deepEqual(moved.map((r) => r.qc_actor), [other.id], "every open service moves with the student");
  assert.match(
    (await post("service_qc_assign", { student_id: subject.student_id, reviewer_id: "staff-quality-lead" })).error,
    /active Quality reviewer/,
    "the leader is not in the pool",
  );

  // An unheld student is picked up by the leader's even distribution.
  const orphan = ids.find((id) => id !== subject.student_id);
  await dbExec("UPDATE service_links SET qc_actor=NULL WHERE student_id=?", orphan);
  await check("service_qc_assign", { request_id: "quality-distribute-1" });
  const adopted = await dbRows(
    "SELECT DISTINCT qc_actor FROM service_links WHERE student_id=? AND qc_status<>'Locked'",
    orphan,
  );
  assert.equal(adopted.length, 1);
  assert.ok(pool.includes(adopted[0].qc_actor));
  assert.match((await post("service_qc_assign", {})).error, /already has a reviewer/);

  // A reviewer's workspace is the students they hold and nothing else.
  current = { id: holder.id, email: holder.email };
  const holderResponse = await api.GET();
  const holderView = await holderResponse.json();
  assert.equal(holderResponse.status, 200, "reviewer workspace: " + JSON.stringify(holderView).slice(0, 300));
  const mine = await dbRows(
    "SELECT DISTINCT student_id FROM service_links WHERE qc_actor=? AND qc_status<>'Locked'",
    holder.id,
  );
  assert.ok(holderView.students.length > 0, "the reviewer sees their own students");
  assert.equal(
    holderView.students.length,
    mine.length,
    "and only those: one row per student they were assigned",
  );
  assert.deepEqual(
    holderView.students.map((s) => s.id).sort(),
    mine.map((r) => r.student_id).sort(),
  );
  assert.ok(
    holderView.serviceLinks.every((l) => l.qc_actor === holder.id),
    "the queue they load is their own",
  );
  // The browser's copy leaves out what no screen reads; the check's message and checks stay.
  assert.ok(holderView.serviceLinks.length > 0);
  for (const l of holderView.serviceLinks) {
    for (const gone of ["normalized_url", "student_email", "submission_submitted_at", "qc_completed_at"]) assert.ok(!(gone in l), gone + " is not sent");
    if (l.auto_result) assert.ok(Object.keys(JSON.parse(l.auto_result)).every((k) => ["message", "checks"].includes(k)), "only the check's message and checks");
  }
  for (const s of holderView.students.filter((s) => s.next_task)) assert.deepEqual(Object.keys(s.next_task).sort(), ["due", "id", "owner", "title"]);
  assert.ok(
    holderView.groups.every((g) => holderView.students.some((s) => s.group_id === g.id)),
    "the groups they see are the ones those students are in",
  );
  current = { id: "staff-quality-lead", email: "staff-quality-lead@example.invalid" };
  const leadView = await (await api.GET()).json();
  assert.ok(leadView.students.length > holderView.students.length, "the leader still sees the whole programme");

  // A link the automatic gate failed can only go back for correction: there is
  // no override, for the reviewer or the leader.
  const failing = await dbRow(
    "SELECT id FROM service_links WHERE student_id=? AND qc_status='Pending' ORDER BY slot DESC LIMIT 1",
    orphan,
  );
  await dbExec("UPDATE service_links SET auto_status='Failed' WHERE id=?", failing.id);
  const holder2 = await dbRow("SELECT id, email FROM users WHERE id=?", adopted[0].qc_actor);
  current = { id: holder2.id, email: holder2.email };
  assert.match(
    (await post("service_qc_review", { service_id: failing.id, decision: "Lock" })).error,
    /automatic check failed/,
  );
  current = { id: "staff-quality-lead", email: "staff-quality-lead@example.invalid" };
  assert.match(
    (await post("service_qc_review", { service_id: failing.id, decision: "Lock" })).error,
    /automatic check failed/,
    "not even the leader can lock a failed link",
  );
  await check("service_qc_review", {
    service_id: failing.id,
    decision: "Needs Correction",
    comment: "Publish the service page, then submit the direct link.",
    request_id: "quality-failed-correction-1",
  });
  current = { id: "owner", email: "owner@example.com" };
});

test("a staff sheet grants and withdraws access, and groups are handed over by email or name", async () => {
  current = { id: "owner", email: "owner@example.com" };
  await dbExec("DELETE FROM rate_limits");
  const sheet = [
    { name: "Mona Fathy", email: "Mona.Fathy@example.org", roles: "Operations Coordinator", national_id: "29811181400282", phone: "01027958791", reason: "Round 5 intake" },
    { name: "Hany Adel", email: "hany.adel@example.org", roles: "Team Supervisor, Coach Operations", national_id: "2.9909302301864E+13", phone: "01284098001" },
    { name: "Broken Roles", email: "broken@example.org", roles: "Chief Wizard" },
    { name: "No Email", email: "not-an-email", roles: "Coach" },
    { name: "No Roles", email: "noroles@example.org", roles: "" },
    { name: "Twice", email: "mona.fathy@example.org", roles: "Coach" },
    { name: "Bad ID", email: "badid@example.org", roles: "Coach", national_id: "12345" },
  ];
  const preview = await importPost({ module: "staff", rows: sheet });
  assert.equal(preview.rows[0].status, "Ready");
  assert.equal(preview.rows[1].status, "Ready", "several roles in one cell");
  assert.match(preview.rows[2].errors[0].error, /Not a role/);
  assert.match(preview.rows[3].errors[0].error, /valid work email/);
  assert.match(preview.rows[4].errors[0].error, /at least one role/);
  assert.match(preview.rows[5].errors[0].error, /appears twice/);
  assert.match(preview.rows[6].errors[0].error, /14 digits/);

  const applied = await importPost({ module: "staff", rows: sheet, confirm: true, batch_id: "staff-sheet-1" });
  assert.equal(applied.created, 2);
  assert.equal(applied.rejected, 5);
  const mona = await dbRow("SELECT id, name, email, roles, active, national_id, phone FROM users WHERE email='mona.fathy@example.org'");
  // The identifier and the phone number are kept with the record: the ID is
  // what the person signs in with, and the number is how they are reached.
  assert.equal(mona.national_id, "29811181400282");
  assert.equal(mona.phone, "01027958791");
  assert.equal(
    (await dbRow("SELECT national_id FROM users WHERE email='hany.adel@example.org'")).national_id,
    "29909302301864",
    "an ID Excel turned into a float is recovered",
  );
  assert.match(
    (await post("staff", { name: "Clash", email: "clash@example.org", roles: ["Coach"], national_id: "29811181400282", reason: "probe" })).error,
    /already recorded|Another member of staff/,
  );
  assert.ok(mona, "the email is stored in lower case, the way sign-in looks it up");
  assert.equal(mona.active, 1);
  assert.deepEqual(JSON.parse(mona.roles), ["Operations Coordinator"]);
  assert.deepEqual(
    JSON.parse((await dbRow("SELECT roles FROM users WHERE email='hany.adel@example.org'")).roles),
    ["Team Supervisor", "Coach Operations"],
  );

  // The same sheet again changes the roles it carries instead of duplicating.
  await importPost({
    module: "staff",
    rows: [{ name: "Mona Fathy", email: "mona.fathy@example.org", roles: "Operations Coordinator, Team Supervisor", reason: "Took over a second team" }],
    confirm: true,
    batch_id: "staff-sheet-2",
  });

  assert.equal((await dbRow("SELECT count(*) n FROM users WHERE email='mona.fathy@example.org'")).n, 1);
  assert.equal(
    (await dbRow("SELECT national_id FROM users WHERE email='mona.fathy@example.org'")).national_id,
    "29811181400282",
    "a later sheet without the ID column keeps the stored one",
  );
  assert.deepEqual(
    JSON.parse((await dbRow("SELECT roles FROM users WHERE email='mona.fathy@example.org'")).roles),
    ["Operations Coordinator", "Team Supervisor"],
  );

  // A group is handed over by naming the person, not their reference.
  const handover = await importPost({
    module: "groups",
    mode: "update",
    rows: [{ id: "G105", coordinator: "Mona.Fathy@example.org", supervisor: "Hany Adel" }],
    confirm: true,
    batch_id: "handover-1",
  });
  assert.equal(handover.updated, 1);
  const g105 = await dbRow("SELECT coordinator, supervisor FROM groups WHERE id='G105'");
  assert.equal(g105.coordinator, mona.id);
  assert.equal(g105.supervisor, (await dbRow("SELECT id FROM users WHERE email='hany.adel@example.org'")).id);
  // She now owns the group's operational work: her students are in her scope,
  // and the workspace tells her about their submissions. Reviewing published
  // services is the quality team's, so that stays closed to her.
  const inHerGroup = await dbRow("SELECT count(*) n FROM students WHERE group_id='G105'");
  assert.ok(Number(inHerGroup.n) > 0);
  current = { id: mona.id, email: mona.email };
  const scoped = await (await api.GET()).json();
  assert.ok(
    scoped.students.every((s) => s.group_id === "G105"),
    "a coordinator sees their own groups only",
  );
  assert.match(
    (await post("service_qc_review", { service_id: "missing", decision: "Lock" })).error,
    /role/,
    "published services are reviewed by the quality team",
  );

  // Access is withdrawn the same way it was granted, and the workspace keeps
  // at least one administrator and never lets one lock themselves out.
  current = { id: "owner", email: "owner@example.com" };
  // "Withdrawn" is what the directory shows, so it is what the form sends.
  await check("staff", { name: "Hany Adel", email: "hany.adel@example.org", roles: ["Team Supervisor"], active: "Withdrawn", reason: "Left the programme" });
  assert.equal((await dbRow("SELECT active FROM users WHERE email='hany.adel@example.org'")).active, 0);
  const locked = await post("staff", { name: "Owner", email: "owner@example.com", roles: ["Operations Systems / Admin"], active: "Withdrawn", reason: "Trying to remove myself" });
  assert.match(locked.error, /your own access/);
  // Someone else's access can be withdrawn, and the person doing it keeps theirs.
  await check("staff", { name: "Second Admin", email: "second.admin@example.org", roles: ["Operations Systems / Admin"], reason: "Cover during leave" });
  await check("staff", { name: "Second Admin", email: "second.admin@example.org", roles: ["Operations Systems / Admin"], active: "Withdrawn", reason: "Cover ended" });
  assert.equal((await dbRow("SELECT active FROM users WHERE email='second.admin@example.org'")).active, 0);
  assert.equal((await dbRow("SELECT active FROM users WHERE id='owner'")).active, 1);
  // A withdrawn person can no longer be handed a group.
  const refused = await importPost({
    module: "groups",
    mode: "update",
    rows: [{ id: "G106", supervisor: "hany.adel@example.org" }],
  });
  assert.equal(refused.rows[0].status, "Rejected");
  assert.match(refused.rows[0].errors[0].error, /Not an active member of staff/);
  current = { id: "owner", email: "owner@example.com" };
});

test("complete program flow governs intake, assessment, withdrawal, certificate and reporting", async () => {
  current = { id: "owner", email: "owner@example.com" };
  await programCheck("application", {
    id: "APP-FLOW",
    external_ref: "MIN-R5-FLOW",
    name: "Flow Learner",
    email: "flow@example.invalid",
    preferred_track: "Digital Marketing",
    source: "Ministry intake",
    owner: "owner",
  });
  await programCheck("screen_application", {
    application_id: "APP-FLOW",
    decision: "Eligible",
    criteria: [
      "Identity and registration record checked",
      "Contact details confirmed",
      "Track prerequisites reviewed",
      "Program availability confirmed",
    ],
    reason: "All supplied screening checks passed",
  });
  await programCheck("admit_application", {
    application_id: "APP-FLOW",
    student_id: "S-FLOW",
    group_id: "G101",
  });
  assert.equal(
    (await dbRow("SELECT status FROM applications WHERE id='APP-FLOW'"))
      .status,
    "Admitted",
  );
  await programCheck("assessment", {
    id: "ASM-FLOW",
    group_id: "G101",
    title: "Final readiness",
    type: "Final",
    max_score: 100,
    pass_score: 60,
    due_at: "2027-01-01T00:00:00Z",
  });
  await programCheck("assessment_result", {
    id: "ASR-FLOW",
    assessment_id: "ASM-FLOW",
    student_id: "S-FLOW",
    score: 84,
    notes: "Final assessment completed",
  });
  assert.equal(
    (await dbRow("SELECT outcome FROM assessment_results WHERE id='ASR-FLOW'")).outcome,
    "Passed",
  );
  await programCheck("assessment_result", {
    id: "ASR-CERT",
    assessment_id: "ASM-FLOW",
    student_id: "S10001",
    score: 90,
    notes: "Certificate prerequisite completed",
  });
  const sessionResult = await programPost("complete_session", {
    session_id: "SES-101",
    notes: "Delivery completed with follow-up actions recorded.",
  });
  assert.match(sessionResult.error, /started|attendance/i);
  await programCheck("withdrawal_decision", {
    id: "WD-FLOW",
    student_id: "S-FLOW",
    ministry_reference: "MIN-WD-FLOW",
    decision: "Approved",
    decided_at: "2026-09-10",
    reason: "Approved withdrawal test",
  });
  assert.equal(
    (await dbRow("SELECT lifecycle FROM students WHERE id='S-FLOW'"))
      .lifecycle,
    "Withdrawn",
  );
  await dbExec("UPDATE students SET lifecycle='Graduate Closed' WHERE id='S10001'");
  await dbExec("INSERT INTO graduation_ledger VALUES(?,?,?,?,?,?)", 
      "GR-CERT",
      "S10001",
      "R5-v1",
      "Graduated",
      "[]",
      new Date().toISOString(),
    );
  await programCheck("issue_certificate", {
    id: "CERT-FLOW",
    student_id: "S10001",
    type: "Completion",
    external_ref: "CERT-R5-FLOW",
  });
  await programCheck("post_program_outcome", {
    id: "OUT-FLOW",
    student_id: "S10001",
    type: "Freelancing",
    title: "Verified freelance outcome",
    status: "Verified",
    proof_id: "PROOF-1",
    follow_up_at: "2027-02-01T00:00:00Z",
    owner: "owner",
  });
  await programCheck("report_definition", {
    id: "RDEF-FLOW",
    name: "Ministry Round 5 test format",
    columns: [
      "student_id",
      "name",
      "track",
      "lifecycle",
      "graduation",
      "certificate_status",
    ],
    reason: "Test-authorized reporting handoff",
  });
  assert.match(
    (await programPost("approve_report_definition", {
      id: "RDEF-FLOW",
      reason: "Self approval is not permitted",
    })).error,
    /cannot approve their own/i,
  );
  await check("staff", {
    name: "Independent report approver",
    email: "report-approver@example.com",
    roles: ["Project Operations"],
    reason: "Independent Ministry reporting approval",
  });
  const reportApprover = (await dbRow("SELECT id FROM users WHERE email='report-approver@example.com'")).id;
  current = { id: reportApprover, email: "report-approver@example.com" };
  await programCheck("approve_report_definition", {
    id: "RDEF-FLOW",
    reason: "Matched the Ministry-supplied field order",
  });
  current = { id: "owner", email: "owner@example.com" };
  const data = await (
    await programApi.GET(new Request("https://test.local/api/program"))
  ).json();
  assert.ok(
    data.readiness.some((r) => r.key === "withdrawal" && r.status === "Pass"),
  );
  assert.ok(data.groupCoaches.some((c) => c.coach_type === "Outcome Coach"));
  const exportResponse = await programApi.GET(
    new Request(
      "https://test.local/api/program?format=ministry_csv&definition=RDEF-FLOW",
    ),
  );
  assert.equal(exportResponse.status, 200);
  assert.match(await exportResponse.text(), /student_id/);
  const xlsxResponse = await programApi.GET(
    new Request("https://test.local/api/program?format=ministry_xlsx&definition=RDEF-FLOW"),
  );
  assert.equal(xlsxResponse.status, 200);
  assert.match(xlsxResponse.headers.get("content-type"), /spreadsheetml/);
  assert.equal((await dbRow("SELECT count(*) n FROM report_runs WHERE definition_id='RDEF-FLOW'")).n, 2);
  const lifecycleExport = await programApi.GET(
    new Request("https://test.local/api/program?format=xlsx&dataset=lifecycle"),
  );
  assert.equal(lifecycleExport.status, 200);
  assert.match(lifecycleExport.headers.get("content-disposition"), /program-lifecycle\.xlsx/);
});
test("safe bulk controls are atomic and dangerous approvals stay individual", async () => {
  current = { id: "owner", email: "owner@example.com" };
  await programCheck("bulk_tasks", {
    student_ids: ["S10002", "S10003"],
    title: "Prepare weekly evidence package",
    owner: "staff-sara",
    due: "2027-01-15T10:00:00Z",
    priority: "High",
    reason: "Weekly readiness batch",
  });
  assert.equal(
    (await dbRow("SELECT count(*) n FROM tasks WHERE title='Prepare weekly evidence package'")).n,
    2,
  );
  // One priority list (25 December 2026): Normal, High or Urgent. The form
  // offered "Critical" before; a request that still carries it is stored as Urgent.
  await programCheck("bulk_tasks", {
    student_ids: ["S10002"],
    title: "Sent from the older form",
    owner: "staff-sara",
    due: "2027-01-15T10:00:00Z",
    priority: "Critical",
    reason: "Older priority word",
  });
  assert.equal((await dbRow("SELECT priority FROM tasks WHERE title='Sent from the older form'")).priority, "Urgent");
  await programCheck("bulk_tasks", { student_ids: ["S10002"], title: "No priority chosen", owner: "staff-sara", due: "2027-01-15T10:00:00Z", reason: "Default priority" });
  assert.equal((await dbRow("SELECT priority FROM tasks WHERE title='No priority chosen'")).priority, "Normal");
  assert.match(
    (await programPost("bulk_tasks", { student_ids: ["S10002"], title: "Made-up priority", owner: "staff-sara", due: "2027-01-15T10:00:00Z", priority: "Whenever", reason: "Not a priority" })).error,
    /Normal, High or Urgent/,
  );
  assert.equal((await dbRow("SELECT count(*) n FROM tasks WHERE title='Made-up priority'")).n, 0);
  await programCheck("bulk_classification", {
    student_ids: ["S10002", "S10003"],
    status: "At Risk",
    reason: "Shared progress threshold reached",
  });
  assert.equal(
    (await dbRow("SELECT count(*) n FROM students WHERE id IN ('S10002','S10003') AND engagement='At Risk'")).n,
    2,
  );
  const handed = await dbRow("SELECT s.id,g.coordinator FROM students s JOIN groups g ON g.id=s.group_id WHERE g.id='G101' AND g.coordinator<>'staff-sara' ORDER BY s.id LIMIT 1");
  assert.ok(handed, "a G101 student whose coordinator changes");
  {
    await dbExec("INSERT INTO tasks VALUES(?,?,?,?,?,?,?,?,?,?)", "TSK-HANDOVER-1", handed.id, "Call about the gig", handed.coordinator, "2027-01-01T00:00:00Z", "Follow-up", "Normal", "Open", "test-handover", new Date().toISOString());
    await dbExec("INSERT INTO tasks VALUES(?,?,?,?,?,?,?,?,?,?)", "TSK-HANDOVER-2", handed.id, "Supervisor review", "staff-coach-ops", "2027-01-01T00:00:00Z", "Follow-up", "Normal", "Open", "test-handover-2", new Date().toISOString());
    await check("account", { id: "ACC-HANDOVER-1", label: "handover@example.org", platform: "Nafezly", credits: 5 });
    await dbExec("UPDATE accounts SET student_id=?,coordinator_id=? WHERE id='ACC-HANDOVER-1'", handed.id, handed.coordinator);
  }
  await programCheck("bulk_group_owner", {
    group_ids: ["G101", "G102"],
    owner_type: "Coordinator",
    owner: "staff-sara",
    reason: "Approved workload rebalance",
  });
  assert.equal(
    (await dbRow("SELECT count(*) n FROM groups WHERE id IN ('G101','G102') AND coordinator='staff-sara'")).n,
    2,
  );
  {
    // The old coordinator's open tasks and client accounts for the group move
    // to the new one; work owned by someone else stays (2 November 2026).
    assert.equal((await dbRow("SELECT owner FROM tasks WHERE id='TSK-HANDOVER-1'")).owner, "staff-sara");
    assert.equal((await dbRow("SELECT owner FROM tasks WHERE id='TSK-HANDOVER-2'")).owner, "staff-coach-ops");
    assert.equal((await dbRow("SELECT coordinator_id FROM accounts WHERE id='ACC-HANDOVER-1'")).coordinator_id, "staff-sara");
    await dbExec("DELETE FROM tasks WHERE id IN ('TSK-HANDOVER-1','TSK-HANDOVER-2')");
    await dbExec("UPDATE accounts SET student_id=NULL,status='Retired' WHERE id='ACC-HANDOVER-1'");
  }
  // Coach Operations own the coaching tier: they may hand groups to a coach,
  // and doing so creates the functional assignment a session needs, so the
  // coach is not merely named on the record.
  current = { id: "staff-coach-ops", email: "staff-coach-ops@example.invalid" };
  assert.match(
    (await programPost("bulk_group_owner", { group_ids: ["G103"], owner_type: "Coordinator", owner: "staff-sara", reason: "Not their tier" })).error,
    /role/,
    "coaching operations do not reassign coordinators",
  );
  await programCheck("bulk_group_owner", {
    group_ids: ["G103", "G104"],
    owner_type: "Coach",
    owner: "staff-coach",
    reason: "Coaching cover for the term",
  });
  assert.equal(
    (await dbRow("SELECT count(*) n FROM groups WHERE id IN ('G103','G104') AND coach='staff-coach'")).n,
    2,
  );
  assert.equal(
    (await dbRow(
      "SELECT count(*) n FROM group_coaches WHERE group_id IN ('G103','G104') AND user_id='staff-coach' AND status='Active'",
    )).n,
    2,
    "the functional assignment is created with it",
  );
  assert.match(
    (await programPost("bulk_group_owner", { group_ids: ["G103"], owner_type: "Coach", owner: "staff-sara", reason: "Wrong role" })).error,
    /active Coach/,
  );
  current = { id: "owner", email: "owner@example.com" };

  const rejected = await programPost("bulk_classification", {
    student_ids: ["S10002", "missing-student"],
    status: "Critical",
    reason: "Atomic validation test",
  });
  assert.match(rejected.error, /not found|scope/i);
  assert.equal((await dbRow("SELECT engagement FROM students WHERE id='S10002'")).engagement, "At Risk");
});
test("track capacity blocks direct and admitted roster growth", async () => {
  current = { id: "owner", email: "owner@example.com" };
  const enrolled = (await dbRow("SELECT count(*) n FROM students s JOIN groups g ON g.id=s.group_id WHERE g.track='Digital Marketing' AND s.lifecycle NOT IN ('Transferred','Withdrawn','Removed')")).n;
  await dbExec("UPDATE tracks SET capacity=? WHERE name='Digital Marketing'", enrolled);
  assert.match(
    (await post("student", { id: "S-CAPACITY", name: "Capacity Test", group_id: "G101" })).error,
    /capacity/,
  );
  assert.equal((await dbRow("SELECT count(*) n FROM students WHERE id='S-CAPACITY'")).n, 0);
  await dbExec("UPDATE tracks SET capacity=300 WHERE name='Digital Marketing'");
});
test("program roles enforce functional coach and approval boundaries", async () => {
  current = { id: "staff-support-coach", email: "staff-support-coach@example.invalid" };
  assert.match(
    (await programPost("post_program_outcome", {
      student_id: "S10001",
      type: "Freelancing",
      title: "Unauthorized support-coach outcome",
      status: "Reported",
      follow_up_at: "2027-03-01T00:00:00Z",
    })).error,
    /Outcome Coach/,
  );
  assert.match(
    (await programPost("screen_application", {
      application_id: "APP-FLOW",
      decision: "Eligible",
      criteria: ["Identity and registration record checked"],
      reason: "Unauthorized screening",
    })).error,
    /role/,
  );
  current = { id: "staff-coach", email: "staff-coach@example.invalid" };
  await programCheck("post_program_outcome", {
    student_id: "S10001",
    type: "Freelancing",
    title: "Outcome-coach follow-up",
    status: "Reported",
    follow_up_at: "2027-03-01T00:00:00Z",
  });
  current = { id: "quality-login", email: "staff-quality@example.invalid" };
  assert.match(
    (await programPost("bulk_tasks", {
      student_ids: ["S10002"],
      title: "Unauthorized batch",
      owner: "staff-sara",
      due: "2027-01-15T10:00:00Z",
      reason: "Unauthorized",
    })).error,
    /role/,
  );
  current = { id: "owner", email: "owner@example.com" };
});
test("database allocation guard protects stale concurrent eligibility", async () => {
  const now = new Date().toISOString();
  await assert.rejects(dbExec("INSERT INTO account_assignments VALUES(?,?,?,?,?,?)", "ASN-late", "ACC-102", "S10002", "G101", "REQ2", now),
    /eligibility/,
  );
});
test("policy versions require separate approval and apply to new groups", async () => {
  current = { id: "owner", email: "owner@example.com" };
  await check("policy", {
    id: "P2",
    name: "Round 5 test policy",
    config: { contactDays: 3, failedAttempts: 3, failedWindowDays: 7 },
    reason: "Test configurable thresholds",
  });
  await check("policy_edit", {
    id: "P2",
    config: { contactDays: 2, failedAttempts: 3, failedWindowDays: 7 },
    reason: "Tighten contact cadence",
  });
  await check("policy_transition", {
    id: "P2",
    status: "Reviewed",
    reason: "Reviewed the change",
  });
  assert.match(
    (
      await post("policy_transition", {
        id: "P2",
        status: "Approved",
        reason: "Self approval",
      })
    ).error,
    /different/,
  );
  await check("staff", {
    name: "Independent approver",
    email: "approver@example.com",
    roles: ["Project Operations"],
    reason: "Independent policy approver",
  });
  current = { id: "approver", email: "approver@example.com" };
  await check("policy_transition", {
    id: "P2",
    status: "Approved",
    reason: "Independently approved",
  });
  await check("policy_transition", {
    id: "P2",
    status: "Effective",
    reason: "Effective for new groups",
  });
  current = { id: "owner", email: "owner@example.com" };
  assert.match(
    (
      await post("policy_edit", {
        id: "P2",
        config: { contactDays: 1 },
        reason: "Try changing effective policy",
      })
    ).error,
    /draft/,
  );
  await programCheck("track", {
    id: "TRK-DESIGN",
    name: "Design",
    provider: "Career180",
    capacity: 100,
    reason: "Approved track setup for the new group",
  });
  await check("group", {
    id: "GNEW",
    name: "New policy group",
    track: "Design",
    provider: "Career180",
    coordinator: "staff-sara",
    supervisor: "staff-nour",
    coach: "staff-coach",
    pathway: "Outcome",
    start_date: "2026-09-01",
    policy_id: "P2",
  });
  assert.equal(
    (await dbRow("SELECT policy_id FROM groups WHERE id='GNEW'"))
      .policy_id,
    "P2",
  );
  assert.equal(
    (await dbRow("SELECT policy_id FROM groups WHERE id='G101'"))
      .policy_id,
    "R5-v1",
  );
});
test("policy checks create recovery and supervisor actions without duplicates", async () => {
  current = { id: "owner", email: "owner@example.com" };
  let first = await check("policy_check");
  assert.ok(first.summary.processed > 0);
  let runs = 1;
  while (first.summary.remaining > 0) {
    assert.ok(runs++ < 30, "Policy batches must converge");
    first = await check("policy_check");
  }
  const n = (await dbRow("SELECT count(*) n FROM tasks WHERE source LIKE 'policy-%'")).n;
  const c = (await dbRow("SELECT count(*) n FROM cases WHERE source LIKE 'policy-critical:%'")).n;
  assert.ok(c > 0);
  const second = await check("policy_check");
  assert.equal(second.summary.processed, 0);
  assert.equal(
    (await dbRow("SELECT count(*) n FROM tasks WHERE source LIKE 'policy-%'")).n,
    n,
  );
  assert.equal(
    (await dbRow("SELECT count(*) n FROM cases WHERE source LIKE 'policy-critical:%'")).n,
    c,
  );
  current = { id: "coordinator", email: "staff-sara@example.invalid" };
  assert.match((await post("policy_check")).error, /role/);
});
test("only an order's POH is uploaded: gigs, evidence and other screenshots are refused", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const files = await route("files");
  const send = async (purpose) => {
    const f = new FormData();
    f.append("file", new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])], "shot.png", { type: "image/png" }));
    f.append("student_id", "S10001");
    if (purpose) f.append("purpose", purpose);
    return (await files.POST(new Request("https://test.local/api/files", { method: "POST", body: f }))).json();
  };
  assert.match((await send("")).error, /Only the POH/, "no purpose: refused");
  assert.match((await send("gig")).error, /Only the POH/);
  for (const action of ["gig", "evidence", "gig_transition"]) assert.match((await post(action, { student_id: "S10001" })).error, /portal sheets/, action);
  assert.match((await post("review", { id: "EV-NONE", proof_id: "X", payment_proof_id: "Y", notes: "Corrected" })).error, /Only the POH/);
});
test("controlled platforms and separately approved FX applications are enforced", async () => {
  current = { id: "owner", email: "owner@example.com" };
  await assert.rejects(dbExec("INSERT INTO accounts(id,platform,label,status,credits) VALUES('BAD-PLATFORM','Fiverr','Invalid','Available',10)"),
    /platform/,
  );
  await dbExec("INSERT INTO attachments VALUES(?,?,?,?,?,?,?,?,?)", 
      "PROOF-FX",
      "S10003",
      "key-fx",
      "fx.png",
      "image/png",
      100,
      "hash-fx",
      "owner",
      new Date().toISOString(),
    );
  // A paid non-USD gig already in the workspace; how it was recorded is covered elsewhere.
  await dbExec("INSERT INTO gigs(id,student_id,platform,title,value,currency,order_ref,status,due,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
    "GIG-FX", "S10003", "Fiverr", "Converted gig", 300, "EGP", "fx-order-1", "Paid", "2027-01-01T00:00:00Z", new Date().toISOString());
  await dbExec("INSERT INTO evidence(id,student_id,gig_id,proof_id,source,status,rejections,recorder,stage_at,created_at,policy_id) VALUES(?,?,?,?,?,'Accepted',0,?,?,?,?)", 
      "EV-FX",
      "S10003",
      "GIG-FX",
      "PROOF-FX",
      "Platform",
      "quality-login",
      new Date().toISOString(),
      new Date().toISOString(),
      "R5-v1",
    );
  await check("fx_rate", {
    id: "FX-EGP-1",
    currency: "EGP",
    usd_rate: 0.02,
    effective_date: "2026-01-01",
    source: "Approved finance bulletin",
  });
  assert.match(
    (await post("fx_rate_approve", { id: "FX-EGP-1", reason: "Self approval" }))
      .error,
    /different/,
  );
  current = { id: "approver", email: "approver@example.com" };
  await check("fx_rate_approve", {
    id: "FX-EGP-1",
    reason: "Checked against the approved finance bulletin",
  });
  await check("fx_apply", { gig_id: "GIG-FX", fx_rate_id: "FX-EGP-1" });
  assert.equal(
    (await dbRow("SELECT usd_value FROM gig_fx_applications WHERE gig_id='GIG-FX'")).usd_value,
    6,
  );
  assert.equal(
    (await dbRow(`SELECT result FROM graduation_ledger WHERE student_id='S10003' ORDER BY ${ROWID} DESC LIMIT 1`)).result,
    "1/3",
  );
  await assert.rejects(dbExec("UPDATE fx_rates SET usd_rate=1 WHERE id='FX-EGP-1'"),
    /immutable/,
  );
});
/** A copy of a group under a service group's ID (lib/service-followup), so the students moved into it get client accounts. */
async function asServiceGroup(groupId, serviceId = "CAI5_DRT1_S2") {
  if (!(await dbRow("SELECT id FROM groups WHERE id=?", serviceId))) {
    const g = await dbRow("SELECT * FROM groups WHERE id=?", groupId);
    const cols = Object.keys(g);
    await dbExec(`INSERT INTO groups(${cols.join(",")}) VALUES(${cols.map(() => "?").join(",")})`, ...cols.map((c) => (c === "id" ? serviceId : g[c])));
  }
  return serviceId;
}

async function route(name) {
  const output = join(testDirectory, "route-" + name + ".mjs");
  await build({
    entryPoints: ["app/api/" + name + "/route.ts"],
    bundle: true,
    platform: "node",
    format: "esm",
    outfile: output,
    plugins: [
      // The native image library is loaded from node_modules, as Next.js loads
      // it, rather than bundled into the test build.
      {
        name: "native-sharp",
        setup(b) {
          b.onResolve({ filter: /^sharp$/ }, () => ({ path: import.meta.resolve("sharp"), external: true }));
        },
      },
      supabaseAuthMock,
      {
        name: "test-bindings",
        setup(b) {
          b.onResolve(
            { filter: /^(cloudflare:workers|next\/headers)$/ },
            (a) => ({ path: a.path, namespace: "mock" }),
          );
          b.onLoad({ filter: /.*/, namespace: "mock" }, (a) => ({
            contents:
              a.path === "cloudflare:workers"
                ? "export const env=globalThis.__testEnv"
                : "export const headers=async()=>globalThis.__testHeaders()",
            loader: "js",
          }));
        },
      },
    ],
  });
  return import(pathToFileURL(output).href);
}
test("student service resubmissions preserve completion and QC errors return JSON", async () => {
  const servicesApi = await route("student-services");
  const student = (await dbRow("SELECT id,email FROM students WHERE id='S10903'"));
  current = { id: student.id, email: student.email };
  const call = (body) => servicesApi.POST(new Request("https://test.local/api/student-services", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  }));
  const links = (await dbRows("SELECT url FROM service_links WHERE student_id=? ORDER BY slot", student.id));
  const response = await call({ action: "submit_services", services: links.map((link) => link.url) });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.submission.status, "Complete");
  assert.ok(result.submission.qc_completed_at);
  const denied = await call({ action: "qc_review", service_id: "missing", decision: "Lock" });
  assert.equal(denied.status, 400);
  assert.ok((await denied.json()).error);
  current = { id: "staff-quality-lead", email: "staff-quality-lead@example.invalid" };
  const missing = await call({ action: "qc_review", service_id: "missing", decision: "Lock" });
  assert.equal(missing.status, 400);
  assert.match((await missing.json()).error, /not found/);
  current = { id: "owner", email: "owner@example.com" };
});
test("student service records are identity-isolated and QC review is single-decision per revision", async () => {
  const servicesApi = await route("student-services");
  const first = (await dbRow("SELECT id,email FROM students WHERE id='S10902'"));
  const second = (await dbRow("SELECT id,email FROM students WHERE id='S10903'"));
  current = { id: first.id, email: first.email };
  const firstView = await (await servicesApi.GET()).json();
  assert.equal(firstView.student.id, first.id);
  for (const link of firstView.services) {
    if (!link.id) continue;
    assert.equal((await dbRow("SELECT student_id FROM service_links WHERE id=?", link.id)).student_id, first.id);
  }
  current = { id: second.id, email: second.email };
  const secondView = await (await servicesApi.GET()).json();
  assert.equal(secondView.student.id, second.id);
  assert.notDeepEqual(firstView.services.map((link) => link.id), secondView.services.map((link) => link.id));
  const pending = (await dbRow("SELECT * FROM service_links WHERE student_id='S10902' AND qc_status='Pending' LIMIT 1"));
  // The student's own coordinator does not review published services.
  const coordinator = await dbRow(
    "SELECT u.id, u.email FROM students s JOIN groups g ON g.id=s.group_id JOIN users u ON u.id=g.coordinator WHERE s.id='S10902'",
  );
  current = { id: coordinator.id, email: coordinator.email };
  const refused = await servicesApi.POST(new Request("https://test.local/api/student-services", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "qc_review", service_id: pending.id, decision: "Lock" }) }));
  assert.equal(refused.status, 400);
  assert.match((await refused.json()).error, /role/);
  current = { id: "staff-quality-lead", email: "staff-quality-lead@example.invalid" };
  const request = () => servicesApi.POST(new Request("https://test.local/api/student-services", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "qc_review", service_id: pending.id, decision: "Needs Correction", comment: "Submit the direct active service page." }) }));
  const reviewed = await request();
  assert.equal(reviewed.status, 200, await reviewed.clone().text());
  const duplicate = await request();
  assert.equal(duplicate.status, 400);
  assert.match((await duplicate.json()).error, /already|UNIQUE/i);
  assert.equal((await dbRow("SELECT count(*) n FROM service_link_reviews WHERE service_link_id=? AND revision=?", pending.id,pending.revision)).n,1);
  current = { id: "owner", email: "owner@example.com" };
});
test("service QC and student identity lookups use their production indexes", async () => {
  if (onPostgres) {
    const queueIndexes = await dbRows("SELECT indexname FROM pg_indexes WHERE schemaname='public' AND tablename='service_links'");
    assert.match(queueIndexes.map((r) => r.indexname).join(" "), /idx_service_links_qc_status/);
    const emailIndexes = await dbRows("SELECT indexname FROM pg_indexes WHERE schemaname='public' AND tablename='students'");
    assert.match(emailIndexes.map((r) => r.indexname).join(" "), /student_email_identity/);
    return;
  }
  const queuePlan = (await dbRows("EXPLAIN QUERY PLAN SELECT id FROM service_links WHERE qc_status=? ORDER BY updated_at", "Pending"));
  assert.match(queuePlan.map((row) => row.detail).join(" "), /idx_service_links_qc_status/);
  const emailPlan = (await dbRows("EXPLAIN QUERY PLAN SELECT id FROM students WHERE email IS NOT NULL AND trim(email)<>'' AND lower(email)=?", "student@example.com"));
  assert.match(emailPlan.map((row) => row.detail).join(" "), /student_email_identity/);
});
test("signed automation rejects tampering and replays without duplicate execution", async () => {
  const { createHash, createHmac } = await import("node:crypto");
  globalThis.__testEnv.AUTOMATION_HMAC_SECRET =
    "test-only-secret-0000000000000000000000";
  globalThis.__testEnv.AUTOMATION_ACTOR_EMAIL = "owner@example.com";
  const api = await route("automation");
  async function call(body, event = "machine-test-0001", old = false) {
    const timestamp = String(Date.now() - (old ? 600000 : 0));
    const signature = createHmac(
      "sha256",
      globalThis.__testEnv.AUTOMATION_HMAC_SECRET,
    )
      .update(
        timestamp +
          "\n" +
          event +
          "\n" +
          createHash("sha256").update(body).digest("hex"),
      )
      .digest("hex");
    return api.POST(
      new Request("https://test.local/api/automation", {
        method: "POST",
        headers: {
          "x-depi-timestamp": timestamp,
          "x-depi-event-id": event,
          "x-depi-signature": signature,
        },
        body,
      }),
    );
  }
  const body = JSON.stringify({ action: "weekly_report" });
  let r = await (await call(body)).json();
  assert.equal(r.ok, true);
  r = await (await call(body)).json();
  assert.equal(r.replayed, true);
  r = await (await call(JSON.stringify({ action: "policy_check" }))).json();
  assert.match(r.error, /different contents/);
  r = await (await call(body, "machine-expired-1", true)).json();
  assert.match(r.error, /expired/);
});
test("notifications are recipient-scoped and preserve read state", async () => {
  const api = await route("notifications");
  current = { id: "coordinator", email: "staff-sara@example.invalid" };
  let result = await (await api.GET()).json();
  assert.ok(result.notifications.length > 0);
  const n = result.notifications[0];
  await api.POST(
    new Request("https://test.local/api/notifications", {
      method: "POST",
      body: JSON.stringify({ id: n.id }),
    }),
  );
  result = await (await api.GET()).json();
  assert.ok(result.notifications.find((x) => x.id === n.id).read_at);
  current = { id: "other", email: "staff-omar@example.invalid" };
  result = await (await api.GET()).json();
  assert.ok(!result.notifications.some((x) => x.id === n.id));
});
test("global search is bounded to the signed-in staff scope", async () => {
  const api = await route("search");
  current = { id: "coordinator", email: "staff-sara@example.invalid" };
  let result = await (
    await api.GET(new Request("https://test.local/api/search?q=S10001"))
  ).json();
  assert.ok(
    result.results.some((x) => x.type === "student" && x.id === "S10001"),
  );
  current = { id: "other", email: "staff-omar@example.invalid" };
  result = await (
    await api.GET(new Request("https://test.local/api/search?q=S10001"))
  ).json();
  assert.ok(
    !result.results.some((x) => x.type === "student" && x.id === "S10001"),
  );
  current = { id: "owner", email: "owner@example.com" };
  result = await (
    await api.GET(new Request("https://test.local/api/search?q=MIN-R5-FLOW"))
  ).json();
  assert.ok(result.results.some((x) => x.type === "application" && x.id === "APP-FLOW"));
  result = await (
    await api.GET(new Request("https://test.local/api/search?q=CERT-R5-FLOW"))
  ).json();
  assert.ok(result.results.some((x) => x.type === "certificate" && x.id === "CERT-FLOW"));
});
test("retention policy records approved periods without deleting data", async () => {
  const api = await route("retention");
  current = { id: "owner", email: "owner@example.com" };
  const before = (await dbRow("SELECT count(*) n FROM attachments")).n;
  let result = await (
    await api.POST(
      new Request("https://test.local/api/retention", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scope: "attachments",
          retention_action: "archive",
          days: 365,
          authority: "Approved test policy",
          reason: "Exercise controlled retention configuration",
        }),
      }),
    )
  ).json();
  assert.equal(result.ok, true);
  result = await (await api.GET()).json();
  assert.ok(
    result.configurations.some((x) => x.key === "retention:attachments"),
  );
  assert.equal(
    (await dbRow("SELECT count(*) n FROM attachments")).n,
    before,
  );
});
test("vault access is role restricted and never logs returned credentials", async () => {
  const api = await route("credentials");
  const call = (x) =>
    api.POST(
      new Request("https://test.local/api/credentials", {
        method: "POST",
        body: JSON.stringify(x),
      }),
    );
  // A coach has no business with marketplace logins, whatever group they are on.
  current = { id: "staff-coach", email: "staff-coach@example.invalid" };
  let result = await (
    await call({
      action: "reveal",
      account_id: "ACC-102",
      purpose: "Resolve the assigned client task",
    })
  ).json();
  assert.match(result.error, /not used by a group you are responsible for|role/);
  // Storing a credential is a custodian act, not a coordinator one.
  current = { id: "coordinator", email: "staff-sara@example.invalid" };
  result = await (
    await call({
      action: "set_credential",
      account_id: "ACC-102",
      purpose: "Record the marketplace login",
      username: "depi.kafeel@example.invalid",
      password: "stored-secret-never-log",
    })
  ).json();
  // Passwords are saved by the people who keep the accounts, not a coordinator.
  assert.match(result.error, /keep the accounts/);
  current = { id: "owner", email: "owner@example.com" };
  await call({
    action: "set_reference",
    account_id: "ACC-102",
    purpose: "Connect the approved account vault",
    reference: "depi/test-account",
  });
  globalThis.__testEnv.VAULT_URL = "https://vault.example.invalid/secrets";
  globalThis.__testEnv.VAULT_TOKEN = "test-token";
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    Response.json({ username: "test-user", password: "test-secret-never-log" });
  try {
    result = await (
      await call({
        action: "reveal",
        account_id: "ACC-102",
        purpose: "Resolve the assigned client task",
      })
    ).json();
    assert.equal(result.password, "test-secret-never-log");
    assert.equal(
      (await dbRow("SELECT count(*) n FROM audit_events WHERE value LIKE '%test-secret-never-log%'")).n,
      0,
    );
  } finally {
    globalThis.fetch = realFetch;
  }

  // The workspace can also hold the credential itself, encrypted. That path
  // takes precedence over the vault and is what a coordinator uses day to day.
  globalThis.__testEnv.CREDENTIAL_ENCRYPTION_KEY = "a".repeat(64);
  result = await (
    await call({
      action: "set_credential",
      account_id: "ACC-102",
      purpose: "Record the marketplace login",
      username: "depi.kafeel@example.invalid",
      password: "stored-secret-never-log",
    })
  ).json();
  assert.equal(result.ok, true);
  const rawRow = await dbRow("SELECT username,secret FROM account_secrets WHERE account_id='ACC-102'");
  assert.ok(!JSON.stringify(rawRow).includes("stored-secret-never-log"), "the stored row must be encrypted");
  assert.ok(!JSON.stringify(rawRow).includes("depi.kafeel@example.invalid"));

  current = { id: "coordinator", email: "staff-sara@example.invalid" };
  result = await (
    await call({
      action: "reveal",
      account_id: "ACC-102",
      purpose: "Hand the login to the assigned student",
    })
  ).json();
  assert.equal(result.password, "stored-secret-never-log", "a coordinator responsible for the group may reveal it: " + JSON.stringify(result));
  assert.equal(result.username, "depi.kafeel@example.invalid");
  assert.equal(
    (await dbRow("SELECT count(*) n FROM audit_events WHERE value LIKE '%stored-secret-never-log%'")).n,
    0,
    "the credential must never reach the audit log",
  );
  assert.ok(
    Number((await dbRow("SELECT count(*) n FROM audit_events WHERE action='Credential access granted'")).n) >= 1,
    "every reveal is recorded",
  );
  // The Accounts list shows each password the person may see, beside its email.
  let listed = await (await call({ action: "list" })).json();
  assert.equal(listed.credentials["ACC-102"]?.password, "stored-secret-never-log", "the responsible coordinator sees it in the list");
  current = { id: "staff-coach", email: "staff-coach@example.invalid" };
  assert.match((await (await call({ action: "list" })).json()).error, /does not show account passwords/);
  current = { id: "owner", email: "owner@example.com" };
  listed = await (await call({ action: "list" })).json();
  assert.ok(listed.credentials["ACC-102"], "a keeper sees every password");
  assert.equal(
    (await dbRow("SELECT count(*) n FROM audit_events WHERE value LIKE '%stored-secret-never-log%'")).n,
    0,
    "listing never writes a password to the audit log",
  );

  // The team uploads its own accounts sheet: counted first, then applied, and
  // uploading it again changes nothing.
  const sheetApi = await route("accounts-sheet");
  const upload = async (apply) =>
    (await sheetApi.POST(new Request("https://test.local/api/accounts-sheet", {
      method: "POST",
      body: JSON.stringify({
        apply,
        rows: [
          { sheet: "Accounts", cells: ["Account", "Password", "Coordinator", "Account on", "Active or Not", "Credits", "Pending", "Comments"] },
          { sheet: "Accounts", cells: ["sheet.one@example.invalid", "pass-one-1", "Some Coordinator", "Kafeel ", "Active", "$5.50", "$0.00", ""] },
          { sheet: "Not Active", cells: ["sheet.two@example.invalid", "pass-two-2", "Some Coordinator", "Nafezly", "Not Active", "", "-", "Locked out"] },
          { sheet: "Not Active", cells: ["", "", "", "", "", "", "", ""] },
        ],
      }),
    }))).json();
  let sheet = await upload(false);
  assert.equal(sheet.applied, false);
  assert.equal(sheet.summary.new, 2);
  // The check says how each tab's columns were found: by clear headings, or A to I by position.
  assert.deepEqual(sheet.summary.columns_read, { Accounts: "headings", "Not Active": "position" });
  assert.equal(await dbRow("SELECT id FROM accounts WHERE label='sheet.one@example.invalid'"), null, "a check writes nothing");
  sheet = await upload(true);
  assert.equal(sheet.applied, true);
  const one = await dbRow("SELECT * FROM accounts WHERE label='sheet.one@example.invalid'");
  assert.deepEqual([one.platform, one.status, Number(one.credits)], ["Kafeel", "Available", 5.5]);
  assert.equal((await dbRow("SELECT status FROM accounts WHERE label='sheet.two@example.invalid'")).status, "Access Issue");
  listed = await (await call({ action: "list" })).json();
  assert.equal(listed.credentials[one.id]?.password, "pass-one-1", "the sheet's password is stored, encrypted");
  // Uploads only add: an account already in the app keeps its state, credit and password.
  await dbExec("UPDATE accounts SET credits=9,status='Blocked' WHERE id=?", one.id);
  sheet = await upload(true);
  assert.equal(sheet.summary.new, 0);
  assert.equal(sheet.summary.already_in_app, 2, "uploading the same sheet again changes nothing");
  const kept = await dbRow("SELECT status,credits FROM accounts WHERE id=?", one.id);
  assert.deepEqual([kept.status, Number(kept.credits)], ["Blocked", 9], "an existing account is left as it is");
  // The check says which accounts already in the app differ from the sheet in
  // state or credit, for the keeper to read; it changes none of them (25 December 2026).
  assert.equal(sheet.summary.differs_from_sheet, 1, "one account differs: Blocked with 9 in the app, Active with 5.50 in the sheet");
  assert.equal(sheet.differences, undefined, "the list goes with the check, not with the upload");
  sheet = await upload(false);
  assert.equal(sheet.summary.differs_from_sheet, 1);
  assert.deepEqual(sheet.differences, [
    { label: "sheet.one@example.invalid", platform: "Kafeel", status_in_app: "Blocked", status_in_sheet: "Available", credit_in_app: 9, credit_in_sheet: 5.5 },
  ]);
  assert.ok(!JSON.stringify(sheet).includes("pass-one-1"), "never a password");
  assert.deepEqual(
    (({ status, credits }) => [status, Number(credits)])(await dbRow("SELECT status,credits FROM accounts WHERE id=?", one.id)),
    ["Blocked", 9],
    "the check changes nothing",
  );
  current = { id: "coordinator", email: "staff-sara@example.invalid" };
  assert.match((await upload(false)).error, /keep the accounts/);
  current = { id: "owner", email: "owner@example.com" };
});
test("encrypted database and evidence backup restores to a fresh isolated directory", async () => {
  const { createHash } = await import("node:crypto");
  const { execFileSync } = await import("node:child_process");
  const os = await import("node:os");
  const path = await import("node:path");
  const bytes = new TextEncoder().encode(
    "synthetic evidence bytes for restore test",
  );
  await dbExec("UPDATE attachments SET size=?,hash=?", bytes.length, createHash("sha256").update(bytes).digest("hex"));
  globalThis.__testEnv.BUCKET.get = async () => ({
    body: new Response(bytes).body,
  });
  globalThis.__testEnv.BACKUP_ENCRYPTION_KEY = "11".repeat(32);
  current = { id: "owner", email: "owner@example.com" };
  const api = await route("backup");
  const response = await api.POST(
    new Request("https://test.local/api/backup", { method: "POST" }),
  );
  assert.equal(response.status, 200);
  const archive = new Uint8Array(await response.arrayBuffer());
  assert.ok(archive.length > 1000);
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "depi-restore-"));
  const zip = path.join(folder, "backup.zip"),
    out = path.join(folder, "restored");
  fs.writeFileSync(zip, archive);
  const log = execFileSync(
    process.execPath,
    ["scripts/restore/restore-backup.mjs", zip, out],
    {
      env: {
        ...process.env,
        BACKUP_ENCRYPTION_KEY: globalThis.__testEnv.BACKUP_ENCRYPTION_KEY,
      },
      encoding: "utf8",
    },
  );
  assert.match(log, /Restore verified/);
  const restored = new DatabaseSync(path.join(out, "database.sqlite"));
  assert.equal(
    restored.prepare("SELECT count(*) n FROM students").get().n,
    1001,
  );
  assert.equal(restored.prepare("PRAGMA foreign_key_check").all().length, 0);
  assert.equal(
    restored.prepare("SELECT count(*) n FROM service_links").get().n,
    (await dbRow("SELECT count(*) n FROM service_links")).n,
  );
  assert.equal(
    restored.prepare("SELECT count(*) n FROM service_link_reviews").get().n,
    (await dbRow("SELECT count(*) n FROM service_link_reviews")).n,
  );
  assert.throws(
    () => restored.exec("UPDATE audit_events SET action='tamper'"),
    /immutable/,
  );
  restored.close();
  assert.deepEqual(
    fs.readFileSync(path.join(out, "evidence", "PROOF-1")),
    Buffer.from(bytes),
  );
});
test("migration script loads a full export into Supabase PostgreSQL and reconciles", async () => {
  const { backupTables } = await import("../lib/domain/backup.ts");
  const tables = {};
  for (const table of backupTables) tables[table] = await dbRows(`SELECT * FROM ${table}`);
  const exportPath = join(testDirectory, "export.json");
  fs.writeFileSync(exportPath, JSON.stringify({ format: "depi-backup-v1", created_at: new Date().toISOString(), tables }));
  const reportPath = join(testDirectory, "migration-report.json");
  const target = await startPostgresTestDatabase();
  try {
    const { spawnSync } = await import("node:child_process");
    const run = (extra) =>
      spawnSync(
        process.execPath,
        ["--experimental-strip-types", "scripts/migrate-d1-to-supabase.mjs", "--json", exportPath, "--database", target.url, "--skip-evidence", "--report", reportPath, ...extra],
        { encoding: "utf8" },
      );
    const dry = run(["--dry-run"]);
    assert.equal(dry.status, 0, dry.stdout + dry.stderr);
    assert.equal((await target.db.prepare("SELECT count(*) n FROM students").first()).n, 0, "dry run must not commit");
    const real = run([]);
    assert.equal(real.status, 0, real.stdout + real.stderr);
    const report = JSON.parse(fs.readFileSync(reportPath, "utf8"));
    assert.ok(report.ok);
    assert.ok(Object.values(report.tables).every((entry) => entry.match));
    assert.equal((await target.db.prepare("SELECT count(*) n FROM students").first()).n, tables.students.length);
    assert.equal((await target.db.prepare("SELECT count(*) n FROM audit_events").first()).n, tables.audit_events.length);
    const again = run([]);
    assert.notEqual(again.status, 0, "a second run against a populated project must refuse");
  } finally {
    await target.stop();
  }
});

test("a supervisor assigns coordinators only within their own team", async () => {
  const base = await dbRow("SELECT * FROM groups WHERE id='G101'");
  await dbExec("INSERT INTO users(id,email,name,roles,scopes,active) VALUES(?,?,?,?,?,?)", "sup-two", "sup-two@example.invalid", "Second Supervisor", JSON.stringify(["Team Supervisor"]), "[]", 1);
  await dbExec("INSERT INTO users(id,email,name,roles,scopes,active) VALUES(?,?,?,?,?,?)", "coord-two", "coord-two@example.invalid", "Other Team Coordinator", JSON.stringify(["Operations Coordinator"]), "[]", 1);
  await dbExec(
    "INSERT INTO groups(id,name,track,provider,coordinator,supervisor,coach,pathway,delivery_model,start_date,status,policy_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
    "G-TEAM2", "Other team group", base.track, base.provider, "coord-two", "sup-two", base.coach, base.pathway, "Regular", base.start_date, "Active", base.policy_id,
  );
  const mine = await dbRow("SELECT id,coordinator FROM groups WHERE supervisor='staff-nour' AND status='Active' LIMIT 1");
  current = { id: "supervisor-login", email: "staff-nour@example.invalid" };
  const data = await (await api.GET()).json();
  assert.ok(Array.isArray(data.teamCoordinators), "a supervisor is given their team");
  assert.ok(!data.teamCoordinators.includes("coord-two"), "another supervisor's coordinator is not on it");
  assert.match(
    (await programPost("bulk_group_owner", { group_ids: [mine.id], owner_type: "Coordinator", owner: "coord-two", reason: "Borrow a coordinator" })).error,
    /your own team/,
  );
  assert.match(
    (await programPost("bulk_group_owner", { group_ids: ["G-TEAM2"], owner_type: "Coordinator", owner: "staff-omar", reason: "Take their group" })).error,
    /outside your scope/,
  );
  const teammate = data.teamCoordinators.find((id) => id !== mine.coordinator);
  await programCheck("bulk_group_owner", { group_ids: [mine.id], owner_type: "Coordinator", owner: teammate, reason: "Rebalance inside the team" });
  assert.equal((await dbRow("SELECT coordinator FROM groups WHERE id=?", mine.id)).coordinator, teammate);
  // Project Operations still assigns across teams.
  current = { id: "owner", email: "owner@example.com" };
  assert.equal((await (await api.GET()).json()).teamCoordinators, null);
  // A coordinator adds students only to their own groups.
  current = { id: teammate, email: (await dbRow("SELECT email FROM users WHERE id=?", teammate)).email };
  assert.match((await post("student", { id: "S-TEAM-1", name: "Out of scope", group_id: "G-TEAM2" })).error, /your own groups/);
  current = { id: "owner", email: "owner@example.com" };
  await programCheck("bulk_group_owner", { group_ids: [mine.id], owner_type: "Coordinator", owner: mine.coordinator, reason: "Restore" });
  await dbExec("DELETE FROM groups WHERE id='G-TEAM2'");
});

test("a client account is requested for any student's gig, three at most", async () => {
  current = { id: "owner", email: "owner@example.com" };
  const learner = await dbRow("SELECT s.id FROM students s JOIN groups g ON g.id=s.group_id WHERE g.pathway='Outcome' AND g.status='Active' AND s.lifecycle='Active' AND s.id NOT IN (SELECT student_id FROM account_requests) LIMIT 1");
  const ask = (n, extra = {}) => post("account_request", { id: `REQ-CLIENT-${n}`, student_id: learner.id, platform: "Khamsat", title: `Logo order ${n}`, value: 20, ...extra });
  assert.match((await ask(0, { platform: "Fiverr" })).error, /marketplace/);
  assert.match((await ask(0, { title: "" })).error, /gig the client account will order/);
  assert.match((await ask(0, { value: 0 })).error, /credit/);
  for (const n of [1, 2, 3]) assert.equal((await ask(n)).error, undefined, "an Outcome-path student without an approved task may ask");
  const saved = await dbRow("SELECT r.task,r.platform,r.value,d.task_bank_id,d.gig_number FROM account_requests r JOIN account_request_details d ON d.request_id=r.id WHERE r.id='REQ-CLIENT-3'");
  assert.equal(saved.task, "Logo order 3");
  assert.equal(Number(saved.value), 20);
  assert.equal(saved.task_bank_id, null);
  assert.equal(saved.gig_number, 3);
  assert.match((await ask(4)).error, /three client-account requests/);
});

test("a student submits at least three Kafiil or Nafezly links together, with other sites optional", async () => {
  await dbExec("DELETE FROM rate_limits");
  const servicesApi = await route("student-services");
  const send = (body) =>
    servicesApi.POST(new Request("https://test.local/api/student-services", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    }));
  const submit = (services) => send({ action: "submit_services", services });
  const kafiil = (id) => `https://kafiil.com/service/${id}-service`;
  const nafezly = (id) => `https://nafezly.com/service/${id}-service`;
  const other = "https://www.behance.net/gallery/7709/brand-work";
  const [first, second] = await dbRows("SELECT id,email FROM students WHERE id NOT IN (SELECT student_id FROM service_links) AND lifecycle='Active' ORDER BY id LIMIT 2");
  current = { id: first.id, email: first.email };
  // Fewer than three Kafiil or Nafezly links is refused, whatever else is added.
  let r = await submit([kafiil(7701), nafezly(7702), other]);
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /at least 3 Kafiil or Nafezly/);
  r = await submit([nafezly(7701), kafiil(7702), "https://khamsat.com/design/logo/7703-logo"]);
  assert.match((await r.json()).error, /at least 3 Kafiil or Nafezly/, "Khamsat counts as Other");
  assert.equal((await dbRow("SELECT count(*) n FROM service_links WHERE student_id=?", first.id)).n, 0, "nothing is saved from a refused submission");
  assert.equal((await submit(["x"])).status, 400, "the old one-at-a-time action is gone");
  assert.match((await (await send({ action: "submit_service", url: kafiil(7701) })).json()).error, /Choose a service-link action/);
  // Two Nafezly and one Kafiil, with an optional link elsewhere.
  r = await submit([nafezly(7701), nafezly(7702), kafiil(7703), other]);
  assert.equal(r.status, 200, await r.clone().text());
  let view = await r.json();
  assert.equal(view.services.length, 4);
  assert.equal(view.progress.required, 3);
  assert.equal(view.progress.perCategory.Other, 1);
  assert.equal(view.submission.status, "Pending QC");
  const saved = await dbRows("SELECT slot,platform,account_id FROM service_links WHERE student_id=? ORDER BY slot", first.id);
  assert.deepEqual(saved.map((x) => x.platform), ["Nafezly", "Nafezly", "Kafiil", "External service"]);
  assert.ok(saved.every((x) => x.account_id === null), "a service is the student's own, not a client account's");
  // A link sent back for correction is replaced; the others are sent unchanged and stay as they are.
  await dbExec("UPDATE service_links SET qc_status='Needs Correction',qc_comment='Wrong page' WHERE student_id=? AND slot=2", first.id);
  r = await submit([nafezly(7701), nafezly(7712), kafiil(7703), other]);
  assert.equal(r.status, 200, await r.clone().text());
  const fixed = await dbRows("SELECT slot,revision,qc_status FROM service_links WHERE student_id=? ORDER BY slot", first.id);
  assert.deepEqual(fixed.map((x) => x.revision), [1, 2, 1, 1], "only the corrected link is a new revision");
  assert.equal(fixed[1].qc_status, "Pending", "the corrected link is back with QC as new work");
  const reviewer = (await dbRow("SELECT qc_actor FROM service_links WHERE student_id=? AND slot=2", first.id)).qc_actor;
  assert.ok(reviewer, "and it has a reviewer");
  assert.ok(
    await dbRow("SELECT id FROM notifications WHERE recipient=? AND entity_id=? AND title LIKE 'A student corrected a service link%'", reviewer, first.id),
    "who is told it came back",
  );
  assert.match((await (await submit([nafezly(7799), nafezly(7712), kafiil(7703), other])).json()).error, /awaiting QC/);
  // Another student cannot submit the same listing or the same other link.
  current = { id: second.id, email: second.email };
  assert.match((await (await submit(["https://nafezly.com/service/7701-renamed", kafiil(7721), kafiil(7722)])).json()).error, /already submitted by another student/);
  assert.match((await (await submit([kafiil(7723), kafiil(7724), kafiil(7725), "https://behance.net/gallery/7709/brand-work"])).json()).error, /already submitted by another student/);
  // Three approved Kafiil or Nafezly links complete it; the other link is not needed.
  await dbExec("UPDATE service_links SET qc_status='Locked',qc_at=? WHERE student_id=? AND slot IN (1,3)", new Date().toISOString(), first.id);
  await dbExec("UPDATE service_links SET qc_status='Needs Correction' WHERE student_id=? AND slot=4", first.id);
  const last = await dbRow("SELECT id FROM service_links WHERE student_id=? AND slot=2", first.id);
  current = { id: "staff-quality-lead", email: "staff-quality-lead@example.invalid" };
  r = await send({ action: "qc_review", service_id: last.id, decision: "Lock", comment: "Verified" });
  assert.equal(r.status, 200, await r.clone().text());
  assert.equal((await dbRow("SELECT status FROM service_submissions WHERE student_id=?", first.id)).status, "Complete");
  current = { id: "owner", email: "owner@example.com" };
});





test("the coordinator and coach answer attending or unavailable, and the leaders hear about an absence", async () => {
  current = { id: "owner", email: "owner@example.com" };
  const group = await dbRow("SELECT g.id,g.supervisor,u.id uid,u.email FROM groups g JOIN users u ON u.id=g.coordinator WHERE g.status='Active' AND g.id NOT IN (SELECT group_id FROM sessions WHERE week=6) LIMIT 1");
  await check("session", { id: "SES-ANSWER-1", group_id: group.id, title: "Week 6 coaching", starts_at: new Date(Date.now() + 130 * 86400000).toISOString(), week: 6, duration_minutes: 180 });
  await dbExec(
    "INSERT OR IGNORE INTO group_coaches(id,group_id,user_id,coach_type,status,onboarding_status,assigned_by,assigned_at) VALUES(?,?,?,?,?,?,?,?)",
    "GC-ANSWER-1", group.id, "staff-coach", "Outcome Coach", "Active", "Pending", "owner", new Date().toISOString(),
  );
  current = { id: group.uid, email: group.email };
  assert.match((await post("session_unavailable", { id: "SES-ANSWER-1", reason: "" })).error, /why you cannot attend/i);
  await check("session_unavailable", { id: "SES-ANSWER-1", reason: "Ministry visit that day" });
  let row = await dbRow("SELECT * FROM sessions WHERE id='SES-ANSWER-1'");
  assert.equal(row.coordinator_unavailable, "Ministry visit that day");
  assert.equal(row.status, "Scheduled");
  const kase = await dbRow("SELECT * FROM cases WHERE source='session-SES-ANSWER-1'");
  assert.equal(kase.status, "Waiting");
  assert.equal(kase.severity, "S2 High");
  const told = (await dbRows("SELECT recipient,title FROM notifications WHERE entity_id='SES-ANSWER-1'"));
  const recipients = new Set(told.map((n) => n.recipient));
  assert.ok(recipients.has(group.supervisor), "the group's supervisor is told");
  assert.ok(recipients.has("staff-coach-ops"), "Coach Operations is told");
  assert.ok(recipients.has("owner"), "Project Operations is told");
  assert.ok(!recipients.has(group.uid), "not the person who said it");
  assert.match(told[0].title, /cannot attend .* Week 6 .*Ministry visit/);
  // Plans change: the coordinator can attend after all, and the coach confirms.
  // Confirming opens 48 hours before the session.
  await dbExec("UPDATE sessions SET starts_at=? WHERE id=?", new Date(Date.now() + 24 * 3600000).toISOString(), "SES-ANSWER-1");
  await check("session_confirm", { id: "SES-ANSWER-1" });
  current = { id: "coach-login", email: "staff-coach@example.invalid" };
  await check("session_confirm", { id: "SES-ANSWER-1" });
  row = await dbRow("SELECT * FROM sessions WHERE id='SES-ANSWER-1'");
  assert.equal(row.coordinator_unavailable, null);
  assert.equal(row.status, "Confirmed");
  // The coach dropping out afterwards reopens it.
  await check("session_unavailable", { id: "SES-ANSWER-1", reason: "Family emergency" });
  row = await dbRow("SELECT * FROM sessions WHERE id='SES-ANSWER-1'");
  assert.equal(row.status, "Scheduled");
  assert.equal(row.coach_confirmed_at, null);
  assert.equal(row.coach_unavailable, "Family emergency");
  // Someone outside the session cannot answer for it.
  current = { id: "support-coach-login", email: "staff-support-coach@example.invalid" };
  assert.match((await post("session_unavailable", { id: "SES-ANSWER-1", reason: "Not my session" })).error, /coordinator or the session's coach/);
  // A reschedule asks both again.
  current = { id: "owner", email: "owner@example.com" };
  await check("session_reschedule", { id: "SES-ANSWER-1", starts_at: new Date(Date.now() + 131 * 86400000).toISOString(), reason: "Coach unavailable that day" });
  row = await dbRow("SELECT * FROM sessions WHERE id='SES-ANSWER-1'");
  assert.equal(row.coach_unavailable, null);
  assert.equal(row.coordinator_confirmed_at, null);
  await dbExec("DELETE FROM group_coaches WHERE id='GC-ANSWER-1'");
});

test("the coordinator's checklist: instructor confirmed before, instructor entered during, attendance taken after", async () => {
  current = { id: "owner", email: "owner@example.com" };
  const group = await dbRow("SELECT g.id,u.id uid,u.email FROM groups g JOIN users u ON u.id=g.coordinator WHERE g.status='Active' AND g.id NOT IN (SELECT group_id FROM sessions WHERE week=7) LIMIT 1");
  await check("session", { id: "SES-CHECK-1", group_id: group.id, title: "Week 7 coaching", starts_at: new Date(Date.now() + 140 * 86400000).toISOString(), week: 7, duration_minutes: 180, coach_id: "staff-coach" });
  const ticks = async () => (await dbRows("SELECT item FROM session_checks WHERE session_id='SES-CHECK-1' ORDER BY item")).map((r) => r.item);
  current = { id: group.uid, email: group.email };
  assert.match((await post("session_check", { id: "SES-CHECK-1", item: "instructor_confirmed" })).error, /48 hours before/, "nor ticked as the coach confirmed");
  // Confirming opens 48 hours before the session.
  await dbExec("UPDATE sessions SET starts_at=? WHERE id=?", new Date(Date.now() + 24 * 3600000).toISOString(), "SES-CHECK-1");
  await check("session_check", { id: "SES-CHECK-1", item: "instructor_confirmed" });
  await check("session_check", { id: "SES-CHECK-1", item: "instructor_entered" });
  assert.deepEqual(await ticks(), ["instructor_confirmed", "instructor_entered"]);
  await check("session_check", { id: "SES-CHECK-1", item: "instructor_entered", done: false });
  assert.deepEqual(await ticks(), ["instructor_confirmed"]);
  assert.match((await post("session_check", { id: "SES-CHECK-1", item: "attendance_taken" })).error, /filled in by the app/);
  assert.match((await post("session_check", { id: "SES-CHECK-1", item: "trainer_notified" })).error, /Unknown checklist step/, "the old steps are gone");
  // The steps are the coordinator's, not the coach's or another coordinator's.
  current = { id: "coach-login", email: "staff-coach@example.invalid" };
  assert.match((await post("session_check", { id: "SES-CHECK-1", item: "instructor_entered" })).error, /group's coordinator/);
  const other = await dbRow("SELECT u.id,u.email FROM groups g JOIN users u ON u.id=g.coordinator WHERE g.coordinator<>? LIMIT 1", group.uid);
  if (other) {
    current = { id: other.id, email: other.email };
    assert.ok((await post("session_check", { id: "SES-CHECK-1", item: "instructor_entered" })).error);
  }
  const audit = await dbRow("SELECT action FROM audit_events WHERE action='session_check' LIMIT 1");
  assert.ok(audit, "every tick is audited");
  current = { id: "owner", email: "owner@example.com" };
});

test("confirmations: the checklist tick is the coach's confirmation, leaders answer on behalf, and undo clears it", async () => {
  current = { id: "owner", email: "owner@example.com" };
  const group = await dbRow("SELECT g.id,u.id uid,u.email FROM groups g JOIN users u ON u.id=g.coordinator WHERE g.status='Active' AND g.id NOT IN (SELECT group_id FROM sessions WHERE week=8) LIMIT 1");
  await check("session", { id: "SES-UNDO-1", group_id: group.id, title: "Week 8 coaching", starts_at: new Date(Date.now() + 150 * 86400000).toISOString(), week: 8, duration_minutes: 180, coach_id: "staff-coach" });
  const row = () => dbRow("SELECT * FROM sessions WHERE id='SES-UNDO-1'");
  // The coordinator ticks "Coach confirmed": the coach is confirmed on the session too.
  current = { id: group.uid, email: group.email };
  // Confirming opens 48 hours before the session.
  await dbExec("UPDATE sessions SET starts_at=? WHERE id=?", new Date(Date.now() + 24 * 3600000).toISOString(), "SES-UNDO-1");
  await check("session_check", { id: "SES-UNDO-1", item: "instructor_confirmed" });
  assert.ok((await row()).coach_confirmed_at, "the tick confirms the coach");
  // Undo clears both, including when the coach had confirmed themselves.
  await check("session_check", { id: "SES-UNDO-1", item: "instructor_confirmed", done: false });
  assert.equal((await row()).coach_confirmed_at, null);
  current = { id: "coach-login", email: "staff-coach@example.invalid" };
  await check("session_confirm", { id: "SES-UNDO-1" });
  current = { id: group.uid, email: group.email };
  await check("session_check", { id: "SES-UNDO-1", item: "instructor_confirmed", done: false });
  assert.equal((await row()).coach_confirmed_at, null, "undoing the step undoes the coach's own confirmation");
  // An administrator (a session leader) confirms for the coordinator and the coach.
  current = { id: "owner", email: "owner@example.com" };
  await check("session_confirm", { id: "SES-UNDO-1", for: "coordinator" });
  await check("session_confirm", { id: "SES-UNDO-1", for: "coach" });
  let r = await row();
  assert.ok(r.coordinator_confirmed_at && r.coach_confirmed_at);
  assert.equal(r.status, "Confirmed");
  assert.equal(r.coach_id, "staff-coach", "confirming for the coach keeps the session's coach");
  // And undoes either answer; the session goes back to Scheduled.
  await check("session_unconfirm", { id: "SES-UNDO-1", for: "coordinator" });
  r = await row();
  assert.equal(r.coordinator_confirmed_at, null);
  assert.equal(r.status, "Scheduled");
  // The coordinator undoes only their own answer; the coach cannot undo the coordinator's.
  current = { id: group.uid, email: group.email };
  await check("session_confirm", { id: "SES-UNDO-1" });
  current = { id: "coach-login", email: "staff-coach@example.invalid" };
  assert.match((await post("session_unconfirm", { id: "SES-UNDO-1", for: "coordinator" })).error, /person who answered or a session leader/);
  await check("session_unconfirm", { id: "SES-UNDO-1", for: "coach" });
  assert.equal((await row()).coach_confirmed_at, null);
  assert.ok((await row()).coordinator_confirmed_at, "the coordinator's answer stays");
  current = { id: "owner", email: "owner@example.com" };
});

test("attendance is taken from the session itself, each student attended or absent", async () => {
  current = { id: "owner", email: "owner@example.com" };
  const group = await dbRow("SELECT g.id,u.id uid,u.email FROM groups g JOIN users u ON u.id=g.coordinator WHERE g.status='Active' AND g.id NOT IN (SELECT group_id FROM sessions WHERE week IN (5,6)) AND (SELECT count(*) FROM students s WHERE s.group_id=g.id AND s.lifecycle='Active')>=2 LIMIT 1");
  const roster = (await dbRows("SELECT id FROM students WHERE group_id=? AND lifecycle='Active' ORDER BY id", group.id)).map((r) => r.id);
  await check("session", { id: "SES-REG-1", group_id: group.id, title: "Week 5 coaching", starts_at: new Date(Date.now() - 2 * 3600000).toISOString(), week: 5, duration_minutes: 180 });
  await check("session", { id: "SES-REG-LATER", group_id: group.id, title: "Week 6 coaching", starts_at: new Date(Date.now() + 150 * 86400000).toISOString(), week: 6, duration_minutes: 180 });
  current = { id: group.uid, email: group.email };
  assert.match((await post("session_attendance", { id: "SES-REG-LATER", marks: { [roster[0]]: "Present" } })).error, /once a session has started/);
  assert.match((await post("session_attendance", { id: "SES-REG-1", marks: { [roster[0]]: "Late" } })).error, /attended or absent/);
  assert.match((await post("session_attendance", { id: "SES-REG-1", marks: { S10001: "Present" } })).error, /belong to the session's group/);
  const marks = Object.fromEntries(roster.map((id, i) => [id, i === 0 ? "Absent" : "Present"]));
  await check("session_attendance", { id: "SES-REG-1", marks });
  const saved = await dbRows("SELECT student_id,status FROM attendance WHERE session_id='SES-REG-1' ORDER BY student_id");
  assert.equal(saved.length, roster.length);
  assert.equal(saved.find((r) => r.student_id === roster[0]).status, "Absent");
  assert.ok(saved.slice(1).every((r) => r.status === "Present"));
  // Marking again corrects it rather than adding a second row.
  await check("session_attendance", { id: "SES-REG-1", marks: { [roster[0]]: "Present" } });
  assert.equal((await dbRow("SELECT count(*) n FROM attendance WHERE session_id='SES-REG-1'")).n, roster.length);
  // Another group's coordinator cannot take it.
  const other = await dbRow("SELECT u.id,u.email FROM groups g JOIN users u ON u.id=g.coordinator WHERE g.coordinator<>? LIMIT 1", group.uid);
  current = { id: other.id, email: other.email };
  assert.match((await post("session_attendance", { id: "SES-REG-1", marks: { [roster[0]]: "Absent" } })).error, /coordinator or the session's coach/);
  current = { id: "owner", email: "owner@example.com" };
});


test("rescheduling a session moves the group from it on, and only Coach Operations does it", async () => {
  current = { id: "owner", email: "owner@example.com" };
  const group = await dbRow("SELECT id FROM groups WHERE status='Active' AND id NOT IN (SELECT group_id FROM sessions WHERE week IN (2,3,4)) LIMIT 1");
  const day = (n) => new Date(Date.UTC(2027, 2, 7 + n * 7, 15, 0, 0)).toISOString(); // Sundays 5pm Cairo
  for (const week of [2, 3, 4])
    await check("session", { id: `SES-MOVE-${week}`, group_id: group.id, title: `Week ${week} coaching`, starts_at: day(week), week, duration_minutes: 180 });
  const sevenPm = new Date(Date.parse(day(3)) + 2 * 3600000).toISOString();
  // Project Operations no longer moves sessions; Coach Operations does.
  const opsOnly = await dbRow("SELECT id,email FROM users WHERE roles LIKE '%Project Operations%' AND roles NOT LIKE '%Admin%' LIMIT 1");
  if (opsOnly) {
    current = { id: opsOnly.id, email: opsOnly.email };
    assert.match((await post("session_reschedule", { id: "SES-MOVE-3", starts_at: sevenPm, reason: "Group asked for 7pm" })).error, /role/);
  }
  current = { id: "staff-coach-ops", email: "staff-coach-ops@example.invalid" };
  await check("session_reschedule", { id: "SES-MOVE-3", starts_at: sevenPm, reason: "Group asked for 7pm" });
  const at = async (week) => (await dbRow(`SELECT starts_at FROM sessions WHERE id='SES-MOVE-${week}'`)).starts_at;
  assert.equal(new Date(await at(2)).toISOString(), day(2), "the earlier session stays as it was");
  assert.equal(new Date(await at(3)).toISOString(), sevenPm);
  assert.equal(new Date(await at(4)).toISOString(), new Date(Date.parse(day(4)) + 2 * 3600000).toISOString(), "the later session moves to 7pm too");
  const audit = await dbRow("SELECT value FROM audit_events WHERE action='session_reschedule' AND entity_id='SES-MOVE-3' ORDER BY created_at DESC LIMIT 1");
  assert.equal(JSON.parse(audit.value).moved.length, 2);
  current = { id: "owner", email: "owner@example.com" };
});

test("students give feedback after each session, once, and the group's people see it", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const group = await dbRow("SELECT g.id,u.id uid,u.email FROM groups g JOIN users u ON u.id=g.coordinator WHERE g.status='Active' AND g.id NOT IN (SELECT group_id FROM sessions WHERE week IN (7,8)) AND EXISTS (SELECT 1 FROM students s WHERE s.group_id=g.id AND s.lifecycle='Active' AND s.email IS NOT NULL) LIMIT 1");
  const learner = await dbRow("SELECT id,email FROM students WHERE group_id=? AND lifecycle='Active' AND email IS NOT NULL LIMIT 1", group.id);
  await check("session", { id: "SES-FB-DONE", group_id: group.id, title: "Week 7 coaching", starts_at: new Date(Date.now() - 5 * 3600000).toISOString(), week: 7, duration_minutes: 180 });
  await check("session", { id: "SES-FB-LATER", group_id: group.id, title: "Week 8 coaching", starts_at: new Date(Date.now() + 160 * 86400000).toISOString(), week: 8, duration_minutes: 180 });
  const servicesApi = await route("student-services");
  const send = (body) => servicesApi.POST(new Request("https://test.local/api/student-services", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
  const answers = { satisfaction: 5, clarity: 4, searched_gig: true, usefulness: 5, liked: "Pricing a first gig", comments: "More time on proposals" };
  current = { id: learner.id, email: learner.email };
  const view = await (await servicesApi.GET()).json();
  const listed = view.feedback_sessions.map((s) => s.id);
  assert.ok(listed.includes("SES-FB-DONE"), "an ended session asks for feedback");
  assert.ok(!listed.includes("SES-FB-LATER"), "a future one does not");
  assert.match((await (await send({ action: "session_feedback", session_id: "SES-FB-LATER", ...answers })).json()).error, /once the session has ended/);
  assert.match((await (await send({ action: "session_feedback", session_id: "SES-FB-DONE", ...answers, clarity: 7 })).json()).error, /from 1 to 5/);
  assert.match((await (await send({ action: "session_feedback", session_id: "SES-FB-DONE", ...answers, searched_gig: undefined })).json()).error, /search for a gig/);
  const r = await send({ action: "session_feedback", session_id: "SES-FB-DONE", ...answers });
  assert.equal(r.status, 200, await r.clone().text());
  assert.ok((await r.json()).sessions.find((s) => s.id === "SES-FB-DONE").given);
  assert.match((await (await send({ action: "session_feedback", session_id: "SES-FB-DONE", ...answers })).json()).error, /already given feedback/);
  const row = await dbRow("SELECT * FROM session_feedback WHERE session_id='SES-FB-DONE'");
  assert.equal(row.student_id, learner.id);
  assert.equal(Number(row.searched_gig), 1);
  assert.equal(row.comments, "More time on proposals");
  // The group's coordinator sees it in their workspace.
  current = { id: group.uid, email: group.email };
  const data = await (await api.GET()).json();
  assert.ok(data.sessionFeedback.some((f) => f.session_id === "SES-FB-DONE"));
  current = { id: "owner", email: "owner@example.com" };
});

test("the Service Team supervisor records account top-ups, each a new row in the credit history", async () => {
  current = { id: "owner", email: "owner@example.com" };
  await check("account", { id: "ACC-TOPUP-1", label: "Nafezly client 1", platform: "Nafezly", credits: 40 });
  const supervisor = await dbRow("SELECT id,email,title FROM users WHERE id='staff-nour'");
  current = { id: "supervisor-login", email: "staff-nour@example.invalid" };
  await dbExec("UPDATE users SET team='Target Team' WHERE id='staff-nour'");
  assert.match((await post("account_topup", { id: "ACC-TOPUP-1", amount: 25, reference: "TRX-1001" })).error, /Service Team's supervisor/);
  await dbExec("UPDATE users SET team='Service Team' WHERE id='staff-nour'");
  assert.match((await post("account_topup", { id: "ACC-TOPUP-1", amount: 0, reference: "TRX-1001" })).error, /top-up amount/);
  assert.match((await post("account_topup", { id: "ACC-TOPUP-1", amount: 25, reference: "" })).error, /reference/);
  await check("account_topup", { id: "ACC-TOPUP-1", amount: 25, reference: "TRX-1001", note: "October budget" });
  await check("account_topup", { id: "ACC-TOPUP-1", amount: 10.5, reference: "TRX-1002" });
  assert.equal(Number((await dbRow("SELECT credits FROM accounts WHERE id='ACC-TOPUP-1'")).credits), 75.5);
  const history = await dbRows("SELECT delta,balance_after,reason,actor FROM account_credit_ledger WHERE account_id='ACC-TOPUP-1' ORDER BY created_at, balance_after");
  assert.deepEqual(history.map((h) => Number(h.delta)), [40, 25, 10.5], "opening balance, then each top-up");
  assert.equal(Number(history[2].balance_after), 75.5);
  assert.equal(history[1].reason, "Top-up · TRX-1001 · October budget");
  assert.equal(history[1].actor, "staff-nour");
  // The amount is set to what the account really holds, down as well as up, with a reason (17 Nov 2026).
  assert.match((await post("account_credit_change", { id: "ACC-TOPUP-1", amount: 60, reason: "" })).error, /why/);
  assert.match((await post("account_credit_change", { id: "ACC-TOPUP-1", amount: -5, reason: "typo" })).error, /amount now/);
  assert.match((await post("account_credit_change", { id: "ACC-TOPUP-1", amount: "", reason: "typo" })).error, /amount now/);
  assert.match((await post("account_credit_change", { id: "ACC-TOPUP-1", amount: 75.5, reason: "no change" })).error, /already holds/);
  await check("account_credit_change", { id: "ACC-TOPUP-1", amount: 60.25, reason: "Spent outside the system" });
  assert.equal(Number((await dbRow("SELECT credits FROM accounts WHERE id='ACC-TOPUP-1'")).credits), 60.25);
  const fixed = await dbRow("SELECT delta,balance_after,reason,actor FROM account_credit_ledger WHERE account_id='ACC-TOPUP-1' AND reason LIKE 'Correction%'");
  assert.deepEqual([Number(fixed.delta), Number(fixed.balance_after), fixed.reason, fixed.actor], [-15.25, 60.25, "Correction · Spent outside the system", "staff-nour"]);
  await check("account_credit_change", { id: "ACC-TOPUP-1", amount: 75.5, reason: "Put back" });
  assert.equal(Number((await dbRow("SELECT credits FROM accounts WHERE id='ACC-TOPUP-1'")).credits), 75.5);
  assert.ok(await dbRow("SELECT id FROM audit_events WHERE action='account_credit_change' AND entity_id='ACC-TOPUP-1'"), "audited");
  // Someone who does not keep the accounts cannot.
  await dbExec("UPDATE users SET team='Target Team' WHERE id='staff-nour'");
  assert.match((await post("account_credit_change", { id: "ACC-TOPUP-1", amount: 10, reason: "no" })).error, /Service Team's supervisor/);
  await dbExec("UPDATE users SET team='Service Team' WHERE id='staff-nour'");
  // The supervisor sees the pool and the history in the workspace.
  const data = await (await api.GET()).json();
  assert.ok(data.accounts.some((a) => a.id === "ACC-TOPUP-1"));
  assert.ok(data.creditLedger.some((e) => e.account_id === "ACC-TOPUP-1"));
  await dbExec("UPDATE users SET title=? WHERE id='staff-nour'", supervisor.title);
  current = { id: "owner", email: "owner@example.com" };
});

test("the account pool records a payment into an account and a problem with it (16 Nov 2026)", async () => {
  current = { id: "owner", email: "owner@example.com" };
  await dbExec("DELETE FROM rate_limits");
  await check("account", { id: "ACC-POOL-1", label: "Kafeel pool 1", platform: "Kafeel", credits: 10 });
  // A payment adds credit like a top-up, and says when and how it was paid.
  assert.match((await post("account_topup", { id: "ACC-POOL-1", kind: "Payment", amount: 20, reference: "INV-77", paid_on: "2999-01-01", method: "Card" })).error, /day it was paid/);
  assert.match((await post("account_topup", { id: "ACC-POOL-1", kind: "Payment", amount: 20, reference: "INV-77", paid_on: "2026-11-15", method: "Cheque" })).error, /how it was paid/);
  await check("account_topup", { id: "ACC-POOL-1", kind: "Payment", amount: 20, reference: "INV-77", paid_on: "2026-11-15", method: "InstaPay" });
  assert.equal(Number((await dbRow("SELECT credits FROM accounts WHERE id='ACC-POOL-1'")).credits), 30);
  const paid = await dbRow("SELECT delta,reason FROM account_credit_ledger WHERE account_id='ACC-POOL-1' AND delta=20");
  assert.equal(paid.reason, "Payment · InstaPay · INV-77 · paid 2026-11-15");

  // The account's coordinator reports it: the keepers are told, the status stays theirs to change.
  const coordinator = await dbRow("SELECT id,email FROM users WHERE roles LIKE '%Operations Coordinator%' AND roles NOT LIKE '%Admin%' AND roles NOT LIKE '%Project Operations%' AND active=1 ORDER BY id LIMIT 1");
  const other = await dbRow("SELECT id,email FROM users WHERE roles LIKE '%Operations Coordinator%' AND roles NOT LIKE '%Admin%' AND roles NOT LIKE '%Project Operations%' AND active=1 AND id<>? ORDER BY id LIMIT 1", coordinator.id);
  await dbExec("UPDATE accounts SET coordinator_id=? WHERE id='ACC-POOL-1'", coordinator.id);
  current = { id: "other-login", email: other.email };
  assert.match((await post("account_problem", { id: "ACC-POOL-1", problem: "Not working", note: "Cannot sign in" })).error, /account's coordinator/);
  current = { id: "coordinator-login", email: coordinator.email };
  assert.match((await post("account_problem", { id: "ACC-POOL-1", problem: "Lost", note: "Cannot sign in" })).error, /what is wrong/);
  assert.match((await post("account_problem", { id: "ACC-POOL-1", problem: "Not working", note: "" })).error, /what happened/);
  await check("account_problem", { id: "ACC-POOL-1", problem: "Not working", note: "Cannot sign in" });
  let row = await dbRow("SELECT status,coordinator_state,coordinator_note FROM accounts WHERE id='ACC-POOL-1'");
  assert.deepEqual([row.status, row.coordinator_state, row.coordinator_note], ["Available", "Does not work", "Not working: Cannot sign in"]);
  assert.ok((await dbRow("SELECT count(*) n FROM notifications WHERE entity_id='ACC-POOL-1' AND title LIKE '%Not working: Cannot sign in%'")).n > 0, "the keepers are told");

  // A keeper reports the marketplace revoked it: the account is blocked too.
  current = { id: "owner", email: "owner@example.com" };
  await check("account_problem", { id: "ACC-POOL-1", problem: "Revoked by the marketplace", note: "Kafeel closed the account" });
  row = await dbRow("SELECT status,coordinator_note FROM accounts WHERE id='ACC-POOL-1'");
  assert.deepEqual([row.status, row.coordinator_note], ["Blocked", "Revoked by the marketplace: Kafeel closed the account"]);
  assert.ok(await dbRow("SELECT id FROM audit_events WHERE action='account_problem' AND entity_id='ACC-POOL-1'"), "audited");
  // Its students keep their places: releasing one is still account_unlock.
  await dbExec("UPDATE accounts SET coordinator_id=NULL WHERE id='ACC-POOL-1'");
});

test("a supervisor of another team sees and orders only their own groups' account students (16 Nov 2026)", async () => {
  current = { id: "owner", email: "owner@example.com" };
  await dbExec("DELETE FROM rate_limits");
  const [mine, other] = await dbRows(
    "SELECT s.id,s.group_id,g.supervisor FROM students s JOIN groups g ON g.id=s.group_id WHERE s.lifecycle='Active' AND g.status='Active' AND g.id NOT LIKE 'DEMO-%' ORDER BY g.id, s.id LIMIT 400",
  ).then((rows) => [rows[0], rows.find((r) => r.group_id !== rows[0].group_id)]);
  const before = await dbRow("SELECT team FROM users WHERE id='staff-nour'");
  const homeSupervisor = mine.supervisor;
  await dbExec("UPDATE users SET team='Target Team' WHERE id='staff-nour'");
  await dbExec("UPDATE groups SET supervisor='staff-nour' WHERE id=?", mine.group_id);
  await dbExec("UPDATE groups SET supervisor=? WHERE id=? AND supervisor='staff-nour'", "owner", other.group_id);
  await check("account", { id: "ACC-SUP-1", label: "Kafeel sup 1", platform: "Kafeel", credits: 10 });
  await check("account", { id: "ACC-SUP-2", label: "Kafeel sup 2", platform: "Kafeel", credits: 10 });
  await dbExec("UPDATE accounts SET student_id=? WHERE id='ACC-SUP-1'", mine.id);
  await dbExec("UPDATE accounts SET student_id=? WHERE id='ACC-SUP-2'", other.id);
  // An account held by a coordinator of another team, with a student of another group: not theirs at all.
  const outsider = await dbRow("SELECT id FROM users WHERE roles LIKE '%Operations Coordinator%' AND team<>'Target Team' AND active=1 LIMIT 1");
  await check("account", { id: "ACC-SUP-3", label: "Kafeel sup 3", platform: "Kafeel", credits: 10 });
  if (outsider) await dbExec("UPDATE accounts SET student_id=?,coordinator_id=? WHERE id='ACC-SUP-3'", other.id, outsider.id);
  current = { id: "supervisor-login", email: "staff-nour@example.invalid" };
  try {
    const seen = (await (await api.GET()).json()).accounts;
    const of = (id) => seen.find((a) => a.id === id);
    assert.equal(of("ACC-SUP-1")?.student_id, mine.id, "their own group's student's account, with the student");
    assert.ok(of("ACC-SUP-2"), "a free account they may hand out");
    assert.equal(of("ACC-SUP-2").student_id, null, "another group's student stays hidden");
    if (outsider) assert.equal(of("ACC-SUP-3"), undefined, "another team's account is not theirs");
    assert.match((await post("account_service_status", { account_id: "ACC-SUP-2", student_id: other.id, status: "Buy" })).error, /another coordinator's|not found within your assigned scope/);
    await check("account_service_status", { account_id: "ACC-SUP-1", status: "Buy" });
  } finally {
    current = { id: "owner", email: "owner@example.com" };
    await dbExec("UPDATE accounts SET student_id=NULL,coordinator_id=NULL,status='Retired' WHERE id IN ('ACC-SUP-1','ACC-SUP-2','ACC-SUP-3')");
    await dbExec("UPDATE groups SET supervisor=? WHERE id=?", homeSupervisor, mine.group_id);
    await dbExec("UPDATE users SET team=? WHERE id='staff-nour'", before.team);
  }
});

test("the keepers set any account student's order status, and Done waits for the price (16 Nov 2026)", async () => {
  current = { id: "owner", email: "owner@example.com" };
  await dbExec("DELETE FROM rate_limits");
  const pupil = await dbRow("SELECT s.id,g.coordinator FROM students s JOIN groups g ON g.id=s.group_id WHERE s.lifecycle='Active' AND g.coordinator IS NOT NULL AND g.coordinator<>'staff-nour' AND g.supervisor<>'staff-nour' AND g.id NOT LIKE 'DEMO-%' ORDER BY s.id DESC LIMIT 1");
  await check("account", { id: "ACC-KEEP-1", label: "keep-one@example.org", platform: "Kafeel", credits: 20 });
  await dbExec("UPDATE accounts SET student_id=?,coordinator_id=? WHERE id='ACC-KEEP-1'", pupil.id, pupil.coordinator);
  const before = await dbRow("SELECT team FROM users WHERE id='staff-nour'");
  await dbExec("UPDATE users SET team='Service Team' WHERE id='staff-nour'");
  current = { id: "supervisor-login", email: "staff-nour@example.invalid" };
  try {
    await check("account_service_status", { account_id: "ACC-KEEP-1", student_id: pupil.id, status: "Buy" });
    await check("account_order_cost", { account_id: "ACC-KEEP-1", student_id: pupil.id, amount: "4" });
    await check("account_service_status", { account_id: "ACC-KEEP-1", student_id: pupil.id, status: "Done" });
    assert.equal((await dbRow("SELECT status FROM account_orders WHERE account_id='ACC-KEEP-1'")).status, "Done");
  } finally {
    current = { id: "owner", email: "owner@example.com" };
    await dbExec("UPDATE users SET team=? WHERE id='staff-nour'", before.team);
    await dbExec("UPDATE accounts SET student_id=NULL,coordinator_id=NULL,status='Retired' WHERE id='ACC-KEEP-1'");
  }
});

test("groups keep a WhatsApp link, accounts can have a second coordinator, and the keepers unblock them", async () => {
  current = { id: "owner", email: "owner@example.com" };
  await dbExec("DELETE FROM rate_limits");
  const group = await dbRow("SELECT g.id,g.coordinator,u.email FROM groups g JOIN users u ON u.id=g.coordinator WHERE g.status='Active' LIMIT 1");
  assert.match((await post("group_whatsapp", { id: group.id, whatsapp_link: "https://example.com/not-whatsapp" })).error, /invite link/);
  // An administrator pastes the link as a phone copies it into an Arabic page:
  // invisible direction marks, share text around it and the "?mode=…" tail.
  await check("group_whatsapp", { id: group.id, whatsapp_link: "‏‪Join my group: https://chat.whatsapp.com/AbCdEfGhIjKlMnOp?mode=ems_copy_t‬" });
  assert.equal((await dbRow("SELECT whatsapp_link FROM groups WHERE id=?", group.id)).whatsapp_link, "https://chat.whatsapp.com/AbCdEfGhIjKlMnOp");
  const other = await dbRow("SELECT id,email FROM users WHERE roles LIKE '%Operations Coordinator%' AND roles NOT LIKE '%Admin%' AND id<>? AND active=1 LIMIT 1", group.coordinator);
  current = { id: "other-login", email: other.email };
  assert.match((await post("group_whatsapp", { id: group.id, whatsapp_link: "" })).error, /coordinator or supervisor/);
  current = { id: "coordinator-login", email: group.email };
  await check("group_whatsapp", { id: group.id, whatsapp_link: "" });
  assert.equal((await dbRow("SELECT whatsapp_link FROM groups WHERE id=?", group.id)).whatsapp_link, null, "an empty link clears it");

  // Two coordinators share one account; both see it.
  current = { id: "owner", email: "owner@example.com" };
  await check("account", { id: "ACC-SHARE-1", label: "shared.client@example.com", platform: "Kafeel", credits: 20 });
  await check("account_coordinator", { id: "ACC-SHARE-1", account_ids: ["ACC-SHARE-1"], coordinator_id: group.coordinator });
  assert.match((await post("account_coordinator", { id: "ACC-SHARE-1", account_ids: ["ACC-SHARE-1"], coordinator_id: group.coordinator, slot: "second" })).error, /already works/);
  await check("account_coordinator", { id: "ACC-SHARE-1", account_ids: ["ACC-SHARE-1"], coordinator_id: other.id, slot: "second" });
  current = { id: "other-login", email: other.email };
  assert.ok((await (await api.GET()).json()).accounts.some((a) => a.id === "ACC-SHARE-1"), "the second coordinator sees the account");
  current = { id: "owner", email: "owner@example.com" };
  await check("account_coordinator", { id: "ACC-SHARE-1", account_ids: ["ACC-SHARE-1"], coordinator_id: "" });
  const shared = await dbRow("SELECT coordinator_id,coordinator_2_id FROM accounts WHERE id='ACC-SHARE-1'");
  assert.deepEqual([shared.coordinator_id, shared.coordinator_2_id], [other.id, null], "removing the first moves the second up");

  // Project Operations (Taha) tops up and unblocks; a coordinator cannot.
  await check("staff", { name: "Accounts Keeper", email: "keeper@example.com", roles: ["Project Operations", "Team Supervisor"], reason: "Probe the account keepers" });
  current = { id: "keeper-login", email: "keeper@example.com" };
  await check("account_topup", { id: "ACC-SHARE-1", amount: 5, reference: "TRX-2001" });
  await check("account_status", { id: "ACC-SHARE-1", status: "Blocked", reason: "The platform suspended it" });
  await check("account_status", { id: "ACC-SHARE-1", status: "Available", reason: "The platform restored it" });
  assert.equal((await dbRow("SELECT status FROM accounts WHERE id='ACC-SHARE-1'")).status, "Available");
  current = { id: "other-login", email: other.email };
  assert.match((await post("account_status", { id: "ACC-SHARE-1", status: "Blocked", reason: "Trying without the right" })).error, /role|Project Operations/);
  current = { id: "owner", email: "owner@example.com" };
});

test("session join logins are encrypted and shown only to the group's own people", async () => {
  const api = await route("join-accounts");
  const call = async (x) =>
    (await api.POST(new Request("https://test.local/api/join-accounts", { method: "POST", body: JSON.stringify(x) }))).json();
  globalThis.__testEnv.CREDENTIAL_ENCRYPTION_KEY = "b".repeat(64);
  const group = await dbRow(
    "SELECT g.id,g.supervisor,c.id cid,c.email cemail,s.email semail FROM groups g JOIN users c ON c.id=g.coordinator JOIN users s ON s.id=g.supervisor WHERE g.status='Active' AND g.coach<>'staff-support-coach' AND NOT EXISTS (SELECT 1 FROM group_coaches x WHERE x.group_id=g.id AND x.user_id='staff-support-coach' AND x.status='Active') LIMIT 1",
  );
  await dbExec("UPDATE groups SET provider='YAT', coach='staff-coach' WHERE id=?", group.id);
  // Only an administrator stores them.
  current = { id: group.cid, email: group.cemail };
  assert.match((await call({ action: "set", kind: "coach", provider: "YAT", group_id: group.id, username: "g@yat.example", password: "coach-pass-1" })).error, /role/);
  current = { id: "owner", email: "owner@example.com" };
  assert.equal((await call({ action: "set", kind: "coach", provider: "YAT", group_id: group.id, username: "g@yat.example", password: "coach-pass-1" })).ok, true);
  assert.equal((await call({ action: "set", kind: "coordinator", provider: "YAT", username: "coord@yat.example", password: "coord-pass-1" })).ok, true);
  const raw = JSON.stringify(await dbRows("SELECT * FROM join_accounts"));
  assert.ok(!raw.includes("coach-pass-1") && !raw.includes("g@yat.example"), "stored encrypted");

  // The group's coach and Coach Operations see the coach login.
  current = { id: "coach-login", email: "staff-coach@example.invalid" };
  assert.equal((await call({ action: "reveal", kind: "coach", group_id: group.id })).password, "coach-pass-1");
  assert.match((await call({ action: "reveal", kind: "coordinator", group_id: group.id })).error, /not yours/);
  current = { id: "coach-ops-login", email: "staff-coach-ops@example.invalid" };
  assert.equal((await call({ action: "reveal", kind: "coach", group_id: group.id })).username, "g@yat.example");
  assert.match((await call({ action: "reveal", kind: "coordinator", group_id: group.id })).error, /not yours/);
  // Another coach does not.
  current = { id: "support-coach-login", email: "staff-support-coach@example.invalid" };
  assert.match((await call({ action: "reveal", kind: "coach", group_id: group.id })).error, /not yours/);

  // The coordinator and their supervisor see the coordinators' login, not the coach's.
  current = { id: group.cid, email: group.cemail };
  assert.equal((await call({ action: "reveal", kind: "coordinator", group_id: group.id })).password, "coord-pass-1");
  assert.match((await call({ action: "reveal", kind: "coach", group_id: group.id })).error, /not yours/);
  current = { id: group.supervisor, email: group.semail };
  assert.equal((await call({ action: "reveal", kind: "coordinator", group_id: group.id })).username, "coord@yat.example");
  // A coordinator of another group does not.
  const other = await dbRow("SELECT u.id,u.email FROM groups g JOIN users u ON u.id=g.coordinator WHERE g.coordinator<>? AND g.supervisor<>? LIMIT 1", group.cid, group.supervisor);
  if (other) {
    current = { id: other.id, email: other.email };
    assert.match((await call({ action: "reveal", kind: "coordinator", group_id: group.id })).error, /not yours/);
  }
  current = { id: "owner", email: "owner@example.com" };
  const audit = await dbRows("SELECT value FROM audit_events WHERE action='Join login shown'");
  assert.ok(audit.length >= 4, "every look is recorded");
  assert.ok(!JSON.stringify(audit).includes("pass-1"), "and the password never reaches the audit log");
});

// A yes to replacing a portal sheet holds for the sheet it was given about (25 December 2026): it names
// the sheet in use, as the page's "Replace anyway" does with the id the refusal gave it.
async function portalYes(batch) {
  const staged = await dbRow("SELECT sheet FROM portal_uploads WHERE batch_id=?", batch);
  const inUse = await dbRow("SELECT batch_id FROM portal_uploads WHERE sheet=? AND status='Active' ORDER BY committed_at DESC LIMIT 1", staged?.sheet);
  const yes = { confirm: true, in_use: inUse?.batch_id ?? null };
  if (staged?.sheet !== "gigs") return yes;
  // A gigs file is measured against the students sheet too.
  const students = await dbRow("SELECT batch_id FROM portal_uploads WHERE sheet='students' AND status='Active' ORDER BY committed_at DESC LIMIT 1");
  return { ...yes, students_in_use: students?.batch_id ?? null };
}

test("leaders upload the portal's students and gigs sheets, which replace the last upload and link to our students", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const portal = await route("portal");
  const post = (body) => portal.POST(new Request("https://test.local/api/portal", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
  const get = async (query = "") => (await portal.GET(new Request("https://test.local/api/portal" + query))).json();
  const ours = await dbRow("SELECT s.id,s.email,g.coordinator FROM students s JOIN groups g ON g.id=s.group_id WHERE s.email IS NOT NULL AND s.lifecycle='Active' LIMIT 1");
  const coordinator = await dbRow("SELECT id,email FROM users WHERE id=?", ours.coordinator);
  const studentsMapping = { ID: "portal_id", Email: "email", "Full Name": "full_name", "Final Status": "final_status", "Total Gigs": "total_gigs" };
  // Since 25 December 2026 a file with clearly fewer rows or graduates than the sheet in use waits for a
  // yes. The small sheets of these older tests replace each other wholesale, so their commits say yes
  // (portalYes); the refusal itself has its own test further down.
  const send = async (sheet, mapping, rows) => {
    const begun = await (await post({ action: "begin", sheet, mapping, total: rows.length, file_name: sheet + ".xlsx" })).json();
    assert.ok(begun.batch, JSON.stringify(begun));
    for (let i = 0; i < rows.length; i += 2) assert.equal((await post({ action: "chunk", batch: begun.batch, rows: rows.slice(i, i + 2) })).status, 200);
    return (await post({ action: "commit", batch: begun.batch, ...(await portalYes(begun.batch)) })).json();
  };
  // A mapping without the key is refused.
  assert.match((await (await post({ action: "begin", sheet: "gigs", mapping: { Title: "title" }, total: 1 })).json()).error, /Map these columns first/);
  let done = await send("students", studentsMapping, [
    { portal_id: "P-1", email: ours.email.toUpperCase(), full_name: "Linked student", final_status: "Graduated", total_gigs: "3" },
    { portal_id: "P-2", email: "someone-else@example.org", full_name: "Portal only", final_status: "Started", total_gigs: "1" },
    { portal_id: "P-3", email: "third@example.org", full_name: "Third", final_status: "Not Started", total_gigs: "0" },
  ]);
  assert.equal(done.rows, 3);
  assert.equal(done.linked, 1, "linked by email, whatever its case");
  done = await send("gigs", { ID: "portal_gig_id", "Student ID": "portal_student_id", Title: "title", Price: "price", Status: "status", "Auditor Status": "auditor_status", "Created On": "created_on" }, [
    { portal_gig_id: "G-1", portal_student_id: "P-1", title: "Logo", price: "5", status: "Approved", auditor_status: "Approved", created_on: "46050" },
    { portal_gig_id: "G-2", portal_student_id: "P-1", title: "Banner", price: "5", status: "Rejected", auditor_status: "Pending", created_on: "2026-05-01" },
    { portal_gig_id: "G-3", portal_student_id: "P-2", title: "Deck", price: "10", status: "Approved", auditor_status: "Approved", created_on: "" },
  ]);
  assert.equal(done.rows, 3);
  let view = await get();
  assert.equal(view.students.length, 3);
  const linked = view.students.find((s) => s.portal_id === "P-1");
  assert.equal(linked.student_id, ours.id);
  // Our active students the sheet does not have are listed apart; the linked one is not among them.
  assert.ok(Array.isArray(view.notInSheet) && view.notInSheet.length > 0, "students missing from the sheet are listed");
  assert.ok(!view.notInSheet.some((r) => r.id === ours.id), "a student the sheet links to is not missing");
  assert.ok(view.notInSheet.every((r) => !String(r.id).startsWith("DEMO-")), "no demo students");
  assert.deepEqual(
    (({ total, approved, rejected, audit_pending }) => ({ total: Number(total), approved: Number(approved), rejected: Number(rejected), audit_pending: Number(audit_pending) }))(view.gigCounts.find((g) => g.portal_student_id === "P-1")),
    { total: 2, approved: 1, rejected: 1, audit_pending: 1 },
  );
  assert.ok(view.mappings.students, "the mapping is remembered");
  const gigs = (await get("?student=P-1")).gigs;
  assert.equal(gigs.length, 2);
  assert.ok(gigs.find((g) => g.portal_gig_id === "G-1").created_on.startsWith("2026-01-28"), "an Excel day number is read as a date");
  // A new upload replaces the last one.
  await send("students", studentsMapping, [{ portal_id: "P-1", email: ours.email, full_name: "Linked student", final_status: "Graduated", total_gigs: "4" }]);
  view = await get();
  assert.equal(view.students.length, 1);
  assert.equal((await dbRow("SELECT count(*) n FROM portal_students")).n, 1, "the replaced rows are gone");
  assert.equal(view.active.students.status, "Active");
  // A coordinator sees only their own linked students, and cannot upload.
  current = { id: coordinator.id, email: coordinator.email };
  view = await get();
  assert.ok(view.students.every((s) => s.student_id === ours.id));
  assert.equal(view.canUpload, false);
  assert.match((await (await post({ action: "begin", sheet: "students", mapping: studentsMapping, total: 1 })).json()).error, /uploaded by supervisors/);
  current = { id: "owner", email: "owner@example.com" };
});

test("the portal flags a gig as a possible duplicate by its proof, or by its link on the same day", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const portal = await route("portal");
  const post = (body) => portal.POST(new Request("https://test.local/api/portal", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
  const send = async (sheet, mapping, rows) => {
    const begun = await (await post({ action: "begin", sheet, mapping, total: rows.length, file_name: sheet + ".xlsx" })).json();
    assert.ok(begun.batch, JSON.stringify(begun));
    assert.equal((await post({ action: "chunk", batch: begun.batch, rows })).status, 200);
    return (await post({ action: "commit", batch: begun.batch, ...(await portalYes(begun.batch)) })).json();
  };
  await send("students", { ID: "portal_id", Email: "email", "Full Name": "full_name" }, [
    { portal_id: "D-1", email: "d1@example.org", full_name: "Dup One" },
    { portal_id: "D-2", email: "d2@example.org", full_name: "Dup Two" },
    { portal_id: "D-3", email: "d3@example.org", full_name: "Dup Three" },
  ]);
  const gig = (id, student, link, day, proof) => ({ portal_gig_id: id, portal_student_id: student, title: "Gig " + id, url: link, created_on: day, proof_url: proof, status: "Pending" });
  await send("gigs", { ID: "portal_gig_id", "Student ID": "portal_student_id", Title: "title", Link: "url", "Created On": "created_on", Proof: "proof_url", Status: "status" }, [
    gig("DG-1", "D-1", "https://nafezly.com/service/1", "2026-05-01", "https://proof/Proof_A.PNG"),
    gig("DG-2", "D-1", "https://nafezly.com/service/1", "2026-05-01", "https://proof/b"),
    // The same service sold again another day is a repeat sale, not a duplicate.
    gig("DG-3", "D-1", "https://nafezly.com/service/1", "2026-05-09", "https://proof/c"),
    // One proof on two rows, whatever the links.
    gig("DG-4", "D-2", "https://kafiil.com/service/9", "2026-05-02", "https://proof/Proof_A.PNG"),
    // One general site address for two students on one day, and again another day.
    gig("DG-5", "D-2", "https://outlier.ai", "2026-05-03", "https://proof/e"),
    gig("DG-6", "D-3", "https://outlier.ai", "2026-05-03", "https://proof/f"),
    gig("DG-7", "D-3", "https://outlier.ai", "2026-05-04", "https://proof/g"),
  ]);
  const found = await (await portal.GET(new Request("https://test.local/api/portal?duplicates=1"))).json();
  assert.ok(!found.error, found.error);
  assert.equal(found.repeats.length, 1, JSON.stringify(found.repeats));
  assert.deepEqual([found.repeats[0].portal_id, found.repeats[0].day, found.repeats[0].count], ["D-1", "2026-05-01", 2]);
  assert.deepEqual(found.repeats[0].gig_ids.sort(), ["DG-1", "DG-2"]);
  assert.equal(found.proofs.length, 1);
  assert.deepEqual(found.proofs[0].gig_ids.sort(), ["DG-1", "DG-4"]);
  assert.equal(found.proofs[0].link, "https://proof/Proof_A.PNG", "shown with its own capitals: the portal opens no other");
  assert.equal(found.shared.length, 1);
  assert.deepEqual([found.shared[0].day, found.shared[0].students.map((x) => x.name).sort()], ["2026-05-03", ["Dup Three", "Dup Two"]]);
});

test("a backup coach takes one session, and a group's new coach or coordinator takes only the sessions to come", async () => {
  current = { id: "owner", email: "owner@example.com" };
  // The group with the most free weeks, and three of them.
  const groups = await dbRows("SELECT g.id,g.coordinator,(SELECT count(*) FROM sessions t WHERE t.group_id=g.id AND t.status<>'Cancelled') n FROM groups g WHERE g.status='Active' ORDER BY n, g.id LIMIT 1");
  const group = groups[0];
  const taken = new Set((await dbRows("SELECT week FROM sessions WHERE group_id=? AND status<>'Cancelled'", group.id)).map((r) => Number(r.week)));
  const [w1, w2, w3] = [1, 2, 3, 4, 5, 6, 7, 8].filter((w) => !taken.has(w));
  const at = (days) => new Date(Date.now() + days * 86400000).toISOString();
  await check("session", { id: "SES-PAY-PAST", group_id: group.id, title: "Held", starts_at: at(-10), week: w1, duration_minutes: 180, coach_id: "staff-coach" });
  await check("session", { id: "SES-PAY-NEXT", group_id: group.id, title: "Next", starts_at: at(170), week: w2, duration_minutes: 180, coach_id: "staff-coach" });
  await check("session", { id: "SES-PAY-LATER", group_id: group.id, title: "Later", starts_at: at(177), week: w3, duration_minutes: 180, coach_id: "staff-coach" });
  assert.equal((await dbRow("SELECT coordinator_id FROM sessions WHERE id='SES-PAY-PAST'")).coordinator_id, group.coordinator, "a session remembers its coordinator");
  // A backup coach for one session, created on the spot by Coach Operations.
  current = { id: "staff-coach-ops", email: "staff-coach-ops@example.invalid" };
  // A held session can be given to whoever actually held it (21 October 2026), still with a reason.
  assert.match((await post("session_coach", { id: "SES-PAY-PAST", coach_id: "staff-support-coach", reason: "x" })).error, /Say why/);
  assert.match((await post("session_coach", { id: "SES-PAY-NEXT", new_name: "Backup Coach", new_email: "backup.coach@example.org", new_national_id: "123", reason: "Mariam is travelling" })).error, /national ID/i);
  await check("session_coach", { id: "SES-PAY-NEXT", new_name: "Backup Coach", new_email: "backup.coach@example.org", new_national_id: "29901011234567", new_phone: "1012345678", reason: "Mariam is travelling" });
  // Any other member of staff can stand in for one session, a quality reviewer for one.
  await check("session_coach", { id: "SES-PAY-LATER", coach_id: "staff-quality", reason: "The coach is ill today" });
  assert.equal((await dbRow("SELECT coach_id FROM sessions WHERE id='SES-PAY-LATER'")).coach_id, "staff-quality");
  await check("session_coach", { id: "SES-PAY-LATER", coach_id: "staff-coach", reason: "The coach is back" });
  const backup = await dbRow("SELECT * FROM users WHERE email='backup.coach@example.org'");
  assert.ok(JSON.parse(backup.roles).includes("Coach"));
  assert.equal(backup.title, "Backup Coach");
  assert.equal((await dbRow("SELECT coach_id FROM sessions WHERE id='SES-PAY-NEXT'")).coach_id, backup.id, "the backup holds that session");
  assert.equal((await dbRow("SELECT coach_id FROM sessions WHERE id='SES-PAY-LATER'")).coach_id, "staff-coach", "the next one keeps its coach");
  assert.ok(await dbRow("SELECT id FROM group_coaches WHERE group_id=? AND user_id=? AND coach_type='Backup Coach'", group.id, backup.id), "and can see the group to take attendance");
  current = { id: "coach-login", email: "staff-coach@example.invalid" };
  assert.match((await post("session_coach", { id: "SES-PAY-LATER", coach_id: "staff-support-coach", reason: "Swap" })).error, /role/);
  // A new group coach and coordinator take the sessions to come; the held session keeps both.
  current = { id: "owner", email: "owner@example.com" };
  const coordinator = await dbRow("SELECT id FROM users WHERE roles LIKE '%Operations Coordinator%' AND id<>? AND active=1 LIMIT 1", group.coordinator);
  await programCheck("bulk_group_owner", { group_ids: [group.id], owner_type: "Coordinator", owner: coordinator.id, reason: "New coordinator for the group" });
  await programCheck("bulk_group_owner", { group_ids: [group.id], owner_type: "Coach", owner: "staff-support-coach", reason: "New coach for the group" });
  const past = await dbRow("SELECT coach_id,coordinator_id FROM sessions WHERE id='SES-PAY-PAST'");
  assert.equal(past.coach_id, "staff-coach", "the held session keeps the coach who held it");
  assert.equal(past.coordinator_id, group.coordinator, "and its coordinator");
  const later = await dbRow("SELECT coach_id,coordinator_id FROM sessions WHERE id='SES-PAY-LATER'");
  assert.equal(later.coach_id, "staff-support-coach");
  assert.equal(later.coordinator_id, coordinator.id);
  await programCheck("bulk_group_owner", { group_ids: [group.id], owner_type: "Coordinator", owner: group.coordinator, reason: "Restore" });
});

test("a group's new coach starts on a chosen day; earlier sessions keep the coach who had them", async () => {
  current = { id: "owner", email: "owner@example.com" };
  const group = (await dbRows("SELECT g.id,(SELECT count(*) FROM sessions t WHERE t.group_id=g.id AND t.status<>'Cancelled') n FROM groups g WHERE g.status='Active' ORDER BY n, g.id LIMIT 1"))[0];
  const taken = new Set((await dbRows("SELECT week FROM sessions WHERE group_id=? AND status<>'Cancelled'", group.id)).map((r) => Number(r.week)));
  const [w1, w2, w3] = [1, 2, 3, 4, 5, 6, 7, 8].filter((w) => !taken.has(w));
  await dbExec("UPDATE groups SET coach='staff-coach' WHERE id=?", group.id);
  const at = (days) => new Date(Date.now() + days * 86400000).toISOString();
  const cairo = (iso) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
  // Sessions that only follow the group's coach: no coach is written on them.
  await check("session", { id: "SES-FROM-HELD", group_id: group.id, title: "Held", starts_at: at(-12), week: w1, duration_minutes: 180 });
  await check("session", { id: "SES-FROM-BEFORE", group_id: group.id, title: "Before the change", starts_at: at(201), week: w2, duration_minutes: 180 });
  await check("session", { id: "SES-FROM-AFTER", group_id: group.id, title: "After the change", starts_at: at(208), week: w3, duration_minutes: 180 });
  const from = cairo(at(205));
  assert.match(
    (await programPost("bulk_group_owner", { group_ids: [group.id], owner_type: "Coach", owner: "staff-support-coach", reason: "Change", from: cairo(at(-3)) })).error,
    /today or later/,
  );
  await programCheck("bulk_group_owner", { group_ids: [group.id], owner_type: "Coach", owner: "staff-support-coach", reason: "New coach from the next block", from });
  const coachOf = async (id) => (await dbRow("SELECT coach_id FROM sessions WHERE id=?", id))?.coach_id;
  assert.equal(await coachOf("SES-FROM-HELD"), "staff-coach", "the held session records the coach who held it");
  assert.equal(await coachOf("SES-FROM-BEFORE"), "staff-coach", "a session before the chosen day keeps the old coach");
  assert.equal(await coachOf("SES-FROM-AFTER"), "staff-support-coach", "sessions from the chosen day move");
  assert.equal((await dbRow("SELECT coach FROM groups WHERE id=?", group.id)).coach, "staff-support-coach");
  // One session can still be changed on its own afterwards.
  current = { id: "staff-coach-ops", email: "staff-coach-ops@example.invalid" };
  await check("session_coach", { id: "SES-FROM-BEFORE", coach_id: "staff-support-coach", reason: "Old coach is away that day" });
  assert.equal(await coachOf("SES-FROM-BEFORE"), "staff-support-coach");
  // Coach Operations can also take the coach off the group from a day: those sessions have no coach,
  // and the coach stops seeing the group once no session of it is left to them.
  await programCheck("bulk_group_owner", { group_ids: [group.id], owner_type: "Coach", remove: true, reason: "Coach left the programme", from: cairo(at(206)) });
  assert.equal(await coachOf("SES-FROM-AFTER"), null, "the session after the day has no coach");
  assert.equal(await coachOf("SES-FROM-HELD"), "staff-coach", "the held session keeps its coach");
  assert.equal((await dbRow("SELECT coach FROM groups WHERE id=?", group.id)).coach, "system-unassigned-coach");
  assert.equal(
    (await dbRow("SELECT status FROM group_coaches WHERE group_id=? AND user_id='staff-support-coach' AND coach_type='Outcome Coach'", group.id))?.status,
    "Active",
    "they keep the group while a session before the day is still theirs",
  );
  await dbExec("DELETE FROM sessions WHERE id='SES-FROM-BEFORE'");
  await programCheck("bulk_group_owner", { group_ids: [group.id], owner_type: "Coach", owner: "staff-support-coach", reason: "Back", from: cairo(at(0)) });
  await programCheck("bulk_group_owner", { group_ids: [group.id], owner_type: "Coach", remove: true, reason: "Coach left the programme", from: cairo(at(0)) });
  assert.equal(
    (await dbRow("SELECT status FROM group_coaches WHERE group_id=? AND user_id='staff-support-coach' AND coach_type='Outcome Coach'", group.id)).status,
    "Removed",
    "and lose it once none is left",
  );
  assert.match((await programPost("bulk_group_owner", { group_ids: [group.id], owner_type: "Coach", remove: true, reason: "Again" })).error, /no coach to remove/);
  current = { id: "owner", email: "owner@example.com" };
  for (const id of ["SES-FROM-HELD", "SES-FROM-BEFORE", "SES-FROM-AFTER"]) await dbExec("DELETE FROM sessions WHERE id=?", id);
});


test("attendance is Present or Absent, and a coach cannot change what the coordinator saved", async () => {
  current = { id: "owner", email: "owner@example.com" };
  const group = (await dbRows("SELECT g.id,g.coordinator,(SELECT count(*) FROM sessions t WHERE t.group_id=g.id AND t.status<>'Cancelled') n FROM groups g WHERE g.status='Active' AND (SELECT count(*) FROM students s WHERE s.group_id=g.id AND s.lifecycle='Active')>=2 ORDER BY n, g.id LIMIT 1"))[0];
  const taken = new Set((await dbRows("SELECT week FROM sessions WHERE group_id=? AND status<>'Cancelled'", group.id)).map((r) => Number(r.week)));
  const week = [1, 2, 3, 4, 5, 6, 7, 8].find((w) => !taken.has(w));
  await check("session", { id: "SES-TRUTH-1", group_id: group.id, title: "Register", starts_at: new Date(Date.now() - 3 * 3600000).toISOString(), week, duration_minutes: 180 });
  await dbExec(
    "INSERT OR IGNORE INTO group_coaches(id,group_id,user_id,coach_type,status,onboarding_status,assigned_by,assigned_at) VALUES(?,?,?,?,?,?,?,?)",
    "GC-TRUTH-1", group.id, "staff-coach", "Outcome Coach", "Active", "Pending", "owner", new Date().toISOString(),
  );
  const [a, b] = (await dbRows("SELECT id FROM students WHERE group_id=? AND lifecycle='Active' ORDER BY id LIMIT 2", group.id)).map((r) => r.id);
  const coordinator = await dbRow("SELECT id,email FROM users WHERE id=?", group.coordinator);
  current = { id: coordinator.id, email: coordinator.email };
  assert.match((await post("session_attendance", { id: "SES-TRUTH-1", marks: { [a]: "Late" } })).error, /attended or absent/);
  await check("session_attendance", { id: "SES-TRUTH-1", marks: { [a]: "Absent" } });
  // The coach marks both present; the coordinator's Absent stands.
  current = { id: "coach-login", email: "staff-coach@example.invalid" };
  await check("session_attendance", { id: "SES-TRUTH-1", marks: { [a]: "Present", [b]: "Present" } });
  assert.equal((await dbRow("SELECT status FROM attendance WHERE session_id='SES-TRUTH-1' AND student_id=?", a)).status, "Absent");
  assert.equal((await dbRow("SELECT status FROM attendance WHERE session_id='SES-TRUTH-1' AND student_id=?", b)).status, "Present");
  // The coordinator can still change their own mark.
  current = { id: coordinator.id, email: coordinator.email };
  await check("session_attendance", { id: "SES-TRUTH-1", marks: { [a]: "Present" } });
  assert.equal((await dbRow("SELECT status FROM attendance WHERE session_id='SES-TRUTH-1' AND student_id=?", a)).status, "Present");
  current = { id: "owner", email: "owner@example.com" };
});

test("staff carry a title and a team chosen from two, set in the staff form and audited", async () => {
  current = { id: "owner", email: "owner@example.com" };
  await check("staff", { name: "Team Probe", email: "team.probe@example.org", roles: ["Operations Coordinator"], title: "Operations Coordinator", team: "Service Team", reason: "New coordinator" });
  let row = await dbRow("SELECT title,team FROM users WHERE email='team.probe@example.org'");
  assert.deepEqual([row.title, row.team], ["Operations Coordinator", "Service Team"]);
  assert.match((await post("staff", { name: "Team Probe", email: "team.probe@example.org", roles: ["Operations Coordinator"], team: "Sales Team", reason: "Typo" })).error, /Target Team or the Service Team/);
  await check("staff", { name: "Team Probe", email: "team.probe@example.org", roles: ["Operations Coordinator"], team: "Target Team", reason: "Moved to the Target Team" });
  row = await dbRow("SELECT title,team FROM users WHERE email='team.probe@example.org'");
  assert.deepEqual([row.title, row.team], ["Operations Coordinator", "Target Team"], "the title stays when only the team changes");
  const audit = await dbRow("SELECT value,reason FROM audit_events WHERE action='staff' AND value LIKE '%team_change%' AND value LIKE '%Target Team%' ORDER BY created_at DESC LIMIT 1");
  assert.deepEqual(JSON.parse(audit.value).team_change, { from: "Service Team", to: "Target Team" });
});

test("one group message logs a contact for every active student in the group", async () => {
  current = { id: "owner", email: "owner@example.com" };
  const group = await dbRow("SELECT g.id,g.coordinator,u.email FROM groups g JOIN users u ON u.id=g.coordinator WHERE g.status='Active' AND (SELECT count(*) FROM students s WHERE s.group_id=g.id AND s.lifecycle='Active')>=2 LIMIT 1");
  const members = await dbRows("SELECT id FROM students WHERE group_id=? AND lifecycle='Active' ORDER BY id", group.id);
  const at = new Date().toISOString();
  current = { id: group.coordinator, email: group.email };
  const other = await dbRow("SELECT id FROM groups WHERE coordinator<>? AND status='Active' LIMIT 1", group.coordinator);
  assert.match((await post("group_contact", { group_id: other.id, channel: "WhatsApp", outcome: "Responded", occurred_at: at, notes: "Weekly reminder" })).error, /only your own groups/);
  assert.match((await post("group_contact", { group_id: group.id, proof_id: "ANY", channel: "WhatsApp", outcome: "Responded", occurred_at: at, notes: "Weekly reminder" })).error, /Only the POH/, "no screenshot any more");
  assert.match((await post("group_contact", { group_id: group.id, channel: "WhatsApp", outcome: "Responded", occurred_at: at })).error, /comment/);
  await check("group_contact", { group_id: group.id, channel: "WhatsApp", outcome: "Responded", occurred_at: at, notes: "Weekly reminder" });
  const logged = await dbRows("SELECT c.student_id FROM contacts c JOIN students s ON s.id=c.student_id WHERE s.group_id=? AND c.occurred_at=?", group.id, at);
  assert.equal(logged.length, members.length, "every active student has the contact");
  for (const m of members) assert.equal((await dbRow("SELECT last_contact FROM students WHERE id=?", m.id)).last_contact.slice(0, 16), at.slice(0, 16));
  current = { id: "owner", email: "owner@example.com" };
});

test("the students export and the workbook keep the columns they had: this week's Messaged or Reached stays in the app (25 December 2026)", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const exporter = await route("export");
  // Every cell is quoted (csvCell), so this reads the whole file, line breaks inside a cell included.
  const readCsv = (text) => {
    const rows = [[]];
    for (const m of text.replace(/^\uFEFF/, "").matchAll(/"((?:[^"]|"")*)"(,|\r\n|$)/g)) {
      rows.at(-1).push(m[1].replaceAll('""', '"'));
      if (m[2] === "\r\n") rows.push([]);
    }
    return rows;
  };
  const studentsCsv = async () => {
    const r = await exporter.GET(new Request("https://test.local/api/export?module=students"));
    assert.equal(r.status, 200, await r.clone().text());
    return readCsv(await r.text());
  };
  const [before, first] = await studentsCsv();
  const pupil = first[before.indexOf("id")];
  // The student on the first row, the row the columns are taken from, is reached this week.
  const at = new Date().toISOString();
  await check("contact", { student_id: pupil, channel: "WhatsApp", outcome: "Responded", occurred_at: at, next_action: "Check in next week", owner: "owner", due: new Date(Date.now() + 3 * 86400000).toISOString(), notes: "Export columns test" });
  const shown = ((await (await api.GET()).json()).students || []).find((s) => s.id === pupil);
  assert.equal(shown?.week_contact, "reached", "the app has it");
  const [after, again] = await studentsCsv();
  // The export has no fixed row order: PostgreSQL moves a row it has just updated, so the first row can be another student now.
  // On SQLite the row stays first, which is the case that would have put week_contact among the columns; the columns are compared either way.
  if (backend === "sqlite") assert.equal(again[after.indexOf("id")], pupil, "the same first row");
  assert.ok(!after.includes("week_contact"), "not a column of the export");
  assert.deepEqual(after, before, "the same columns, in the same order");
  const { unzipSync, strFromU8 } = await import("fflate");
  const book = await exporter.GET(new Request("https://test.local/api/export?module=workbook"));
  assert.equal(book.status, 200, await book.clone().text());
  const files = unzipSync(new Uint8Array(await book.arrayBuffer()));
  assert.ok(!Object.values(files).some((f) => strFromU8(f).includes("week_contact")), "nor of any tab of the workbook");
});

test("the sessions export names the instructor next to each session, and leaves the cell empty when nobody is known (27 December 2026)", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const exporter = await route("export");
  const readCsv = (text) => {
    const rows = [[]];
    for (const m of text.replace(/^\uFEFF/, "").matchAll(/"((?:[^"]|"")*)"(,|\r\n|$)/g)) {
      rows.at(-1).push(m[1].replaceAll('""', '"'));
      if (m[2] === "\r\n") rows.push([]);
    }
    return rows.filter((r) => r.length > 1);
  };
  const r = await exporter.GET(new Request("https://test.local/api/export?module=sessions"));
  assert.equal(r.status, 200, await r.clone().text());
  const [head, ...body] = readCsv(await r.text());
  const coachAt = head.indexOf("coach_id");
  assert.ok(coachAt >= 0, "the coach's id is still a column");
  assert.equal(head[coachAt + 1], "instructor_name", "the name sits right after it");
  const workspace = await (await api.GET()).json();
  const nameOf = new Map((workspace.staff || []).map((p) => [p.id, p.name]));
  const groupOf = new Map((workspace.groups || []).map((g) => [g.id, g]));
  assert.ok(body.length > 0, "the test data has sessions");
  let named = 0;
  for (const row of body) {
    // The session's own coach, else its group's (by the staff list, or by the name the group row carries).
    const group = groupOf.get(row[head.indexOf("group_id")]);
    const id = row[coachAt] || group?.coach;
    const known = row[coachAt] ? nameOf.get(row[coachAt]) : nameOf.get(group?.coach) || group?.coach_name;
    // The "no coach yet" stand-in (system-unassigned-coach, "Unassigned coach") is nobody: the cell stays empty.
    const expected = (id && !/^system-unassigned/.test(id) && !/^unassigned/i.test(known || "") && known) || "";
    assert.equal(row[coachAt + 1], expected, "the instructor of " + row[head.indexOf("id")]);
    if (expected) named += 1;
    assert.doesNotMatch(row[coachAt + 1], /^(unassigned|n\/a|na|-)$/i, "no filler in the cell");
  }
  assert.ok(named > 0, "at least one session is named");
  // A missing value is an empty cell: the sheet never says null, NaN, undefined or N/A anywhere.
  for (const row of body) for (const cell of row) assert.doesNotMatch(cell, /^(null|nan|undefined|n\/a|unassigned.*)$/i, "no filler in any cell of " + row[head.indexOf("id")]);
  // The search finds a session by its instructor's name.
  const someone = [...new Set(body.map((row) => row[coachAt + 1]).filter(Boolean))][0];
  const found = await exporter.GET(new Request("https://test.local/api/export?module=sessions&search=" + encodeURIComponent(someone)));
  const hits = readCsv(await found.text()).slice(1);
  assert.ok(hits.length > 0 && hits.every((row) => JSON.stringify(row).toLowerCase().includes(someone.toLowerCase())), "searching an instructor's name finds sessions");
  // The workbook's sessions tab has the column too.
  const { unzipSync, strFromU8 } = await import("fflate");
  const book = await exporter.GET(new Request("https://test.local/api/export?module=workbook"));
  const files = unzipSync(new Uint8Array(await book.arrayBuffer()));
  assert.ok(Object.values(files).some((f) => strFromU8(f).includes("instructor_name")), "the workbook's sessions tab");
});

test("demo accounts work on the demo groups only, and nobody else sees them", async () => {
  current = { id: "owner", email: "owner@example.com" };
  const first = await check("demo_refresh");
  assert.equal(first.kept, 0, first.reasons?.join(" | "));
  // A second refresh starts the demo over without tripping on the first.
  assert.equal((await check("demo_refresh")).kept, 0);
  const real = await dbRow("SELECT s.id FROM students s WHERE s.id NOT LIKE 'DEMO-%' LIMIT 1");
  try {
    current = { id: "demo-auth-coordinator", email: "demo.coordinator@example.com" };
    const view = await (await api.GET()).json();
    assert.deepEqual(view.groups.map((g) => g.id).sort(), ["DEMO-G1", "DEMO-G2"]);
    assert.ok(view.students.length && view.students.every((s) => s.id.startsWith("DEMO-")));
    assert.ok(view.staff.every((p) => p.id.startsWith("DEMO-")), "only the demo team");
    // Every member of staff reads a student's national ID since 2 November 2026; it marks whether one is recorded.
    assert.ok(view.students.every((s) => "has_national_id" in s), "each student says whether a national ID is recorded");
    // The demo students marked as contacted have this week's one-to-one contact behind it, any day of the week (25 December 2026).
    const contacted = view.students.filter((s) => s.last_contact);
    assert.ok(contacted.length >= 8, "two of every three demo students are contacted");
    assert.ok(contacted.every((s) => s.week_contact === "reached" && !s.contact_due), "this week, and reached");
    // This week's session started half an hour ago, so attendance can be taken now.
    const live = view.sessions.find((s) => s.id === "DEMO-G1-W2");
    assert.ok(Date.parse(live.starts_at) <= Date.now());
    await check("session_attendance", { id: "DEMO-G1-W2", marks: { "DEMO-S01": "Present", "DEMO-S02": "Absent" } });
    assert.match((await post("task", { student_id: real.id, title: "Real", due: new Date().toISOString(), category: "Contact", priority: "High" })).error, /demo|scope/i);
    assert.match((await post("staff", { name: "X", email: "x@example.com" })).error, /demo/i);
    assert.match((await post("session_coach", { id: "DEMO-G1-W3", new_email: "real@example.com", new_name: "Real" })).error, /demo/i);

    current = { id: "owner", email: "owner@example.com" };
    const owner = await (await api.GET()).json();
    assert.ok(!owner.groups.some((g) => g.id.startsWith("DEMO-")), "real users never see demo groups");
    assert.ok(!owner.staff.some((p) => p.id.startsWith("DEMO-")), "nor the demo team");
    // The workspace says which session logins exist, never the login itself.
    await dbExec("INSERT INTO join_accounts(id,kind,provider,group_id,username,secret,iv,updated_by,updated_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING", "coordinator:TEST", "coordinator", "TEST", null, "sealed-user", "sealed-secret", "iv", "owner", new Date().toISOString());
    const withLogins = await (await api.GET()).json();
    const login = withLogins.joinLogins.find((x) => x.id === "coordinator:TEST");
    assert.ok(login && !("secret" in login) && !("username" in login) && !("iv" in login));
  } finally {
    current = { id: "owner", email: "owner@example.com" };
  }
});

test("supervisors assign client accounts to coordinators; the owner column stays with its keeper", async () => {
  current = { id: "owner", email: "owner@example.com" };
  const sara = await dbRow("SELECT id FROM users WHERE email='staff-sara@example.invalid'");
  const nour = await dbRow("SELECT id FROM users WHERE email='staff-nour@example.invalid'");
  for (const [id, platform] of [["ACC-T1", "Kafeel"], ["ACC-T2", "Nafezly"]])
    await dbExec(
      "INSERT INTO accounts(id,platform,label,status,credits,pending_credits,owner_name,comments) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING",
      id, platform, id.toLowerCase() + "@example.com", "Available", 10, 2, "Owner From Sheet", "note",
    );
  // A supervisor assigns, within their own team.
  current = { id: "supervisor-login", email: "staff-nour@example.invalid" };
  const view = await (await api.GET()).json();
  assert.ok(view.accounts.some((a) => a.id === "ACC-T1"), "supervisors see the pool to assign it");
  assert.ok(view.accounts.every((a) => !("owner_name" in a)), "the owner is not theirs to read");
  const team = view.teamCoordinators;
  const target = team === null ? sara.id : team[0];
  if (target) {
    await check("account_coordinator", { id: "ACC-T1", account_ids: ["ACC-T1"], coordinator_id: target });
    assert.equal((await dbRow("SELECT coordinator_id FROM accounts WHERE id='ACC-T1'")).coordinator_id, target);
  }
  // A coordinator cannot assign, and sees only the accounts assigned to them.
  current = { id: "coordinator", email: "staff-sara@example.invalid" };
  assert.match((await post("account_coordinator", { id: "ACC-T2", account_ids: ["ACC-T2"], coordinator_id: sara.id })).error, /permit|role/i);
  await dbExec("UPDATE accounts SET coordinator_id=? WHERE id='ACC-T2'", sara.id);
  const mine = await (await api.GET()).json();
  assert.ok(mine.accounts.every((a) => a.coordinator_id === sara.id));
  assert.ok(mine.accounts.some((a) => a.id === "ACC-T2"));
  // The keeper of the list (the "account-owner" scope) reads the owner.
  current = { id: "owner", email: "owner@example.com" };
  const admin = await (await api.GET()).json();
  assert.equal(admin.accounts.find((a) => a.id === "ACC-T1").owner_name, "Owner From Sheet");
  void nour;
});

test("the audit history never keeps or shows a national ID", async () => {
  current = { id: "owner", email: "owner@example.com" };
  const s = await dbRow("SELECT id FROM students WHERE id NOT LIKE 'DEMO-%' LIMIT 1");
  await dbExec("INSERT INTO audit_events(id,actor,action,entity_id,previous,value,reason,request_id,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
    "AUD-old-nid", "owner", "Old row", s.id, JSON.stringify({ national_id: "29001011234567", name: "x" }), JSON.stringify({ ok: 1 }), null, "REQ-old-nid", new Date().toISOString());
  await check("engagement", { student_id: s.id, engagement: "At Risk", reason: "Checking the history cleaning" }).catch(() => {});
  const view = await (await api.GET()).json();
  const text = JSON.stringify(view.logs || view.audit || []);
  assert.ok(text.includes("AUD-old-nid"), "the old row is in the feed");
  assert.ok(!text.includes("29001011234567"), "an old row is cleaned on the way out");
  const stored = await dbRows("SELECT previous,value FROM audit_events WHERE actor='owner' ORDER BY created_at DESC LIMIT 20");
  assert.ok(stored.filter((r) => r.previous !== null && !String(r.previous).includes("29001011234567")).every((r) => !/national_id/.test(String(r.previous) + String(r.value))), "new rows are written without it");
});

test("a demo account cannot open a programme-wide case or read real applicants", async () => {
  current = { id: "owner", email: "owner@example.com" };
  await check("demo_refresh");
  current = { id: "demo-auth-po", email: "demo.projectops@example.com" };
  const due = new Date(Date.now() + 86400000).toISOString();
  assert.match((await post("case", { title: "Planted", owner: "DEMO-PO", due, group_id: "DEMO-G1", notes: "A demo case for the test" })).error ?? "", /^$/);
  const planted = await dbRow("SELECT group_id FROM cases WHERE title='Planted'");
  assert.equal(planted.group_id, "DEMO-G1", "the case stays with the demo group");
  assert.ok((await post("case", { title: "Global", owner: "DEMO-PO", due, notes: "A programme-wide case" })).error, "no programme-wide case from the demo");
  const program = await (await programApi.GET(new Request("https://test.local/api/program"))).json();
  assert.deepEqual(program.applications || [], []);
  current = { id: "owner", email: "owner@example.com" };
  const real = await (await api.GET()).json();
  assert.ok(!real.cases.some((c) => c.title === "Planted"), "real users never see the demo case");
});

test("a session rated below 3 by at least three students is a red flag that Coach Operations handles, and each role sees only its own groups", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const groups = await dbRows(
    "SELECT g.id,u.id uid,u.email FROM groups g JOIN users u ON u.id=g.coordinator WHERE g.status='Active' AND g.id NOT LIKE 'DEMO-%' AND EXISTS (SELECT 1 FROM students s WHERE s.group_id=g.id AND s.lifecycle='Active') AND g.id NOT IN (SELECT group_id FROM sessions WHERE week=6) ORDER BY g.id",
  );
  const a = groups[0];
  const b = groups.find((g) => g.uid !== a.uid);
  assert.ok(a && b, "two groups with different coordinators");
  const started = new Date(Date.now() - 6 * 3600000).toISOString();
  await check("session", { id: "SES-FLAG-A", group_id: a.id, title: "Week 6 coaching", starts_at: started, week: 6, duration_minutes: 180 });
  await check("session", { id: "SES-FLAG-B", group_id: b.id, title: "Week 6 coaching", starts_at: started, week: 6, duration_minutes: 180 });
  const rate = async (session, group, ratings) => {
    const learners = await dbRows("SELECT id FROM students WHERE group_id=? AND lifecycle='Active' ORDER BY id LIMIT ?", group, ratings.length);
    for (const [i, [s, c, u]] of ratings.entries())
      await dbExec(
        "INSERT INTO session_feedback(id,session_id,student_id,satisfaction,clarity,searched_gig,usefulness,liked,comments,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
        `SFB-${session}-${i}`, session, learners[i].id, s, c, 1, u, null, i ? null : "Too fast", new Date().toISOString(),
      );
  };
  await rate("SES-FLAG-A", a.id, [[2, 2, 3], [3, 2, 2]]); // 2.3 from two students: too few to flag (25 December 2026)
  await rate("SES-FLAG-B", b.id, [[5, 4, 4]]); // 4.3: good
  const feedbackApi = await route("feedback");
  const get = async (query = "") => (await feedbackApi.GET(new Request("https://test.local/api/feedback" + query))).json();
  const handle = async (body) =>
    (
      await feedbackApi.POST(
        new Request("https://test.local/api/feedback", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "handle_flag", ...body }) }),
      )
    ).json();
  try {
    // A coordinator reads their own group's feedback and no one else's, and cannot handle flags.
    current = { id: a.uid, email: a.email };
    let view = await get();
    assert.equal(view.error, undefined, view.error);
    assert.ok(view.sessions.some((s) => s.id === "SES-FLAG-A"));
    assert.ok(!view.sessions.some((s) => s.id === "SES-FLAG-B"), "another team's session stays hidden");
    assert.ok(view.responses.every((r) => r.session_id !== "SES-FLAG-B"));
    assert.equal(view.handles, false);
    assert.match((await handle({ session_id: "SES-FLAG-A", note: "Spoke to the coach" })).error, /role does not permit/);
    // Coaches do not see students' feedback at all.
    const coach = await dbRow(`SELECT id,email FROM users WHERE roles LIKE '%"Coach"%' AND roles NOT LIKE '%Operations%' AND active=1 LIMIT 1`);
    if (coach) {
      current = { id: coach.id, email: coach.email };
      assert.match((await get()).error, /role does not permit/);
    }
    // Coach Operations sees the open flag, handles it once, and may open a case.
    current = { id: "staff-coach-ops", email: "staff-coach-ops@example.invalid" };
    // Two students' answers do not flag a session: it is not counted, and there is nothing to handle.
    const tooFew = await get("?summary=1");
    assert.match((await handle({ session_id: "SES-FLAG-A", note: "Only two students answered" })).error, /at least three students/);
    assert.equal((await dbRow("SELECT count(*) n FROM feedback_flags WHERE session_id='SES-FLAG-A'")).n, 0);
    // A third student answers and the average stays at 2.3: now it is a red flag.
    const third = (await dbRows("SELECT id FROM students WHERE group_id=? AND lifecycle='Active' ORDER BY id LIMIT 3", a.id))[2];
    assert.ok(third, "the group has a third active student");
    await dbExec(
      "INSERT INTO session_feedback(id,session_id,student_id,satisfaction,clarity,searched_gig,usefulness,liked,comments,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
      "SFB-SES-FLAG-A-2", "SES-FLAG-A", third.id, 2, 3, 1, 2, null, null, new Date().toISOString(),
    );
    const summary = await get("?summary=1");
    assert.equal(summary.handles, true);
    assert.equal(summary.open, tooFew.open + 1);
    assert.match((await handle({ session_id: "SES-FLAG-B", note: "Nothing to fix here" })).error, /below 3 out of 5/);
    assert.match((await handle({ session_id: "SES-FLAG-A", note: "ok" })).error, /5 to 2,000/);
    const done = await handle({ session_id: "SES-FLAG-A", note: "Called the coach; agreed a slower pace next week.", open_case: true });
    assert.equal(done.error, undefined, done.error);
    const kase = await dbRow("SELECT * FROM cases WHERE id=?", done.case_id);
    assert.equal(kase.group_id, a.id, "the case belongs to the group, not the whole programme");
    assert.equal(kase.status, "Open");
    assert.equal((await get("?summary=1")).open, summary.open - 1);
    assert.match((await handle({ session_id: "SES-FLAG-A", note: "Second attempt at it" })).error, /already handled/);
    const flag = (await get()).handled.find((h) => h.session_id === "SES-FLAG-A");
    assert.equal(Number(flag.score), 2.3);
    assert.equal(flag.case_id, done.case_id);
    assert.equal(flag.handled_by, "staff-coach-ops");
  } finally {
    current = { id: "owner", email: "owner@example.com" };
  }
});

test("a coach sees their own students' progress, and nothing about how a gig was paid for", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const progressApi = await route("coach-progress");
  const get = async () => (await progressApi.GET(new Request("https://test.local/api/coach-progress"))).json();
  const learner = await dbRow(
    "SELECT s.id,s.group_id FROM students s JOIN groups g ON g.id=s.group_id WHERE g.coach='staff-coach' AND s.lifecycle='Active' AND g.id NOT LIKE 'DEMO-%' ORDER BY s.id LIMIT 1",
  );
  const at = new Date().toISOString();
  await dbExec(
    "INSERT INTO gigs(id,student_id,platform,title,value,currency,order_ref,status,due,created_at,paid_by_account) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
    "GIG-COACHVIEW", learner.id, "Kafeel", "Bought through ACC-SECRET", 12, "USD", "ORD-COACHVIEW", "Paid", at, at, "ACC-SECRET",
  );
  try {
    current = { id: "staff-coach", email: "staff-coach@example.invalid" };
    const view = await get();
    assert.equal(view.error, undefined, view.error);
    const coached = new Set(
      (
        await dbRows(
          "SELECT g.id FROM groups g WHERE g.coach='staff-coach' OR EXISTS (SELECT 1 FROM group_coaches gc WHERE gc.group_id=g.id AND gc.user_id='staff-coach' AND gc.status='Active' AND gc.coach_type IN ('Outcome Coach','Support Coach'))",
        )
      ).map((g) => g.id),
    );
    assert.ok(view.students.length > 0);
    assert.ok(view.students.every((s) => coached.has(s.group_id)), "only the groups this person coaches");
    // Coaches see their students' phone numbers (decided 24 Oct 2026).
    const phone = (await dbRow("SELECT phone FROM students WHERE id=?", learner.id)).phone;
    assert.equal(view.students.find((s) => s.id === learner.id).phone, phone || null);
    const gig = view.students.find((s) => s.id === learner.id).gigs.find((g) => g.id === "GIG-COACHVIEW");
    assert.ok(gig, "the gig is listed");
    assert.equal(gig.usd, 12);
    assert.equal(gig.review_status, null, "not yet submitted for review");
    const text = JSON.stringify(view);
    for (const hidden of ["ACC-SECRET", "paid_by_account", "account_id", "Bought through", "gig_status", "client_name", "organization"])
      assert.ok(!text.includes(hidden), `the coach view never carries ${hidden}`);
    // A coordinator is not a coach.
    const coordinator = await dbRow(`SELECT id,email FROM users WHERE roles LIKE '%Operations Coordinator%' AND roles NOT LIKE '%"Coach"%' AND roles NOT LIKE '%Admin%' AND active=1 LIMIT 1`);
    current = { id: coordinator.id, email: coordinator.email };
    assert.match((await get()).error, /role does not permit/);
  } finally {
    current = { id: "owner", email: "owner@example.com" };
    await dbExec("DELETE FROM gigs WHERE id='GIG-COACHVIEW'").catch(() => {});
  }
});

test("staff report technical problems with a screenshot, and the system owner works them to resolved", async () => {
  await dbExec("DELETE FROM rate_limits");
  const objects = new Map();
  const previous = globalThis.__testEnv.BUCKET;
  globalThis.__testEnv.BUCKET = {
    put: async (key, value) => void objects.set(key, Buffer.from(value)),
    get: async (key) => (objects.has(key) ? { body: new Blob([objects.get(key)]).stream() } : null),
    delete: async (key) => void objects.delete(key),
  };
  const supportApi = await route("support");
  const png = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);
  const report = async (fields, file) => {
    const body = new FormData();
    for (const [key, value] of Object.entries(fields)) body.set(key, value);
    if (file) body.set("screenshot", new File([file], "shot.png", { type: "image/png" }));
    return (await supportApi.POST(new Request("https://test.local/api/support", { method: "POST", body }))).json();
  };
  const update = async (x) =>
    (
      await supportApi.POST(
        new Request("https://test.local/api/support", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "update", ...x }) }),
      )
    ).json();
  const list = (query = "") => supportApi.GET(new Request("https://test.local/api/support" + query));
  try {
    const coordinator = await dbRow(`SELECT id,email FROM users WHERE roles LIKE '%Operations Coordinator%' AND roles NOT LIKE '%Admin%' AND id NOT LIKE 'DEMO-%' AND active=1 LIMIT 1`);
    current = { id: coordinator.id, email: coordinator.email };
    const base = { category: "Bug", severity: "Major", page: "Sessions", action: "Opened week 3 and pressed Take attendance", happened: "The window closed without saving" };
    assert.match((await report({ ...base, category: "Question" })).error, /kind of problem/);
    assert.match((await report(base, Uint8Array.from([1, 2, 3, 4, 5]))).error, /PNG or JPEG/);
    const sent = await report(base, png);
    assert.equal(sent.error, undefined, sent.error);
    const row = await dbRow("SELECT * FROM support_reports WHERE id=?", sent.id);
    assert.equal(row.reporter, coordinator.id);
    assert.equal(row.status, "Open");
    assert.ok(row.screenshot_key.startsWith("support/") && objects.has(row.screenshot_key));
    assert.ok((await dbRow("SELECT count(*) n FROM notifications WHERE entity_type='support' AND entity_id=?", sent.id)).n >= 1, "the system owner is told");
    let view = await (await list()).json();
    assert.equal(view.admin, false);
    assert.ok(view.reports.some((r) => r.id === sent.id));
    assert.equal((await list("?screenshot=" + sent.id)).status, 200);
    assert.match((await update({ id: sent.id, status: "Resolved", resolution: "Fixed" })).error, /role does not permit/);
    // Another member of staff sees neither the report nor its screenshot.
    const other = await dbRow(`SELECT id,email FROM users WHERE roles NOT LIKE '%Admin%' AND id NOT LIKE 'DEMO-%' AND id<>? AND active=1 LIMIT 1`, coordinator.id);
    current = { id: other.id, email: other.email };
    view = await (await list()).json();
    assert.ok(!view.reports.some((r) => r.id === sent.id));
    assert.match((await (await list("?screenshot=" + sent.id)).json()).error, /not found/);
    // The system owner sees every report and closes it with what was done.
    current = { id: "owner", email: "owner@example.com" };
    view = await (await list()).json();
    assert.equal(view.admin, true);
    assert.ok(view.reports.some((r) => r.id === sent.id));
    assert.match((await update({ id: sent.id, status: "Resolved" })).error, /what was done/);
    assert.equal((await update({ id: sent.id, status: "Resolved", resolution: "Saved marks now persist." })).error, undefined);
    assert.equal((await dbRow("SELECT status FROM support_reports WHERE id=?", sent.id)).status, "Resolved");
    // Demo sign-ins cannot send reports.
    const demo = await dbRow("SELECT id,email FROM users WHERE id LIKE 'DEMO-%' AND active=1 LIMIT 1");
    if (demo) {
      current = { id: demo.id, email: demo.email };
      assert.match((await report(base)).error, /not available in the demo/);
    }
  } finally {
    globalThis.__testEnv.BUCKET = previous;
    current = { id: "owner", email: "owner@example.com" };
  }
});

test("a demo reset lets the same demo link be reviewed again", async () => {
  current = { id: "owner", email: "owner@example.com" };
  await check("demo_refresh");
  current = { id: "demo-auth-qc", email: "demo.qc@example.com" };
  await check("service_qc_review", { service_id: "DEMO-S01-LNK-1", decision: "Lock", comment: "" });
  current = { id: "owner", email: "owner@example.com" };
  await check("demo_refresh");
  const link = await dbRow("SELECT qc_status, revision FROM service_links WHERE id='DEMO-S01-LNK-1'");
  assert.equal(link.qc_status, "Pending");
  assert.ok(Number(link.revision) >= 2, "the reset link starts after its last reviewed revision");
  current = { id: "demo-auth-qc", email: "demo.qc@example.com" };
  await check("service_qc_review", { service_id: "DEMO-S01-LNK-1", decision: "Lock", comment: "" });
  current = { id: "owner", email: "owner@example.com" };
});

test("a demo supervisor assigns demo accounts only", async () => {
  current = { id: "owner", email: "owner@example.com" };
  await check("demo_refresh");
  current = { id: "demo-auth-sup", email: "demo.supervisor@example.com" };
  await check("account_coordinator", { id: "DEMO-ACC-2", account_ids: ["DEMO-ACC-2"], coordinator_id: "DEMO-COORD" });
  assert.equal((await dbRow("SELECT coordinator_id FROM accounts WHERE id='DEMO-ACC-2'")).coordinator_id, "DEMO-COORD");
  await check("account_coordinator", { id: "", account_ids: ["DEMO-ACC-2", "DEMO-ACC-3"], coordinator_id: "DEMO-COORD" });
  await dbExec("INSERT INTO accounts(id,platform,label,status,credits) VALUES('ACC-REAL-X','Kafeel','real@example.com','Available',0) ON CONFLICT(id) DO NOTHING");
  assert.match((await post("account_coordinator", { id: "", account_ids: ["DEMO-ACC-2", "ACC-REAL-X"], coordinator_id: "DEMO-COORD" })).error, /demo/i);
  assert.equal((await dbRow("SELECT coordinator_id FROM accounts WHERE id='ACC-REAL-X'")).coordinator_id, null);
  current = { id: "owner", email: "owner@example.com" };
});

test("the dashboard is for administrators, without national IDs or demo records", async () => {
  const dashboard = await route("dashboard");
  current = { id: "owner", email: "owner@example.com" };
  await check("demo_refresh");
  const res = await dashboard.GET();
  const body = await res.json();
  assert.equal(body.error, undefined, body.error);
  for (const key of ["staff", "groups", "students", "sessions", "attendance", "contacts", "tasks", "cases", "links", "reviews", "feedback", "accounts", "audit"])
    assert.ok(Array.isArray(body[key]), key);
  assert.ok(body.students.length > 0);
  // The services bought through client accounts (28 Nov 2026): the orders Done or with their POH, not the old recorded gigs.
  assert.ok(Array.isArray(body.orders), "orders");
  assert.ok(body.orders.every((o) => ["Done", "Proof Uploaded"].includes(o.status)), "only bought services");
  const text = JSON.stringify(body);
  assert.ok(!/national_id|"phone"|"secret"|"password"/.test(text), "no national IDs, phones or secrets");
  assert.ok(!body.groups.some((g) => g.id.startsWith("DEMO-")) && !body.staff.some((p) => p.id.startsWith("DEMO-")), "no demo records");
  assert.ok(body.audit.every((e) => !("previous" in e) && !("value" in e)), "only who did what and when");
  current = { id: "coordinator", email: "staff-sara@example.invalid" };
  assert.equal((await dashboard.GET()).status, 403);
  current = { id: "demo-auth-po", email: "demo.projectops@example.com" };
  assert.equal((await dashboard.GET()).status, 403);
  current = { id: "owner", email: "owner@example.com" };
});

test("the Target Team posts job opportunities, which a track's students and the Target Team's leaders see", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const api2 = await route("opportunities");
  const get = async () => (await api2.GET()).json();
  const send = async (body) =>
    (await api2.POST(new Request("https://test.local/api/opportunities", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }))).json();
  const group = await dbRow(
    "SELECT g.id,g.track,u.id uid,u.email,u.team FROM groups g JOIN users u ON u.id=g.coordinator WHERE g.status='Active' AND g.id NOT LIKE 'DEMO-%' AND EXISTS (SELECT 1 FROM students s WHERE s.group_id=g.id AND s.lifecycle='Active' AND s.email IS NOT NULL) ORDER BY g.id LIMIT 1",
  );
  const other = await dbRow("SELECT s.id,s.email FROM students s JOIN groups g ON g.id=s.group_id WHERE g.track<>? AND s.lifecycle='Active' AND s.email IS NOT NULL AND g.id NOT LIKE 'DEMO-%' LIMIT 1", group.track);
  const learner = await dbRow("SELECT id,email FROM students WHERE group_id=? AND lifecycle='Active' AND email IS NOT NULL LIMIT 1", group.id);
  const job = { action: "post", url: "https://khamsat.com/community/requests/123", title: "Logo for a coffee shop", track: group.track, platform: "Khamsat", posted_on: new Date().toISOString().slice(0, 10) };
  try {
    // A coordinator outside the Target Team reads nothing and posts nothing.
    await dbExec("UPDATE users SET team='Service Team' WHERE id=?", group.uid);
    current = { id: group.uid, email: group.email };
    assert.match((await get()).error, /Target Team/);
    assert.match((await send(job)).error, /Target Team/);
    // On the Target Team they post, with a real link, a known track and a date that has come.
    await dbExec("UPDATE users SET team='Target Team' WHERE id=?", group.uid);
    assert.match((await send({ ...job, url: "http://khamsat.com/x" })).error, /https/);
    assert.match((await send({ ...job, track: "No such track" })).error, /track/);
    assert.match((await send({ ...job, posted_on: "2999-01-01" })).error, /future/);
    const made = await send(job);
    assert.equal(made.error, undefined, made.error);
    assert.match((await send(job)).error, /already posted/);
    const mine = await get();
    assert.equal(mine.posts, true);
    assert.ok(mine.opportunities.some((o) => o.id === made.id));
    // A student of that track sees it; a student of another track does not.
    current = { id: learner.id, email: learner.email };
    const theirs = await get();
    assert.ok(theirs.opportunities.some((o) => o.id === made.id && o.platform === "Khamsat"));
    assert.ok(!("created_by" in theirs.opportunities[0]), "students are not told who posted it");
    assert.match((await send(job)).error, /staff workspace/);
    if (other) {
      current = { id: other.id, email: other.email };
      assert.ok(!(await get()).opportunities.some((o) => o.id === made.id));
    }
    // Any supervisor (here on the Service Team) sees every post, posts too
    // and removes one, which then leaves the student's page. A coach posts.
    const supervisor = await dbRow(`SELECT id,email,team FROM users WHERE roles LIKE '%Team Supervisor%' AND roles NOT LIKE '%Admin%' AND roles NOT LIKE '%Project Operations%' AND id NOT LIKE 'DEMO-%' AND active=1 LIMIT 1`);
    try {
      current = { id: supervisor.id, email: supervisor.email };
      await dbExec("UPDATE users SET team='Service Team' WHERE id=?", supervisor.id);
      const all = await get();
      assert.equal(all.posts, true);
      assert.equal(all.leads, true);
      assert.ok(all.opportunities.some((o) => o.id === made.id));
      assert.equal((await send({ action: "remove", id: made.id })).error, undefined);
      current = { id: learner.id, email: learner.email };
      assert.ok(!(await get()).opportunities.some((o) => o.id === made.id));
      const coach = await dbRow(`SELECT id,email FROM users WHERE roles LIKE '%"Coach"%' AND roles NOT LIKE '%Admin%' AND active=1 LIMIT 1`);
      current = { id: coach.id, email: coach.email };
      const posted = await send({ ...job, url: "https://khamsat.com/community/requests/456", title: "Banner for a bakery" });
      assert.equal(posted.error, undefined, posted.error);
    } finally {
      await dbExec("UPDATE users SET team=? WHERE id=?", supervisor.team, supervisor.id);
    }
  } finally {
    current = { id: "owner", email: "owner@example.com" };
    await dbExec("UPDATE users SET team=? WHERE id=?", group.team, group.uid);
  }
});

test("session feedback goes at random to the quality team, who read the results student by student, and their notes reach Coach and Project Operations", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const reviewApi = await route("feedback-review");
  const get = async () => (await reviewApi.GET()).json();
  const send = async (body) =>
    (await reviewApi.POST(new Request("https://test.local/api/feedback-review", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }))).json();
  // A second Quality Member, so the work can be shared.
  await dbExec(
    "INSERT INTO users(id,email,name,roles,scopes,active,national_id,phone,title) VALUES(?,?,?,?,?,?,?,?,?)",
    "staff-quality-2", "staff-quality-2@example.invalid", "Second Reviewer", JSON.stringify(["Quality Member"]), "[]", 1, "29801011234561", null, "Quality Member",
  );
  const group = await dbRow(
    "SELECT g.id FROM groups g WHERE g.status='Active' AND g.id NOT LIKE 'DEMO-%' AND (SELECT count(*) FROM students s WHERE s.group_id=g.id AND s.lifecycle='Active')>=2 AND g.id NOT IN (SELECT group_id FROM sessions WHERE week=5) ORDER BY g.id LIMIT 1",
  );
  await check("session", { id: "SES-FR-1", group_id: group.id, title: "Week 5 coaching", starts_at: new Date(Date.now() - 5 * 3600000).toISOString(), week: 5, duration_minutes: 180 });
  const learners = await dbRows("SELECT id FROM students WHERE group_id=? AND lifecycle='Active' ORDER BY id LIMIT 2", group.id);
  for (const [i, l] of learners.entries())
    await dbExec(
      "INSERT INTO session_feedback(id,session_id,student_id,satisfaction,clarity,searched_gig,usefulness,liked,comments,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
      `SFB-FR-${i}`, "SES-FR-1", l.id, 5 - i, 4, i, 4, i ? null : "The examples", null, new Date().toISOString(),
    );
  // Recorded as a handled red flag, so the page counts flags as the feedback page does (25 December 2026).
  await dbExec(
    "INSERT INTO feedback_flags(session_id,score,note,case_id,handled_by,handled_at) VALUES(?,?,?,?,?,?)",
    "SES-FR-1", 2.5, "Handled before the three-answer rule", null, "staff-coach-ops", new Date().toISOString(),
  );

  // The lead's first look gives every session with feedback to a member, evenly.
  current = { id: "staff-quality-lead", email: "staff-quality-lead@example.invalid" };
  const lead = await get();
  assert.equal(lead.error, undefined, lead.error);
  assert.ok(lead.lead);
  // Which sessions Coach Operations handled as a flag is not for the quality team (app/api/feedback):
  // only someone who reads handling on the feedback page gets the ids here.
  assert.deepEqual(lead.handled, [], "the quality team is not told which sessions were handled as a flag");
  current = { id: "owner", email: "owner@example.com" };
  assert.ok((await get()).handled.includes("SES-FR-1"), "an administrator's page knows, so it counts flags as the feedback page does");
  current = { id: "staff-quality-lead", email: "staff-quality-lead@example.invalid" };
  const withFeedback = (await dbRows("SELECT DISTINCT f.session_id FROM session_feedback f JOIN sessions t ON t.id=f.session_id WHERE t.group_id NOT LIKE 'DEMO-%'")).length;
  assert.equal(lead.sessions.length, withFeedback, "every session with feedback is given out");
  const load = await dbRows(
    "SELECT u.id,u.roles,(SELECT count(*) FROM feedback_reviews r WHERE r.reviewer=u.id) n FROM users u WHERE u.active=1 AND u.id NOT LIKE 'DEMO-%' AND (u.roles LIKE '%Quality Member%' OR EXISTS (SELECT 1 FROM feedback_reviews r WHERE r.reviewer=u.id))",
  );
  assert.ok(load.filter((r) => r.n > 0).every((r) => JSON.parse(r.roles).includes("Quality Member")), "only Quality Members review");
  assert.ok(Math.max(...load.map((r) => r.n)) - Math.min(...load.map((r) => r.n)) <= 1, "and evenly");
  const mine = lead.sessions.find((s) => s.id === "SES-FR-1");
  assert.ok(mine && mine.week === 5 && mine.starts_at && "coach_name" in mine);
  // The quality team reads each response with the student who gave it, but never their national ID.
  assert.ok(!/national_id/.test(JSON.stringify(lead.responses)), "no national ID");
  const answered = lead.responses.filter((r) => r.session_id === "SES-FR-1");
  assert.equal(answered.length, 2);
  const names = new Map((await dbRows("SELECT id,name FROM students WHERE id IN (?,?)", learners[0].id, learners[1].id)).map((s) => [s.id, s.name]));
  assert.deepEqual(answered.map((r) => r.student_id).sort(), learners.map((l) => l.id).sort(), "reviewers see who answered");
  assert.ok(answered.every((r) => r.student_name === names.get(r.student_id)), "with the student's name");

  // A member sees only their own; another member's is not theirs to review.
  const owner = (await dbRow("SELECT reviewer FROM feedback_reviews WHERE session_id='SES-FR-1'")).reviewer;
  const other = owner === "staff-quality" ? "staff-quality-2" : "staff-quality";
  current = { id: other, email: other + "@example.invalid" };
  const theirs = await get();
  assert.ok(theirs.sessions.every((s) => s.reviewer === other) && !theirs.sessions.some((s) => s.id === "SES-FR-1"));
  assert.deepEqual(theirs.handled, [], "a member is not told either");
  assert.ok(theirs.responses.every((r) => "student_id" in r && "student_name" in r), "a member sees the students of their sessions too");
  assert.match((await send({ action: "review", session_id: "SES-FR-1", note: "x" })).error, /reviewer it was given to/);
  assert.match((await send({ action: "reassign", session_id: "SES-FR-1", reviewer: other })).error, /Quality Lead/);
  current = { id: owner, email: owner + "@example.invalid" };
  assert.equal((await send({ action: "review", session_id: "SES-FR-1", note: "Students liked the examples." })).ok, true);
  const done = await dbRow("SELECT * FROM feedback_reviews WHERE session_id='SES-FR-1'");
  assert.equal(done.status, "Reviewed");
  assert.equal(done.note, "Students liked the examples.");

  // The lead hands it to someone else, which opens it again for them, and can share the pending ones out again.
  current = { id: "staff-quality-lead", email: "staff-quality-lead@example.invalid" };
  assert.equal((await send({ action: "reassign", session_id: "SES-FR-1", reviewer: other })).ok, true);
  const moved = await dbRow("SELECT * FROM feedback_reviews WHERE session_id='SES-FR-1'");
  assert.equal(moved.reviewer, other);
  assert.equal(moved.status, "Pending");
  assert.equal((await send({ action: "reassign", session_id: "SES-FR-1", reviewer: "staff-sara" })).error, "Choose an active Quality Member.");
  assert.equal((await send({ action: "redistribute" })).ok, true);

  // A coach reads their own sessions' feedback, read-only, without reviewers, notes or students.
  const led = await dbRow("SELECT coalesce(t.coach_id,g.coach) coach FROM sessions t JOIN groups g ON g.id=t.group_id WHERE t.id='SES-FR-1'");
  if (!led.coach || led.coach === "system-unassigned-coach") await dbExec("UPDATE sessions SET coach_id='staff-coach' WHERE id='SES-FR-1'");
  const coachId = led.coach && led.coach !== "system-unassigned-coach" ? led.coach : "staff-coach";
  const coachUser = await dbRow("SELECT id,email FROM users WHERE id=?", coachId);
  current = { id: coachUser.id, email: coachUser.email };
  const own = await get();
  assert.equal(own.error, undefined, own.error);
  assert.ok(own.coach);
  assert.ok(own.sessions.some((s) => s.id === "SES-FR-1"), "the coach sees the session they led");
  assert.ok(own.sessions.every((s) => s.coach_id === coachUser.id), "and only their own");
  assert.deepEqual(own.handled, [], "a coach is not told which of their sessions were handled as a flag");
  assert.ok(!/reviewer|"note"|student_id|student_name/.test(JSON.stringify(own)), "no reviewer, note or student: " + JSON.stringify(own).match(/.{40}(reviewer|"note"|student_id|student_name).{40}/)?.[0]);
  assert.match((await send({ action: "review", session_id: "SES-FR-1", note: "Mine" })).error, /role/, "a coach cannot change anything");

  // The quality note reaches Coach Operations and Project Operations on their feedback page,
  // with the reviewer and the state; the group's coordinator does not get it.
  const feedbackApi = await route("feedback");
  const feedback = async () => (await feedbackApi.GET(new Request("https://test.local/api/feedback"))).json();
  const reviewer = await dbRow("SELECT r.reviewer,u.name FROM feedback_reviews r JOIN users u ON u.id=r.reviewer WHERE r.session_id='SES-FR-1'");
  current = { id: "staff-coach-ops", email: "staff-coach-ops@example.invalid" };
  const ops = await feedback();
  assert.equal(ops.error, undefined, ops.error);
  assert.equal(ops.quality, true);
  const seen = ops.reviews.find((r) => r.session_id === "SES-FR-1");
  assert.equal(seen?.note, "Students liked the examples.", "Coach Operations reads the quality note");
  assert.equal(seen.status, "Pending", "and that it was opened again");
  assert.equal(seen.reviewer, reviewer.reviewer);
  assert.equal(seen.reviewer_name, reviewer.name);
  assert.ok(ops.responses.some((r) => r.session_id === "SES-FR-1" && r.student_name), "and the students who answered");
  const projectOps = await dbRow("SELECT id,email FROM users WHERE roles LIKE '%Project Operations%' AND roles NOT LIKE '%Admin%' AND active=1 AND id NOT LIKE 'DEMO-%' LIMIT 1");
  if (projectOps) {
    current = { id: projectOps.id, email: projectOps.email };
    const project = await feedback();
    assert.equal(project.error, undefined, project.error);
    assert.equal(project.reviews.find((r) => r.session_id === "SES-FR-1")?.note, "Students liked the examples.", "Project Operations reads it too");
  }
  const runner = await dbRow("SELECT u.id,u.email,u.roles FROM groups g JOIN users u ON u.id=g.coordinator WHERE g.id=?", group.id);
  if (runner && !/Coach Operations|Project Operations|Admin/.test(runner.roles)) {
    current = { id: runner.id, email: runner.email };
    const theirView = await feedback();
    assert.equal(theirView.error, undefined, theirView.error);
    assert.ok(theirView.sessions.some((s) => s.id === "SES-FR-1"), "the coordinator reads their group's feedback");
    assert.ok(!("reviews" in theirView) && !("quality" in theirView), "but not the quality review");
    assert.ok(!JSON.stringify(theirView).includes("Students liked the examples."));
  }

  // The people who run groups have their own feedback page; this one is the quality team's.
  current = { id: "coordinator", email: "staff-sara@example.invalid" };
  assert.match((await get()).error, /role/);
  current = { id: "owner", email: "owner@example.com" };
  await dbExec("DELETE FROM feedback_flags WHERE session_id='SES-FR-1'");
  await dbExec("DELETE FROM feedback_reviews WHERE reviewer='staff-quality-2'");
  await dbExec("UPDATE users SET active=0 WHERE id='staff-quality-2'");
});

test("a revoked student disappears for everyone but administrators and the account-owner keeper, and comes back on restore", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const pupil = await dbRow(
    "SELECT s.id,s.lifecycle,g.coordinator,u.email FROM students s JOIN groups g ON g.id=s.group_id JOIN users u ON u.id=g.coordinator WHERE s.lifecycle='Active' AND g.status='Active' AND g.id NOT LIKE 'DEMO-%' AND NOT EXISTS (SELECT 1 FROM service_links l WHERE l.student_id=s.id) ORDER BY s.id LIMIT 1",
  );
  const created = new Date().toISOString();
  await dbExec(
    "INSERT INTO service_links(id,student_id,slot,url,normalized_url,platform,auto_status,auto_result,auto_checked_at,qc_status,qc_comment,qc_actor,qc_at,revision,account_id,submitted_at,updated_at) VALUES(?,?,3,?,?,'Khamsat','Needs Review','{}',?,'Pending',NULL,'staff-quality',NULL,1,NULL,?,?)",
    "SLK-REVOKE", pupil.id, "https://khamsat.com/x/7001-r", "https://khamsat.com/x/7001-r", created, created, created,
  );
  const sees = async (who) => {
    current = who;
    const view = await (await api.GET()).json();
    return view.students.some((s) => s.id === pupil.id);
  };
  const coordinator = { id: pupil.coordinator, email: pupil.email };
  const quality = { id: "quality-login", email: "staff-quality@example.invalid" };
  assert.ok(await sees(coordinator));
  assert.ok(await sees(quality), "the reviewer holding their service sees them");

  // Only administrators and the account-owner keeper revoke.
  current = coordinator;
  assert.match((await post("student_revoke", { student_id: pupil.id, reason: "Left the programme" })).error, /administrator|account-owner/);
  await dbExec("UPDATE users SET scopes=? WHERE id='staff-nour'", JSON.stringify(["account-owner"]));
  current = { id: "staff-nour", email: "staff-nour@example.invalid" };
  assert.match((await post("student_revoke", { student_id: pupil.id, reason: "x" })).error, /Say why/);
  await check("student_revoke", { student_id: pupil.id, reason: "Duplicate registration" });
  assert.equal((await dbRow("SELECT lifecycle FROM students WHERE id=?", pupil.id)).lifecycle, "Revoked");
  assert.equal((await dbRow("SELECT qc_actor FROM service_links WHERE id='SLK-REVOKE'")).qc_actor, null, "their review goes back to the pool");
  assert.ok(await sees({ id: "staff-nour", email: "staff-nour@example.invalid" }), "the keeper still sees them, to restore them");
  assert.ok(await sees({ id: "owner", email: "owner@example.com" }), "and so do administrators");
  assert.ok(!(await sees(coordinator)), "the coordinator no longer sees them");
  current = coordinator;
  assert.match((await post("contact", { student_id: pupil.id, channel: "WhatsApp", outcome: "Responded", occurred_at: created, notes: "x" })).error, /not found/i);
  assert.ok(!(await sees({ id: "staff-quality-lead", email: "staff-quality-lead@example.invalid" })), "nor does the quality team");
  const lead = await (await api.GET()).json();
  assert.ok(Array.isArray(lead.serviceLinks) && !lead.serviceLinks.some((l) => l.student_id === pupil.id), "their links leave the quality queue");

  // Restoring brings them back as they were.
  current = { id: "owner", email: "owner@example.com" };
  await check("student_revoke", { student_id: pupil.id, restore: true, reason: "Registration confirmed" });
  assert.equal((await dbRow("SELECT lifecycle FROM students WHERE id=?", pupil.id)).lifecycle, pupil.lifecycle);
  assert.ok(await sees(coordinator));
  current = { id: "owner", email: "owner@example.com" };
  await dbExec("UPDATE users SET scopes='[]' WHERE id='staff-nour'");
  await dbExec("DELETE FROM service_links WHERE id='SLK-REVOKE'");
});

test("an administrator sends a student's service links for them, through the student's own checks", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const servicesApi = await route("student-services");
  const call = (body) =>
    servicesApi.POST(new Request("https://test.local/api/student-services", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
  const pupil = await dbRow(
    "SELECT s.id,g.coordinator,u.email FROM students s JOIN groups g ON g.id=s.group_id JOIN users u ON u.id=g.coordinator WHERE s.lifecycle='Active' AND g.status='Active' AND g.id NOT LIKE 'DEMO-%' AND NOT EXISTS (SELECT 1 FROM service_links l WHERE l.student_id=s.id) ORDER BY s.id DESC LIMIT 1",
  );
  const links = [
    "https://kafiil.com/service/880001-" + encodeURIComponent("تصميم-واجهات-مستخدم-uiux"),
    "https://nafezly.com/service/880002-" + encodeURIComponent("تحليل-وإعادة-تصميم-UIUX-Audit---Redesign"),
    "https://nafezly.com/service/880003-" + encodeURIComponent("بحث-UX-شامل"),
  ];
  current = { id: pupil.coordinator, email: pupil.email };
  assert.match((await (await call({ action: "submit_services", student_id: pupil.id, services: links })).json()).error, /role/, "only an administrator");
  current = { id: "owner", email: "owner@example.com" };
  const first = await (await call({ action: "submit_services", student_id: pupil.id, services: links.slice(0, 2).concat(links[2]) })).json();
  assert.equal(first.error, undefined, first.error);
  const saved = await dbRows("SELECT slot,platform,qc_status,qc_actor FROM service_links WHERE student_id=? ORDER BY slot", pupil.id);
  assert.deepEqual(saved.map((r) => r.platform), ["Kafiil", "Nafezly", "Nafezly"]);
  assert.ok(saved.every((r) => r.qc_status === "Pending" && r.qc_actor), "pending and given to a reviewer");
  const audit = await dbRow("SELECT actor,action FROM audit_events WHERE entity_id=? ORDER BY created_at DESC LIMIT 1", pupil.id);
  assert.equal(audit.actor, "owner");
  assert.equal(audit.action, "Service links submitted for a student");
  // A further link adds to the ones already in, which stay where they are.
  const more = await (await call({ action: "submit_services", student_id: pupil.id, services: ["https://khamsat.com/designing/logo/880004-" + encodeURIComponent("شعار")] })).json();
  assert.equal(more.error, undefined, more.error);
  assert.equal((await dbRows("SELECT id FROM service_links WHERE student_id=?", pupil.id)).length, 4);
  await dbExec("DELETE FROM service_links WHERE student_id=?", pupil.id);
  await dbExec("DELETE FROM service_submissions WHERE student_id=?", pupil.id);
});

test("coach availability: Coach Operations sees every coach with free and booked hours, and records free hours", async () => {
  await dbExec("DELETE FROM rate_limits");
  const api = await route("coach-availability");
  const get = async () => (await api.GET()).json();
  const send = async (body) =>
    (await api.POST(new Request("https://test.local/api/coach-availability", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }))).json();
  // A coach with an upcoming 7 PM (Cairo) session on a known weekday.
  const group = await dbRow("SELECT id FROM groups WHERE status='Active' AND id NOT LIKE 'DEMO-%' AND id NOT IN (SELECT group_id FROM sessions WHERE week=9) ORDER BY id LIMIT 1");
  let day = "";
  for (let n = 3; !day; n++) {
    const d = new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
    if (!(await dbRow("SELECT 1 FROM sessions WHERE coach_id='staff-coach' AND session_day=? AND status<>'Cancelled'", d))) day = d;
  }
  await dbExec(
    "INSERT INTO sessions(id,group_id,coach_id,title,starts_at,session_day,duration_minutes,status,week) VALUES(?,?,?,?,?,?,?,?,?)",
    "SES-CA-1", group.id, "staff-coach", "Week 9", day + "T16:00:00.000Z", day, 180, "Scheduled", 9,
  );
  const weekday = new Date(day + "T16:00:00.000Z").toLocaleDateString("en-US", { timeZone: "Africa/Cairo", weekday: "short" });

  current = { id: "coach-ops-login", email: "staff-coach-ops@example.invalid" };
  const first = await get();
  assert.equal(first.error, undefined, first.error);
  const coach = first.coaches.find((c) => c.id === "staff-coach");
  assert.ok(coach, "every coach is listed");
  assert.ok(!first.coaches.some((c) => c.id.startsWith("system-unassigned")), "not the placeholder coach");
  assert.ok(!/national_id/.test(JSON.stringify(first)), "no national IDs");
  const s = coach.sessions.find((x) => x.group_id === group.id && x.day === weekday);
  assert.ok(s, "the upcoming session is in the coach's week");
  // 16:00 UTC is 19:00 in Cairo in summer and 18:00 once Egypt's summer time ends.
  const hour = Number(new Date(day + "T16:00:00.000Z").toLocaleTimeString("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", hour12: false }));
  assert.equal(s.time, `${hour}:00`);
  assert.deepEqual(s.keys, [`${weekday}-${hour}`, `${weekday}-${hour + 1}`, `${weekday}-${hour + 2}`]);

  // Free hours are recorded, cleaned of anything outside the grid, and audited.
  const saved = await send({ action: "save", user_id: "staff-coach", slots: ["Sat-17", "Sat-18", "Sat-17", "Xyz-3", "Sun-30"], note: "Prefers evenings" });
  assert.equal(saved.ok, true, saved.error);
  assert.deepEqual(saved.slots, ["Sat-17", "Sat-18"]);
  const again = (await get()).coaches.find((c) => c.id === "staff-coach");
  assert.deepEqual(again.declared, ["Sat-17", "Sat-18"]);
  assert.equal(again.note, "Prefers evenings");
  assert.ok(await dbRow("SELECT 1 FROM audit_events WHERE action='Coach availability saved' AND entity_id='staff-coach'"));
  assert.equal((await send({ action: "save", user_id: "staff-coach-ops", slots: [] })).error, "Choose a coach.");
  assert.equal((await send({ action: "clear", user_id: "staff-coach" })).ok, true);
  assert.equal((await get()).coaches.find((c) => c.id === "staff-coach").declared, null);

  // Coaches and coordinators do not open it.
  current = { id: "coach-login", email: "staff-coach@example.invalid" };
  assert.match((await get()).error, /role/);
  assert.match((await send({ action: "save", user_id: "staff-coach", slots: [] })).error, /role/);
  current = { id: "owner", email: "owner@example.com" };
  await dbExec("DELETE FROM sessions WHERE id='SES-CA-1'");
});

test("the quality queue fingerprints proof screenshots and flags one picture behind two gigs", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const portal = await route("portal");
  const qc = await route("portal-qc");
  const { default: sharp } = await import("sharp");
  const upload = async (sheet, mapping, rows) => {
    const post = async (body) =>
      (await portal.POST(new Request("https://test.local/api/portal", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }))).json();
    const begun = await post({ action: "begin", sheet, mapping, total: rows.length, file_name: sheet + ".xlsx" });
    assert.equal((await post({ action: "chunk", batch: begun.batch, rows })).error, undefined);
    assert.equal((await post({ action: "commit", batch: begun.batch, ...(await portalYes(begun.batch)) })).error, undefined);
  };
  const send = async (body) =>
    (await qc.POST(new Request("https://test.local/api/portal-qc", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }))).json();
  const picture = async (colour, quality) =>
    sharp({ create: { width: 600, height: 400, channels: 3, background: "#ffffff" } })
      .composite([{ input: await sharp({ create: { width: 300, height: 120, channels: 3, background: colour } }).png().toBuffer(), left: colour === "#315ce8" ? 40 : 260, top: colour === "#315ce8" ? 40 : 240 }])
      .jpeg({ quality })
      .toBuffer();
  const host = "https://depiback.eyouthlearning.com/media/status_proof_screenshot/";
  const files = {
    [host + "first.jpg"]: await picture("#315ce8", 90),
    // The same screenshot uploaded again, saved at another quality, under a new link.
    [host + "again.jpg"]: await picture("#315ce8", 60),
    [host + "other.jpg"]: await picture("#ef5a12", 90),
  };
  const realFetch = globalThis.fetch;
  const asked = [];
  globalThis.fetch = async (input, init) => {
    const href = String(input instanceof URL ? input.href : input.url || input);
    asked.push(href);
    if (files[href]) return new Response(files[href], { status: 200, headers: { "content-type": "image/jpeg" } });
    return realFetch(input, init);
  };
  try {
    await upload("students", { ID: "portal_id", Email: "email", "Full Name": "full_name" }, [
      { portal_id: "PP-1", email: "pp1@example.org", full_name: "Proof One" },
      { portal_id: "PP-2", email: "pp2@example.org", full_name: "Proof Two" },
    ]);
    await upload("gigs", { ID: "portal_gig_id", "Student ID": "portal_student_id", Title: "title", Proof: "proof_url", "Provider Status": "provider_status" }, [
      { portal_gig_id: "PG-1", portal_student_id: "PP-1", title: "Logo", proof_url: host + "first.jpg", provider_status: "Pending" },
      { portal_gig_id: "PG-2", portal_student_id: "PP-2", title: "Banner", proof_url: host + "again.jpg", provider_status: "Pending" },
      { portal_gig_id: "PG-3", portal_student_id: "PP-2", title: "Deck", proof_url: host + "other.jpg", provider_status: "Pending" },
      // A link to anywhere else is never fetched.
      { portal_gig_id: "PG-4", portal_student_id: "PP-2", title: "Elsewhere", proof_url: "https://example.org/private.jpg", provider_status: "Pending" },
    ]);
    current = { id: "staff-quality-lead", email: "staff-quality-lead@example.invalid" };
    let view = await (await qc.GET()).json();
    assert.equal(view.error, undefined, view.error);
    assert.deepEqual([Number(view.proofs.total), Number(view.proofs.checked)], [4, 0]);
    const done = await send({ action: "check_proofs" });
    assert.equal(done.error, undefined, done.error);
    assert.deepEqual([done.checked, done.failed, done.remaining], [4, 1, 0], JSON.stringify(await dbRows("SELECT proof_url,error FROM proof_images")));
    assert.ok(!asked.includes("https://example.org/private.jpg"), "only the portal's own server is fetched");
    view = await (await qc.GET()).json();
    const card = (id) => view.reviews.find((r) => r.portal_gig_id === id);
    assert.deepEqual(card("PG-1").same_picture, ["PG-2"], "the same screenshot under another link");
    assert.deepEqual(card("PG-2").same_picture, ["PG-1"]);
    assert.deepEqual(card("PG-3").same_picture, []);
    assert.equal(card("PG-4").proof_checked, false);
    assert.match((await dbRow("SELECT error FROM proof_images WHERE proof_url=?", "https://example.org/private.jpg")).error, /Not a portal proof link/);
    // A second call has nothing left to do.
    assert.equal((await send({ action: "check_proofs" })).checked, 0);
  } finally {
    globalThis.fetch = realFetch;
    current = { id: "owner", email: "owner@example.com" };
    // Leave the queue as the next test expects it.
    await dbExec("DELETE FROM portal_gig_reviews WHERE portal_gig_id LIKE 'PG-%'");
  }
});

test("portal gigs waiting for the coach go to the quality team, whose verdict the coach and coordinator read", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const portal = await route("portal");
  const qc = await route("portal-qc");
  const upload = async (sheet, mapping, rows) => {
    const post = async (body) =>
      (await portal.POST(new Request("https://test.local/api/portal", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }))).json();
    const begun = await post({ action: "begin", sheet, mapping, total: rows.length, file_name: sheet + ".xlsx" });
    assert.ok(begun.batch, JSON.stringify(begun));
    assert.equal((await post({ action: "chunk", batch: begun.batch, rows })).error, undefined);
    const done = await post({ action: "commit", batch: begun.batch, ...(await portalYes(begun.batch)) });
    assert.equal(done.error, undefined, done.error);
  };
  const get = async () => (await qc.GET()).json();
  const send = async (body) =>
    (await qc.POST(new Request("https://test.local/api/portal-qc", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }))).json();
  const ours = await dbRow(
    `SELECT s.id,s.email,g.coordinator,g.coach FROM students s JOIN groups g ON g.id=s.group_id
     WHERE s.email IS NOT NULL AND s.lifecycle='Active' AND g.status='Active' AND g.id NOT LIKE 'DEMO-%'
       AND coalesce(g.delivery_model,'Regular')<>'Industry' AND g.coach IS NOT NULL AND g.coach<>'system-unassigned-coach' ORDER BY s.id LIMIT 1`,
  );
  assert.ok(ours, "a coached student to link");
  await dbExec(
    "INSERT INTO users(id,email,name,roles,scopes,active,national_id,phone,title) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET active=1",
    "staff-quality-2", "staff-quality-2@example.invalid", "Second Reviewer", JSON.stringify(["Quality Member"]), "[]", 1, "29801011234561", null, "Quality Member",
  );
  await upload("students", { ID: "portal_id", Email: "email", "Full Name": "full_name" }, [
    { portal_id: "PQ-1", email: ours.email, full_name: "Linked student" },
    { portal_id: "PQ-2", email: "portal-only-qc@example.org", full_name: "Portal only" },
  ]);
  const gigMapping = { ID: "portal_gig_id", "Student ID": "portal_student_id", Title: "title", URL: "url", Status: "status", "Provider Status": "provider_status", Proof: "proof_url" };
  const gig = {
    1: { portal_gig_id: "QG-1", portal_student_id: "PQ-1", title: "Logo", url: "https://example.org/1", status: "Pending", provider_status: "Pending", proof_url: "https://proof.example.org/one" },
    2: { portal_gig_id: "QG-2", portal_student_id: "PQ-1", title: "Banner", url: "https://example.org/2", status: "Pending", provider_status: "Pending", proof_url: "https://proof.example.org/two" },
    3: { portal_gig_id: "QG-3", portal_student_id: "PQ-1", title: "Already decided", status: "Approved", provider_status: "Approved", proof_url: "https://proof.example.org/three" },
    // No proof link: the review falls back to the gig's ID.
    4: { portal_gig_id: "QG-4", portal_student_id: "PQ-2", title: "Deck", status: "Pending", provider_status: "" },
    // The proof of QG-1 sent again for another gig: one proof, one review, flagged on its card.
    5: { portal_gig_id: "QG-50", portal_student_id: "PQ-1", title: "Logo again", url: "https://example.org/5", status: "Pending", provider_status: "Pending", proof_url: "https://proof.example.org/ONE " },
  };
  const gigRows = [gig[1], gig[2], gig[3], gig[4], gig[5]];
  await upload("gigs", gigMapping, gigRows);

  // The lead's look hands out only what waits for the coach, a student's gigs to one member.
  current = { id: "staff-quality-lead", email: "staff-quality-lead@example.invalid" };
  const lead = await get();
  assert.equal(lead.error, undefined, lead.error);
  assert.ok(lead.lead);
  assert.deepEqual(lead.reviews.map((r) => r.portal_gig_id).sort(), ["QG-1", "QG-2", "QG-4"], "the coach's decided gig is not queued, and one proof is one review");
  assert.deepEqual(lead.reviews.find((r) => r.portal_gig_id === "QG-1").same_proof, ["QG-50"], "a proof used on another gig is flagged");
  assert.deepEqual(lead.reviews.find((r) => r.portal_gig_id === "QG-4").same_proof, []);
  const rows = await dbRows("SELECT * FROM portal_gig_reviews ORDER BY portal_gig_id");
  assert.deepEqual(rows.map((r) => r.proof_key), ["/one", "/two", "gig:QG-4"], "kept by the link without its host");
  assert.equal(rows[0].reviewer, rows[1].reviewer, "one student's gigs stay together");
  assert.equal(rows[0].student_id, ours.id);
  // The load is counted in students: PQ-1's two gigs are one student waiting.
  assert.equal(lead.reviewers.reduce((n, p) => n + Number(p.pending), 0), 2);
  for (const r of rows) {
    const roles = JSON.parse((await dbRow("SELECT roles FROM users WHERE id=?", r.reviewer)).roles);
    assert.ok(roles.includes("Quality Member") && !roles.includes("Quality Lead"), "only Quality Members, not the lead");
  }
  const owner = rows[0].reviewer;
  const other = lead.reviewers.find((p) => p.id !== owner).id;

  // Only the member it was given to decides; a rejection needs its reason.
  current = { id: other, email: other + "@example.invalid" };
  assert.ok((await get()).reviews.every((r) => r.reviewer === other));
  assert.match((await send({ action: "decide", portal_gig_id: "QG-1", status: "Approved" })).error, /reviewer it was given to/);
  current = { id: owner, email: owner + "@example.invalid" };
  assert.match((await send({ action: "decide", portal_gig_id: "QG-1", status: "Rejected" })).error, /why the gig is rejected/);
  // The proof is opened before any decision.
  assert.match((await send({ action: "decide", portal_gig_id: "QG-1", status: "Rejected", comment: "The link shows another seller." })).error, /Open the proof/);
  assert.equal((await send({ action: "decide", portal_gig_id: "QG-1", status: "Rejected", comment: "The link shows another seller.", proof_checked: true })).ok, true);
  assert.equal((await send({ action: "decide", portal_gig_id: "QG-2", status: "Approved", proof_checked: true })).ok, true);
  assert.match((await send({ action: "redistribute" })).error, /Quality Lead/);

  // The Quality Lead sees each coach's gigs still waiting on the portal, by our QC's verdict.
  current = { id: "staff-quality-lead", email: "staff-quality-lead@example.invalid" };
  const byCoach = (await (await (await route("portal-gap")).GET()).json()).coaches;
  const coachRow = byCoach.find((c) => c.coach_id === ours.coach);
  assert.deepEqual([coachRow.qc_approved, coachRow.qc_rejected, coachRow.with_qc, coachRow.waiting], [1, 2, 0, 3], "the one proof on two gigs carries its verdict to both");
  assert.equal(byCoach.find((c) => c.coach_id === null)?.waiting, 1, "a gig of a student we do not know yet");
  // A new upload finds each review by its proof link, even when the row's ID
  // changed or the portal moved the file to another host (12 November 2026),
  // and a later gig of the student goes to the same member though nothing of
  // theirs is waiting any more.
  current = { id: "owner", email: "owner@example.com" };
  const renamed = { ...gig[1], portal_gig_id: "QG-11", proof_url: gig[1].proof_url.replace("proof.example.org", "files.example.net") };
  const later = { portal_gig_id: "QG-6", portal_student_id: "PQ-1", title: "Flyer", url: "https://example.org/6", status: "Pending", provider_status: "Pending", proof_url: "https://proof.example.org/six" };
  await upload("gigs", gigMapping, [renamed, gig[2], gig[3], gig[4], gig[5], later]);
  current = { id: "staff-quality-lead", email: "staff-quality-lead@example.invalid" };
  assert.deepEqual((await get()).reviews.map((r) => r.portal_gig_id).sort(), ["QG-11", "QG-2", "QG-4", "QG-6"]);
  const kept = await dbRow("SELECT * FROM portal_gig_reviews WHERE proof_key='/one'");
  assert.deepEqual([kept.portal_gig_id, kept.status, kept.reviewer], ["QG-11", "Rejected", owner], "the verdict and the member stay with the proof");
  assert.equal((await dbRow("SELECT reviewer FROM portal_gig_reviews WHERE portal_gig_id='QG-6'")).reviewer, owner, "the student keeps their member");

  // The coordinator and the coach read the verdict.
  const coordinator = await dbRow("SELECT id,email FROM users WHERE id=?", ours.coordinator);
  current = { id: coordinator.id, email: coordinator.email };
  const theirs = (await portal.GET(new Request("https://test.local/api/portal?student=PQ-1")).then((r) => r.json())).gigs;
  assert.equal(theirs.find((g) => g.portal_gig_id === "QG-11").qc_status, "Rejected");
  assert.equal(theirs.find((g) => g.portal_gig_id === "QG-11").qc_comment, "The link shows another seller.");
  assert.equal(theirs.find((g) => g.portal_gig_id === "QG-50").qc_status, "Rejected", "the verdict is on the proof, wherever it is used");
  assert.match((await get()).error, /role/, "the queue itself is the quality team's");
  const coach = await dbRow("SELECT id,email FROM users WHERE id=?", ours.coach);
  current = { id: coach.id, email: coach.email };
  const progress = await (await route("coach-progress")).GET().then((r) => r.json());
  assert.equal(progress.error, undefined, progress.error);
  const pupil = progress.students.find((s) => s.id === ours.id);
  assert.equal(pupil.portal.gigs.find((g) => g.id === "QG-2").qc_status, "Approved");

  // Each new upload replaces the sheet before it: only the sheet in use keeps an entry, and the activity history keeps every upload.
  assert.equal(Number((await dbRow("SELECT count(*) n FROM portal_uploads WHERE sheet='gigs'")).n), 1);
  assert.ok(Number((await dbRow("SELECT count(*) n FROM audit_events WHERE action='Portal sheet uploaded'")).n) >= 3);
  // A gig whose proof was replaced is checked again, by the same member.
  current = { id: "owner", email: "owner@example.com" };
  await upload("gigs", gigMapping, [renamed, { ...gig[2], proof_url: "https://proof.example.org/two-new" }, gig[3], gig[4], gig[5], later]);
  current = { id: "staff-quality-lead", email: "staff-quality-lead@example.invalid" };
  assert.equal((await get()).error, undefined);
  const again = await dbRow("SELECT * FROM portal_gig_reviews WHERE portal_gig_id='QG-2'");
  assert.deepEqual([again.proof_key, again.status, again.reviewer, again.comment], ["/two-new", "Pending", owner, null]);

  // Every comment is kept: the earlier ones are read with the new ones.
  const notesOf = async (id) => (await get()).reviews.find((r) => r.portal_gig_id === id).notes;
  assert.deepEqual((await notesOf("QG-2")).map((n) => [n.kind, n.status]), [["decision", "Approved"], ["new_proof", null]], "the thread moves with the gig to its new proof");
  assert.match((await send({ action: "comment", portal_gig_id: "QG-11", comment: " " })).error, /Write the comment first/);
  assert.equal((await send({ action: "comment", portal_gig_id: "QG-11", comment: "Please send the contract too." })).ok, true);
  assert.equal((await send({ action: "decide", portal_gig_id: "QG-11", status: "Approved", comment: "Contract received.", proof_checked: true })).ok, true);
  const thread = await notesOf("QG-11");
  assert.deepEqual(
    thread.map((n) => [n.kind, n.status, n.comment]),
    [["decision", "Rejected", "The link shows another seller."], ["comment", null, "Please send the contract too."], ["decision", "Approved", "Contract received."]],
  );
  assert.ok(thread.every((n) => n.author_name), "the QC page shows who wrote each one");
  current = { id: coordinator.id, email: coordinator.email };
  const read = (await portal.GET(new Request("https://test.local/api/portal?student=PQ-1")).then((r) => r.json())).gigs;
  assert.deepEqual(read.find((g) => g.portal_gig_id === "QG-11").qc_notes.map((n) => n.comment), ["The link shows another seller.", "Please send the contract too.", "Contract received."]);
  assert.equal(read.find((g) => g.portal_gig_id === "QG-50").qc_notes.length, 3, "the same proof on another gig shows the same thread");
  current = { id: coach.id, email: coach.email };
  const coached = (await (await route("coach-progress")).GET().then((r) => r.json())).students.find((s) => s.id === ours.id);
  const coachThread = coached.portal.gigs.find((g) => g.id === "QG-11").qc_notes;
  assert.equal(coachThread.length, 3);
  assert.ok(coachThread.every((n) => !("author_name" in n)), "the coach reads the comments, not the reviewers' names");
  current = { id: "staff-quality-lead", email: "staff-quality-lead@example.invalid" };

  // The lead moves the whole student, decided gigs too.
  const membersOf = async (student) => (await dbRows("SELECT DISTINCT reviewer FROM portal_gig_reviews WHERE portal_student_id=?", student)).map((r) => r.reviewer);
  assert.equal((await send({ action: "reassign", portal_student_id: "PQ-1", reviewer: other })).moved, 3);
  assert.deepEqual(await membersOf("PQ-1"), [other]);
  assert.equal((await send({ action: "reassign", portal_gig_id: "QG-2", reviewer: "staff-quality-lead" })).error, "Choose an active Quality Member.");
  // A student split between two members is put back with the one holding their waiting gigs.
  await dbExec("UPDATE portal_gig_reviews SET reviewer=? WHERE portal_gig_id='QG-11'", owner);
  await get();
  assert.deepEqual((await membersOf("PQ-1")).sort(), [other, owner].sort(), "a reload right after the last sync does not read the sheet again");
  current = { id: "owner", email: "owner@example.com" };
  await upload("gigs", gigMapping, [renamed, { ...gig[2], proof_url: "https://proof.example.org/two-new" }, gig[3], gig[4], gig[5], later]);
  current = { id: "staff-quality-lead", email: "staff-quality-lead@example.invalid" };
  await get();
  assert.deepEqual(await membersOf("PQ-1"), [other], "a new sheet always syncs");
  // Sharing out again moves students, each with all their gigs.
  assert.equal((await send({ action: "redistribute" })).moved, 2);
  for (const student of ["PQ-1", "PQ-2"]) assert.equal((await membersOf(student)).length, 1);

  current = { id: "owner", email: "owner@example.com" };
  await dbExec("DELETE FROM portal_gig_review_notes");
  await dbExec("DELETE FROM portal_gig_reviews");
  await dbExec("UPDATE users SET active=0 WHERE id='staff-quality-2'");
});


test("the Quality Lead and Coach Operations read the gap between the portal's gigs waiting for the coach and our system", async () => {
  await dbExec("DELETE FROM rate_limits");
  await dbExec("DELETE FROM portal_gig_review_notes");
  await dbExec("DELETE FROM portal_gig_reviews");
  current = { id: "owner", email: "owner@example.com" };
  const portal = await route("portal");
  const qc = await route("portal-qc");
  const gapApi = await route("portal-gap");
  const coachGigs = await route("coach-gigs");
  const post = async (body) =>
    (await portal.POST(new Request("https://test.local/api/portal", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }))).json();
  const upload = async (sheet, mapping, rows) => {
    current = { id: "owner", email: "owner@example.com" };
    const begun = await post({ action: "begin", sheet, mapping, total: rows.length, file_name: sheet + ".xlsx" });
    assert.ok(begun.batch, JSON.stringify(begun));
    await post({ action: "chunk", batch: begun.batch, rows });
    const done = await post({ action: "commit", batch: begun.batch, ...(await portalYes(begun.batch)) });
    assert.equal(done.error, undefined, done.error);
  };
  const decide = async (id, status) => {
    const row = await dbRow("SELECT reviewer FROM portal_gig_reviews WHERE portal_gig_id=?", id);
    current = { id: row.reviewer, email: row.reviewer + "@example.invalid" };
    const r = await (
      await qc.POST(
        new Request("https://test.local/api/portal-qc", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "decide", portal_gig_id: id, status, comment: "Checked it", proof_checked: true }) }),
      )
    ).json();
    assert.equal(r.ok, true, JSON.stringify(r));
  };
  const lead = { id: "staff-quality-lead", email: "staff-quality-lead@example.invalid" };
  const openQc = async () => {
    current = lead;
    assert.equal((await (await qc.GET()).json()).error, undefined);
  };
  const readGap = async () => {
    current = lead;
    const v = await (await gapApi.GET()).json();
    assert.equal(v.error, undefined, v.error);
    return v;
  };
  const place = (gap, id) => {
    const g = gap.gigs.find((x) => x.id === id);
    return g && [g.place, g.why];
  };
  const pupil = await dbRow(
    "SELECT s.id,s.email FROM students s JOIN groups g ON g.id=s.group_id WHERE g.coach='staff-coach' AND s.lifecycle='Active' AND s.email IS NOT NULL AND trim(s.email)<>'' AND g.id NOT LIKE 'DEMO-%' AND coalesce(g.delivery_model,'Regular')<>'Industry' ORDER BY s.id LIMIT 1",
  );
  assert.ok(pupil, "a student of staff-coach with an email");
  await dbExec("DELETE FROM portal_coaches");
  await upload("students", { ID: "portal_id", Email: "email", "Full Name": "full_name" }, [
    { portal_id: "GAP-P1", email: pupil.email, full_name: "Linked student" },
    { portal_id: "GAP-P2", email: "portal-only-gap@example.org", full_name: "Portal only" },
    { portal_id: "GAP-P3", email: "portal-only-gap-3@example.org", full_name: "Portal only too" },
  ]);
  const mapping = { ID: "portal_gig_id", "Student ID": "portal_student_id", Title: "title", URL: "url", Status: "status", "Provider Status": "provider_status", Proof: "proof_url", Updated: "updated_on" };
  const row = (id, student, status, provider, updated) => ({ portal_gig_id: id, portal_student_id: student, title: id, url: "https://example.org/" + id, status, provider_status: provider, proof_url: "https://proof.example.org/" + id, updated_on: updated || "" });
  await upload("gigs", mapping, [
    row("GAP-1", "GAP-P1", "Pending", "Pending"),
    row("GAP-2", "GAP-P1", "Pending", "Pending"),
    row("GAP-3", "GAP-P1", "Edited", "Edited"),
    row("GAP-4", "GAP-P1", "Rejected", "Pending"),
    row("GAP-5", "GAP-P1", "Approved", "Approved"),
    row("GAP-6", "GAP-P1", "Pending", "Approved"),
    row("GAP-7", "GAP-P2", "Pending", "Pending"),
    row("GAP-8", "GAP-P1", "Pending", "Pending"),
    row("GAP-9", "GAP-P1", "Pending", "Pending"),
    row("GAP-10", "GAP-P3", "Pending", "Pending"),
  ]);

  // A sheet nobody on the quality team has opened yet: the gap shows the queue has not taken it.
  const before = await readGap();
  assert.equal(before.waiting.gigs, 7, "Pending and Edited; the coach's approval and the portal's verdicts are not waiting");
  assert.deepEqual(place(before, "GAP-1"), ["not_in_queue", "new"]);
  assert.equal(before.in_our_system.gigs, 0);

  await openQc();
  const queued = (await dbRows("SELECT portal_gig_id FROM portal_gig_reviews")).map((r) => r.portal_gig_id).sort();
  assert.deepEqual(queued, ["GAP-1", "GAP-10", "GAP-2", "GAP-3", "GAP-7", "GAP-8", "GAP-9"], "an edited gig goes to QC; a gig the portal rejected, or the coach approved, does not");
  await decide("GAP-2", "Approved");
  await decide("GAP-7", "Rejected");
  await decide("GAP-8", "Approved");
  await decide("GAP-9", "Rejected");
  const gap = await readGap();
  assert.equal(gap.waiting.gigs, 7);
  assert.equal(gap.in_our_system.gigs, 7, "nothing waiting is left out of our system");
  assert.deepEqual(place(gap, "GAP-1"), ["with_qc", null]);
  assert.deepEqual(place(gap, "GAP-2"), ["coach_tab", null]);
  assert.deepEqual(place(gap, "GAP-3"), ["with_qc", null]);
  assert.deepEqual(place(gap, "GAP-7"), ["no_coach", "not_linked"], "checked, but the student is not linked");
  assert.deepEqual(place(gap, "GAP-10"), ["with_qc", "not_linked"]);
  // Coach approved with no verdict of ours before it (3 Dec 2026): never reached our QC.
  assert.equal(place(gap, "GAP-4"), undefined, "the portal rejected it, with no approval from the coach");
  assert.deepEqual(place(gap, "GAP-5"), ["portal_first", "never_queued"]);
  assert.deepEqual(place(gap, "GAP-6"), ["portal_first", "never_queued"], "the coach has approved it: it waits for the auditor");
  const counts = (v) => Object.fromEntries(Object.entries(v.places).map(([k, n]) => [k, n.gigs]));
  assert.deepEqual(counts(gap), { not_in_queue: 0, no_coach: 1, with_qc: 3, coach_tab: 3, portal_first: 2, moved_on: 0, disagree: 0 });
  const coachOf = (v) => v.coaches.find((c) => c.coach_id === "staff-coach");
  assert.deepEqual([coachOf(gap).waiting, coachOf(gap).qc_approved, coachOf(gap).qc_rejected, coachOf(gap).with_qc, coachOf(gap).not_in_queue], [5, 2, 1, 2, 0]);
  assert.ok(!/reviewer|reviewed_by|Checked it/.test(JSON.stringify(gap)), "no reviewer named and no comment sent");
  current = lead;
  const firstLook = await (await qc.GET()).json();
  assert.equal(firstLook.reviewers.reduce((n, p) => n + p.pending, 0), 2, "two students wait for a verdict");

  // What the panel says is in the coach's tab is what the coach sees waiting there.
  current = { id: "coach-login", email: "staff-coach@example.invalid" };
  const seen = await (await coachGigs.GET()).json();
  // The coach also sees the gigs our QC has not checked yet (17 Nov 2026), view only; the panel counts the checked ones.
  assert.deepEqual(seen.gigs.filter((g) => g.waiting && g.qc_status !== "Pending").map((g) => g.id).sort(), ["GAP-2", "GAP-8", "GAP-9"]);
  assert.ok(seen.gigs.filter((g) => g.qc_status === "Pending").every((g) => g.waiting), "a not-checked gig is listed only while it waits for the coach");

  // The next sheet: the portal moves on. The coach approves GAP-1 and GAP-10 before our QC looked,
  // rejects GAP-2 before our verdict, and GAP-9 changed after it. The portal rejects GAP-8.
  await upload("gigs", mapping, [
    row("GAP-1", "GAP-P1", "Pending", "Approved"),
    row("GAP-2", "GAP-P1", "Rejected", "Rejected", "2020-01-01"),
    row("GAP-3", "GAP-P1", "Edited", "Edited"),
    row("GAP-8", "GAP-P1", "Rejected", "Pending"),
    row("GAP-9", "GAP-P1", "Approved", "Approved", "2099-01-01"),
    row("GAP-10", "GAP-P3", "Approved", "Approved"),
  ]);
  current = { id: "coach-login", email: "staff-coach@example.invalid" };
  const after = await (await coachGigs.GET()).json();
  assert.deepEqual(after.gigs.filter((g) => g.waiting && g.qc_status !== "Pending").map((g) => g.id), [], "a gig the portal settled stops waiting for the coach, whatever its coach status");
  assert.deepEqual(after.gigs.filter((g) => g.qc_status === "Pending").map((g) => g.id), ["GAP-3"], "an edited gig still waits for the coach, and not yet for our QC (view only)");
  assert.equal(after.gigs.find((g) => g.id === "GAP-8").waiting, false);

  // Those gigs leave our QC's list and load, with nothing written.
  current = lead;
  const moved = await (await qc.GET()).json();
  const card = (v, id) => v.reviews.find((r) => r.portal_gig_id === id);
  assert.equal(card(moved, "GAP-1").settled, true);
  assert.equal(card(moved, "GAP-10").settled, true);
  assert.equal(card(moved, "GAP-1").status, "Pending", "kept as it was");
  assert.equal(card(moved, "GAP-3").settled, false, "still waits for the coach");
  assert.equal(card(moved, "GAP-2").settled, false, "our verdict stands");
  assert.equal(moved.reviewers.reduce((n, p) => n + p.pending, 0), 1, "only the student with GAP-3 still waits");
  // The member who holds GAP-1 is not shown it: only the lead (and Coach Operations, in the gap) see what the portal decided first.
  const holder = await dbRow("SELECT reviewer FROM portal_gig_reviews WHERE portal_gig_id='GAP-1'");
  current = { id: holder.reviewer, email: holder.reviewer + "@example.invalid" };
  const memberView = await (await qc.GET()).json();
  assert.equal(memberView.lead, false);
  assert.equal(card(memberView, "GAP-1"), undefined);
  assert.ok(!memberView.reviews.some((r) => r.settled), "no settled card for a member");
  current = lead;
  const sharedOut = await (
    await qc.POST(new Request("https://test.local/api/portal-qc", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "redistribute" }) }))
  ).json();
  assert.equal(sharedOut.moved, 1, "a student with nothing left to check is not shared out");

  const later = await readGap();
  assert.equal(later.waiting.gigs, 1);
  assert.deepEqual(place(later, "GAP-1"), ["portal_first", "decided_on_portal"]);
  assert.deepEqual(place(later, "GAP-10"), ["portal_first", "decided_on_portal"]);
  const firstOf = (v, id) => v.gigs.filter((g) => g.id === id && g.place === "portal_first").map((g) => g.why);
  assert.deepEqual(firstOf(later, "GAP-2"), [], "the coach rejected it: only the coach's approvals count");
  assert.deepEqual(firstOf(later, "GAP-9"), [], "our verdict came on an earlier day than the coach's approval");
  assert.deepEqual(
    [later.places.portal_first.gigs, later.portal_first.open_with_qc.gigs, later.portal_first.before_verdict.gigs, later.portal_first.never_queued.gigs],
    [2, 2, 0, 0],
  );
  assert.equal(place(later, "GAP-7"), undefined, "decided by our QC and gone from the sheet");
  assert.equal(place(later, "GAP-8"), undefined, "the portal rejected it with no decision from the coach");
  assert.deepEqual(later.gigs.filter((g) => g.id === "GAP-2" && g.place === "disagree").map((g) => g.why), ["coach_first"]);
  assert.deepEqual(place(later, "GAP-9"), ["disagree", "unclear"]);
  assert.equal(later.places.disagree.gigs, 2);
  assert.equal(coachOf(later).against_qc, 1, "not the gig the coach decided before our verdict");

  // Coordinators and coaches read a gig the portal moved past as not checked, not as waiting with QC.
  current = { id: "owner", email: "owner@example.com" };
  const student = (await (await portal.GET(new Request("https://test.local/api/portal?student=GAP-P1"))).json()).gigs;
  assert.equal(student.find((g) => g.portal_gig_id === "GAP-1").qc_status, "Coach took action before QC", "the coach approved it before our verdict: not pending with us");
  assert.equal(student.find((g) => g.portal_gig_id === "GAP-3").qc_status, "Pending");

  // If a later sheet shows it waiting again, it is back on the list by itself.
  await upload("gigs", mapping, [row("GAP-1", "GAP-P1", "Edited", "Pending"), row("GAP-3", "GAP-P1", "Edited", "Edited"), row("GAP-10", "GAP-P3", "Approved", "Approved")]);
  current = lead;
  const back = await (await qc.GET()).json();
  assert.equal(card(back, "GAP-1").settled, false);
  assert.equal(card(back, "GAP-10").settled, true);
  const final = await readGap();
  assert.deepEqual(place(final, "GAP-1"), ["with_qc", null]);

  // Coach Operations reads it too; the rest of the team and the coaches do not.
  current = { id: "coach-ops-login", email: "staff-coach-ops@example.invalid" };
  assert.equal((await (await gapApi.GET()).json()).waiting.gigs, final.waiting.gigs);
  for (const who of [
    { id: "staff-quality", email: "staff-quality@example.invalid" },
    { id: "coach-login", email: "staff-coach@example.invalid" },
    { id: "coordinator", email: "staff-sara@example.invalid" },
  ]) {
    current = who;
    assert.match((await (await gapApi.GET()).json()).error, /does not permit/, who.id);
  }
  current = { id: "staff-quality-lead", email: "staff-quality-lead@example.invalid" };
  assert.equal((await (await portal.GET(new Request("https://test.local/api/portal"))).json()).seesCoachGap, true);
  current = { id: "staff-quality", email: "staff-quality@example.invalid" };
  assert.equal((await (await portal.GET(new Request("https://test.local/api/portal"))).json()).seesCoachGap, false);
  await dbExec("DELETE FROM portal_gig_review_notes");
  await dbExec("DELETE FROM portal_gig_reviews");
});

test("a service link sent back is the coordinator's task until approved, and each approved service earns a locked client account, three at most", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const group = await dbRow(
    `SELECT g.id,g.supervisor,g.coordinator,u.email FROM groups g JOIN users u ON u.id=g.coordinator
     WHERE g.status='Active' AND g.id NOT LIKE 'DEMO-%' AND coalesce(g.delivery_model,'Regular')<>'Industry'
       AND EXISTS (SELECT 1 FROM students s WHERE s.group_id=g.id AND s.lifecycle='Active'
         AND NOT EXISTS (SELECT 1 FROM service_links l WHERE l.student_id=s.id)
         AND NOT EXISTS (SELECT 1 FROM accounts a WHERE a.student_id=s.id)) ORDER BY g.id LIMIT 1`,
  );
  const learner = await dbRow(
    "SELECT s.id FROM students s WHERE s.group_id=? AND s.lifecycle='Active' AND NOT EXISTS (SELECT 1 FROM service_links l WHERE l.student_id=s.id) ORDER BY s.id LIMIT 1",
    group.id,
  );
  // Only the service groups' students get client accounts (10 November 2026).
  const serviceGroup = await asServiceGroup(group.id);
  await dbExec("UPDATE students SET group_id=? WHERE id=?", serviceGroup, learner.id);
  const at = new Date().toISOString();
  for (const [i, id] of ["SLK-KEY-1", "SLK-KEY-2", "SLK-KEY-3"].entries())
    await dbExec(
      "INSERT INTO service_links(id,student_id,slot,url,normalized_url,platform,auto_status,auto_result,auto_checked_at,qc_status,qc_comment,qc_actor,qc_at,revision,account_id,submitted_at,updated_at) VALUES(?,?,?,?,?,'Kafiil','Needs Review','{}',?,'Pending',NULL,'staff-quality',NULL,1,NULL,?,?)",
      id, learner.id, i + 1, `https://kafiil.com/kafiil/service/key-${i}`, `kafiil.com/kafiil/service/key-${i}`, at, at, at,
    );
  // The account with the most credit is chosen first; an empty one only when none with credit is free.
  await check("account", { id: "ACC-KEY-EMPTY", label: "empty-key@example.org", platform: "Kafeel", credits: 0 });
  await check("account", { id: "ACC-KEY-1", label: "key-one@example.org", platform: "Kafeel", credits: 99999 });

  // The quality team sends a link back: the coordinator gets a task.
  current = { id: "staff-quality-lead", email: "staff-quality-lead@example.invalid" };
  await check("service_qc_review", { service_id: "SLK-KEY-1", decision: "Needs Correction", comment: "The price is missing." });
  const first = await dbRow("SELECT * FROM tasks WHERE source='service-fix:SLK-KEY-1:1'");
  assert.equal(first.owner, group.coordinator);
  assert.equal(first.category, "Service correction");
  assert.equal(first.status, "Open");
  assert.match(first.title, /The price is missing\./);

  // The coordinator records contacting the student; the task stays open.
  current = { id: group.coordinator, email: group.email };
  assert.match((await post("complete_task", { id: first.id })).error, /closes by itself/);
  assert.match((await post("task_progress", { id: first.id, status: "Done" })).error, /where you are/);
  await check("task_progress", { id: first.id, status: "Contacted the student", note: "Sent on WhatsApp" });
  const mine = (await (await api.GET()).json()).tasks.find((x) => x.id === first.id);
  assert.equal(mine.progress.status, "Contacted the student");
  assert.equal((await dbRow("SELECT status FROM tasks WHERE id=?", first.id)).status, "Open");

  // The student corrects it and it is sent back again: the old task gives way to a new one.
  await dbExec("UPDATE service_links SET revision=2,qc_status='Pending',qc_comment=NULL WHERE id='SLK-KEY-1'");
  current = { id: "staff-quality-lead", email: "staff-quality-lead@example.invalid" };
  await check("service_qc_review", { service_id: "SLK-KEY-1", decision: "Needs Correction", comment: "Still no price." });
  assert.equal((await dbRow("SELECT status FROM tasks WHERE id=?", first.id)).status, "Closed");
  assert.equal((await dbRow("SELECT status FROM tasks WHERE source='service-fix:SLK-KEY-1:2'")).status, "Open");

  // Each approved service earns an account on its marketplace, three at most, each a different one.
  current = { id: "owner", email: "owner@example.com" };
  await check("account", { id: "ACC-KEY-2", label: "key-two@example.org", platform: "Kafeel", credits: 99998 });
  current = { id: "staff-quality-lead", email: "staff-quality-lead@example.invalid" };
  await check("service_qc_review", { service_id: "SLK-KEY-2", decision: "Lock" });
  let held = await dbRows("SELECT * FROM accounts WHERE student_id=? ORDER BY linked_at,id", learner.id);
  assert.equal(held.length, 1, "one approved service, one account");
  assert.deepEqual([held[0].id, held[0].service_link_id], ["ACC-KEY-1", "SLK-KEY-2"], "the most credit, for that service");
  assert.equal(held[0].coordinator_id, group.coordinator, "the student's coordinator holds it");
  assert.equal(held[0].linked_by, null, "linked by the app");
  assert.ok(await dbRow("SELECT id FROM notifications WHERE recipient=? AND source=?", group.coordinator, "account-key:ACC-KEY-1:SLK-KEY-2"));
  await dbExec("UPDATE service_links SET revision=3,qc_status='Pending',qc_comment=NULL WHERE id='SLK-KEY-1'");
  await check("service_qc_review", { service_id: "SLK-KEY-1", decision: "Lock" });
  assert.equal((await dbRow("SELECT count(*) n FROM tasks WHERE source LIKE 'service-fix:SLK-KEY-1:%' AND status='Open'")).n, 0, "approval closes the task");
  current = { id: "owner", email: "owner@example.com" };
  await check("account", { id: "ACC-KEY-3", label: "key-three@example.org", platform: "Kafeel", credits: 99997 });
  current = { id: "staff-quality-lead", email: "staff-quality-lead@example.invalid" };
  // Two accounts on Kafeel already: a third service on Kafiil earns a third Kafeel account (17 November 2026: three on one marketplace are allowed).
  await check("service_qc_review", { service_id: "SLK-KEY-3", decision: "Lock" });
  assert.equal((await dbRows("SELECT id FROM accounts WHERE student_id=?", learner.id)).length, 3, "three accounts on one marketplace");
  assert.ok(
    !(await dbRow("SELECT id FROM notifications WHERE recipient=? AND source=?", group.coordinator, `account-mix:${learner.id}:SLK-KEY-3:${group.coordinator}`)),
    "nobody is told to wait for the other marketplace",
  );
  held = await dbRows("SELECT id,service_link_id FROM accounts WHERE student_id=? ORDER BY id", learner.id);
  assert.deepEqual(
    held.map((a) => [a.id, a.service_link_id]),
    [["ACC-KEY-1", "SLK-KEY-2"], ["ACC-KEY-2", "SLK-KEY-1"], ["ACC-KEY-3", "SLK-KEY-3"]],
    "a third approved service earns a third account",
  );
  const bought = await dbRows("SELECT id,account_id FROM service_links WHERE student_id=? ORDER BY id", learner.id);
  assert.deepEqual(bought.map((l) => [l.id, l.account_id]), [["SLK-KEY-1", "ACC-KEY-2"], ["SLK-KEY-2", "ACC-KEY-1"], ["SLK-KEY-3", "ACC-KEY-3"]], "each service records the account that buys it");

  // Locked: nobody else reassigns it, and the coordinator gives their word on it.
  current = { id: "owner", email: "owner@example.com" };
  assert.match((await post("account_coordinator", { id: "ACC-KEY-1", account_ids: ["ACC-KEY-1"], coordinator_id: "" })).error, /locked/);
  assert.match((await post("account_assign", { id: "ACC-KEY-EMPTY", key_student: learner.id })).error, /allowed to change/);
  current = { id: group.coordinator, email: group.email };
  assert.match((await post("account_state", { id: "ACC-KEY-1", state: "Does not work" })).error, /what is wrong/);
  await check("account_state", { id: "ACC-KEY-1", state: "Does not work", note: "Login asks for a phone code" });
  assert.equal((await dbRow("SELECT coordinator_state FROM accounts WHERE id='ACC-KEY-1'")).coordinator_state, "Does not work");
  assert.match((await post("account_unlock", { id: "ACC-KEY-1", reason: "x" })).error, /allowed to unlock/);

  // The account-unlock holders change and remove assignments; the catch-up links again.
  current = { id: "owner", email: "owner@example.com" };
  assert.match((await post("account_unlock", { id: "ACC-KEY-1", reason: "Broken" })).error, /allowed to unlock/, "not every administrator");
  const scopes = (await dbRow("SELECT scopes FROM users WHERE email='owner@example.com'")).scopes;
  await dbExec("UPDATE users SET scopes=? WHERE email='owner@example.com'", JSON.stringify([...JSON.parse(scopes || "[]"), "account-unlock"]));
  assert.match((await post("account_assign", { id: "ACC-KEY-EMPTY", key_student: learner.id })).error, /already has three accounts/);
  assert.match((await post("account_unlock", { id: "ACC-KEY-1", reason: "" })).error, /why/);
  const orderOn = await dbRow("SELECT student_id FROM accounts WHERE id='ACC-KEY-1'");
  await dbExec(
    "INSERT INTO account_orders(id,account_id,student_id,coordinator,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?)",
    "ORD-RELEASE-1", "ACC-KEY-1", orderOn.student_id, group.coordinator, "In Progress", new Date().toISOString(), new Date().toISOString(),
  );
  await check("account_unlock", { id: "ACC-KEY-1", reason: "Broken login" });
  const closed = await dbRow("SELECT status,note FROM account_orders WHERE id='ORD-RELEASE-1'");
  assert.equal(closed.status, "Cancelled", "an order still open when the account is released closes");
  assert.match(closed.note, /released/);
  await dbExec("DELETE FROM account_orders WHERE id='ORD-RELEASE-1'");
  const freed = await dbRow("SELECT student_id,service_link_id,coordinator_id FROM accounts WHERE id='ACC-KEY-1'");
  assert.deepEqual([freed.student_id, freed.service_link_id], [null, null]);
  assert.equal(freed.coordinator_id, group.coordinator, "the coordinator stays");
  assert.equal((await dbRow("SELECT account_id FROM service_links WHERE id='SLK-KEY-2'")).account_id, null, "the service is free for another account");
  await check("account_status", { id: "ACC-KEY-1", status: "Access Issue", reason: "Broken login" });
  await check("account", { id: "ACC-KEY-4", label: "key-four@example.org", platform: "Kafeel", credits: 99996 });
  const swept = await check("account_link_sweep", {});
  assert.ok(swept.linked >= 1);
  held = await dbRows("SELECT id,platform,status FROM accounts WHERE student_id=?", learner.id);
  assert.equal(held.length, 3, "back to three");
  assert.ok(held.every((a) => a.id !== "ACC-KEY-1" && a.status === "Available"));
  assert.deepEqual(held.map((a) => a.platform).sort(), ["Kafeel", "Kafeel", "Kafeel"], "three on one marketplace");

  await dbExec("UPDATE users SET scopes=? WHERE email='owner@example.com'", scopes);
  await dbExec("UPDATE service_links SET account_id=NULL WHERE account_id IN ('ACC-KEY-1','ACC-KEY-2','ACC-KEY-3','ACC-KEY-4','ACC-KEY-EMPTY')");
  await dbExec("UPDATE accounts SET student_id=NULL,service_link_id=NULL,status='Retired' WHERE id IN ('ACC-KEY-1','ACC-KEY-2','ACC-KEY-3','ACC-KEY-4','ACC-KEY-EMPTY')");
  await dbExec("UPDATE accounts SET student_id=NULL,service_link_id=NULL WHERE student_id IS NOT NULL");
  await dbExec("UPDATE students SET group_id=? WHERE id=?", group.id, learner.id);
});

test("by hand, a student takes three accounts on one marketplace, and not a fourth", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const group = await dbRow(
    `SELECT g.id,g.coordinator FROM groups g
     WHERE g.status='Active' AND g.id NOT LIKE 'DEMO-%' AND coalesce(g.delivery_model,'Regular')<>'Industry' AND g.coordinator IS NOT NULL
       AND EXISTS (SELECT 1 FROM students s WHERE s.group_id=g.id AND s.lifecycle='Active' AND NOT EXISTS (SELECT 1 FROM service_links l WHERE l.student_id=s.id)
         AND NOT EXISTS (SELECT 1 FROM accounts a WHERE a.student_id=s.id)) ORDER BY g.id LIMIT 1`,
  );
  const learner = await dbRow(
    "SELECT s.id FROM students s WHERE s.group_id=? AND s.lifecycle='Active' AND NOT EXISTS (SELECT 1 FROM service_links l WHERE l.student_id=s.id) AND NOT EXISTS (SELECT 1 FROM accounts a WHERE a.student_id=s.id) ORDER BY s.id LIMIT 1",
    group.id,
  );
  await dbExec("UPDATE students SET group_id=? WHERE id=?", await asServiceGroup(group.id), learner.id);
  const ids = ["ACC-MIX-1", "ACC-MIX-2", "ACC-MIX-3", "ACC-MIX-4"];
  for (const [id, platform] of [["ACC-MIX-1", "Kafeel"], ["ACC-MIX-2", "Kafeel"], ["ACC-MIX-3", "Kafeel"], ["ACC-MIX-4", "Nafezly"]])
    await check("account", { id, label: `${id.toLowerCase()}@example.org`, platform, credits: 10 });
  const scopes = (await dbRow("SELECT scopes FROM users WHERE email='owner@example.com'")).scopes;
  await dbExec("UPDATE users SET scopes=? WHERE email='owner@example.com'", JSON.stringify([...JSON.parse(scopes || "[]"), "account-unlock"]));
  await check("account_assign", { id: "ACC-MIX-1", key_student: learner.id });
  await check("account_assign", { id: "ACC-MIX-2", key_student: learner.id });
  // Three on one marketplace are accepted (17 November 2026); a fourth account is not.
  await check("account_assign", { id: "ACC-MIX-3", key_student: learner.id });
  assert.deepEqual((await dbRows("SELECT platform FROM accounts WHERE student_id=?", learner.id)).map((a) => a.platform), ["Kafeel", "Kafeel", "Kafeel"]);
  assert.match((await post("account_assign", { id: "ACC-MIX-4", key_student: learner.id })).error, /already has three accounts/);

  await dbExec("UPDATE users SET scopes=? WHERE email='owner@example.com'", scopes);
  await dbExec(`UPDATE accounts SET student_id=NULL,service_link_id=NULL,status='Retired' WHERE id IN (${ids.map(() => "?").join(",")})`, ...ids);
  await dbExec("UPDATE students SET group_id=? WHERE id=?", group.id, learner.id);
});

test("an account's two students, or two coordinators, change together and only with no order yet (16 Nov 2026)", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const { scopes } = await dbRow("SELECT scopes FROM users WHERE email='owner@example.com'");
  await dbExec("UPDATE users SET scopes=? WHERE email='owner@example.com'", JSON.stringify([...new Set([...JSON.parse(scopes || "[]"), "account-unlock"])]));
  const group = await dbRow(
    `SELECT g.id,g.coordinator FROM groups g WHERE g.status='Active' AND g.id NOT LIKE 'DEMO-%' AND coalesce(g.delivery_model,'Regular')<>'Industry'
       AND (SELECT count(*) FROM students s WHERE s.group_id=g.id AND s.lifecycle='Active' AND NOT EXISTS (SELECT 1 FROM service_links l WHERE l.student_id=s.id))>=3
     ORDER BY g.id DESC LIMIT 1`,
  );
  const pupils = (await dbRows(
    "SELECT s.id,s.group_id,s.job_profile FROM students s WHERE s.group_id=? AND s.lifecycle='Active' AND NOT EXISTS (SELECT 1 FROM service_links l WHERE l.student_id=s.id) ORDER BY s.id LIMIT 3",
    group.id,
  ));
  const serviceGroup = await asServiceGroup(group.id, "CAI5_DRT3_S1");
  const [one, two, same] = pupils.map((p) => p.id);
  for (const [id, profile] of [[one, "Data Analyst"], [two, "Web Developer"], [same, "Data Analyst"]])
    await dbExec("UPDATE students SET group_id=?,job_profile=? WHERE id=?", serviceGroup, profile, id);
  const at = new Date().toISOString();
  for (const [link, student] of [["SLK-TWO-1", one], ["SLK-TWO-2", two], ["SLK-TWO-3", same]])
    await dbExec(
      "INSERT INTO service_links(id,student_id,slot,url,normalized_url,platform,auto_status,auto_result,auto_checked_at,qc_status,qc_comment,qc_actor,qc_at,revision,account_id,submitted_at,updated_at) VALUES(?,?,1,?,?,'Kafiil','Valid','{}',?,'Locked',NULL,'staff-quality',?,1,NULL,?,?)",
      link, student, `https://kafiil.com/service/${link}`, `kafiil.com/service/${link}`, at, at, at, at,
    );
  await check("account", { id: "ACC-TWO-1", label: "two-one@example.org", platform: "Kafeel", credits: 30 });
  try {
    // Both students at once, each with their service; each one's group coordinator comes with them.
    assert.match((await post("account_students", { id: "ACC-TWO-1", student_id: one, service_link_id: "SLK-TWO-1", student_2_id: same, service_2_id: "SLK-TWO-3" })).error, /same job profile/);
    assert.match((await post("account_students", { id: "ACC-TWO-1", student_id: one, service_link_id: "SLK-TWO-1", student_2_id: one, service_2_id: "SLK-TWO-1" })).error, /two different students/);
    assert.match((await post("account_students", { id: "ACC-TWO-1", student_id: one, service_link_id: "SLK-TWO-1", student_2_id: two })).error, /Choose the service/);
    await check("account_students", { id: "ACC-TWO-1", student_id: one, service_link_id: "SLK-TWO-1", student_2_id: two, service_2_id: "SLK-TWO-2" });
    let a = await dbRow("SELECT student_id,service_link_id,coordinator_id,coordinator_2_id FROM accounts WHERE id='ACC-TWO-1'");
    assert.deepEqual([a.student_id, a.service_link_id, a.coordinator_id, a.coordinator_2_id], [one, "SLK-TWO-1", group.coordinator, null], "one group: one coordinator for both");
    const links = await dbRows("SELECT id FROM service_links WHERE account_id='ACC-TWO-1' ORDER BY id");
    assert.deepEqual(links.map((l) => l.id), ["SLK-TWO-1", "SLK-TWO-2"]);
    // Swapped in one step: the second student becomes the first.
    await check("account_students", { id: "ACC-TWO-1", student_id: two, service_link_id: "SLK-TWO-2", student_2_id: one, service_2_id: "SLK-TWO-1" });
    assert.equal((await dbRow("SELECT student_id FROM accounts WHERE id='ACC-TWO-1'")).student_id, two);

    // Both coordinators at once.
    const other = await dbRow("SELECT id FROM users WHERE roles LIKE '%Operations Coordinator%' AND active=1 AND id<>? ORDER BY id LIMIT 1", group.coordinator);
    assert.match((await post("account_coordinators", { id: "ACC-TWO-1", coordinator_id: "", coordinator_2_id: other.id })).error, /first coordinator before/);
    assert.match((await post("account_coordinators", { id: "ACC-TWO-1", coordinator_id: other.id, coordinator_2_id: other.id })).error, /two different coordinators/);
    await check("account_coordinators", { id: "ACC-TWO-1", coordinator_id: other.id, coordinator_2_id: group.coordinator });
    a = await dbRow("SELECT coordinator_id,coordinator_2_id FROM accounts WHERE id='ACC-TWO-1'");
    assert.deepEqual([a.coordinator_id, a.coordinator_2_id], [other.id, group.coordinator]);

    // Once something is ordered through it, only the keepers change it.
    await check("account_service_status", { account_id: "ACC-TWO-1", student_id: two, status: "Buy" });
    const supervisor = await dbRow("SELECT id,email,team,scopes FROM users WHERE id='staff-nour'");
    await dbExec("UPDATE users SET team='Target Team',scopes=? WHERE id='staff-nour'", JSON.stringify(["account-unlock"]));
    current = { id: "supervisor-login", email: "staff-nour@example.invalid" };
    assert.match((await post("account_students", { id: "ACC-TWO-1" })).error, /already has an order/, "an unlock holder who does not keep the accounts");
    assert.match((await post("account_coordinators", { id: "ACC-TWO-1", coordinator_id: group.coordinator })).error, /already has an order|another team/);
    await dbExec("UPDATE users SET team=?,scopes=? WHERE id='staff-nour'", supervisor.team, supervisor.scopes);
    current = { id: "owner", email: "owner@example.com" };
    // A keeper takes the student with the open order off: that order is cancelled, the other stays.
    await check("account_students", { id: "ACC-TWO-1", student_id: one, service_link_id: "SLK-TWO-1" });
    const left = await dbRow("SELECT status,note FROM account_orders WHERE account_id='ACC-TWO-1' AND student_id=?", two);
    assert.equal(left.status, "Cancelled");
    assert.match(left.note, /taken off the account/);
    assert.equal((await dbRow("SELECT count(*) n FROM service_links WHERE account_id='ACC-TWO-1'")).n, 1, "only the first student's service");
    await check("account_coordinators", { id: "ACC-TWO-1", coordinator_id: group.coordinator, coordinator_2_id: "" });
    await check("account_students", { id: "ACC-TWO-1" });
    a = await dbRow("SELECT student_id,coordinator_id FROM accounts WHERE id='ACC-TWO-1'");
    assert.equal(a.student_id, null, "both left empty: the account is free");
    assert.equal((await dbRow("SELECT count(*) n FROM service_links WHERE account_id='ACC-TWO-1'")).n, 0);
    assert.ok(await dbRow("SELECT id FROM audit_events WHERE action='account_students' AND entity_id='ACC-TWO-1'"), "audited");
  } finally {
    await dbExec("UPDATE service_links SET account_id=NULL WHERE account_id='ACC-TWO-1'");
    await dbExec("UPDATE accounts SET student_id=NULL,service_link_id=NULL,coordinator_id=NULL,coordinator_2_id=NULL,status='Retired' WHERE id='ACC-TWO-1'");
    for (const p of pupils) await dbExec("UPDATE students SET group_id=?,job_profile=? WHERE id=?", p.group_id, p.job_profile, p.id);
    await dbExec("UPDATE users SET scopes=? WHERE email='owner@example.com'", scopes);
  }
});

test("an account buys from two students at most, never two of the same job profile, and orders say which student", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const group = await dbRow(
    `SELECT g.id,g.coordinator,u.email FROM groups g JOIN users u ON u.id=g.coordinator
     WHERE g.status='Active' AND g.id NOT LIKE 'DEMO-%' AND coalesce(g.delivery_model,'Regular')<>'Industry'
       AND (SELECT count(*) FROM students s WHERE s.group_id=g.id AND s.lifecycle='Active' AND NOT EXISTS (SELECT 1 FROM service_links l WHERE l.student_id=s.id))>=3
     ORDER BY g.id LIMIT 1`,
  );
  assert.ok(group, "a group with three students without services");
  const pupils = await dbRows(
    "SELECT s.id FROM students s WHERE s.group_id=? AND s.lifecycle='Active' AND NOT EXISTS (SELECT 1 FROM service_links l WHERE l.student_id=s.id) ORDER BY s.id LIMIT 3",
    group.id,
  );
  const serviceGroup = await asServiceGroup(group.id, "CAI5_DRT1_S2");
  const [first, second, same] = pupils.map((p) => p.id);
  for (const [id, profile] of [[first, "Digital Marketing Specialist"], [second, "UI & UX Web Designer"], [same, "Digital Marketing Specialist"]])
    await dbExec("UPDATE students SET group_id=?,job_profile=? WHERE id=?", serviceGroup, profile, id);
  // Only one free Nafezly account: the others are out of the way for this test.
  const parked = (await dbRows("SELECT id FROM accounts WHERE platform='Nafezly' AND status='Available'")).map((a) => a.id);
  if (parked.length) await dbExec(`UPDATE accounts SET status='Under Review' WHERE id IN (${parked.map(() => "?").join(",")})`, ...parked);
  await check("account", { id: "ACC-PAIR-1", label: "pair-one@example.org", platform: "Nafezly", credits: 40 });
  await check("account", { id: "ACC-PAIR-LOCKED", label: "pair-locked@example.org", platform: "Nafezly", credits: 900 });
  await dbExec("UPDATE accounts SET status='Locked' WHERE id='ACC-PAIR-LOCKED'");
  const at = new Date().toISOString();
  const approved = async (id, student) =>
    dbExec(
      "INSERT INTO service_links(id,student_id,slot,url,normalized_url,platform,auto_status,auto_result,auto_checked_at,qc_status,qc_comment,qc_actor,qc_at,revision,account_id,submitted_at,updated_at) VALUES(?,?,1,?,?,'Nafezly','Valid','{}',?,'Locked',NULL,'staff-quality',?,1,NULL,?,?)",
      id, student, `https://nafezly.com/services/${id}`, `nafezly.com/services/${id}`, at, at, at, at,
    );
  await approved("SLK-PAIR-1", first);
  await approved("SLK-PAIR-2", second);
  await approved("SLK-PAIR-3", same);
  const swept = await check("account_link_sweep", {});
  assert.ok(swept.linked >= 2, JSON.stringify(swept));
  const accountOf = async (id) => (await dbRow("SELECT account_id FROM service_links WHERE id=?", id)).account_id;
  assert.equal(await accountOf("SLK-PAIR-1"), "ACC-PAIR-1", "the free account, never the locked one");
  assert.equal(await accountOf("SLK-PAIR-2"), "ACC-PAIR-1", "a second student of another job profile shares it");
  assert.equal(await accountOf("SLK-PAIR-3"), null, "a student of the same job profile does not, and a third never does");
  const account = await dbRow("SELECT student_id,service_link_id,status FROM accounts WHERE id='ACC-PAIR-1'");
  assert.deepEqual([account.student_id, account.service_link_id], [first, "SLK-PAIR-1"], "the first student stays on the account");
  assert.equal((await dbRow("SELECT student_id FROM accounts WHERE id='ACC-PAIR-LOCKED'")).student_id, null);

  // The workspace shows both students; an order says which one it is for.
  const pool = (await (await api.GET()).json()).accounts.find((a) => a.id === "ACC-PAIR-1");
  assert.equal(pool.student_id, first);
  assert.equal(pool.second?.student_id, second);
  current = { id: group.coordinator, email: group.email };
  await check("account_service_status", { id: "ORD-PAIR-2", account_id: "ACC-PAIR-1", student_id: second, status: "Buy" });
  await check("account_service_status", { id: "ORD-PAIR-1", account_id: "ACC-PAIR-1", status: "Buy" });
  const orders = await dbRows("SELECT id,student_id,service_link_id FROM account_orders WHERE account_id='ACC-PAIR-1' ORDER BY id");
  assert.deepEqual(orders.map((o) => [o.id, o.student_id, o.service_link_id]), [["ORD-PAIR-1", first, "SLK-PAIR-1"], ["ORD-PAIR-2", second, "SLK-PAIR-2"]]);
  assert.match((await post("account_service_status", { account_id: "ACC-PAIR-1", student_id: same, status: "Buy" })).error, /does not buy from that student/);

  // Two coordinators share the account, one student each: each sees only their own half.
  const otherGroup = await dbRow(
    `SELECT g.id,g.coordinator,u.email FROM groups g JOIN users u ON u.id=g.coordinator
     WHERE g.coordinator<>? AND g.id NOT LIKE 'DEMO-%' AND coalesce(g.delivery_model,'Regular')<>'Industry' ORDER BY g.id LIMIT 1`,
    group.coordinator,
  );
  const [ownerOfFirst, ownerOfSecond] = [{ id: group.coordinator, email: group.email }, { id: otherGroup.coordinator, email: otherGroup.email }];
  await dbExec("UPDATE students SET group_id=? WHERE id=?", otherGroup.id, second);
  const keptCoordinators = await dbRow("SELECT coordinator_id,coordinator_2_id FROM accounts WHERE id='ACC-PAIR-1'");
  await dbExec("UPDATE accounts SET coordinator_id=?,coordinator_2_id=? WHERE id='ACC-PAIR-1'", ownerOfFirst.id, ownerOfSecond.id);
  const halfOf = async () => {
    const d = await (await api.GET()).json();
    return {
      account: d.accounts.find((a) => a.id === "ACC-PAIR-1"),
      orders: d.accountOrders.filter((o) => o.account_id === "ACC-PAIR-1").map((o) => o.student_id).sort(),
      students: new Set(d.students.map((x) => x.id)),
    };
  };
  current = ownerOfFirst;
  let half = await halfOf();
  assert.equal(half.account.student_id, first);
  assert.equal(half.account.second, null, "not the other coordinator's student");
  assert.deepEqual(half.orders, [first]);
  assert.ok(!half.students.has(second), "nor among their students");
  assert.match((await post("account_service_status", { account_id: "ACC-PAIR-1", student_id: second, status: "In Progress" })).error, /other coordinator's|not found within your assigned scope/);
  current = ownerOfSecond;
  half = await halfOf();
  assert.equal(half.account.student_id, null, "the first student is the other coordinator's");
  assert.equal(half.account.student_name, null);
  assert.equal(half.account.other_half, true);
  assert.equal(half.account.second?.student_id, second, "their own student is there");
  assert.deepEqual(half.orders, [second]);
  assert.ok(!half.students.has(first));
  assert.match((await post("account_service_status", { account_id: "ACC-PAIR-1", status: "In Progress" })).error, /other coordinator's|not found within your assigned scope/);
  await check("account_service_status", { account_id: "ACC-PAIR-1", student_id: second, status: "In Progress" });
  current = { id: "owner", email: "owner@example.com" };
  half = await halfOf();
  assert.equal(half.account.student_id, first, "the leaders still see both");
  assert.equal(half.account.second?.student_id, second);
  await dbExec("UPDATE accounts SET coordinator_id=?,coordinator_2_id=? WHERE id='ACC-PAIR-1'", keptCoordinators.coordinator_id, keptCoordinators.coordinator_2_id);
  await dbExec("UPDATE students SET group_id=? WHERE id=?", serviceGroup, second);

  // Releasing the second student leaves the first where they are.
  current = { id: "owner", email: "owner@example.com" };
  const scopes = (await dbRow("SELECT scopes FROM users WHERE email='owner@example.com'")).scopes;
  await dbExec("UPDATE users SET scopes=? WHERE email='owner@example.com'", JSON.stringify([...new Set([...JSON.parse(scopes || "[]"), "account-unlock"])]));
  await check("account_unlock", { id: "ACC-PAIR-1", student_id: second, reason: "Wrong pairing" });
  assert.equal(await accountOf("SLK-PAIR-2"), null);
  assert.equal((await dbRow("SELECT student_id FROM accounts WHERE id='ACC-PAIR-1'")).student_id, first);
  assert.equal((await dbRow("SELECT status FROM account_orders WHERE id='ORD-PAIR-2'")).status, "Cancelled");
  assert.equal((await dbRow("SELECT status FROM account_orders WHERE id='ORD-PAIR-1'")).status, "Buy");

  await dbExec("UPDATE users SET scopes=? WHERE email='owner@example.com'", scopes);
  await dbExec("DELETE FROM account_credit_ledger WHERE account_id IN ('ACC-PAIR-1','ACC-PAIR-LOCKED') AND reason LIKE '%[order %'");
  await dbExec("DELETE FROM account_orders WHERE account_id='ACC-PAIR-1'");
  await dbExec("UPDATE service_links SET account_id=NULL WHERE id IN ('SLK-PAIR-1','SLK-PAIR-2','SLK-PAIR-3')");
  await dbExec("UPDATE accounts SET student_id=NULL,service_link_id=NULL,status='Retired' WHERE id IN ('ACC-PAIR-1','ACC-PAIR-LOCKED')");
  if (parked.length) await dbExec(`UPDATE accounts SET status='Available' WHERE id IN (${parked.map(() => "?").join(",")})`, ...parked);
  await dbExec("DELETE FROM service_links WHERE id IN ('SLK-PAIR-1','SLK-PAIR-2','SLK-PAIR-3')");
  for (const id of [first, second, same]) await dbExec("UPDATE students SET group_id=?,job_profile=NULL WHERE id=?", group.id, id);
});


test("a retired account no longer counts among a student's three, so the catch-up gives them another", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const group = await dbRow(
    `SELECT g.id FROM groups g WHERE g.status='Active' AND g.id NOT LIKE 'DEMO-%' AND coalesce(g.delivery_model,'Regular')<>'Industry'
       AND (SELECT count(*) FROM students s WHERE s.group_id=g.id AND s.lifecycle='Active' AND NOT EXISTS (SELECT 1 FROM service_links l WHERE l.student_id=s.id))>=1
     ORDER BY g.id LIMIT 1`,
  );
  const pupil = await dbRow(
    "SELECT s.id FROM students s WHERE s.group_id=? AND s.lifecycle='Active' AND NOT EXISTS (SELECT 1 FROM service_links l WHERE l.student_id=s.id) ORDER BY s.id LIMIT 1",
    group.id,
  );
  const serviceGroup = await asServiceGroup(group.id, "DKH5_DRT2_S1");
  await dbExec("UPDATE students SET group_id=?,job_profile=? WHERE id=?", serviceGroup, "Retired Holder Profile", pupil.id);
  // Only the accounts of this test are free.
  const parked = (await dbRows("SELECT id FROM accounts WHERE status='Available'")).map((a) => a.id);
  if (parked.length) await dbExec(`UPDATE accounts SET status='Under Review' WHERE id IN (${parked.map(() => "?").join(",")})`, ...parked);
  for (const [id, platform] of [["ACC-RET-K1", "Kafeel"], ["ACC-RET-N1", "Nafezly"], ["ACC-RET-K2", "Kafeel"], ["ACC-RET-F1", "Kafeel"], ["ACC-RET-F2", "Kafeel"], ["ACC-RET-F3", "Kafeel"]])
    await check("account", { id, label: id.toLowerCase() + "@example.org", platform, credits: 10 });
  const at = new Date().toISOString();
  const link = async (id, slot, platform, account) => {
    const host = platform === "Kafiil" ? "kafiil.com" : "nafezly.com";
    await dbExec(
      "INSERT INTO service_links(id,student_id,slot,url,normalized_url,platform,auto_status,auto_result,auto_checked_at,qc_status,qc_comment,qc_actor,qc_at,revision,account_id,submitted_at,updated_at) VALUES(?,?,?,?,?,?,'Valid','{}',?,'Locked',NULL,'staff-quality',?,1,?,?,?)",
      id, pupil.id, slot, `https://${host}/services/${id}`, `${host}/services/${id}`, platform, at, at, account, at, at,
    );
    if (account) await dbExec("UPDATE accounts SET student_id=?,service_link_id=?,linked_at=? WHERE id=?", pupil.id, id, at, account);
  };
  // Two live accounts and a retired one: three on paper, two in fact. A fourth service waits.
  await link("SLK-RET-1", 1, "Kafiil", "ACC-RET-K1");
  await link("SLK-RET-2", 2, "Nafezly", "ACC-RET-N1");
  await link("SLK-RET-3", 3, "Kafiil", "ACC-RET-K2");
  await dbExec("UPDATE accounts SET status='Retired' WHERE id='ACC-RET-K2'");
  await link("SLK-RET-4", 4, "Kafiil", null);
  // Two of the three free accounts do not work, says their coordinator: the third is the one given.
  await dbExec("UPDATE accounts SET coordinator_state='Does not work' WHERE id IN ('ACC-RET-F1','ACC-RET-F2')");
  const swept = await check("account_link_sweep", {});
  assert.ok(swept.linked >= 1, JSON.stringify(swept));
  const fourth = await dbRow("SELECT l.account_id,a.status,a.platform FROM service_links l JOIN accounts a ON a.id=l.account_id WHERE l.id='SLK-RET-4'");
  assert.ok(fourth, "the waiting service has an account now");
  assert.deepEqual([fourth.status, fourth.platform], ["Available", "Kafeel"]);
  assert.equal(fourth.account_id, "ACC-RET-F3", "a free account that works, never the retired one");
  // The student now has three live accounts and no more: nothing further is linked.
  const live = await dbRows("SELECT DISTINCT account_id FROM service_links l JOIN accounts a ON a.id=l.account_id WHERE l.student_id=? AND a.status<>'Retired'", pupil.id);
  assert.equal(live.length, 3);

  await dbExec("UPDATE service_links SET account_id=NULL WHERE student_id=?", pupil.id);
  await dbExec("UPDATE accounts SET student_id=NULL,service_link_id=NULL,coordinator_2_id=NULL,status='Retired' WHERE id LIKE 'ACC-RET-%'");
  await dbExec("DELETE FROM service_links WHERE student_id=?", pupil.id);
  if (parked.length) await dbExec(`UPDATE accounts SET status='Available' WHERE id IN (${parked.map(() => "?").join(",")})`, ...parked);
  await dbExec("UPDATE students SET group_id=?,job_profile=NULL WHERE id=?", group.id, pupil.id);
});

test("an account's place is taken from a service nothing was bought through, and never from one with an order", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const group = await dbRow(
    `SELECT g.id,g.coordinator FROM groups g WHERE g.status='Active' AND g.id NOT LIKE 'DEMO-%' AND coalesce(g.delivery_model,'Regular')<>'Industry' AND g.coordinator IS NOT NULL
       AND (SELECT count(*) FROM students s WHERE s.group_id=g.id AND s.lifecycle='Active' AND NOT EXISTS (SELECT 1 FROM service_links l WHERE l.student_id=s.id))>=2 ORDER BY g.id LIMIT 1`,
  );
  const pupils = await dbRows(
    "SELECT s.id FROM students s WHERE s.group_id=? AND s.lifecycle='Active' AND NOT EXISTS (SELECT 1 FROM service_links l WHERE l.student_id=s.id) ORDER BY s.id LIMIT 2",
    group.id,
  );
  const [first, second] = pupils.map((x) => x.id);
  const parked = (await dbRows("SELECT id FROM accounts WHERE status='Available'")).map((a) => a.id);
  if (parked.length) await dbExec(`UPDATE accounts SET status='Under Review' WHERE id IN (${parked.map(() => "?").join(",")})`, ...parked);
  for (const id of ["ACC-REL-1", "ACC-REL-2"]) await check("account", { id, label: id.toLowerCase() + "@example.org", platform: "Nafezly", credits: 10 });
  const at = new Date().toISOString();
  const link = async (id, student, slot, account) => {
    await dbExec(
      "INSERT INTO service_links(id,student_id,slot,url,normalized_url,platform,auto_status,auto_result,auto_checked_at,qc_status,qc_comment,qc_actor,qc_at,revision,account_id,submitted_at,updated_at) VALUES(?,?,?,?,?,'Nafezly','Valid','{}',?,'Locked',NULL,'staff-quality',?,1,?,?,?)",
      id, student, slot, `https://nafezly.com/services/${id}`, `nafezly.com/services/${id}`, at, at, account, at, at,
    );
  };
  // ACC-REL-1: the first student is its first student and the second shares it. ACC-REL-2: the first student alone.
  await link("SLK-REL-1", first, 1, "ACC-REL-1");
  await link("SLK-REL-2", second, 1, "ACC-REL-1");
  await link("SLK-REL-3", first, 2, "ACC-REL-2");
  await dbExec("UPDATE accounts SET student_id=?,service_link_id='SLK-REL-1',linked_at=?,coordinator_id=? WHERE id='ACC-REL-1'", first, at, group.coordinator);
  await dbExec("UPDATE accounts SET student_id=?,service_link_id='SLK-REL-3',linked_at=?,coordinator_id=? WHERE id='ACC-REL-2'", first, at, group.coordinator);
  await build({
    entryPoints: ["lib/service-followup.ts"],
    bundle: true,
    platform: "node",
    format: "esm",
    outfile: join(testDirectory, "followup.mjs"),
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
  const mod = await import(pathToFileURL(join(testDirectory, "followup.mjs")).href);

  // A purchase in progress keeps its account.
  await dbExec("INSERT INTO account_orders(id,account_id,student_id,coordinator,status,created_at,updated_at) VALUES('ORD-REL-1','ACC-REL-2',?,?,'In Progress',?,?)", first, group.coordinator, at, at);
  assert.deepEqual(await mod.releaseUnusedPlace("ACC-REL-2", first, null, "test"), { released: false, reason: "has an order" });
  assert.equal((await dbRow("SELECT account_id FROM service_links WHERE id='SLK-REL-3'")).account_id, "ACC-REL-2");
  // A cancelled order does not.
  await dbExec("UPDATE account_orders SET status='Cancelled' WHERE id='ORD-REL-1'");
  // An account its coordinator marked "In use" keeps its place: the order may not be recorded yet.
  await dbExec("UPDATE accounts SET coordinator_state='In use' WHERE id='ACC-REL-2'");
  assert.deepEqual(await mod.releaseUnusedPlace("ACC-REL-2", first, null, "test"), { released: false, reason: "marked in use" });
  assert.equal((await dbRow("SELECT account_id FROM service_links WHERE id='SLK-REL-3'")).account_id, "ACC-REL-2");
  await dbExec("UPDATE accounts SET coordinator_state=NULL WHERE id='ACC-REL-2'");
  const alone = await mod.releaseUnusedPlace("ACC-REL-2", first, null, "Nothing bought, given to a student who will");
  assert.deepEqual(alone, { released: true, platform: "Nafezly" });
  assert.equal((await dbRow("SELECT account_id FROM service_links WHERE id='SLK-REL-3'")).account_id, null, "the service is free for another account");
  const freed = await dbRow("SELECT student_id,service_link_id,coordinator_id,coordinator_2_id FROM accounts WHERE id='ACC-REL-2'");
  assert.deepEqual([freed.student_id, freed.service_link_id, freed.coordinator_id, freed.coordinator_2_id], [null, null, null, null], "an account left with nobody gives up its coordinators");
  assert.ok(await dbRow("SELECT id FROM notifications WHERE recipient=? AND source LIKE 'account-released:ACC-REL-2:%'", group.coordinator), "the coordinator is told");
  assert.ok(await dbRow("SELECT id FROM audit_events WHERE action='account_place_released_unused' AND entity_id='ACC-REL-2'"));
  // The shared account: the first student's place goes, the second keeps theirs.
  assert.deepEqual(await mod.releaseUnusedPlace("ACC-REL-1", first, null, "Nothing bought"), { released: true, platform: "Nafezly" });
  const shared = await dbRow("SELECT student_id,coordinator_id FROM accounts WHERE id='ACC-REL-1'");
  assert.equal(shared.student_id, null);
  assert.equal((await dbRow("SELECT account_id FROM service_links WHERE id='SLK-REL-2'")).account_id, "ACC-REL-1", "the second student still buys through it");
  assert.equal((await dbRow("SELECT account_id FROM service_links WHERE id='SLK-REL-1'")).account_id, null);
  assert.deepEqual(await mod.releaseUnusedPlace("ACC-REL-1", first, null, "again"), { released: false, reason: "not on this account" });

  await dbExec("UPDATE service_links SET account_id=NULL WHERE id LIKE 'SLK-REL-%'");
  await dbExec("UPDATE accounts SET student_id=NULL,service_link_id=NULL,status='Retired' WHERE id IN ('ACC-REL-1','ACC-REL-2')");
  await dbExec("DELETE FROM account_orders WHERE id='ORD-REL-1'");
  await dbExec("DELETE FROM service_links WHERE id LIKE 'SLK-REL-%'");
  if (parked.length) await dbExec(`UPDATE accounts SET status='Available' WHERE id IN (${parked.map(() => "?").join(",")})`, ...parked);
});

test("a named account can be given to a named approved service, under the same rules as the catch-up", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const group = await dbRow(
    `SELECT g.id FROM groups g WHERE g.status='Active' AND g.id NOT LIKE 'DEMO-%' AND coalesce(g.delivery_model,'Regular')<>'Industry'
       AND (SELECT count(*) FROM students s WHERE s.group_id=g.id AND s.lifecycle='Active' AND NOT EXISTS (SELECT 1 FROM service_links l WHERE l.student_id=s.id))>=1
     ORDER BY g.id LIMIT 1`,
  );
  const pupil = await dbRow(
    "SELECT s.id FROM students s WHERE s.group_id=? AND s.lifecycle='Active' AND NOT EXISTS (SELECT 1 FROM service_links l WHERE l.student_id=s.id) ORDER BY s.id LIMIT 1",
    group.id,
  );
  const serviceGroup = await asServiceGroup(group.id, "DKH5_DRT2_S1");
  await dbExec("UPDATE students SET group_id=?,job_profile=? WHERE id=?", serviceGroup, "Placed Profile", pupil.id);
  const parked = (await dbRows("SELECT id FROM accounts WHERE status='Available'")).map((a) => a.id);
  if (parked.length) await dbExec(`UPDATE accounts SET status='Under Review' WHERE id IN (${parked.map(() => "?").join(",")})`, ...parked);
  for (const [id, platform] of [["ACC-PLC-K1", "Kafeel"], ["ACC-PLC-N1", "Nafezly"], ["ACC-PLC-N2", "Nafezly"], ["ACC-PLC-D", "Nafezly"]])
    await check("account", { id, label: id.toLowerCase() + "@example.org", platform, credits: 10 });
  await dbExec("UPDATE accounts SET coordinator_state='Does not work' WHERE id='ACC-PLC-D'");
  const at = new Date().toISOString();
  const link = async (id, slot, platform, status = "Locked") => {
    const host = platform === "Kafiil" ? "kafiil.com" : "nafezly.com";
    await dbExec(
      "INSERT INTO service_links(id,student_id,slot,url,normalized_url,platform,auto_status,auto_result,auto_checked_at,qc_status,qc_comment,qc_actor,qc_at,revision,account_id,submitted_at,updated_at) VALUES(?,?,?,?,?,?,'Valid','{}',?,?,NULL,'staff-quality',?,1,NULL,?,?)",
      id, pupil.id, slot, `https://${host}/services/${id}`, `${host}/services/${id}`, platform, at, status, at, at, at,
    );
  };
  await link("SLK-PLC-1", 1, "Kafiil");
  await link("SLK-PLC-2", 2, "Nafezly");
  await link("SLK-PLC-3", 3, "Nafezly", "Pending");
  await build({
    entryPoints: ["lib/service-followup.ts"],
    bundle: true,
    platform: "node",
    format: "esm",
    outfile: join(testDirectory, "followup.mjs"),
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
  const mod = await import(pathToFileURL(join(testDirectory, "followup.mjs")).href);

  // Wrong marketplace, an account that does not work, a service not yet approved: nothing is linked.
  assert.deepEqual(await mod.assignAccountPlace("ACC-PLC-N1", pupil.id, "SLK-PLC-1", null), { linked: false, reason: "account cannot take this student" });
  assert.deepEqual(await mod.assignAccountPlace("ACC-PLC-D", pupil.id, "SLK-PLC-2", null), { linked: false, reason: "account cannot take this student" });
  assert.deepEqual(await mod.assignAccountPlace("ACC-PLC-N1", pupil.id, "SLK-PLC-3", null), { linked: false, reason: "service has an account or is not approved" });
  assert.equal((await dbRows("SELECT id FROM service_links WHERE student_id=? AND account_id IS NOT NULL", pupil.id)).length, 0);

  // The right account for the right service: linked, the coordinator told, audited.
  assert.deepEqual(await mod.assignAccountPlace("ACC-PLC-K1", pupil.id, "SLK-PLC-1", null), { linked: true });
  assert.equal((await dbRow("SELECT account_id FROM service_links WHERE id='SLK-PLC-1'")).account_id, "ACC-PLC-K1");
  assert.equal((await dbRow("SELECT student_id FROM accounts WHERE id='ACC-PLC-K1'")).student_id, pupil.id);
  assert.ok(await dbRow("SELECT id FROM notifications WHERE source='account-key:ACC-PLC-K1:SLK-PLC-1'"), "the coordinator is told");
  assert.ok(await dbRow("SELECT id FROM audit_events WHERE action='account_link' AND entity_id='ACC-PLC-K1'"));
  // The service has its account now.
  assert.deepEqual(await mod.assignAccountPlace("ACC-PLC-K1", pupil.id, "SLK-PLC-1", null), { linked: false, reason: "service has an account or is not approved" });
  // And the student's next one is the named account on the other marketplace.
  assert.deepEqual(await mod.assignAccountPlace("ACC-PLC-N1", pupil.id, "SLK-PLC-2", null), { linked: true });
  assert.equal((await dbRow("SELECT account_id FROM service_links WHERE id='SLK-PLC-2'")).account_id, "ACC-PLC-N1");

  await dbExec("UPDATE service_links SET account_id=NULL WHERE id LIKE 'SLK-PLC-%'");
  await dbExec("UPDATE accounts SET student_id=NULL,service_link_id=NULL,coordinator_id=NULL,coordinator_2_id=NULL,status='Retired' WHERE id LIKE 'ACC-PLC-%'");
  await dbExec("DELETE FROM service_links WHERE id LIKE 'SLK-PLC-%'");
  if (parked.length) await dbExec(`UPDATE accounts SET status='Available' WHERE id IN (${parked.map(() => "?").join(",")})`, ...parked);
  await dbExec("UPDATE students SET group_id=?,job_profile=NULL WHERE id=?", group.id, pupil.id);
});

test("a service is bought again by other accounts until the student holds three, one place each, and the service keeps an account when the first one goes", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const people = await dbRows(
    `SELECT s.id,s.group_id,s.job_profile FROM students s JOIN groups g ON g.id=s.group_id
       WHERE s.lifecycle='Active' AND s.group_id NOT LIKE 'DEMO-%' AND g.coordinator IS NOT NULL AND NOT EXISTS (SELECT 1 FROM service_links l WHERE l.student_id=s.id)
       ORDER BY s.id LIMIT 3`,
  );
  const [x, y1, y2] = people;
  const serviceGroup = await asServiceGroup(x.group_id, "DKH5_DRT2_S1");
  await dbExec("UPDATE students SET group_id=?,job_profile=? WHERE id=?", serviceGroup, "Repeat X Profile", x.id);
  await dbExec("UPDATE students SET job_profile=? WHERE id=?", "Repeat Y1 Profile", y1.id);
  await dbExec("UPDATE students SET job_profile=? WHERE id=?", "Repeat Y2 Profile", y2.id);
  const parked = (await dbRows("SELECT id FROM accounts WHERE status='Available'")).map((a) => a.id);
  if (parked.length) await dbExec(`UPDATE accounts SET status='Under Review' WHERE id IN (${parked.map(() => "?").join(",")})`, ...parked);
  for (const id of ["ACC-RPT-A", "ACC-RPT-B1", "ACC-RPT-B2"]) await check("account", { id, label: id.toLowerCase() + "@example.org", platform: "Kafeel", credits: 10 });
  const at = new Date().toISOString();
  const link = async (id, student, slot, account) => {
    await dbExec(
      "INSERT INTO service_links(id,student_id,slot,url,normalized_url,platform,auto_status,auto_result,auto_checked_at,qc_status,qc_comment,qc_actor,qc_at,revision,account_id,submitted_at,updated_at) VALUES(?,?,?,?,?,'Kafiil','Valid','{}',?,'Locked',NULL,'staff-quality',?,1,?,?,?)",
      id, student, slot, `https://kafiil.com/services/${id}`, `kafiil.com/services/${id}`, at, at, account, at, at,
    );
    await dbExec("UPDATE accounts SET student_id=?,service_link_id=?,linked_at=? WHERE id=?", student, id, at, account);
  };
  // X buys one service through ACC-RPT-A; two other accounts each hold one student and have a place left.
  await link("SLK-RPT-1", x.id, 1, "ACC-RPT-A");
  await link("SLK-RPT-2", y1.id, 1, "ACC-RPT-B1");
  await link("SLK-RPT-3", y2.id, 1, "ACC-RPT-B2");
  await build({
    entryPoints: ["lib/service-followup.ts"],
    bundle: true,
    platform: "node",
    format: "esm",
    outfile: join(testDirectory, "followup.mjs"),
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
  const mod = await import(pathToFileURL(join(testDirectory, "followup.mjs")).href);
  const heldBy = async (id) => (await dbRows(mod.studentAccountsSql, id, id)).map((r) => r.account_id).sort();
  const usesOf = async (id) => Number((await dbRow(`SELECT ${mod.accountUsesSql("a")} n FROM accounts a WHERE a.id=?`, id)).n);

  // A preview plans and changes nothing: X is short of two, and two accounts have a place.
  const preview = await mod.planRepeatPurchases();
  const mine = preview.steps.filter((s) => s.studentId === x.id);
  assert.deepEqual(mine.map((s) => s.accountId).sort(), ["ACC-RPT-B1", "ACC-RPT-B2"]);
  assert.ok(mine.every((s) => s.linkId === "SLK-RPT-1" && s.marketplace === "Kafeel"));
  assert.deepEqual(await heldBy(x.id), ["ACC-RPT-A"]);
  assert.equal((await mod.repeatPurchases(null, false)).linked, 0);
  assert.deepEqual(await heldBy(x.id), ["ACC-RPT-A"]);

  // Done: X holds three, each account still holds its own student too, the service keeps its first account.
  const done = await mod.repeatPurchases(null);
  assert.ok(done.linked >= 2, JSON.stringify(done));
  assert.deepEqual(await heldBy(x.id), ["ACC-RPT-A", "ACC-RPT-B1", "ACC-RPT-B2"]);
  for (const [account, owner, link2] of [["ACC-RPT-B1", y1.id, "SLK-RPT-2"], ["ACC-RPT-B2", y2.id, "SLK-RPT-3"]]) {
    const row = await dbRow("SELECT student_id,service_link_id FROM accounts WHERE id=?", account);
    assert.deepEqual([row.student_id, row.service_link_id], [x.id, "SLK-RPT-1"], "the repeat is the account's first student");
    assert.equal((await dbRow("SELECT account_id FROM service_links WHERE id=?", link2)).account_id, account, "the account's own student keeps their service");
    assert.equal(await usesOf(account), 2, "still two students on the account, no more");
    assert.ok(await dbRow("SELECT id FROM notifications WHERE source=?", `account-repeat:${account}:SLK-RPT-1`), "the coordinator is told");
  }
  assert.equal((await dbRow("SELECT account_id FROM service_links WHERE id='SLK-RPT-1'")).account_id, "ACC-RPT-A");
  assert.ok(await dbRow("SELECT id FROM audit_events WHERE action='account_link' AND entity_id='ACC-RPT-B1' AND value LIKE '%repeat%'"));
  // Nothing more is planned for a student who holds three.
  assert.equal((await mod.planRepeatPurchases()).steps.filter((s) => s.studentId === x.id).length, 0);

  // The first account goes: the service is not left without one, the repeat takes over.
  assert.deepEqual(await mod.releaseUnusedPlace("ACC-RPT-A", x.id, null, "test"), { released: true, platform: "Kafeel" });
  const promoted = (await dbRow("SELECT account_id FROM service_links WHERE id='SLK-RPT-1'")).account_id;
  assert.ok(["ACC-RPT-B1", "ACC-RPT-B2"].includes(promoted), "a repeat account is the service's account now: " + promoted);
  assert.deepEqual(await heldBy(x.id), ["ACC-RPT-B1", "ACC-RPT-B2"]);
  // The emptied account is free again, and X, short of one, is given it as a repeat.
  assert.equal(await usesOf("ACC-RPT-A"), 0);
  const again = await mod.repeatPurchases(null);
  assert.ok(again.linked >= 1, JSON.stringify(again));
  assert.deepEqual(await heldBy(x.id), ["ACC-RPT-A", "ACC-RPT-B1", "ACC-RPT-B2"]);
  assert.equal(await usesOf("ACC-RPT-A"), 1, "an empty account still has its second place free");

  await dbExec("UPDATE service_links SET account_id=NULL WHERE id LIKE 'SLK-RPT-%'");
  await dbExec("UPDATE accounts SET student_id=NULL,service_link_id=NULL,coordinator_id=NULL,coordinator_2_id=NULL,status='Retired' WHERE id LIKE 'ACC-RPT-%'");
  await dbExec("DELETE FROM service_links WHERE id LIKE 'SLK-RPT-%'");
  if (parked.length) await dbExec(`UPDATE accounts SET status='Available' WHERE id IN (${parked.map(() => "?").join(",")})`, ...parked);
  for (const p of people) await dbExec("UPDATE students SET group_id=?,job_profile=? WHERE id=?", p.group_id, p.job_profile, p.id);
});

test("a student who is not on gigs is linked to an account by hand without a service, and the account takes their first approved service", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const { scopes } = await dbRow("SELECT scopes FROM users WHERE email='owner@example.com'");
  await dbExec("UPDATE users SET scopes=? WHERE email='owner@example.com'", JSON.stringify([...new Set([...JSON.parse(scopes || "[]"), "account-unlock"])]));
  const people = await dbRows(
    `SELECT s.id,s.group_id,s.job_profile,g.coordinator FROM students s JOIN groups g ON g.id=s.group_id
       WHERE s.lifecycle='Active' AND s.group_id NOT LIKE 'DEMO-%' AND g.coordinator IS NOT NULL AND NOT EXISTS (SELECT 1 FROM service_links l WHERE l.student_id=s.id)
         AND NOT EXISTS (SELECT 1 FROM accounts a WHERE a.student_id=s.id)
       ORDER BY s.id LIMIT 3`,
  );
  const [bare, other, second] = people;
  const serviceGroup = await asServiceGroup(bare.group_id, "DKH5_DRT2_S1");
  for (const [p, profile] of [[bare, "Bare A Profile"], [other, "Bare B Profile"], [second, "Bare C Profile"]])
    await dbExec("UPDATE students SET group_id=?,job_profile=? WHERE id=?", serviceGroup, profile, p.id);
  const parked = (await dbRows("SELECT id FROM accounts WHERE status='Available'")).map((a) => a.id);
  if (parked.length) await dbExec(`UPDATE accounts SET status='Under Review' WHERE id IN (${parked.map(() => "?").join(",")})`, ...parked);
  for (const id of ["ACC-BARE-1", "ACC-BARE-2", "ACC-BARE-3"]) await check("account", { id, label: id.toLowerCase() + "@example.org", platform: "Kafeel", credits: 10 });
  const at = new Date().toISOString();
  const link = async (id, student, slot) =>
    dbExec(
      "INSERT INTO service_links(id,student_id,slot,url,normalized_url,platform,auto_status,auto_result,auto_checked_at,qc_status,qc_comment,qc_actor,qc_at,revision,account_id,submitted_at,updated_at) VALUES(?,?,?,?,?,'Kafiil','Valid','{}',?,'Locked',NULL,'staff-quality',?,1,NULL,?,?)",
      id, student, slot, `https://kafiil.com/services/${id}`, `kafiil.com/services/${id}`, at, at, at, at,
    );
  try {
    // Linked by hand with no service: the account is kept for the student.
    await check("account_students", { id: "ACC-BARE-1", student_id: bare.id });
    const kept = await dbRow("SELECT student_id,service_link_id,coordinator_id FROM accounts WHERE id='ACC-BARE-1'");
    assert.deepEqual([kept.student_id, kept.service_link_id, kept.coordinator_id], [bare.id, null, bare.coordinator]);
    // A second student needs a service: it is what records them on the account.
    assert.match((await post("account_students", { id: "ACC-BARE-1", student_id: bare.id, student_2_id: second.id })).error, /Choose the service/);
    // A student who has an approved service on this marketplace chooses it.
    await link("SLK-BARE-9", other.id, 1);
    assert.match((await post("account_students", { id: "ACC-BARE-2", student_id: other.id })).error, /Choose the service/);
    assert.equal((await dbRow("SELECT student_id FROM accounts WHERE id='ACC-BARE-2'")).student_id, null);

    await build({
      entryPoints: ["lib/service-followup.ts"],
      bundle: true,
      platform: "node",
      format: "esm",
      outfile: join(testDirectory, "followup.mjs"),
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
    const mod = await import(pathToFileURL(join(testDirectory, "followup.mjs")).href);
    // Their first service is approved: the account kept for them takes it, no other account is taken for it.
    await link("SLK-BARE-1", bare.id, 1);
    const done = await mod.linkAccountKey(bare.id, null);
    assert.ok(done.linked >= 1, JSON.stringify(done));
    assert.equal((await dbRow("SELECT service_link_id FROM accounts WHERE id='ACC-BARE-1'")).service_link_id, "SLK-BARE-1");
    assert.equal((await dbRow("SELECT account_id FROM service_links WHERE id='SLK-BARE-1'")).account_id, "ACC-BARE-1");
    assert.deepEqual((await dbRows(mod.studentAccountsSql, bare.id, bare.id)).map((r) => r.account_id), ["ACC-BARE-1"], "one account, not two");
    assert.equal((await dbRow("SELECT count(*) n FROM accounts WHERE id IN ('ACC-BARE-2','ACC-BARE-3') AND student_id IS NOT NULL")).n, 0);
    assert.ok(await dbRow("SELECT id FROM notifications WHERE source='account-key:ACC-BARE-1:SLK-BARE-1'"), "the coordinator is told");
  } finally {
    await dbExec("UPDATE service_links SET account_id=NULL WHERE id LIKE 'SLK-BARE-%'");
    await dbExec("UPDATE accounts SET student_id=NULL,service_link_id=NULL,coordinator_id=NULL,coordinator_2_id=NULL,status='Retired' WHERE id LIKE 'ACC-BARE-%'");
    await dbExec("DELETE FROM service_links WHERE id LIKE 'SLK-BARE-%'");
    if (parked.length) await dbExec(`UPDATE accounts SET status='Available' WHERE id IN (${parked.map(() => "?").join(",")})`, ...parked);
    for (const p of people) await dbExec("UPDATE students SET group_id=?,job_profile=? WHERE id=?", p.group_id, p.job_profile, p.id);
    await dbExec("UPDATE users SET scopes=? WHERE email='owner@example.com'", scopes);
  }
});

test("Coach Operations merge one coach onto two groups at the same time, labelled; otherwise a coach has one session a day (17 Nov 2026)", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const [g1, g2, g3] = (await dbRows("SELECT g.id,g.coach FROM groups g WHERE g.status='Active' AND g.id NOT LIKE 'DEMO-%' ORDER BY g.id LIMIT 3"));
  const day = new Date(Date.now() + 300 * 86400000).toISOString().slice(0, 10);
  // A second coach (with the Coach role, which a group's coach needs).
  const other = (await dbRow("SELECT id FROM users WHERE roles LIKE '%\"Coach\"%' AND active=1 AND id<>'staff-coach' ORDER BY id LIMIT 1")).id;
  const nine = day + "T09:00:00.000Z";
  const noon = day + "T12:00:00.000Z";
  const key = "MRG-staff-coach-" + day;
  const session = (id, group, startsAt, coach) =>
    dbExec("INSERT INTO sessions(id,group_id,coach_id,title,starts_at,session_day,duration_minutes,status,week,updated_at) VALUES(?,?,?,?,?,?,180,'Scheduled',91,?)", id, group.id, coach, "Merge " + id, startsAt, day, new Date().toISOString());
  await session("SES-MRG-1", g1, nine, "staff-coach");
  await session("SES-MRG-2", g2, nine, other);
  await session("SES-MRG-3", g3, noon, null);
  current = { id: "staff-coach-ops", email: "staff-coach-ops@example.invalid" };
  try {
    // One session: a coach with a session that day is refused unless it is a merge.
    assert.match((await post("session_coach", { id: "SES-MRG-2", coach_id: "staff-coach", reason: "Cover the day" })).error, /already has a session that day.*Merge/);
    // Open (7 Dec 2026): with Merge ticked the two may start at different times: noon and nine.
    await check("session_coach", { id: "SES-MRG-3", coach_id: "staff-coach", reason: "Cover the day", merge: true });
    assert.equal((await dbRow("SELECT merge_key FROM sessions WHERE id='SES-MRG-3'")).merge_key, key);
    assert.equal((await dbRow("SELECT merge_key FROM sessions WHERE id='SES-MRG-1'")).merge_key, key);
    await dbExec("UPDATE sessions SET coach_id=NULL,merge_key=NULL WHERE id='SES-MRG-3'");
    await dbExec("UPDATE sessions SET merge_key=NULL WHERE id='SES-MRG-1'");
    await check("session_coach", { id: "SES-MRG-2", coach_id: "staff-coach", reason: "Teach both groups together", merge: true });
    const merged = await dbRows("SELECT id,coach_id,merge_key FROM sessions WHERE id IN ('SES-MRG-1','SES-MRG-2') ORDER BY id");
    assert.deepEqual(merged.map((m) => [m.coach_id, m.merge_key]), [["staff-coach", key], ["staff-coach", key]]);
    // It is on the schedule, labelled, for the people who read it.
    const seen = (await (await api.GET()).json()).sessions.filter((s) => s.merge_key === key).map((s) => s.group_id).sort();
    assert.deepEqual(seen, [g1.id, g2.id].sort());
    // Another session that day is still refused: the coach is busy.
    assert.match((await post("session_coach", { id: "SES-MRG-3", coach_id: "staff-coach", reason: "Cover the day" })).error, /already has a session that day/);
    // Another coach for one of them takes it out of the merge.
    await check("session_coach", { id: "SES-MRG-2", coach_id: other, reason: "Back to their own coach" });
    assert.equal((await dbRow("SELECT merge_key FROM sessions WHERE id='SES-MRG-2'")).merge_key, null);

    // A group's coach: the same, for every session of the group from a day.
    const body = { group_ids: [g2.id], owner_type: "Coach", owner: "staff-coach", from: day, reason: "One coach for both groups" };
    assert.match((await programPost("bulk_group_owner", body)).error, /already has a session on .*Merge/);
    await programCheck("bulk_group_owner", { ...body, merge: true });
    const after = await dbRows("SELECT id,coach_id,merge_key FROM sessions WHERE id IN ('SES-MRG-1','SES-MRG-2') ORDER BY id");
    assert.deepEqual(after.map((m) => [m.coach_id, m.merge_key]), [["staff-coach", key], ["staff-coach", key]]);
    // And the key goes when the group's coach changes again.
    await programCheck("bulk_group_owner", { ...body, owner: other, reason: "Back to their own coach" });
    assert.equal((await dbRow("SELECT merge_key FROM sessions WHERE id='SES-MRG-2'")).merge_key, null);

    // Adding a session and rescheduling one take the same option (7 Dec 2026).
    const used = new Set((await dbRows("SELECT week FROM sessions WHERE group_id=? AND status<>'Cancelled'", g3.id)).map((r) => Number(r.week)));
    const week = [1, 2, 3, 4, 5, 6, 7, 8].find((w) => !used.has(w));
    assert.ok(week, "a free week in the third group");
    await dbExec(
      "INSERT INTO group_coaches(id,group_id,user_id,coach_type,status,onboarding_status,checklist,assigned_by,assigned_at) VALUES('GC-MRG',?,?,'Backup Coach','Active','Complete','[]','owner',?) ON CONFLICT(group_id,user_id,coach_type) DO UPDATE SET status='Active',onboarding_status='Complete'",
      g3.id, "staff-coach", new Date().toISOString(),
    );
    const add = { group_id: g3.id, coach_id: "staff-coach", title: "Merged on adding", week, duration_minutes: 180, starts_at: day + "T15:00:00.000Z" };
    assert.match((await post("session", add)).error, /already has a group session on that day.*Merge/);
    await check("session", { ...add, merge: true });
    const added = await dbRow("SELECT id,merge_key FROM sessions WHERE group_id=? AND title='Merged on adding'", g3.id);
    assert.equal(added.merge_key, key);
    assert.equal((await dbRow("SELECT merge_key FROM sessions WHERE id='SES-MRG-1'")).merge_key, key);
    const move = { id: added.id, starts_at: day + "T17:00:00.000Z", reason: "Two hours later" };
    assert.match((await post("session_reschedule", move)).error, /already has a session.*tick Merge/);
    await check("session_reschedule", { ...move, merge: true });
    const moved = await dbRow("SELECT starts_at,merge_key,coach_id FROM sessions WHERE id=?", added.id);
    assert.deepEqual([new Date(moved.starts_at).toISOString(), moved.merge_key, moved.coach_id], [move.starts_at, key, "staff-coach"]);
  } finally {
    for (const row of await dbRows("SELECT id FROM sessions WHERE title='Merged on adding'")) {
      await dbExec("DELETE FROM session_checks WHERE session_id=?", row.id);
      await dbExec("DELETE FROM sessions WHERE id=?", row.id);
    }
    await dbExec("DELETE FROM group_coaches WHERE id='GC-MRG'");
    await dbExec("DELETE FROM attendance WHERE session_id LIKE 'SES-MRG-%'");
    await dbExec("DELETE FROM sessions WHERE id LIKE 'SES-MRG-%'");
    for (const g of [g1, g2, g3]) await dbExec("UPDATE groups SET coach=? WHERE id=?", g.coach, g.id);
    current = { id: "owner", email: "owner@example.com" };
  }
});

test("a coordinator moves a Kafeel gig through every status; the keepers take a POH back; an old Done order with no price only needs its price (17 Nov 2026)", async () => {
  await dbExec("DELETE FROM rate_limits");
  const owner = { id: "owner", email: "owner@example.com" };
  current = owner;
  const g = await dbRow("SELECT g.id,g.coordinator,u.email FROM groups g JOIN users u ON u.id=g.coordinator WHERE g.status='Active' AND g.id NOT LIKE 'DEMO-%' AND u.roles NOT LIKE '%Team Supervisor%' AND u.roles NOT LIKE '%Project Operations%' AND EXISTS (SELECT 1 FROM students s WHERE s.group_id=g.id AND s.lifecycle='Active') ORDER BY g.id LIMIT 1");
  const s = await dbRow("SELECT id FROM students WHERE group_id=? AND lifecycle='Active' ORDER BY id LIMIT 1", g.id);
  await check("account", { id: "ACC-KAFGIG-1", label: "kafgig-1@example.org", platform: "Kafeel", credits: 0 });
  await dbExec("UPDATE accounts SET student_id=?,coordinator_id=? WHERE id='ACC-KAFGIG-1'", s.id, g.coordinator);
  const statuses = async () => (await dbRows("SELECT status,amount FROM account_orders WHERE account_id='ACC-KAFGIG-1' ORDER BY created_at")).map((o) => o.status + (o.amount === null ? "" : ":" + Number(o.amount)));
  const set = (status) => post("account_service_status", { account_id: "ACC-KAFGIG-1", student_id: s.id, status });
  const coordinator = { id: "coordinator-login", email: g.email };
  current = coordinator;
  try {
    assert.equal((await set("Buy")).error, undefined);
    assert.equal((await set("In Progress")).error, undefined);
    // Done and the POH come after the price.
    assert.match((await set("Done")).error, /price paid/);
    await check("account_order_cost", { account_id: "ACC-KAFGIG-1", student_id: s.id, amount: "5" });
    assert.equal((await set("Done")).error, undefined);
    assert.equal((await set("Proof Uploaded")).error, undefined);
    assert.deepEqual(await statuses(), ["Proof Uploaded:5"]);
    // The order is finished: Done is not a step for it, and the refusal says so rather than asking for a price it has.
    assert.match((await set("Done")).error, /last order is finished/);
    // The people who keep the accounts take a POH marked by mistake back to Done: the same order. A coordinator does not.
    const order = await dbRow("SELECT id FROM account_orders WHERE account_id='ACC-KAFGIG-1'");
    assert.match((await post("account_order_status", { id: order.id, status: "Done" })).error, /cannot become Done/);
    current = owner;
    await check("account_order_status", { id: order.id, status: "Done" });
    assert.deepEqual(await statuses(), ["Done:5"]);
    const back = await dbRow("SELECT done_at,proof_at FROM account_orders WHERE id=?", order.id);
    assert.ok(back.done_at && !back.proof_at, "Done stays, the POH time goes");
    current = coordinator;
    assert.equal((await set("Proof Uploaded")).error, undefined);
    // After a finished order the next pick starts a new one, with its own price.
    assert.equal((await set("In Progress")).error, undefined);
    assert.deepEqual(await statuses(), ["Proof Uploaded:5", "In Progress"]);
    // An order that was Done before the price rule has no price: it needs its price, then it moves on.
    await dbExec("DELETE FROM account_orders WHERE account_id='ACC-KAFGIG-1'");
    const at = new Date().toISOString();
    await dbExec("INSERT INTO account_orders(id,account_id,student_id,coordinator,status,created_at,updated_at,done_at) VALUES('ORD-KAFGIG-1','ACC-KAFGIG-1',?,?,'Done',?,?,?)", s.id, g.coordinator, at, at, at);
    assert.match((await set("Proof Uploaded")).error, /price paid/);
    await check("account_order_cost", { account_id: "ACC-KAFGIG-1", student_id: s.id, amount: "8" });
    assert.equal((await set("Proof Uploaded")).error, undefined);
    assert.deepEqual(await statuses(), ["Proof Uploaded:8"]);
  } finally {
    await dbExec("DELETE FROM account_orders WHERE account_id='ACC-KAFGIG-1'");
    await dbExec("UPDATE accounts SET student_id=NULL,coordinator_id=NULL,status='Retired' WHERE id='ACC-KAFGIG-1'");
    current = owner;
  }
});

test("the One gig per row table keeps each row's account id: its status, price and password read it (17 Nov 2026)", () => {
  const source = fs.readFileSync("app/operations.tsx", "utf8");
  // The table's key is apart (rowKey); an id of "account:student" is no account, and every change from that tab failed.
  assert.ok(!/\.\.\.r, id: r\.id \+ ":" \+ r\.student_id/.test(source), "the row id is the account id");
  assert.ok(/\.\.\.r, rowKey: r\.id \+ ":" \+ r\.student_id/.test(source));
});

test("retiring an account takes it off its coordinators and its students, and leaves its history (17 Nov 2026)", async () => {
  await dbExec("DELETE FROM rate_limits");
  const owner = { id: "owner", email: "owner@example.com" };
  current = owner;
  const g = await dbRow("SELECT g.id,g.coordinator,u.email FROM groups g JOIN users u ON u.id=g.coordinator WHERE g.status='Active' AND g.id NOT LIKE 'DEMO-%' AND u.roles NOT LIKE '%Team Supervisor%' AND u.roles NOT LIKE '%Project Operations%' AND EXISTS (SELECT 1 FROM students s WHERE s.group_id=g.id AND s.lifecycle='Active' AND NOT EXISTS (SELECT 1 FROM service_links l WHERE l.student_id=s.id)) ORDER BY g.id LIMIT 1");
  const s = await dbRow("SELECT id FROM students WHERE group_id=? AND lifecycle='Active' AND NOT EXISTS (SELECT 1 FROM service_links l WHERE l.student_id=students.id) ORDER BY id LIMIT 1", g.id);
  const at = new Date().toISOString();
  await check("account", { id: "ACC-RET2-1", label: "ret2-1@example.org", platform: "Kafeel", credits: 10 });
  await check("account", { id: "ACC-RET2-2", label: "ret2-2@example.org", platform: "Kafeel", credits: 10 });
  await dbExec(
    "INSERT INTO service_links(id,student_id,slot,url,normalized_url,platform,auto_status,auto_result,auto_checked_at,qc_status,qc_comment,qc_actor,qc_at,revision,account_id,submitted_at,updated_at) VALUES('SLK-RET2-1',?,1,'https://kafiil.com/services/ret2','kafiil.com/services/ret2','Kafiil','Valid','{}',?,'Locked',NULL,'staff-quality',?,1,'ACC-RET2-1',?,?)",
    s.id, at, at, at, at,
  );
  // The first account is the service's, with its coordinator and an order; a second account buys the same service again.
  await dbExec("UPDATE accounts SET student_id=?,service_link_id='SLK-RET2-1',coordinator_id=?,linked_at=? WHERE id='ACC-RET2-1'", s.id, g.coordinator, at);
  await dbExec("UPDATE accounts SET student_id=?,service_link_id='SLK-RET2-1',coordinator_id=?,linked_at=? WHERE id='ACC-RET2-2'", s.id, g.coordinator, at);
  await dbExec("INSERT INTO account_orders(id,account_id,student_id,coordinator,status,created_at,updated_at) VALUES('ORD-RET2-1','ACC-RET2-1',?,?,'Done',?,?)", s.id, g.coordinator, at, at);
  const seenBy = async (login) => {
    current = login;
    const ids = (await (await api.GET()).json()).accounts.map((a) => a.id);
    current = owner;
    return ids;
  };
  const coordinator = { id: "coordinator-login", email: g.email };
  try {
    assert.ok((await seenBy(coordinator)).includes("ACC-RET2-1"), "on the coordinator's list before");
    await check("account_status", { id: "ACC-RET2-1", status: "Retired", reason: "The account does not work" });
    const row = await dbRow("SELECT status,coordinator_id,coordinator_2_id,student_id,service_link_id FROM accounts WHERE id='ACC-RET2-1'");
    assert.deepEqual([row.status, row.coordinator_id, row.coordinator_2_id, row.student_id, row.service_link_id], ["Retired", null, null, null, null]);
    // The service goes to the account that also buys it; with none it would be free for another.
    assert.equal((await dbRow("SELECT account_id FROM service_links WHERE id='SLK-RET2-1'")).account_id, "ACC-RET2-2");
    assert.ok(await dbRow("SELECT id FROM notifications WHERE recipient=? AND source=?", g.coordinator, "account-retired:ACC-RET2-1:" + s.id), "the coordinator is told");
    // Its history stays.
    assert.equal((await dbRow("SELECT count(*) n FROM account_orders WHERE account_id='ACC-RET2-1'")).n, 1);
    const after = await seenBy(coordinator);
    assert.ok(!after.includes("ACC-RET2-1"), "gone from the coordinator's list");
    assert.ok(after.includes("ACC-RET2-2"), "the other account stays");
    // With no other account the service is simply free.
    await check("account_status", { id: "ACC-RET2-2", status: "Retired", reason: "The account does not work either" });
    assert.equal((await dbRow("SELECT account_id FROM service_links WHERE id='SLK-RET2-1'")).account_id, null);
  } finally {
    await dbExec("UPDATE service_links SET account_id=NULL WHERE id='SLK-RET2-1'");
    await dbExec("DELETE FROM account_orders WHERE account_id LIKE 'ACC-RET2-%'");
    await dbExec("UPDATE accounts SET student_id=NULL,service_link_id=NULL,coordinator_id=NULL,status='Retired' WHERE id LIKE 'ACC-RET2-%'");
    await dbExec("DELETE FROM service_links WHERE id='SLK-RET2-1'");
    current = owner;
  }
});

test("a sign-in counts against a person only for a wrong password, never for a busy service or a shared address (25 Nov 2026)", async () => {
  await dbExec("DELETE FROM rate_limits");
  const login = await route("auth/login");
  const send = async (email, password, address) => {
    const r = await login.POST(new Request("https://test.local/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json", "x-real-ip": address }, body: JSON.stringify({ email, password }) }));
    return { status: r.status, ...(await r.json()) };
  };
  const wrong = { data: { user: null }, error: { status: 400, code: "invalid_credentials", message: "Invalid login credentials" } };
  const ok = { data: { user: { id: "u1" } }, error: null };
  const busy = { data: { user: null }, error: { status: 429, code: "over_request_rate_limit", message: "Request rate limit reached" } };
  const down = { data: { user: null }, error: { status: 0, message: "fetch failed" } };
  globalThis.__testSignIn = async ({ password }) => (password === "right" ? ok : password === "busy" ? busy : password === "down" ? down : wrong);
  try {
    // Ten wrong passwords for one account from one address lock it there, and only there.
    for (let i = 0; i < 10; i++) assert.equal((await send("a@example.org", "nope", "10.0.0.1")).status, 401);
    const locked = await send("a@example.org", "right", "10.0.0.1");
    assert.equal(locked.status, 429);
    assert.match(locked.error, /Too many sign-in attempts/);
    assert.equal((await send("a@example.org", "right", "10.0.0.2")).ok, true, "from another address it signs in");
    // A busy or failing sign-in service is not a wrong password: sixteen of its refusals leave the account unlocked, and say so.
    for (const password of ["busy", "down"])
      for (let i = 0; i < 8; i++) {
        const r = await send("b@example.org", password, "10.0.0.3");
        assert.match(r.error, /busy/);
        assert.ok([429, 503].includes(r.status));
      }
    assert.equal((await send("b@example.org", "right", "10.0.0.3")).ok, true, "never locked by the service's refusals");
    // Successful sign-ins from one address, a hub or a carrier, were limited at 120 in 15 minutes: they are not.
    for (let i = 0; i < 130; i++) assert.equal((await send("hub" + i + "@example.org", "right", "10.0.0.4")).ok, true);
    // Wrong passwords from one address, for many accounts, do lock the address, loosely.
    for (let i = 0; i < 300; i++) await send("guess" + i + "@example.org", "nope", "10.0.0.5");
    assert.equal((await send("someone-new@example.org", "right", "10.0.0.5")).status, 429);
    assert.equal((await send("someone-new@example.org", "right", "10.0.0.6")).ok, true);
  } finally {
    delete globalThis.__testSignIn;
    await dbExec("DELETE FROM rate_limits");
  }
});

test("the quality team checks each held session's attendance register, which Coach and Project Operations read", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const acApi = await route("attendance-check");
  const get = async (session) =>
    (await acApi.GET(new Request("https://test.local/api/attendance-check" + (session ? "?session=" + session : "")))).json();
  const send = async (body) =>
    (await acApi.POST(new Request("https://test.local/api/attendance-check", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }))).json();
  const group = await dbRow(
    "SELECT g.id FROM groups g WHERE g.status='Active' AND g.id NOT LIKE 'DEMO-%' AND coalesce(g.delivery_model,'Regular')<>'Industry' AND (SELECT count(*) FROM students s WHERE s.group_id=g.id AND s.lifecycle='Active')>=3 AND g.id NOT IN (SELECT group_id FROM sessions WHERE week=6) ORDER BY g.id LIMIT 1",
  );
  assert.ok(group, "a group with students");
  await check("session", { id: "SES-AC-1", group_id: group.id, title: "Week 6 coaching", starts_at: new Date(Date.now() - 4 * 3600000).toISOString(), week: 6, duration_minutes: 180 });
  await check("session", { id: "SES-AC-2", group_id: group.id, title: "Week 7 coaching", starts_at: new Date(Date.now() + 72 * 3600000).toISOString(), week: 7, duration_minutes: 180 });
  const learners = await dbRows("SELECT id,name FROM students WHERE group_id=? AND lifecycle='Active' ORDER BY id LIMIT 2", group.id);
  for (const [i, l] of learners.entries())
    await dbExec(
      "INSERT INTO attendance(id,session_id,student_id,status,recorder,source,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(session_id,student_id) DO UPDATE SET status=excluded.status",
      `ATT-AC-${i}`, "SES-AC-1", l.id, i ? "Absent" : "Present", "staff-coach", "manual", new Date().toISOString(),
    );

  // A Quality Member sees held sessions only, with the counts and who recorded them.
  current = { id: "staff-quality", email: "staff-quality@example.invalid" };
  const checksBefore = (await dbRow("SELECT count(*) n FROM attendance_checks")).n;
  const member = await get();
  assert.equal(member.error, undefined, member.error);
  assert.ok(member.checks && !member.lead);
  const row = member.sessions.find((s) => s.id === "SES-AC-1");
  assert.ok(row, "the held session is listed");
  assert.equal(row.present, 1);
  assert.equal(row.absent, 1);
  assert.equal(row.marked, 2);
  assert.ok(row.enrolled >= 3);
  assert.ok(row.recorded_by.length === 1 && row.recorded_by[0] !== "staff-coach", "the recorder is named");
  assert.equal(row.check_status, null);
  // "Needs a look" (25 December 2026) reads when the earliest mark was saved and when the session
  // ended; loading the list records no check for anything.
  assert.ok(Math.abs(Date.parse(row.first_marked_at) - Date.now()) < 3600000, "the earliest mark's time is given");
  assert.ok("ended_at" in row);
  assert.equal((await dbRow("SELECT count(*) n FROM attendance_checks")).n, checksBefore, "nothing is written by looking");
  assert.ok(!member.sessions.some((s) => s.id === "SES-AC-2"), "a session that has not started is not checked yet");
  assert.ok(member.sessions.every((s) => !String(s.group_id).startsWith("DEMO-")));

  // Its register names the students, marked and not yet marked.
  const reg = await get("SES-AC-1");
  assert.equal(reg.error, undefined, reg.error);
  for (const l of learners) assert.ok(reg.register.some((r) => r.student_id === l.id && r.student_name === l.name), "the register shows the student's name");
  assert.equal(reg.register.find((r) => r.student_id === learners[0].id).status, "Present");
  assert.ok(reg.register.some((r) => r.status === null), "students nobody marked are listed");
  assert.match((await get("SES-AC-2")).error, /not one to check/);

  // A problem needs a note; Valid does not. Checks can change later.
  assert.match((await send({ action: "check", session_id: "SES-AC-1", status: "Has problems", note: "" })).error, /what the problem is/);
  assert.match((await send({ action: "check", session_id: "SES-AC-1", status: "Maybe" })).error, /Valid or Has problems/);
  assert.match((await send({ action: "check", session_id: "SES-AC-2", status: "Valid" })).error, /not one to check/);
  assert.equal((await send({ action: "check", session_id: "SES-AC-1", status: "Valid" })).ok, true);
  let saved = await dbRow("SELECT * FROM attendance_checks WHERE session_id='SES-AC-1'");
  assert.equal(saved.status, "Valid");
  assert.equal(saved.checked_by, "staff-quality");
  assert.match((await send({ action: "clear", session_id: "SES-AC-1" })).error, /Quality Lead/);

  current = { id: "staff-quality-lead", email: "staff-quality-lead@example.invalid" };
  const before = (await dbRow("SELECT count(*) n FROM notifications WHERE source LIKE 'attendance-check:SES-AC-1:%'")).n;
  assert.equal(before, 0);
  assert.equal((await send({ action: "check", session_id: "SES-AC-1", status: "Has problems", note: "Two students say they attended but were marked absent." })).ok, true);
  saved = await dbRow("SELECT * FROM attendance_checks WHERE session_id='SES-AC-1'");
  assert.equal(saved.status, "Has problems");
  assert.equal(saved.checked_by, "staff-quality-lead");
  assert.equal((await dbRow("SELECT status FROM attendance WHERE session_id='SES-AC-1' AND student_id=?", learners[1].id)).status, "Absent", "the marks are not changed");
  const told = await dbRows("SELECT recipient,entity_id FROM notifications WHERE source LIKE 'attendance-check:SES-AC-1:%'");
  assert.ok(told.some((n) => n.recipient === "staff-coach-ops" && n.entity_id === "SES-AC-1"), "Coach Operations is told");
  assert.ok(told.every((n) => !String(n.recipient).startsWith("DEMO-")), "demo people are not told about real sessions");
  assert.ok((await dbRow("SELECT count(*) n FROM audit_events WHERE entity_id=? AND action='Attendance register checked'", "SES-AC-1")).n >= 2, "every check is audited");

  // Coach Operations reads the check and the register, and cannot change them.
  current = { id: "staff-coach-ops", email: "staff-coach-ops@example.invalid" };
  const ops = await get();
  assert.equal(ops.error, undefined, ops.error);
  assert.equal(ops.checks, false);
  const seen = ops.sessions.find((s) => s.id === "SES-AC-1");
  assert.equal(seen.check_status, "Has problems");
  assert.match(seen.check_note, /marked absent/);
  assert.equal(seen.checked_by_name, (await dbRow("SELECT name FROM users WHERE id='staff-quality-lead'")).name);
  assert.ok((await get("SES-AC-1")).register.length >= 3);
  assert.match((await send({ action: "check", session_id: "SES-AC-1", status: "Valid" })).error, /role/);

  // The people who run groups are refused.
  current = { id: "coordinator", email: "staff-sara@example.invalid" };
  assert.match((await get()).error, /role/);
  assert.match((await send({ action: "check", session_id: "SES-AC-1", status: "Valid" })).error, /role/);

  // The lead may remove a check.
  current = { id: "staff-quality-lead", email: "staff-quality-lead@example.invalid" };
  assert.equal((await send({ action: "clear", session_id: "SES-AC-1" })).ok, true);
  assert.ok(!(await dbRow("SELECT * FROM attendance_checks WHERE session_id='SES-AC-1'")), "the check is gone");
  assert.ok((await dbRow("SELECT count(*) n FROM audit_events WHERE entity_id=? AND action='Attendance check removed'", "SES-AC-1")).n === 1);
  current = { id: "owner", email: "owner@example.com" };
});

test("a rejected link fixed on the same page goes back to the reviewer, and a link pasted twice is refused in words", async () => {
  await dbExec("DELETE FROM rate_limits");
  const servicesApi = await route("student-services");
  const send = async (body) =>
    (await servicesApi.POST(new Request("https://test.local/api/student-services", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    }))).json();
  const kafiil = (id) => `https://kafiil.com/service/${id}-service`;
  const pupil = await dbRow("SELECT id,email FROM students WHERE id NOT IN (SELECT student_id FROM service_links) AND lifecycle='Active' AND email IS NOT NULL AND email<>'' ORDER BY id LIMIT 1");
  current = { id: pupil.id, email: pupil.email };
  const links = [kafiil(8801), kafiil(8802), kafiil(8803)];
  assert.equal((await send({ action: "submit_services", services: links })).error, undefined);
  await dbExec("UPDATE service_links SET qc_status='Needs Correction',qc_comment='The price is over $7' WHERE student_id=? AND slot IN (1,2)", pupil.id);
  // Sent back unchanged without saying it was fixed: nothing moves.
  await send({ action: "submit_services", services: links });
  assert.equal((await dbRow("SELECT qc_status FROM service_links WHERE student_id=? AND slot=1", pupil.id)).qc_status, "Needs Correction");
  // The same link pasted into another place, or twice: a sentence, not a database error.
  let r = await send({ action: "submit_services", services: [links[1], links[0], links[2]] });
  assert.match(r.error, /already your service/);
  r = await send({ action: "submit_services", services: [links[0], links[0], links[2]] });
  assert.match(r.error, /must be different|is the same as link 1/);
  // "I fixed it": the same address goes back to the reviewer as a new revision.
  r = await send({ action: "submit_services", services: links, fixed_slots: [1] });
  assert.equal(r.error, undefined, r.error);
  const rows = await dbRows("SELECT slot,qc_status,revision,qc_comment FROM service_links WHERE student_id=? ORDER BY slot", pupil.id);
  assert.deepEqual(rows.map((x) => [x.qc_status, Number(x.revision)]), [["Pending", 2], ["Needs Correction", 1], ["Pending", 1]]);
  assert.equal(rows[0].qc_comment, null);
  // A locked or waiting link is never sent back by the flag.
  r = await send({ action: "submit_services", services: links, fixed_slots: [3] });
  assert.equal((await dbRow("SELECT revision FROM service_links WHERE student_id=? AND slot=3", pupil.id)).revision, 1);
  current = { id: "owner", email: "owner@example.com" };
});

test("the quality team reports a group's problem to Coach or Project Operations, who are notified and mark it handled", async () => {
  await dbExec("DELETE FROM rate_limits");
  const reports = await route("quality-reports");
  const get = async () => (await reports.GET()).json();
  const send = async (body) =>
    (await reports.POST(new Request("https://test.local/api/quality-reports", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }))).json();
  await dbExec(
    "INSERT INTO users(id,email,name,roles,scopes,active) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET active=1",
    "po-reports", "po-reports@example.invalid", "Project Ops Reader", JSON.stringify(["Project Operations"]), "[]", 1,
  );
  const group = await dbRow("SELECT id FROM groups WHERE status='Active' AND id NOT LIKE 'DEMO-%' ORDER BY id LIMIT 1");

  current = { id: "staff-quality", email: "staff-quality@example.invalid" };
  const view = await get();
  assert.equal(view.error, undefined, view.error);
  assert.ok(view.reports_problems && view.groups.some((g) => g.id === group.id));
  assert.match((await send({ action: "report", group_id: group.id, audience: "Coach Operations", description: "" })).error, /Describe/);
  assert.match((await send({ action: "report", group_id: group.id, audience: "Everyone", description: "Coach late" })).error, /who the report goes to/);
  const sent = await send({ action: "report", group_id: group.id, audience: "Coach Operations", description: "The coach joined 40 minutes late." });
  assert.equal(sent.error, undefined, sent.error);
  assert.ok(sent.notified >= 1);
  assert.ok(await dbRow("SELECT id FROM notifications WHERE recipient='staff-coach-ops' AND source=?", `quality-report:${sent.id}:staff-coach-ops`));
  assert.ok(!(await dbRow("SELECT id FROM notifications WHERE recipient='po-reports' AND source LIKE ?", `quality-report:${sent.id}:%`)), "Project Operations was not chosen");
  const both = await send({ action: "report", group_id: group.id, audience: "Both", description: "Attendance was not taken." });
  assert.match((await send({ action: "handle", id: sent.id })).error, /sent to/, "the reporter does not mark it handled");

  // Project Operations reads only what was sent to them.
  current = { id: "po-reports", email: "po-reports@example.invalid" };
  let theirs = await get();
  assert.deepEqual(theirs.reports.map((r) => r.id), [both.id]);
  assert.equal(theirs.reports_problems, false);
  assert.match((await send({ action: "report", group_id: group.id, audience: "Both", description: "Not mine to send" })).error, /role/);

  // Coach Operations reads theirs and marks one handled; the reporter hears about it.
  current = { id: "coach-ops-login", email: "staff-coach-ops@example.invalid" };
  theirs = await get();
  assert.deepEqual(theirs.reports.map((r) => r.id).sort(), [sent.id, both.id].sort());
  assert.equal((await send({ action: "handle", id: sent.id, status: "Handled", note: "Spoke with the coach." })).ok, true);
  const done = await dbRow("SELECT * FROM quality_reports WHERE id=?", sent.id);
  assert.deepEqual([done.status, done.handled_by, done.handled_note], ["Handled", "staff-coach-ops", "Spoke with the coach."]);
  assert.ok(await dbRow("SELECT id FROM notifications WHERE recipient='staff-quality' AND source LIKE ?", `quality-report-handled:${sent.id}:%`));

  // Nobody else reads them.
  current = { id: "coordinator", email: "staff-sara@example.invalid" };
  assert.match((await get()).error, /role/);
  current = { id: "owner", email: "owner@example.com" };
  assert.ok((await get()).reports.length >= 2, "the administrators read them all");
});

test("a coordinator writes feedback once a session has ended; Coach Operations and Project Operations read it, the coach and others do not", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const group = await dbRow(
    `SELECT g.id,g.coordinator,g.coach,u.email,c.email coach_email FROM groups g JOIN users u ON u.id=g.coordinator JOIN users c ON c.id=g.coach
     WHERE g.status='Active' AND g.id NOT LIKE 'DEMO-%' AND coalesce(g.delivery_model,'Regular')<>'Industry' AND g.coach<>g.coordinator
       AND (SELECT count(DISTINCT week) FROM sessions x WHERE x.group_id=g.id AND x.status<>'Cancelled')<8
     ORDER BY g.id LIMIT 1`,
  );
  const used = new Set((await dbRows("SELECT week FROM sessions WHERE group_id=? AND status<>'Cancelled'", group.id)).map((r) => Number(r.week)));
  const week = [1, 2, 3, 4, 5, 6, 7, 8].find((w) => !used.has(w));
  await check("session", { id: "SES-NOTE-1", group_id: group.id, title: "Coaching", starts_at: new Date(Date.now() - 30 * 60000).toISOString(), week, duration_minutes: 180 });
  const operations = await route("operations");
  const notes = async () => (await (await operations.GET(new Request("https://test.local/api/operations?part=sessions"))).json()).sessionNotes.filter((n) => n.session_id === "SES-NOTE-1");
  const asCoordinator = { id: group.coordinator, email: group.email };

  // Not while it is running, and only from the group's coordinator.
  current = asCoordinator;
  assert.match((await post("session_note", { id: "SES-NOTE-1", comments: "Too early" })).error, /once the session has ended/);
  await check("session_done", { id: "SES-NOTE-1" });
  current = { id: "coordinator-other", email: "staff-quality@example.invalid" };
  assert.match((await post("session_note", { id: "SES-NOTE-1", comments: "Not my group" })).error, /Only the group's coordinator/);

  // Written, then edited: still one comment, and the session stays done.
  current = asCoordinator;
  assert.match((await post("session_note", { id: "SES-NOTE-1", comments: "   " })).error, /Write your feedback first/);
  await check("session_note", { id: "SES-NOTE-1", comments: "The coach started late" });
  await check("session_note", { id: "SES-NOTE-1", comments: "The coach started ten minutes late" });
  assert.match((await post("session_done", { id: "SES-NOTE-1", undo: true })).error, /stays done/);
  const mine = await notes();
  assert.equal(mine.length, 1);
  assert.equal(mine[0].comments, "The coach started ten minutes late");
  assert.equal(mine[0].coach_id, group.coach);
  assert.equal(Number((await dbRow("SELECT count(*) n FROM audit_events WHERE value LIKE '%ten minutes late%'")).n), 0, "the words stay out of the audit list");

  // Coach Operations, Project Operations and administrators read it; the session's coach and a quality member do not.
  current = { id: group.coach, email: group.coach_email };
  assert.equal((await notes()).length, 0);
  current = { id: "coach-ops-login", email: "staff-coach-ops@example.invalid" };
  assert.equal((await notes()).length, 1);
  current = { id: "owner", email: "owner@example.com" };
  assert.equal((await notes()).length, 1);
  current = { id: "coordinator-other", email: "staff-quality@example.invalid" };
  assert.equal((await notes()).length, 0);

  // A coach who also holds a reading role still sees nothing, unless they are the group's coordinator.
  const heldBy = async (id) => { const { roles } = await dbRow("SELECT roles FROM users WHERE id=?", id); return typeof roles === "string" ? roles : JSON.stringify(roles); };
  const coachRoles = await heldBy(group.coach);
  await dbExec("UPDATE users SET roles=? WHERE id=?", JSON.stringify(["Coach", "Project Operations"]), group.coach);
  current = { id: group.coach, email: group.coach_email };
  assert.equal((await notes()).length, 0);
  await dbExec("UPDATE users SET roles=? WHERE id=?", coachRoles, group.coach);
  const coordinatorRoles = await heldBy(group.coordinator);
  await dbExec("UPDATE users SET roles=? WHERE id=?", JSON.stringify(["Coach", "Operations Coordinator"]), group.coordinator);
  current = asCoordinator;
  assert.equal((await notes()).length, 1);
  await dbExec("UPDATE users SET roles=? WHERE id=?", coordinatorRoles, group.coordinator);

  // Clearing it removes it.
  current = asCoordinator;
  await check("session_note", { id: "SES-NOTE-1", comments: "" });
  assert.equal((await notes()).length, 0);
  current = { id: "owner", email: "owner@example.com" };
});

test("a coordinator marks a session done so feedback opens early, and Coach Operations records a coordinator as the coach who held one", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const group = await dbRow(
    `SELECT g.id,g.coordinator,u.email FROM groups g JOIN users u ON u.id=g.coordinator
     WHERE g.status='Active' AND g.id NOT LIKE 'DEMO-%' AND coalesce(g.delivery_model,'Regular')<>'Industry'
       AND (SELECT count(DISTINCT week) FROM sessions x WHERE x.group_id=g.id AND x.status<>'Cancelled')<8
       AND EXISTS (SELECT 1 FROM students s WHERE s.group_id=g.id AND s.lifecycle='Active' AND s.email IS NOT NULL AND s.email<>'')
     ORDER BY g.id LIMIT 1`,
  );
  const used = new Set((await dbRows("SELECT week FROM sessions WHERE group_id=? AND status<>'Cancelled'", group.id)).map((r) => Number(r.week)));
  const week = [1, 2, 3, 4, 5, 6, 7, 8].find((w) => !used.has(w));
  await check("session", { id: "SES-DONE-1", group_id: group.id, title: "Coaching", starts_at: new Date(Date.now() - 30 * 60000).toISOString(), week, duration_minutes: 180 });
  const pupil = await dbRow("SELECT id,email FROM students WHERE group_id=? AND lifecycle='Active' AND email IS NOT NULL AND email<>'' ORDER BY id LIMIT 1", group.id);
  const services = await route("student-services");
  const studentGet = async () => (await services.GET(new Request("https://test.local/api/student-services"))).json();
  const feedback = (body) =>
    services.POST(new Request("https://test.local/api/student-services", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "session_feedback", ...body }) })).then((r) => r.json());
  const answers = { session_id: "SES-DONE-1", satisfaction: 5, clarity: 5, usefulness: 4, searched_gig: true };

  // Still running: no feedback yet.
  current = { id: pupil.id, email: pupil.email };
  assert.ok(!(await studentGet()).feedback_sessions?.some((s) => s.id === "SES-DONE-1"));
  assert.match((await feedback(answers)).error, /once the session has ended/);

  // Only the group's coordinator (or the leaders) end it.
  current = { id: "coordinator-other", email: "staff-quality@example.invalid" };
  assert.ok((await post("session_done", { id: "SES-DONE-1" })).error);
  current = { id: group.coordinator, email: group.email };
  await check("session_done", { id: "SES-DONE-1" });
  assert.ok((await dbRow("SELECT ended_at FROM sessions WHERE id='SES-DONE-1'")).ended_at);
  assert.match((await post("session_done", { id: "SES-DONE-1" })).error, /already ended/);

  // The feedback opens at once.
  current = { id: pupil.id, email: pupil.email };
  const open = (await studentGet()).feedback_sessions?.find((s) => s.id === "SES-DONE-1");
  assert.ok(open && open.open, "the form is open");
  assert.equal((await feedback(answers)).error, undefined);
  current = { id: group.coordinator, email: group.email };
  assert.match((await post("session_done", { id: "SES-DONE-1", undo: true })).error, /already given feedback/);

  // Coach Operations records the coordinator as the coach who held it.
  current = { id: "coach-ops-login", email: "staff-coach-ops@example.invalid" };
  const before = await dbRow("SELECT status,coach_confirmed_at FROM sessions WHERE id='SES-DONE-1'");
  await check("session_coach", { id: "SES-DONE-1", coach_id: group.coordinator, reason: "The coordinator ran the session." });
  const after = await dbRow("SELECT coach_id,status,coach_confirmed_at FROM sessions WHERE id='SES-DONE-1'");
  assert.equal(after.coach_id, group.coordinator);
  assert.deepEqual([after.status, after.coach_confirmed_at], [before.status, before.coach_confirmed_at], "a held session keeps its confirmations");
  // Since 29 Oct 2026 any active member of staff can stand in; a placeholder or an inactive person cannot.
  assert.match((await post("session_coach", { id: "SES-DONE-1", coach_id: "system-unassigned-coach", reason: "Not a real person" })).error, /active member of staff/);
  current = { id: "owner", email: "owner@example.com" };
});

test("an account's coordinator sees the service it is for, with the student and their coordinator", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const pupil = await dbRow(
    "SELECT s.id,s.name,s.group_id,g.coordinator,c.name coordinator_name FROM students s JOIN groups g ON g.id=s.group_id JOIN users c ON c.id=g.coordinator WHERE s.lifecycle='Active' AND g.status='Active' AND g.id NOT LIKE 'DEMO-%' AND NOT EXISTS (SELECT 1 FROM service_links l WHERE l.student_id=s.id) ORDER BY s.id LIMIT 1",
  );
  // The account's coordinator is someone else: the student is outside their groups.
  const other = await dbRow("SELECT id,email FROM users WHERE roles='[\"Operations Coordinator\"]' AND active=1 AND id<>? AND id NOT LIKE 'DEMO-%' ORDER BY id LIMIT 1", pupil.coordinator);
  const created = new Date().toISOString();
  const url = "https://kafiil.com/service/770001-" + encodeURIComponent("تصميم-شعار");
  await dbExec(
    "INSERT INTO service_links(id,student_id,slot,url,normalized_url,platform,auto_status,auto_result,auto_checked_at,qc_status,qc_comment,qc_actor,qc_at,revision,account_id,submitted_at,updated_at) VALUES(?,?,1,?,?,'Kafiil','Needs Review','{}',?,'Locked',NULL,NULL,?,1,NULL,?,?)",
    "SLK-ACCT-VIEW", pupil.id, url, url, created, created, created, created,
  );
  const account = await dbRow("SELECT id FROM accounts WHERE id NOT LIKE 'DEMO-%' AND student_id IS NULL AND NOT EXISTS (SELECT 1 FROM service_links l WHERE l.account_id=accounts.id) ORDER BY id LIMIT 1");
  const before = await dbRow("SELECT coordinator_id,student_id,service_link_id FROM accounts WHERE id=?", account.id);
  await dbExec("UPDATE accounts SET coordinator_id=?,student_id=?,service_link_id=? WHERE id=?", other.id, pupil.id, "SLK-ACCT-VIEW", account.id);
  // The account is written to coordinator A, but its student is in coordinator
  // B's group: B manages the student, so B sees and works the account and A
  // does not (13 November 2026).
  const mine = await dbRow("SELECT u.id,u.email FROM users u WHERE u.id=?", pupil.coordinator);
  current = { id: mine.id, email: mine.email };
  const view = await (await api.GET()).json();
  assert.equal(view.error, undefined, view.error);
  const row = view.accounts.find((a) => a.id === account.id);
  assert.ok(row, "the student's own coordinator sees the account");
  assert.equal(row.service_link_id, "SLK-ACCT-VIEW");
  assert.equal(row.service_url, url);
  assert.equal(row.service_platform, "Kafiil");
  assert.equal(row.student_name, pupil.name);
  assert.equal(row.student_coordinator_name, pupil.coordinator_name);
  await check("account_service_status", { account_id: account.id, student_id: pupil.id, status: "In Progress" });
  assert.equal((await dbRow("SELECT status FROM account_orders WHERE account_id=? AND student_id=?", account.id, pupil.id)).status, "In Progress");
  // Coordinator A, written on the account, sees neither the account nor the student, and cannot act on them.
  if (!(await dbRow("SELECT 1 x FROM groups WHERE id=? AND (coordinator=? OR supervisor=? OR coach=?)", pupil.group_id, other.id, other.id, other.id))) {
    current = { id: other.id, email: other.email };
    const theirs = await (await api.GET()).json();
    assert.equal(theirs.error, undefined, theirs.error);
    assert.ok(!theirs.accounts.some((a) => a.id === account.id), "not the account");
    assert.ok(!theirs.students.some((s) => s.id === pupil.id), "nor the student");
    assert.ok(!(theirs.accountOrders || []).some((o) => o.student_id === pupil.id), "nor the orders");
    assert.ok((await post("account_service_status", { account_id: account.id, student_id: pupil.id, status: "Done" })).error, "cannot set the status");
  }
  current = { id: "owner", email: "owner@example.com" };
  await dbExec("DELETE FROM account_orders WHERE account_id=?", account.id);
  await dbExec("UPDATE accounts SET coordinator_id=?,student_id=?,service_link_id=? WHERE id=?", before.coordinator_id, before.student_id, before.service_link_id, account.id);
  await dbExec("DELETE FROM service_links WHERE id='SLK-ACCT-VIEW'");
});

test("a demo student never takes a real client account", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const demo = await dbRow("SELECT s.id,s.group_id,g.supervisor FROM students s JOIN groups g ON g.id=s.group_id WHERE g.id LIKE 'DEMO-%' AND s.lifecycle='Active' ORDER BY s.id LIMIT 1");
  if (!demo) return;
  const team = (await dbRow("SELECT team FROM users WHERE id=?", demo.supervisor)).team;
  await dbExec("UPDATE users SET team='Service Team' WHERE id=?", demo.supervisor);
  const at = new Date().toISOString();
  await dbExec(
    "INSERT INTO service_links(id,student_id,slot,url,normalized_url,platform,auto_status,auto_result,auto_checked_at,qc_status,qc_comment,qc_actor,qc_at,revision,account_id,submitted_at,updated_at) VALUES(?,?,?,?,?,'Kafiil','Needs Review','{}',?,'Locked',NULL,'staff-quality',?,1,NULL,?,?)",
    "SLK-DEMO-KEY", demo.id, 9, "https://kafiil.com/kafiil/service/demo-key", "kafiil.com/kafiil/service/demo-key", at, at, at, at,
  );
  await check("account", { id: "ACC-REAL-RICH", label: "real-rich@example.org", platform: "Kafeel", credits: 999999 });
  await check("account_link_sweep", {});
  const theirs = await dbRows("SELECT id FROM accounts WHERE student_id=?", demo.id);
  assert.ok(theirs.every((a) => a.id.startsWith("DEMO-")), "only demo accounts, if any");
  assert.equal((await dbRow("SELECT student_id FROM accounts WHERE id='ACC-REAL-RICH'")).student_id === demo.id, false);
  await dbExec("UPDATE accounts SET student_id=NULL,service_link_id=NULL WHERE student_id=?", demo.id);
  await dbExec("UPDATE accounts SET student_id=NULL,service_link_id=NULL,status='Retired' WHERE id='ACC-REAL-RICH'");
  await dbExec("DELETE FROM service_links WHERE id='SLK-DEMO-KEY'");
  await dbExec("UPDATE users SET team=? WHERE id=?", team, demo.supervisor);
});

test("an approved Khamsat service earns no client account", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const pupil = await dbRow(
    `SELECT s.id,g.supervisor FROM students s JOIN groups g ON g.id=s.group_id
     WHERE s.lifecycle='Active' AND g.id NOT LIKE 'DEMO-%' AND g.coordinator IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM service_links l WHERE l.student_id=s.id) AND NOT EXISTS (SELECT 1 FROM accounts a WHERE a.student_id=s.id)
     ORDER BY s.id LIMIT 1`,
  );
  const team = (await dbRow("SELECT team FROM users WHERE id=?", pupil.supervisor)).team;
  await dbExec("UPDATE users SET team='Service Team' WHERE id=?", pupil.supervisor);
  const at = new Date().toISOString();
  await dbExec(
    "INSERT INTO service_links(id,student_id,slot,url,normalized_url,platform,auto_status,auto_result,auto_checked_at,qc_status,qc_comment,qc_actor,qc_at,revision,account_id,submitted_at,updated_at) VALUES(?,?,?,?,?,'Khamsat','Needs Review','{}',?,'Locked',NULL,'staff-quality',?,1,NULL,?,?)",
    "SLK-KHAMSAT-KEY", pupil.id, 1, "https://khamsat.com/design/logo/9901-logo", "khamsat.com/design/logo/9901-logo", at, at, at, at,
  );
  await check("account", { id: "ACC-KHAMSAT-1", label: "khamsat-one@example.org", platform: "Khamsat", credits: 50 });
  await check("account_link_sweep", {});
  assert.ok(!(await dbRow("SELECT id FROM accounts WHERE student_id=?", pupil.id)), "Khamsat is not covered");
  await dbExec("UPDATE accounts SET status='Retired' WHERE id='ACC-KHAMSAT-1'");
  await dbExec("DELETE FROM service_links WHERE id='SLK-KHAMSAT-KEY'");
  await dbExec("UPDATE users SET team=? WHERE id=?", team, pupil.supervisor);
});

test("coordinators follow each order on a student's client account, and the leaders count them", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const pupil = await dbRow(
    `SELECT s.id,s.group_id,g.coordinator,g.supervisor,c.email FROM students s JOIN groups g ON g.id=s.group_id JOIN users c ON c.id=g.coordinator JOIN users v ON v.id=g.supervisor
     WHERE s.lifecycle='Active' AND g.status='Active' AND v.team='Service Team' AND g.id NOT LIKE 'DEMO-%' ORDER BY s.id LIMIT 1`,
  );
  assert.ok(pupil, "a Service Team student");
  await check("account", { id: "ACC-ORDER-1", label: "orders@example.org", platform: "Kafeel", credits: 50 });
  await dbExec("UPDATE accounts SET student_id=?,coordinator_id=? WHERE id='ACC-ORDER-1'", pupil.id, pupil.coordinator);

  // Someone else's coordinator cannot record on it.
  const other = await dbRow("SELECT id,email FROM users WHERE roles='[\"Operations Coordinator\"]' AND active=1 AND id<>? AND id NOT LIKE 'DEMO-%' ORDER BY id LIMIT 1", pupil.coordinator);
  current = { id: other.id, email: other.email };
  assert.match((await post("account_order", { account_id: "ACC-ORDER-1", order_ref: "K-1" })).error, /another coordinator's/);

  current = { id: pupil.coordinator, email: pupil.email };
  await check("account_order", { id: "ORD-1", account_id: "ACC-ORDER-1", order_ref: "K-1001", amount: 5, note: "Logo" });
  let order = await dbRow("SELECT * FROM account_orders WHERE id='ORD-1'");
  assert.equal(order.status, "In Progress");
  assert.equal(order.student_id, pupil.id);
  assert.match((await post("account_order_status", { id: "ORD-1", status: "Proof Uploaded" })).error, /cannot become/, "proof comes after Done");
  await check("account_order_status", { id: "ORD-1", status: "Done" });
  await dbExec(
    "INSERT INTO attachments VALUES(?,?,?,?,?,?,?,?,?)",
    "FILE-ORD-1", pupil.id, "evidence/ord-1", "proof.png", "image/png", 10, "hash-ord-1", pupil.coordinator, new Date().toISOString(),
  );
  await check("account_order_status", { id: "ORD-1", status: "Proof Uploaded", proof_id: "FILE-ORD-1" });
  order = await dbRow("SELECT * FROM account_orders WHERE id='ORD-1'");
  assert.equal(order.status, "Proof Uploaded");
  assert.equal(order.proof_id, "FILE-ORD-1");
  assert.ok(order.done_at && order.proof_at);
  assert.match((await post("account_order_status", { id: "ORD-1", status: "Cancelled", note: "No" })).error, /cannot become/, "a finished order stays finished");

  await check("account_order", { id: "ORD-2", account_id: "ACC-ORDER-1" });
  assert.match((await post("account_order_status", { id: "ORD-2", status: "Cancelled" })).error, /Say why/);
  await check("account_order_status", { id: "ORD-2", status: "Cancelled", note: "Client withdrew" });
  const mine = await (await api.GET()).json();
  assert.deepEqual(mine.accountOrders.filter((o) => o.account_id === "ACC-ORDER-1").map((o) => o.status).sort(), ["Cancelled", "Proof Uploaded"]);

  // Project Operations and the group's supervisor read them for their overview.
  current = { id: "owner", email: "owner@example.com" };
  assert.ok((await (await api.GET()).json()).accountOrders.some((o) => o.id === "ORD-1"));
  const sup = await dbRow("SELECT id,email FROM users WHERE id=?", pupil.supervisor);
  current = { id: sup.id, email: sup.email };
  const theirs = (await (await api.GET()).json()).accountOrders;
  assert.ok(theirs.some((o) => o.id === "ORD-1") && theirs.every((o) => o.group_id), "the supervisor sees their groups' orders");

  // Client accounts are for the service groups' students only.
  current = { id: "owner", email: "owner@example.com" };
  const scopes = (await dbRow("SELECT scopes FROM users WHERE email='owner@example.com'")).scopes;
  await dbExec("UPDATE users SET scopes=? WHERE email='owner@example.com'", JSON.stringify([...new Set([...JSON.parse(scopes || "[]"), "account-unlock"])]));
  const outsider = await dbRow(
    "SELECT s.id FROM students s JOIN groups g ON g.id=s.group_id JOIN users v ON v.id=g.supervisor WHERE s.lifecycle='Active' AND COALESCE(v.team,'')<>'Service Team' AND g.id NOT LIKE 'DEMO-%' ORDER BY s.id LIMIT 1",
  );
  if (outsider) {
    await check("account", { id: "ACC-ORDER-2", label: "orders-2@example.org", platform: "Kafeel", credits: 10 });
    assert.match((await post("account_assign", { id: "ACC-ORDER-2", key_student: outsider.id })).error, /service groups only/);
  }
  await dbExec("UPDATE users SET scopes=? WHERE email='owner@example.com'", scopes);
  await dbExec("DELETE FROM account_orders WHERE account_id='ACC-ORDER-1'");
  await dbExec("UPDATE accounts SET student_id=NULL WHERE id='ACC-ORDER-1'");
});

test("a student's national ID reaches every member of staff who sees the student", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const row = await dbRow(
    `SELECT s.id,s.national_id,g.supervisor,v.email supervisor_email,g.coordinator,c.email coordinator_email FROM students s JOIN groups g ON g.id=s.group_id
     JOIN users v ON v.id=g.supervisor JOIN users c ON c.id=g.coordinator
     WHERE s.lifecycle='Active' AND g.status='Active' AND s.id NOT LIKE 'DEMO-%' AND v.roles NOT LIKE '%Project Operations%' AND v.roles NOT LIKE '%Admin%' ORDER BY s.id LIMIT 1`,
  );
  const before = row.national_id;
  await dbExec("UPDATE students SET national_id='29901019999999' WHERE id=?", row.id);
  const seen = async (who) => {
    current = who;
    const data = await (await api.GET()).json();
    return data.students.find((x) => x.id === row.id);
  };
  try {
    assert.equal((await seen({ id: "owner", email: "owner@example.com" }))?.national_id, "29901019999999", "an administrator");
    const sup = await seen({ id: row.supervisor, email: row.supervisor_email });
    assert.equal(sup?.national_id, "29901019999999", "the group's supervisor");
    const coord = await seen({ id: row.coordinator, email: row.coordinator_email });
    assert.ok(coord, "the coordinator sees the student");
    assert.equal(coord.national_id, "29901019999999", "and their national ID (2 November 2026)");
    assert.equal(coord.has_national_id, true);
  } finally {
    current = { id: "owner", email: "owner@example.com" };
    await dbExec("UPDATE students SET national_id=? WHERE id=?", before ?? null, row.id);
  }
});

test("the portal's Coaches sheet decides which coach gets a group's QC-checked gigs", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const api = await route("portal-coaches");
  const send = async (body) => (await api.POST(new Request("https://test.local/api/portal-coaches", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }))).json();
  const { portalCoachSql } = await import("../lib/portal-coaches.ts");
  const coachOf = async (id) => (await dbRow(`SELECT ${portalCoachSql("g")} coach FROM groups g WHERE g.id=?`, id)).coach;
  const [one, two] = await dbRows("SELECT g.id,g.coach FROM groups g WHERE g.status='Active' AND g.id NOT LIKE 'DEMO-%' AND COALESCE(g.delivery_model,'Regular')<>'Industry' ORDER BY g.id LIMIT 2");
  const other = await dbRow("SELECT id,email FROM users WHERE active=1 AND roles LIKE '%\"Coach\"%' AND id<>? ORDER BY id LIMIT 1", one.coach);
  assert.ok(other, "a second coach");
  assert.equal(await coachOf(one.id), one.coach, "before any sheet, the group's own coach");
  const sheet = [
    { "Group Code": one.id.toLowerCase(), Coach: "Portal Coach", "Coach Email": other.email.toUpperCase() },
    { "Group Code": two.id, Coach: "Nobody Here", "Coach Email": "nobody-here@example.invalid" },
    { "Group Code": "NOT-OURS-1", Coach: "X", "Coach Email": "x@example.invalid" },
  ];
  const preview = await send({ rows: sheet });
  assert.equal(preview.applied, false);
  assert.equal(preview.summary.groups, 2);
  assert.deepEqual(preview.summary.unknown_groups, ["NOT-OURS-1"]);
  assert.equal(preview.summary.without_account.length, 1);
  assert.equal(await coachOf(one.id), one.coach, "a preview changes nothing");
  const applied = await send({ rows: sheet, apply: true });
  assert.equal(applied.applied, true, JSON.stringify(applied));
  assert.equal(await coachOf(one.id), other.id, "the portal's coach takes the group's gigs");
  assert.equal(await coachOf(two.id), two.coach, "a portal coach without an account leaves the group with its coach");
  // A new upload replaces the whole list.
  await send({ rows: [sheet[1]], apply: true });
  assert.equal(await coachOf(one.id), one.coach);
  current = { id: other.id, email: other.email };
  assert.match((await send({ rows: sheet })).error, /role/i, "a coach does not upload it");
  current = { id: "owner", email: "owner@example.com" };
  await dbExec("DELETE FROM portal_coaches");
});

test("the quality team is not shown when the portal sheets were uploaded", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const portal = await route("portal");
  const view = async () => (await portal.GET(new Request("https://test.local/api/portal"))).json();
  const at = new Date().toISOString();
  await dbExec(
    "INSERT INTO portal_uploads(id,sheet,batch_id,status,file_name,rows_total,rows_linked,mapping,uploaded_by,created_at,committed_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
    "PUP-DATES-1", "gigs", "BATCH-DATES-1", "Active", "gigs-dates.xlsx", 0, 0, "{}", "owner", at, at,
  );
  try {
    const mine = await view();
    assert.ok(mine.active?.gigs?.committed_at, JSON.stringify(mine).slice(0, 300));
    assert.ok(mine.history.length);
    const qc = await dbRow("SELECT id,email FROM users WHERE active=1 AND roles LIKE '%Quality Member%' AND roles NOT LIKE '%Admin%' AND roles NOT LIKE '%Project Operations%' AND id NOT LIKE 'DEMO-%' AND email NOT LIKE 'demo.%' ORDER BY id LIMIT 1");
    assert.ok(qc, "a quality member");
    current = { id: qc.id, email: qc.email };
    const theirs = await view();
    assert.ok(theirs.active?.gigs, JSON.stringify(theirs).slice(0, 300));
    assert.equal(theirs.active.gigs.committed_at, undefined);
    assert.equal(theirs.active.gigs.uploaded_by, undefined);
    assert.equal(theirs.active.gigs.file_name, undefined);
    assert.deepEqual(theirs.history, []);
  } finally {
    current = { id: "owner", email: "owner@example.com" };
    await dbExec("DELETE FROM portal_uploads WHERE id='PUP-DATES-1'");
  }
});

test("Project Operations and administrators put a student's sign-in back to their national ID", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const pupil = await dbRow(
    `SELECT s.id,s.national_id,g.coordinator,c.email coordinator_email FROM students s JOIN groups g ON g.id=s.group_id JOIN users c ON c.id=g.coordinator
     WHERE s.lifecycle='Active' AND s.email IS NOT NULL AND trim(s.email)<>'' AND s.id NOT LIKE 'DEMO-%' ORDER BY s.id LIMIT 1`,
  );
  const before = pupil.national_id;
  try {
    current = { id: pupil.coordinator, email: pupil.coordinator_email };
    assert.match((await post("student_signin_reset", { student_id: pupil.id })).error, /role/, "not a coordinator");
    current = { id: "owner", email: "owner@example.com" };
    await dbExec("UPDATE students SET national_id=NULL WHERE id=?", pupil.id);
    assert.match((await post("student_signin_reset", { student_id: pupil.id })).error, /national ID/);
    await dbExec("UPDATE students SET national_id='29901017777777' WHERE id=?", pupil.id);
    const done = await post("student_signin_reset", { student_id: pupil.id, request_id: "signin-reset-1" });
    assert.ok(done.ok, JSON.stringify(done));
    const audit = await dbRow("SELECT value FROM audit_events WHERE action='student_signin_reset' AND value LIKE ? ORDER BY created_at DESC LIMIT 1", '%' + pupil.id + '%');
    assert.ok(audit, "the reset is audited");
    assert.ok(!String(audit.value).includes("29901017777777"), "without the national ID");
  } finally {
    current = { id: "owner", email: "owner@example.com" };
    await dbExec("UPDATE students SET national_id=? WHERE id=?", before ?? null, pupil.id);
  }
});

test("the quick read after a session action stays within the person's scope", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const read = async () => (await api.GET(new Request("https://test.local/api/operations?part=sessions"))).json();
  const whole = await (await api.GET(new Request("https://test.local/api/operations?lite=1"))).json();
  const mine = await read();
  assert.equal(mine.sessions.length, whole.sessions.length, "the same sessions as the workspace");
  assert.equal(mine.attendance.length, whole.attendance.length, "the same marks");
  assert.equal(mine.sessionChecks.length, whole.sessionChecks.length);
  assert.equal(mine.groupCoaches.length, whole.groupCoaches.length);
  assert.equal(mine.students, undefined, "only what session and group actions change");
  const group = await dbRow("SELECT g.id,g.coordinator,c.email FROM groups g JOIN users c ON c.id=g.coordinator WHERE g.id NOT LIKE 'DEMO-%' AND g.status='Active' ORDER BY g.id LIMIT 1");
  current = { id: group.coordinator, email: group.email };
  const theirs = await read();
  const scoped = await (await api.GET(new Request("https://test.local/api/operations?lite=1"))).json();
  assert.deepEqual(theirs.sessions.map((s) => s.id).sort(), scoped.sessions.map((s) => s.id).sort(), "a coordinator's own sessions, as in their workspace");
  assert.deepEqual(theirs.groupRows.map((g) => g.id).sort(), scoped.groups.map((g) => g.id).sort());
  current = { id: "owner", email: "owner@example.com" };
});

test("each service row's status picker sets where its order stands, in one step", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const pupil = await dbRow(
    `SELECT s.id,g.coordinator,c.email FROM students s JOIN groups g ON g.id=s.group_id JOIN users c ON c.id=g.coordinator JOIN users v ON v.id=g.supervisor
     WHERE s.lifecycle='Active' AND g.status='Active' AND v.team='Service Team' AND g.id NOT LIKE 'DEMO-%' ORDER BY s.id DESC LIMIT 1`,
  );
  await check("account", { id: "ACC-PICK-1", label: "pick@example.org", platform: "Nafezly", credits: 20 });
  await dbExec("UPDATE accounts SET student_id=?,coordinator_id=? WHERE id='ACC-PICK-1'", pupil.id, pupil.coordinator);
  current = { id: pupil.coordinator, email: pupil.email };
  const state = async () => (await dbRows("SELECT status FROM account_orders WHERE account_id='ACC-PICK-1' ORDER BY created_at")).map((r) => r.status);
  // Done and the POH need the price paid first (16 Nov 2026).
  assert.match((await post("account_service_status", { account_id: "ACC-PICK-1", status: "Done" })).error, /price paid/);
  await check("account_service_status", { account_id: "ACC-PICK-1", status: "Buy" });
  assert.deepEqual(await state(), ["Buy"], "choosing a status with no order starts one there");
  assert.match((await post("account_service_status", { account_id: "ACC-PICK-1", status: "Done" })).error, /price paid/);
  await check("account_order_cost", { account_id: "ACC-PICK-1", amount: "5" });
  await check("account_service_status", { account_id: "ACC-PICK-1", status: "Done" });
  assert.deepEqual(await state(), ["Done"]);
  assert.match((await post("account_service_status", { account_id: "ACC-PICK-1", status: "Cancelled" })).error, /Say why/);
  await check("account_service_status", { account_id: "ACC-PICK-1", status: "In Progress" });
  // The POH is a status: no screenshot is needed (12 November 2026).
  await check("account_service_status", { account_id: "ACC-PICK-1", status: "Proof Uploaded" });
  assert.deepEqual(await state(), ["Proof Uploaded"]);
  assert.equal((await dbRow("SELECT proof_id FROM account_orders WHERE account_id='ACC-PICK-1'")).proof_id, null);
  // After a finished order, the next pick starts a new one.
  await check("account_service_status", { account_id: "ACC-PICK-1", status: "In Progress" });
  assert.deepEqual(await state(), ["Proof Uploaded", "In Progress"]);
  assert.match((await post("account_service_status", { account_id: "ACC-PICK-1", status: "Proof Uploaded" })).error, /price paid/, "a new order needs its own price");
  await check("account_order_cost", { account_id: "ACC-PICK-1", amount: "3" });
  // A screenshot can still go with it, and is kept; one of another student's is refused.
  await dbExec("INSERT INTO attachments VALUES(?,?,?,?,?,?,?,?,?)", "FILE-PICK-1", pupil.id, "evidence/pick-1", "p.png", "image/png", 10, "hash-pick-1", pupil.coordinator, new Date().toISOString());
  await check("account_service_status", { account_id: "ACC-PICK-1", status: "Proof Uploaded", proof_id: "FILE-PICK-1" });
  assert.deepEqual(await state(), ["Proof Uploaded", "Proof Uploaded"]);
  assert.ok((await dbRows("SELECT proof_id FROM account_orders WHERE account_id='ACC-PICK-1'")).some((r) => r.proof_id === "FILE-PICK-1"));
  current = { id: "owner", email: "owner@example.com" };
  await dbExec("DELETE FROM account_orders WHERE account_id='ACC-PICK-1'");
  await dbExec("UPDATE accounts SET student_id=NULL WHERE id='ACC-PICK-1'");
});

test("a coordinator marks a service Buy first, then follows it on", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const pupil = await dbRow(
    `SELECT s.id,g.coordinator,u.email FROM students s JOIN groups g ON g.id=s.group_id JOIN users u ON u.id=g.coordinator
     WHERE s.lifecycle='Active' AND g.id NOT LIKE 'DEMO-%' AND NOT EXISTS (SELECT 1 FROM accounts a WHERE a.student_id=s.id) ORDER BY s.id LIMIT 1`,
  );
  await check("account", { id: "ACC-BUY-1", label: "buy-one@example.org", platform: "Nafezly", credits: 10 });
  await dbExec("UPDATE accounts SET student_id=?,coordinator_id=?,linked_at=? WHERE id='ACC-BUY-1'", pupil.id, pupil.coordinator, new Date().toISOString());
  current = { id: pupil.coordinator, email: pupil.email };
  await check("account_service_status", { account_id: "ACC-BUY-1", status: "Buy" });
  assert.equal((await dbRow("SELECT status FROM account_orders WHERE account_id='ACC-BUY-1'")).status, "Buy");
  await check("account_service_status", { account_id: "ACC-BUY-1", status: "In Progress" });
  assert.equal((await dbRow("SELECT status FROM account_orders WHERE account_id='ACC-BUY-1'")).status, "In Progress", "the same order moves on");
  assert.equal((await dbRow("SELECT count(*) n FROM account_orders WHERE account_id='ACC-BUY-1'")).n, 1);
  current = { id: "owner", email: "owner@example.com" };
  await dbExec("UPDATE accounts SET student_id=NULL,status='Retired' WHERE id='ACC-BUY-1'");
});

test("a coordinator writes what a service cost and where it was bought, on its order", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const pupil = await dbRow(
    `SELECT s.id,g.coordinator,u.email FROM students s JOIN groups g ON g.id=s.group_id JOIN users u ON u.id=g.coordinator
     WHERE s.lifecycle='Active' AND g.id NOT LIKE 'DEMO-%' AND NOT EXISTS (SELECT 1 FROM accounts a WHERE a.student_id=s.id) ORDER BY s.id LIMIT 1`,
  );
  await check("account", { id: "ACC-COST-1", label: "cost-one@example.org", platform: "Kafeel", credits: 10 });
  await dbExec("UPDATE accounts SET student_id=?,coordinator_id=?,linked_at=? WHERE id='ACC-COST-1'", pupil.id, pupil.coordinator, new Date().toISOString());
  current = { id: pupil.coordinator, email: pupil.email };
  const order = () => dbRow("SELECT status,amount,bought_on FROM account_orders WHERE account_id='ACC-COST-1'");
  // With no order yet, writing the price starts one at Buy.
  await check("account_order_cost", { account_id: "ACC-COST-1", amount: "25" });
  let o = await order();
  assert.equal(o.status, "Buy");
  assert.equal(Number(o.amount), 25);
  await check("account_order_cost", { account_id: "ACC-COST-1", bought_on: "Kafiil" });
  o = await order();
  assert.equal(o.bought_on, "Kafiil");
  assert.equal(Number(o.amount), 25, "the price is kept when only the marketplace changes");
  assert.equal((await dbRow("SELECT count(*) n FROM account_orders WHERE account_id='ACC-COST-1'")).n, 1);
  assert.match((await post("account_order_cost", { account_id: "ACC-COST-1", amount: "-3" })).error, /price as a number/);
  // The price came off the account's credit, never below zero (3 Nov 2026).
  const credits = async () => Number((await dbRow("SELECT credits FROM accounts WHERE id='ACC-COST-1'")).credits);
  assert.equal(await credits(), 0, "25 asked of 10 left: the 10 is used");
  await check("account_order_cost", { account_id: "ACC-COST-1", amount: "4" });
  assert.equal(await credits(), 6, "a lower price gives the difference back");
  const ledger = await dbRows("SELECT delta,reason FROM account_credit_ledger WHERE account_id='ACC-COST-1' AND reason LIKE '%[order %' ORDER BY created_at");
  assert.deepEqual(ledger.map((e) => Number(e.delta)), [-10, 6]);
  await check("account_order_cost", { account_id: "ACC-COST-1", amount: "" });
  assert.equal((await order()).amount, null, "an emptied price is cleared");
  assert.equal(await credits(), 10, "and its credit is back");
  await check("account_order_cost", { account_id: "ACC-COST-1", amount: "3" });
  assert.equal(await credits(), 7);
  await check("account_service_status", { account_id: "ACC-COST-1", status: "Cancelled", note: "Seller refused" });
  assert.equal(await credits(), 10, "a cancelled order's price goes back");
  current = { id: "owner", email: "owner@example.com" };
  await dbExec("DELETE FROM account_orders WHERE account_id='ACC-COST-1'");
  await dbExec("UPDATE accounts SET student_id=NULL,status='Retired' WHERE id='ACC-COST-1'");
});

test("a portal row is matched to our student by national ID first, and the ID is not kept with the sheet", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const portal = await route("portal");
  const post = (body) => portal.POST(new Request("https://test.local/api/portal", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
  const ours = await dbRow("SELECT id,national_id FROM students WHERE lifecycle='Active' AND length(trim(national_id))=14 AND id NOT LIKE 'DEMO-%' ORDER BY id LIMIT 1");
  assert.ok(ours, "a student with a national ID");
  const begun = await (await post({ action: "begin", sheet: "students", mapping: { ID: "portal_id", Email: "email", NID: "national_id" }, total: 2, file_name: "students.xlsx" })).json();
  assert.ok(begun.batch, JSON.stringify(begun));
  assert.equal(
    (await post({
      action: "chunk",
      batch: begun.batch,
      rows: [
        { portal_id: "NID-1", email: "a-different-address@example.org", national_id: " " + ours.national_id },
        { portal_id: "NID-2", email: "nobody@example.org", national_id: "29901010000000" },
      ],
    })).status,
    200,
  );
  const done = await (await post({ action: "commit", batch: begun.batch, ...(await portalYes(begun.batch)) })).json();
  assert.equal(done.linked, 1, "linked by national ID although the email differs");
  const row = await dbRow("SELECT * FROM portal_students WHERE batch_id=? AND portal_id='NID-1'", begun.batch);
  assert.equal(row.student_id, ours.id);
  assert.ok(!JSON.stringify(row).includes(ours.national_id), "the national ID is not stored with the sheet");

  // Any column, then the name within the round code's group.
  const byMail = await dbRow("SELECT id,email FROM students WHERE lifecycle='Active' AND email IS NOT NULL AND trim(email)<>'' AND id NOT LIKE 'DEMO-%' AND id<>? ORDER BY id DESC LIMIT 1", ours.id);
  const named = await dbRow(
    `SELECT s.id,s.name,s.group_id FROM students s WHERE s.lifecycle='Active' AND s.id NOT LIKE 'DEMO-%' AND s.id NOT IN (?,?)
       AND (SELECT count(*) FROM students t WHERE t.group_id=s.group_id AND lower(trim(t.name))=lower(trim(s.name)))=1 ORDER BY s.id LIMIT 1`,
    ours.id, byMail.id,
  );
  const again = await (await post({ action: "begin", sheet: "students", mapping: { ID: "portal_id", Email: "email", Name: "full_name", Round: "round_code" }, total: 3, file_name: "students.xlsx" })).json();
  await post({
    action: "chunk",
    batch: again.batch,
    rows: [
      { portal_id: "ANY-1", email: "portal-only@example.org", full_name: "Someone", round_code: "X", _cells: ["ANY-1", "portal-only@example.org", "Profile: " + byMail.email.toUpperCase()] },
      { portal_id: "NAME-1", email: "elsewhere@example.org", full_name: "  " + named.name.toUpperCase() + " ", round_code: named.group_id.toLowerCase(), _cells: [] },
      { portal_id: "NAME-2", email: "elsewhere2@example.org", full_name: named.name, round_code: "SOME_OTHER_GROUP", _cells: [] },
    ],
  });
  await post({ action: "commit", batch: again.batch, ...(await portalYes(again.batch)) });
  const linkOf = async (id) => (await dbRow("SELECT student_id FROM portal_students WHERE batch_id=? AND portal_id=?", again.batch, id)).student_id;
  assert.equal(await linkOf("ANY-1"), byMail.id, "an email in any column finds the student");
  assert.equal(await linkOf("NAME-1"), named.id, "the same name in the round code's group finds the student");
  assert.equal(await linkOf("NAME-2"), null, "a name in another group does not");

  // Project Operations or an administrator links a row by hand, by national ID, and it holds for later uploads.
  const picked = await dbRow("SELECT id,national_id FROM students WHERE lifecycle='Active' AND id NOT LIKE 'DEMO-%' AND id NOT IN (?,?,?) ORDER BY id DESC LIMIT 1", ours.id, byMail.id, named.id);
  await dbExec("UPDATE students SET national_id='30001012345678' WHERE id=?", picked.id);
  const other = { id: picked.id, national_id: "30001012345678" };
  const coordinator = await dbRow("SELECT id,email FROM users WHERE roles LIKE '%Operations Coordinator%' AND active=1 AND id NOT LIKE 'DEMO-%' LIMIT 1");
  current = { id: coordinator.id, email: coordinator.email };
  assert.ok((await (await post({ action: "link", portal_id: "NAME-2", national_id: other.national_id })).json()).error, "not for coordinators");
  current = { id: "owner", email: "owner@example.com" };
  assert.match((await (await post({ action: "link", portal_id: "NAME-2", national_id: "123" })).json()).error, /14-digit/);
  assert.match((await (await post({ action: "link", portal_id: "NAME-2", national_id: "29901019999999" })).json()).error, /No student of ours/);
  const linkedNow = await (await post({ action: "link", portal_id: "NAME-2", national_id: other.national_id })).json();
  assert.equal(linkedNow.error, undefined, linkedNow.error);
  assert.equal(await linkOf("NAME-2"), other.id, "linked at once");
  const saved = await dbRow("SELECT * FROM portal_links WHERE portal_id='NAME-2'");
  assert.equal(saved.student_id, other.id);
  assert.ok(!JSON.stringify(saved).includes(other.national_id), "the national ID typed is not kept");
  const viewNow = await (await portal.GET(new Request("https://test.local/api/portal"))).json();
  assert.equal(Number(viewNow.students.find((r) => r.portal_id === "NAME-2").linked_by_hand), 1);
  // The next upload links that portal student the same way, whatever else it says.
  const third = await (await post({ action: "begin", sheet: "students", mapping: { ID: "portal_id", Email: "email" }, total: 1, file_name: "students.xlsx" })).json();
  await post({ action: "chunk", batch: third.batch, rows: [{ portal_id: "NAME-2", email: "changed@example.org", _cells: [] }] });
  await post({ action: "commit", batch: third.batch, ...(await portalYes(third.batch)) });
  assert.equal((await dbRow("SELECT student_id FROM portal_students WHERE batch_id=? AND portal_id='NAME-2'", third.batch)).student_id, other.id);
  // And it can be removed.
  assert.equal((await (await post({ action: "unlink", portal_id: "NAME-2" })).json()).ok, true);
  assert.equal((await dbRow("SELECT student_id FROM portal_students WHERE batch_id=? AND portal_id='NAME-2'", third.batch)).student_id, null);
  assert.equal(await dbRow("SELECT * FROM portal_links WHERE portal_id='NAME-2'"), null);
  await dbExec("UPDATE students SET national_id=? WHERE id=?", picked.national_id, picked.id);
});

test("the Overview and the Dashboard take graduation and gigs from the portal sheets, and follow each new upload", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const portal = await route("portal");
  const dashboard = await route("dashboard");
  const upload = async (sheet, mapping, rows) => {
    const post = async (body) =>
      (await portal.POST(new Request("https://test.local/api/portal", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }))).json();
    const begun = await post({ action: "begin", sheet, mapping, total: rows.length, file_name: sheet + ".xlsx" });
    assert.ok(begun.batch, JSON.stringify(begun));
    assert.equal((await post({ action: "chunk", batch: begun.batch, rows })).error, undefined);
    assert.equal((await post({ action: "commit", batch: begun.batch, ...(await portalYes(begun.batch)) })).error, undefined);
  };
  const pupil = await dbRow(
    `SELECT s.id,s.email,s.group_id FROM students s JOIN groups g ON g.id=s.group_id
     WHERE s.email IS NOT NULL AND trim(s.email)<>'' AND s.lifecycle='Active' AND g.status='Active' AND g.id NOT LIKE 'DEMO-%'
       AND coalesce(g.delivery_model,'Regular')<>'Industry' ORDER BY s.id LIMIT 1`,
  );
  const studentsMap = { ID: "portal_id", Email: "email", "Full Name": "full_name", "Final Status": "final_status", "Graduate Type": "graduate_type" };
  const gigsMap = { ID: "portal_gig_id", "Student ID": "portal_student_id", Title: "title", Proof: "proof_url", Status: "status", "Provider Status": "provider_status", "Auditor Status": "auditor_status" };
  const gig = (id, status, provider, auditor) => ({ portal_gig_id: id, portal_student_id: "PF-1", title: id, proof_url: "https://proof.example.org/" + id, status, provider_status: provider, auditor_status: auditor });
  await upload("students", studentsMap, [{ portal_id: "PF-1", email: pupil.email, full_name: "Portal figures", final_status: "Started", graduate_type: "Not Graduated" }]);
  await upload("gigs", gigsMap, [gig("PF-G1", "Approved", "Approved", "Approved"), gig("PF-G2", "Pending", "Pending", "Pending"), gig("PF-G3", "Pending", "Approved", "Pending")]);
  const studentNow = async () => (await (await api.GET()).json()).students.find((x) => x.id === pupil.id);
  const figures = async () => (await studentNow()).portal;
  assert.equal((await studentNow()).graduation, "1/3", "graduation is the portal's: one gig approved there");
  assert.deepEqual(
    (({ graduated, approved, coach, auditor }) => ({ graduated, approved, coach, auditor }))(await figures()),
    { graduated: false, approved: 1, coach: 1, auditor: 1 },
  );
  // A new upload moves the figures: two more approvals and the portal's graduation.
  await upload("students", studentsMap, [{ portal_id: "PF-1", email: pupil.email, full_name: "Portal figures", final_status: "Graduated", graduate_type: "3 Gigs" }]);
  await upload("gigs", gigsMap, [gig("PF-G1", "Approved", "Approved", "Approved"), gig("PF-G2", "Approved", "Approved", "Approved"), gig("PF-G3", "Approved", "Approved", "Approved")]);
  const after = await figures();
  assert.deepEqual([after.graduated, after.graduate_type, after.approved, after.coach, after.auditor], [true, "3 Gigs", 3, 0, 0]);
  assert.equal((await studentNow()).graduation, "Graduated", "and the portal's Final Status graduates them");
  // The Gigs portal view counts our active students against the sheet: who is
  // on the portal, and who is not yet, group by group.
  const view = await (await portal.GET(new Request("https://test.local/api/portal"))).json();
  assert.equal(view.error, undefined, view.error);
  const onPortal = view.portalByGroup.reduce((n, g) => n + g.on_portal, 0);
  assert.equal(view.ourActive - onPortal, view.notInSheet.length, "everyone not on the portal is listed");
  assert.ok(view.portalByGroup.find((g) => g.group_id === pupil.group_id).on_portal >= 1);
  assert.ok(!view.notInSheet.some((x) => x.id === pupil.id), "the uploaded student is on the portal");
  // Every row of the uploaded sheet is there, each with its portal ID, flagged when it is Depi Industry.
  const row = view.students.find((x) => x.portal_id === "PF-1");
  assert.deepEqual([row.student_id, Number(row.industry)], [pupil.id, 0]);
  // Coach Operations and the administrators see each coach's students by where they stand; nobody else does.
  assert.equal(view.seesCoachStudents, true);
  const coachStudents = await route("portal-coach-students");
  const standing = await (await coachStudents.GET()).json();
  assert.equal(standing.error, undefined, standing.error);
  const { coach: pupilCoach } = await dbRow("SELECT coach FROM groups WHERE id=?", pupil.group_id);
  const pupilRow = standing.coaches.find((c) => c.coach_id === (pupilCoach || null));
  assert.ok(pupilRow.graduated >= 1, "the uploaded student is graduated on the portal");
  // A different coach on the portal's Coaches sheet does not move them: our system's coach counts.
  const kept = await dbRows("SELECT * FROM portal_coaches WHERE group_id=?", pupil.group_id);
  const other = await dbRow("SELECT id FROM users WHERE id<>? AND roles LIKE '%\"Coach\"%' AND id NOT LIKE 'DEMO-%' ORDER BY id LIMIT 1", pupilCoach);
  await dbExec("DELETE FROM portal_coaches WHERE group_id=?", pupil.group_id);
  await dbExec("INSERT INTO portal_coaches(group_id,coach_name,coach_email,coach_user_id,uploaded_by,uploaded_at) VALUES(?,?,?,?,?,?)", pupil.group_id, "Portal coach", null, other.id, "owner", new Date().toISOString());
  const moved = await (await coachStudents.GET()).json();
  assert.equal(moved.coaches.find((c) => c.coach_id === pupilCoach).graduated, pupilRow.graduated, "still under our coach");
  await dbExec("DELETE FROM portal_coaches WHERE group_id=?", pupil.group_id);
  for (const r of kept)
    await dbExec("INSERT INTO portal_coaches(group_id,coach_name,coach_email,coach_user_id,uploaded_by,uploaded_at) VALUES(?,?,?,?,?,?)", r.group_id, r.coach_name, r.coach_email, r.coach_user_id, r.uploaded_by, r.uploaded_at);
  assert.equal(standing.total.assigned, standing.total.started + standing.total.not_started + standing.total.graduated + standing.total.no_status);
  assert.equal(standing.coaches.reduce((n, c) => n + c.assigned, 0), standing.total.assigned);
  // And each group's share of graduates: the uploaded student's group counts them.
  const pupilGroup = standing.groups.find((g) => g.group_id === pupil.group_id);
  assert.ok(pupilGroup && pupilGroup.graduated >= 1 && pupilGroup.graduated_pct === Math.round((pupilGroup.graduated / pupilGroup.assigned) * 100));
  assert.equal(standing.groups.reduce((n, g) => n + g.assigned, 0), standing.total.assigned);
  // The ranking holds every coach with a coach, from 1, the furthest behind.
  assert.deepEqual(standing.ranking.map((r) => r.rank), standing.ranking.map((_, i) => i + 1));
  assert.equal(standing.ranking.length, standing.coaches.filter((c) => c.coach_id && c.coach_id !== "system-unassigned-coach").length);
  assert.ok(standing.ranking.every((r) => r.not_moving === r.not_started + r.no_status && r.slow <= r.waiting));
  assert.ok(!JSON.stringify(standing).includes(pupil.email), "counts only");
  const who = current;
  current = { id: "staff-quality-lead", email: "staff-quality-lead@example.invalid" };
  assert.ok((await (await coachStudents.GET()).json()).error, "not the Quality Lead");
  assert.equal((await (await portal.GET(new Request("https://test.local/api/portal"))).json()).seesCoachStudents, false);
  current = who;
  // Each coordinator's and each coach's share of graduates, group by group, at the reader's own level (11 Dec 2026).
  const levels = await route("graduate-groups");
  const readAs = async (id) => {
    const before = current;
    current = { id, email: id + "@example.invalid" };
    const body = await (await levels.GET()).json();
    current = before;
    return body;
  };
  const everyone = await (await levels.GET()).json();
  assert.equal(everyone.error, undefined, everyone.error);
  assert.deepEqual([everyone.own, everyone.coach_only], [false, false]);
  for (const key of ["coordinators", "coaches"]) {
    const people = everyone.by_person[key];
    assert.equal(people.reduce((n, p) => n + p.students, 0), standing.total.assigned, key + " hold every student once");
    assert.equal(people.reduce((n, p) => n + p.graduated, 0), standing.total.graduated, key + " hold every graduate once");
    assert.ok(people.every((p) => p.groups.reduce((n, g) => n + g.students, 0) === p.students && p.graduated_pct === (p.students ? Math.round((p.graduated / p.students) * 100) : 0)));
    assert.ok(people.every((p) => p.groups.every((g) => g.graduated <= g.students && g.by_track <= g.graduated)));
  }
  const ofPupil = everyone.by_person.coaches.find((p) => p.person_id === (pupilCoach || null)).groups.find((g) => g.group_id === pupil.group_id);
  assert.ok(ofPupil && ofPupil.graduated >= 1 && ofPupil.students === pupilGroup.assigned, "the uploaded student's group under their coach");
  assert.ok(everyone.by_person.coordinators.some((p) => p.groups.some((g) => g.group_id === pupil.group_id)), "and under a coordinator");
  assert.ok(!JSON.stringify(everyone).includes(pupil.email), "counts only");
  // Coach Operations reads every coach, and opens on them.
  const ops = await readAs("staff-coach-ops");
  assert.deepEqual([ops.own, ops.opens], [false, "coach"]);
  assert.equal(ops.by_person.coaches.reduce((n, p) => n + p.students, 0), standing.total.assigned);
  // A coordinator reads their own groups, as their own line, and no one else's.
  const groupsOf = async (column, id) => (await dbRows(`SELECT id FROM groups WHERE ${column}=?`, id)).map((r) => r.id);
  const sara = await readAs("staff-sara");
  assert.deepEqual([sara.own, sara.coach_only, sara.opens], [true, false, "coordinator"]);
  assert.deepEqual(sara.by_person.coordinators.map((p) => p.person_id), ["staff-sara"]);
  const saraOwn = await groupsOf("coordinator", "staff-sara");
  assert.ok(sara.by_person.coordinators[0].groups.length && sara.by_person.coordinators[0].groups.every((g) => saraOwn.includes(g.group_id)));
  assert.ok(sara.by_person.coaches.every((p) => p.groups.every((g) => saraOwn.includes(g.group_id))), "and each coach's lines hold only those groups");
  // A supervisor reads the groups they supervise, with their coordinators and coaches.
  const nour = await readAs("staff-nour");
  const nourOwn = await groupsOf("supervisor", "staff-nour");
  assert.equal(nour.own, true);
  assert.ok(nour.by_person.coordinators.length && nour.by_person.coordinators.every((p) => p.groups.every((g) => nourOwn.includes(g.group_id))));
  // A coach reads one line, their own, with every group they coach, and no coordinators' table.
  const mariam = await readAs("staff-coach");
  assert.deepEqual([mariam.own, mariam.coach_only, mariam.opens], [true, true, "coach"]);
  assert.deepEqual([mariam.by_person.coordinators.length, mariam.by_person.coaches.map((p) => p.person_id)], [0, ["staff-coach"]]);
  assert.ok(mariam.by_person.coaches[0].groups.length && mariam.by_person.coaches[0].students < standing.total.assigned, "only their own students");
  assert.ok((await readAs("staff-quality-lead")).error, "not the Quality Lead");
  assert.equal((await readAs("staff-sara")).error, undefined);
  // The administrators' Dashboard reads the same figures.
  const board = await (await dashboard.GET()).json();
  assert.equal(board.error, undefined, board.error);
  const mine = board.portal.find((x) => x.student_id === pupil.id);
  assert.deepEqual([mine.graduated, mine.approved], [true, 3]);
});

test("the post-round report is read by the administrators only (12 Dec 2026)", async () => {
  const report = await route("round-report");
  const body = { title: "R5 report", subtitle: "Round 5", source: "Sources", sections: [{ id: "money", title: "Money", blocks: [{ type: "text", text: "About 1.76M EGP." }, { type: "table", head: ["Line", "Total"], rows: [["Sessions", "360,000"]] }] }] };
  current = { id: "owner", email: "owner@example.com" };
  assert.deepEqual((await (await report.GET()).json()).reports, [], "nothing is stored yet");
  await dbExec("INSERT INTO system_configuration(key,value,classification,updated_by,updated_at) VALUES(?,?,?,?,?)", "report:test-r5", JSON.stringify(body), "Restricted", "owner", new Date().toISOString());
  await dbExec("INSERT INTO system_configuration(key,value,classification,updated_by,updated_at) VALUES(?,?,?,?,?)", "report:damaged", JSON.stringify({ nonsense: true }), "Restricted", "owner", new Date().toISOString());
  try {
    const seen = await (await report.GET()).json();
    assert.equal(seen.error, undefined, seen.error);
    assert.deepEqual(seen.reports.map((r) => r.key), ["report:test-r5"], "a damaged value is skipped");
    assert.deepEqual([seen.reports[0].title, seen.reports[0].sections[0].blocks[1].rows[0]], ["R5 report", ["Sessions", "360,000"]]);
    // Nobody else reads it, whatever their level.
    for (const id of ["staff-coach-ops", "staff-board", "staff-sara", "staff-nour", "staff-coach", "staff-quality-lead"]) {
      current = { id, email: id + "@example.invalid" };
      const refused = await (await report.GET()).json();
      assert.ok(refused.error && !refused.reports, id + " does not read it");
    }
  } finally {
    current = { id: "owner", email: "owner@example.com" };
    await dbExec("DELETE FROM system_configuration WHERE key LIKE 'report:%'");
  }
});

test("what each person is owed for Round 5 is worked out from the system's records, for the administrators only (12 Dec 2026)", async () => {
  const pay = await route("round-payments");
  current = { id: "owner", email: "owner@example.com" };
  const r = await (await pay.GET()).json();
  assert.equal(r.error, undefined, r.error);
  const sum = (list) => list.reduce((n, p) => n + p.total, 0);
  assert.equal(sum(r.coaches) + sum(r.coordinators) + sum(r.supervisors), r.totals.total, "everyone is counted once");
  // Every session held (closed as confirmed) with a coach is counted once, in the groups that are not Industry or demo.
  const held = await dbRow("SELECT COUNT(*) n FROM sessions s JOIN groups g ON g.id=s.group_id WHERE s.status='Confirmed' AND s.coach_id IS NOT NULL AND COALESCE(g.delivery_model,'Regular')<>'Industry' AND g.id NOT LIKE 'DEMO-%'");
  assert.equal(r.held.total, Number(held.n));
  assert.equal(r.coaches.reduce((n, p) => n + p.sessions, 0), r.held.total);
  assert.equal(r.held.pay, r.totals.sessions_pay);
  assert.ok(r.coaches.every((p) => p.groups.reduce((n, g) => n + g.sessions_pay + g.commission, 0) === p.total), "each person's groups add up");
  assert.deepEqual([r.rates.outcomeSession, r.rates.supportSession, r.rates.coachGraduate, r.rates.boostGraduate, r.rates.coordinatorGraduate, r.rates.supervisorGraduate], [300, 500, 400, 700, 75, 40]);
  assert.equal(r.estimates, null, "no estimates are loaded");
  assert.ok(!JSON.stringify(r).includes("@example.com"), "names and amounts only");
  // The report's own estimates, kept in the database, are set beside the results.
  await dbExec("INSERT INTO system_configuration(key,value,classification,updated_by,updated_at) VALUES(?,?,?,?,?)", "payroll:estimates", JSON.stringify({ total: 123 }), "Restricted", "owner", new Date().toISOString());
  try {
    assert.equal((await (await pay.GET()).json()).estimates.total, 123);
  } finally {
    await dbExec("DELETE FROM system_configuration WHERE key='payroll:estimates'");
  }
  // Nobody else reads it, whatever their level.
  for (const id of ["staff-coach-ops", "staff-board", "staff-sara", "staff-nour", "staff-coach", "staff-quality-lead"]) {
    current = { id, email: id + "@example.invalid" };
    const refused = await (await pay.GET()).json();
    assert.ok(refused.error && !refused.coaches, id + " does not read it");
  }
  current = { id: "owner", email: "owner@example.com" };
});

test("the ERP coaches' pay and the ERP students' attendance come from two settings, for the administrators only (13 Dec 2026)", async () => {
  const pay = await route("round-payments");
  current = { id: "owner", email: "owner@example.com" };
  const before = await (await pay.GET()).json();
  assert.equal(before.error, undefined, before.error);
  assert.equal(before.erp, null, "nothing is loaded until the owner loads it");
  const s = await dbRow("SELECT id,name,tp_id,group_id FROM students WHERE id NOT LIKE 'DEMO-%' ORDER BY id LIMIT 1");
  const dates = ["2026-10-21", "2026-10-28"];
  const put = (key, value) => dbExec("INSERT INTO system_configuration(key,value,classification,updated_by,updated_at) VALUES(?,?,?,?,?)", key, JSON.stringify(value), "Restricted", "owner", new Date().toISOString());
  await dbExec("UPDATE students SET tp_id=? WHERE id=?", "TP-ERP-TEST", s.id);
  await put("payroll:erp-pay", {
    dates,
    groups: [{ group: s.group_id, trainer: "Test Trainer" }],
    covers: [],
    people: [{ name: "Test Trainer", sheet_sessions: 2000, sheet_discussion: 0, sheet_total: 2000 }],
  });
  await put("payroll:erp-attendance", {
    dates,
    students: [
      { tp: "TP-ERP-TEST", group: s.group_id, type: "graduate", status: "ACTIVE", p: "10" },
      { tp: "TP-ERP-GONE", group: s.group_id, type: "student", status: "ACTIVE", p: "11" },
    ],
  });
  try {
    const r = await (await pay.GET()).json();
    assert.equal(r.error, undefined, r.error);
    assert.deepEqual([r.erp.pay.totals.sessions, r.erp.pay.totals.total, r.erp.pay.mismatches.length], [2, 2000, 0]);
    assert.equal(r.totals.total, before.totals.total, "the ERP pay is shown apart from the other totals");
    const a = r.erp.attendance;
    assert.deepEqual([a.summary.students, a.summary.present, a.summary.possible, a.summary.rate], [2, 3, 4, 75]);
    assert.equal(a.students.find((x) => x.tp === "TP-ERP-TEST").name, s.name, "a student we have is matched by TP ID");
    assert.equal(a.students.find((x) => x.tp === "TP-ERP-GONE").name, null, "one we do not have is not named");
    assert.equal(a.differences.not_in_system, 1);
    assert.ok(!JSON.stringify(r.erp).includes("@"), "no email or contact detail is carried");
    // Nobody else reads it, whatever their level.
    for (const id of ["staff-coach-ops", "staff-board", "staff-sara", "staff-nour", "staff-coach", "staff-quality-lead"]) {
      current = { id, email: id + "@example.invalid" };
      const refused = await (await pay.GET()).json();
      assert.ok(refused.error && !refused.erp, id + " does not read it");
    }
  } finally {
    current = { id: "owner", email: "owner@example.com" };
    await dbExec("DELETE FROM system_configuration WHERE key IN ('payroll:erp-pay','payroll:erp-attendance')");
    await dbExec("UPDATE students SET tp_id=? WHERE id=?", s.tp_id ?? null, s.id);
  }
});

test("the workspace opens light, and contacts and service links load where they are shown, in the same scope", async () => {
  const get = async (query = "") => (await api.GET(new Request("https://test.local/api/operations" + query))).json();
  current = { id: "owner", email: "owner@example.com" };
  const full = await get();
  assert.ok(Array.isArray(full.contacts) && Array.isArray(full.serviceLinks) && Array.isArray(full.serviceLinkReviews), "the full workspace is unchanged");
  const lite = await get("?lite=1");
  assert.equal(lite.error, undefined, lite.error);
  assert.equal(lite.lite, true);
  for (const left of ["contacts", "serviceLinks", "serviceLinkReviews"]) assert.ok(!(left in lite), left + " waits for the page that shows it");
  assert.equal(lite.students.length, full.students.length);
  assert.deepEqual(lite.students.map((x) => x.risk.status), full.students.map((x) => x.risk.status), "each student's risk still counts their contacts");
  // Weekly progress gets only the fields it counts, for every contact and link.
  const weekly = await get("?part=weekly");
  assert.equal(weekly.contacts.length, full.contacts.length);
  assert.deepEqual(Object.keys(weekly.contacts[0] || { student_id: 1, occurred_at: 1, outcome: 1, group_message: 1 }).sort(), ["group_message", "occurred_at", "outcome", "student_id"]);
  assert.equal(weekly.serviceLinks.length, full.serviceLinks.length);
  assert.deepEqual(Object.keys(weekly.serviceLinks[0] || { student_id: 1, submitted_at: 1, qc_status: 1, qc_at: 1 }).sort(), ["qc_at", "qc_status", "student_id", "submitted_at"]);
  const lists = await get("?part=service-links");
  assert.equal(lists.serviceLinks.length, full.serviceLinks.length);
  assert.equal(lists.serviceLinkReviews.length, full.serviceLinkReviews.length);
  const someone = full.contacts[0]?.student_id || full.serviceLinks[0]?.student_id;
  assert.ok(someone, "a student with a contact or a service link");
  const mine = await get("?student=" + encodeURIComponent(someone));
  assert.deepEqual(mine.contacts.map((c) => c.id).sort(), full.contacts.filter((c) => c.student_id === someone).map((c) => c.id).sort());
  assert.deepEqual(mine.serviceLinks.map((l) => l.id).sort(), full.serviceLinks.filter((l) => l.student_id === someone).map((l) => l.id).sort());
  // A coordinator asking for a student outside their groups gets nothing.
  current = { id: "coordinator-login", email: "staff-sara@example.invalid" };
  const theirs = new Set((await get("?lite=1")).students.map((x) => x.id));
  const outside = full.students.find((x) => !theirs.has(x.id) && (full.contacts.some((c) => c.student_id === x.id) || full.serviceLinks.some((l) => l.student_id === x.id)));
  assert.ok(outside, "a student the coordinator does not see");
  const refused = await get("?student=" + encodeURIComponent(outside.id));
  assert.deepEqual([refused.contacts.length, refused.serviceLinks.length, refused.serviceLinkReviews.length], [0, 0, 0]);
  current = { id: "owner", email: "owner@example.com" };
});

test("a coach's Gigs tab lists the portal gigs our QC decided, with links and the student's portal record", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const portal = await route("portal");
  const coachGigs = await route("coach-gigs");
  const post = (body) => portal.POST(new Request("https://test.local/api/portal", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
  const send = async (sheet, mapping, rows) => {
    const begun = await (await post({ action: "begin", sheet, mapping, total: rows.length, file_name: sheet + ".xlsx" })).json();
    await post({ action: "chunk", batch: begun.batch, rows });
    return (await post({ action: "commit", batch: begun.batch, ...(await portalYes(begun.batch)) })).json();
  };
  const pupil = await dbRow(
    "SELECT s.id,s.email,s.group_id FROM students s JOIN groups g ON g.id=s.group_id WHERE g.coach='staff-coach' AND s.lifecycle='Active' AND s.email IS NOT NULL AND trim(s.email)<>'' AND g.id NOT LIKE 'DEMO-%' ORDER BY s.id LIMIT 1",
  );
  assert.ok(pupil, "a student of staff-coach with an email");
  await send("students", { ID: "portal_id", Email: "email", Name: "full_name", Round: "round_code", Phone: "phone", P1: "proof_1" }, [
    { portal_id: "GUID-CG-1", email: pupil.email, full_name: "Portal Name", round_code: pupil.group_id, phone: "01012345678", proof_1: "https://example.org/student-proof" },
  ]);
  await send("gigs", { ID: "portal_gig_id", "Student ID": "portal_student_id", Title: "title", Link: "url", Proof: "proof_url", Status: "status" }, [
    { portal_gig_id: "CG-1", portal_student_id: "GUID-CG-1", title: "Logo", url: "https://example.org/gig-1", proof_url: "https://example.org/proof-1", status: "Pending" },
    { portal_gig_id: "CG-2", portal_student_id: "GUID-CG-1", title: "Banner", url: "https://example.org/gig-2", proof_url: "", status: "Pending" },
    { portal_gig_id: "CG-3", portal_student_id: "GUID-CG-1", title: "Not checked", url: "https://example.org/gig-3", proof_url: "", status: "Pending" },
  ]);
  const at = new Date().toISOString();
  // Each review is kept under its proof link, or the gig's ID when it has none.
  for (const [id, key, status, comment] of [["CG-1", "/proof-1", "Approved", "Matches the order"], ["CG-2", "gig:CG-2", "Rejected", "Proof is from another account"]])
    await dbExec(
      "INSERT INTO portal_gig_reviews(portal_gig_id,proof_key,portal_student_id,student_id,reviewer,assigned_at,status,comment,reviewed_by,reviewed_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
      id, key, "GUID-CG-1", pupil.id, "staff-quality", at, status, comment, "staff-quality", at,
    );
  current = { id: "coach-login", email: "staff-coach@example.invalid" };
  const view = await (await coachGigs.GET()).json();
  assert.equal(view.error, undefined, view.error);
  const mine = view.gigs.filter((g) => g.student.portal_id === "GUID-CG-1");
  // The gigs our QC decided, and the one it has not checked yet, which the coach sees but is asked nothing about (17 Nov 2026).
  assert.deepEqual(mine.map((g) => [g.id, g.qc_status]).sort(), [["CG-1", "Approved"], ["CG-2", "Rejected"], ["CG-3", "Pending"]]);
  assert.equal(mine.find((g) => g.id === "CG-3").qc_comment, null);
  const one = mine.find((g) => g.id === "CG-1");
  assert.equal(one.url, "https://example.org/gig-1");
  assert.equal(one.proof_url, "https://example.org/proof-1");
  assert.equal(one.waiting, true);
  assert.equal(one.qc_comment, "Matches the order");
  assert.deepEqual(one.qc_notes, [], "the comment thread comes with each gig");
  assert.equal(one.student.id, pupil.id);
  assert.equal(one.student.round_code, pupil.group_id);
  assert.deepEqual(one.student.proofs, ["https://example.org/student-proof"]);
  assert.ok(!/staff-quality|reviewer/.test(JSON.stringify(view)), "no reviewer named");
  // A gig the portal has moved past is not waiting with anyone: it leaves the not-checked list.
  await dbExec("UPDATE portal_gigs SET status='Rejected' WHERE portal_gig_id='CG-3'");
  assert.ok(!(await (await coachGigs.GET()).json()).gigs.some((g) => g.id === "CG-3"), "decided on the portal");
  await dbExec("UPDATE portal_gigs SET status='Pending' WHERE portal_gig_id='CG-3'");
  // A different coach on the portal's Coaches sheet sees the group's gigs too, and our system's coach keeps them (17 Nov 2026).
  const portalCoach = await dbRow("SELECT id,email FROM users WHERE active=1 AND roles LIKE '%\"Coach\"%' AND id<>'staff-coach' AND id NOT LIKE 'DEMO-%' ORDER BY id LIMIT 1");
  await dbExec("INSERT INTO portal_coaches(group_id,coach_name,coach_email,coach_user_id,uploaded_by,uploaded_at) VALUES(?,?,?,?,?,?)", pupil.group_id, "Portal coach", portalCoach.email, portalCoach.id, "owner", at);
  const ofStudent = async () => (await (await coachGigs.GET()).json()).gigs.filter((g) => g.student.portal_id === "GUID-CG-1").length;
  assert.equal(await ofStudent(), 3, "the coach assigned here still sees their group's gigs");
  current = { id: "portal-coach-login", email: portalCoach.email };
  assert.equal(await ofStudent(), 3, "and the portal's coach sees them too");
  await dbExec("DELETE FROM portal_coaches WHERE group_id=?", pupil.group_id);
  current = { id: "coach-login", email: "staff-coach@example.invalid" };
  current = { id: "coordinator", email: "staff-sara@example.invalid" };
  assert.ok((await (await coachGigs.GET()).json()).error, "coaches only");
  current = { id: "owner", email: "owner@example.com" };
  await dbExec("DELETE FROM portal_gig_reviews WHERE portal_gig_id IN ('CG-1','CG-2')");
});

test("in a service group the three services must cover both marketplaces, and only then are they complete", async () => {
  await dbExec("DELETE FROM rate_limits");
  const servicesApi = await route("student-services");
  const send = (body) =>
    servicesApi.POST(new Request("https://test.local/api/student-services", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    }));
  const submit = (services) => send({ action: "submit_services", services });
  const kafiil = (id) => `https://kafiil.com/service/${id}-mix`;
  const nafezly = (id) => `https://nafezly.com/service/${id}-mix`;
  const learner = await dbRow("SELECT id,email,group_id FROM students WHERE id NOT IN (SELECT student_id FROM service_links) AND lifecycle='Active' ORDER BY id DESC LIMIT 1");
  const home = learner.group_id;
  await dbExec("UPDATE students SET group_id=? WHERE id=?", await asServiceGroup(home), learner.id);
  current = { id: learner.id, email: learner.email };
  // Three on one marketplace is refused, and nothing is saved.
  let r = await submit([kafiil(94601), kafiil(94602), kafiil(94603)]);
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /at least one on Kafiil and one on Nafezly/);
  assert.equal((await dbRow("SELECT count(*) n FROM service_links WHERE student_id=?", learner.id)).n, 0);
  assert.equal((await (await servicesApi.GET()).json()).student.must_cover_both_marketplaces, true, "the student's page is told both are needed");
  // Two on one and one on the other is accepted.
  r = await submit([kafiil(94601), kafiil(94602), nafezly(94603)]);
  assert.equal(r.status, 200, await r.clone().text());
  assert.deepEqual((await r.json()).progress.missing, [], "both marketplaces are covered");
  // Old data: three approved on Kafiil are not complete.
  await dbExec("UPDATE service_links SET platform='Kafiil' WHERE student_id=? AND slot=3", learner.id);
  await dbExec("UPDATE service_links SET qc_status='Locked',qc_at=? WHERE student_id=? AND slot IN (1,2)", new Date().toISOString(), learner.id);
  const third = await dbRow("SELECT id FROM service_links WHERE student_id=? AND slot=3", learner.id);
  current = { id: "staff-quality-lead", email: "staff-quality-lead@example.invalid" };
  r = await send({ action: "qc_review", service_id: third.id, decision: "Lock", comment: "Verified" });
  assert.equal(r.status, 200, await r.clone().text());
  assert.notEqual((await dbRow("SELECT status FROM service_submissions WHERE student_id=?", learner.id)).status, "Complete", "three approved on Kafiil only");
  // The third service moves to Nafezly and is approved again: complete.
  await dbExec("UPDATE service_links SET platform='Nafezly',qc_status='Pending',revision=2 WHERE id=?", third.id);
  r = await send({ action: "qc_review", service_id: third.id, decision: "Lock", comment: "Verified" });
  assert.equal(r.status, 200, await r.clone().text());
  assert.equal((await dbRow("SELECT status FROM service_submissions WHERE student_id=?", learner.id)).status, "Complete");
  await dbExec("UPDATE students SET group_id=? WHERE id=?", home, learner.id);
  // Locking a service can link a client account to it: free those before the links go.
  await dbExec("UPDATE accounts SET student_id=NULL,service_link_id=NULL,linked_at=NULL,linked_by=NULL WHERE student_id=? OR service_link_id IN (SELECT id FROM service_links WHERE student_id=?)", learner.id, learner.id);
  await dbExec("UPDATE service_links SET account_id=NULL WHERE student_id=?", learner.id);
  // Its services stay: their QC reviews are immutable (Postgres refuses the delete), and this
  // student was picked for having none, so a later run picks another.
  current = { id: "owner", email: "owner@example.com" };
});


// The fixes of the 12 November 2026 audit, step 1.

test("a demo Quality Lead hands out demo services only, never a real student's", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  await check("demo_refresh");
  const real = await dbRow("SELECT s.id FROM students s JOIN groups g ON g.id=s.group_id WHERE g.id NOT LIKE 'DEMO-%' AND s.lifecycle='Active' AND NOT EXISTS (SELECT 1 FROM service_links l WHERE l.student_id=s.id) ORDER BY s.id LIMIT 1");
  const at = new Date().toISOString();
  await dbExec(
    "INSERT INTO service_links(id,student_id,slot,url,normalized_url,platform,auto_status,auto_result,auto_checked_at,qc_status,qc_comment,qc_actor,qc_at,revision,account_id,submitted_at,updated_at) VALUES(?,?,3,?,?,'Khamsat','Needs Review','{}',?,'Pending',NULL,NULL,NULL,1,NULL,?,?)",
    "SLK-AUDIT-REAL", real.id, "https://khamsat.com/x/audit-real", "https://khamsat.com/x/audit-real", at, at, at,
  );
  current = { id: "demo-auth-qcl", email: "demo.qclead@example.com" };
  await post("service_qc_assign", { group_id: "DEMO-G1" });
  assert.equal((await dbRow("SELECT qc_actor FROM service_links WHERE id='SLK-AUDIT-REAL'")).qc_actor, null, "even hand-out leaves real services alone");
  assert.ok((await post("service_qc_assign", { group_id: "DEMO-G1", reviewer_id: "DEMO-QC", item_id: "SLK-AUDIT-REAL" })).error, "a real item by its ID is refused");
  assert.ok((await post("service_qc_assign", { group_id: "DEMO-NOPE", reviewer_id: "DEMO-QC" })).error, "a group that does not exist is refused");
  assert.equal((await dbRow("SELECT qc_actor FROM service_links WHERE id='SLK-AUDIT-REAL'")).qc_actor, null);
  current = { id: "owner", email: "owner@example.com" };
  await dbExec("DELETE FROM service_links WHERE id='SLK-AUDIT-REAL'");
});

test("a demo sign-in cannot complete a real task that has no student", async () => {
  current = { id: "owner", email: "owner@example.com" };
  await check("demo_refresh");
  await dbExec(
    "INSERT INTO tasks(id,student_id,title,owner,due,category,priority,status,source,created_at) VALUES('TSK-AUDIT-PROG',NULL,'Programme task','owner',?,'Follow-up','Normal','Open','audit-test',?)",
    new Date(Date.now() + 86400000).toISOString(), new Date().toISOString(),
  );
  current = { id: "demo-auth-po", email: "demo.projectops@example.com" };
  assert.match((await post("complete_task", { id: "TSK-AUDIT-PROG", group_id: "DEMO-G1" })).error, /demo/i);
  assert.equal((await dbRow("SELECT status FROM tasks WHERE id='TSK-AUDIT-PROG'")).status, "Open");
  current = { id: "owner", email: "owner@example.com" };
  await dbExec("DELETE FROM tasks WHERE id='TSK-AUDIT-PROG'");
});

test("a record ID from the browser cannot be a wildcard", async () => {
  current = { id: "owner", email: "owner@example.com" };
  for (const id of ["%", "ORD 1", "a\\b", "x'y"]) assert.match((await post("case", { id, title: "Wildcard" })).error, /Invalid record ID/, id);
});

test("account credit moves by each change: two open orders released together are both refunded", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const pupil = await dbRow(
    "SELECT s.id FROM students s JOIN groups g ON g.id=s.group_id WHERE g.id NOT LIKE 'DEMO-%' AND s.lifecycle='Active' AND NOT EXISTS (SELECT 1 FROM accounts a WHERE a.student_id=s.id) ORDER BY s.id LIMIT 1",
  );
  const at = new Date().toISOString();
  await dbExec("INSERT INTO accounts(id,platform,label,status,credits,student_id) VALUES('ACC-AUDIT-CR','Kafeel','audit-credit@example.com','Available',50,?)", pupil.id);
  await dbExec("INSERT INTO account_credit_ledger(id,account_id,delta,balance_after,reason,actor,created_at) VALUES('CR-AUDIT-OPEN','ACC-AUDIT-CR',50,50,'Opening','owner',?)", at);
  const balance = async () => Number((await dbRow("SELECT credits FROM accounts WHERE id='ACC-AUDIT-CR'")).credits);
  const ledger = async () => Number((await dbRow("SELECT COALESCE(sum(delta),0) n FROM account_credit_ledger WHERE account_id='ACC-AUDIT-CR'")).n);
  // An order recorded with its price is charged at once.
  await check("account_order", { id: "ORD-AUDIT-1", account_id: "ACC-AUDIT-CR", amount: 20 });
  await check("account_order", { id: "ORD-AUDIT-2", account_id: "ACC-AUDIT-CR", amount: 10 });
  assert.equal(await balance(), 20, "both orders charged");
  // Releasing the account refunds both open orders in one action.
  const scopes = (await dbRow("SELECT scopes FROM users WHERE email='owner@example.com'")).scopes;
  await dbExec("UPDATE users SET scopes=? WHERE email='owner@example.com'", JSON.stringify([...new Set([...JSON.parse(scopes || "[]"), "account-unlock"])]));
  await check("account_unlock", { id: "ACC-AUDIT-CR", reason: "Audit test" });
  await dbExec("UPDATE users SET scopes=? WHERE email='owner@example.com'", scopes);
  assert.equal(await balance(), 50, "both refunds count, not just the last");
  assert.equal(await ledger(), 50, "the balance matches the ledger");
  const rows = await dbRows("SELECT balance_after FROM account_credit_ledger WHERE account_id='ACC-AUDIT-CR'");
  assert.ok(rows.some((r) => Number(r.balance_after) === 50) && rows.every((r) => Number(r.balance_after) >= 20), "each ledger row carries the balance the update left");
});

test("a supervisor outside the Service Team cannot reassign another team's account", async () => {
  await dbExec("DELETE FROM rate_limits");
  const supervisor = await dbRow(
    "SELECT u.id,u.email FROM users u WHERE u.active=1 AND u.roles LIKE '%Team Supervisor%' AND COALESCE(u.team,'')<>'Service Team' AND u.id NOT LIKE 'DEMO-%' AND u.roles NOT LIKE '%Project Operations%' AND u.roles NOT LIKE '%Admin%' AND u.roles NOT LIKE '%Higher Board%' LIMIT 1",
  );
  assert.ok(supervisor, "the fixtures have a supervisor outside the Service Team");
  const outsider = await dbRow(
    "SELECT u.id FROM users u WHERE u.active=1 AND u.roles LIKE '%Operations Coordinator%' AND u.id NOT LIKE 'DEMO-%' AND EXISTS (SELECT 1 FROM groups g WHERE g.coordinator=u.id AND g.status<>'Archived' AND COALESCE(g.supervisor,'')<>?) LIMIT 1",
    supervisor.id,
  );
  assert.ok(outsider, "and a coordinator on another team");
  await dbExec("INSERT INTO accounts(id,platform,label,status,credits,coordinator_id) VALUES('ACC-AUDIT-TEAM','Kafeel','audit-team@example.com','Available',0,?)", outsider.id);
  current = { id: supervisor.id, email: supervisor.email };
  assert.match((await post("account_coordinator", { id: "ACC-AUDIT-TEAM", account_ids: ["ACC-AUDIT-TEAM"], coordinator_id: null })).error, /another team/);
  assert.equal((await dbRow("SELECT coordinator_id FROM accounts WHERE id='ACC-AUDIT-TEAM'")).coordinator_id, outsider.id);
  current = { id: "owner", email: "owner@example.com" };
});

test("only Project Operations or an administrator changes a student's email or national ID by spreadsheet", async () => {
  await dbExec("DELETE FROM rate_limits");
  const supervisor = await dbRow(
    "SELECT u.id,u.email,g.id group_id FROM users u JOIN groups g ON g.supervisor=u.id WHERE u.active=1 AND u.id NOT LIKE 'DEMO-%' AND u.roles LIKE '%Team Supervisor%' AND u.roles NOT LIKE '%Project Operations%' AND u.roles NOT LIKE '%Admin%' AND g.status='Active' AND EXISTS (SELECT 1 FROM students s WHERE s.group_id=g.id AND s.lifecycle='Active') LIMIT 1",
  );
  assert.ok(supervisor, "the fixtures have a supervisor with an active student");
  const pupil = await dbRow("SELECT id,email FROM students WHERE group_id=? AND lifecycle='Active' ORDER BY id LIMIT 1", supervisor.group_id);
  current = { id: supervisor.id, email: supervisor.email };
  const preview = await importPost({ module: "students", mode: "update", rows: [{ id: pupil.id, email: "taken-over@example.org" }] });
  const rows = preview.rows || preview.checked || preview.review || [];
  const row = rows.find((r) => r.id === pupil.id) || rows[0];
  assert.ok(row, JSON.stringify(preview).slice(0, 400));
  assert.equal(row.status, "Rejected");
  assert.ok(row.errors.some((e) => /Project Operations or an administrator/.test(e.error)));
  assert.equal((await dbRow("SELECT email FROM students WHERE id=?", pupil.id)).email, pupil.email);
  current = { id: "owner", email: "owner@example.com" };
});

// The fixes of the 12 November 2026 audit, step 2.

test("an account moved to another of the same student's services frees the earlier one", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const pupil = await dbRow(
    `SELECT s.id,s.group_id FROM students s WHERE s.lifecycle='Active' AND s.group_id NOT LIKE 'DEMO-%'
       AND NOT EXISTS (SELECT 1 FROM service_links l WHERE l.student_id=s.id) AND NOT EXISTS (SELECT 1 FROM accounts a WHERE a.student_id=s.id) ORDER BY s.id DESC LIMIT 1`,
  );
  // Client accounts are for the service groups' students: move the student into one.
  await dbExec("UPDATE students SET group_id=? WHERE id=?", await asServiceGroup(pupil.group_id, "ONL5_DRT2_S2"), pupil.id);
  const at = new Date().toISOString();
  for (const [id, slot] of [["SLK-AUDIT-L1", 1], ["SLK-AUDIT-L2", 2]])
    await dbExec(
      "INSERT INTO service_links(id,student_id,slot,url,normalized_url,platform,auto_status,auto_result,auto_checked_at,qc_status,qc_comment,qc_actor,qc_at,revision,account_id,submitted_at,updated_at) VALUES(?,?,?,?,?,'Kafiil','Needs Review','{}',?,'Pending',NULL,NULL,NULL,1,NULL,?,?)",
      id, pupil.id, slot, "https://kafiil.com/x/" + id, "https://kafiil.com/x/" + id, at, at, at,
    );
  await dbExec("INSERT INTO accounts(id,platform,label,status,credits,student_id,service_link_id) VALUES('ACC-AUDIT-MOVE','Kafeel','audit-move@example.com','Available',0,?,'SLK-AUDIT-L1')", pupil.id);
  await dbExec("UPDATE service_links SET account_id='ACC-AUDIT-MOVE' WHERE id='SLK-AUDIT-L1'");
  const scopes = (await dbRow("SELECT scopes FROM users WHERE email='owner@example.com'")).scopes;
  await dbExec("UPDATE users SET scopes=? WHERE email='owner@example.com'", JSON.stringify([...new Set([...JSON.parse(scopes || "[]"), "account-unlock"])]));
  try {
    await check("account_assign", { id: "ACC-AUDIT-MOVE", key_student: pupil.id, service_link_id: "SLK-AUDIT-L2" });
  } finally {
    await dbExec("UPDATE users SET scopes=? WHERE email='owner@example.com'", scopes);
  }
  assert.equal((await dbRow("SELECT account_id FROM service_links WHERE id='SLK-AUDIT-L1'")).account_id, null, "the earlier service is free again");
  assert.equal((await dbRow("SELECT account_id FROM service_links WHERE id='SLK-AUDIT-L2'")).account_id, "ACC-AUDIT-MOVE");
  assert.equal((await dbRow("SELECT service_link_id FROM accounts WHERE id='ACC-AUDIT-MOVE'")).service_link_id, "SLK-AUDIT-L2");
});

test("a transfer is on the student's status history, and a shared account follows the student to the new coordinator", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  // Two active groups with different coordinators, under one supervisor's reach for Project Operations.
  const from = await dbRow(
    "SELECT g.id,g.coordinator,g.track FROM groups g WHERE g.status='Active' AND g.id NOT LIKE 'DEMO-%' AND g.coordinator IS NOT NULL AND EXISTS (SELECT 1 FROM students s WHERE s.group_id=g.id AND s.lifecycle='Active') ORDER BY g.id LIMIT 1",
  );
  const to = await dbRow(
    "SELECT g.id,g.coordinator FROM groups g WHERE g.status='Active' AND g.id NOT LIKE 'DEMO-%' AND g.coordinator IS NOT NULL AND g.coordinator<>? AND g.track=? ORDER BY g.id LIMIT 1",
    from.coordinator, from.track,
  );
  assert.ok(to, "the fixtures have a second group on the same track");
  const mover = await dbRow("SELECT id FROM students WHERE group_id=? AND lifecycle='Active' AND NOT EXISTS (SELECT 1 FROM service_links l WHERE l.student_id=students.id) ORDER BY id LIMIT 1", from.id);
  const first = await dbRow("SELECT id FROM students WHERE lifecycle='Active' AND id<>? ORDER BY id LIMIT 1", mover.id);
  const at = new Date().toISOString();
  // The account's first student is someone else; the mover shares it, with their coordinator second.
  await dbExec(
    "INSERT INTO accounts(id,platform,label,status,credits,student_id,coordinator_id,coordinator_2_id) VALUES('ACC-AUDIT-SHARE','Kafeel','audit-share@example.com','Available',0,?,'owner',?)",
    first.id, from.coordinator,
  );
  await dbExec(
    "INSERT INTO service_links(id,student_id,slot,url,normalized_url,platform,auto_status,auto_result,auto_checked_at,qc_status,qc_comment,qc_actor,qc_at,revision,account_id,submitted_at,updated_at) VALUES('SLK-AUDIT-SHARE',?,1,?,?,'Kafiil','Needs Review','{}',?,'Pending',NULL,NULL,NULL,1,'ACC-AUDIT-SHARE',?,?)",
    mover.id, "https://kafiil.com/x/audit-share", "https://kafiil.com/x/audit-share", at, at, at,
  );
  const users = await dbRow("SELECT roles FROM users WHERE email='owner@example.com'");
  const roles = JSON.parse(users.roles);
  if (!roles.includes("Project Operations")) await dbExec("UPDATE users SET roles=? WHERE email='owner@example.com'", JSON.stringify([...roles, "Project Operations"]));
  try {
    await check("transfer", { student_id: mover.id, group_id: to.id, reason: "Audit test move" });
  } finally {
    await dbExec("UPDATE users SET roles=? WHERE email='owner@example.com'", users.roles);
  }
  assert.equal((await dbRow("SELECT coordinator_2_id FROM accounts WHERE id='ACC-AUDIT-SHARE'")).coordinator_2_id, to.coordinator, "the new coordinator shares the account");
  const history = await dbRow("SELECT previous,value,reason FROM student_status_events WHERE student_id=? AND dimension='Group' ORDER BY created_at DESC LIMIT 1", mover.id);
  assert.deepEqual([history.previous, history.value, history.reason], [from.id, to.id, "Audit test move"]);
});

test("a portal proof opens wherever the portal holds the file, and only portal links open there", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const proofs = await route("portal-proof");
  const open = (link) => proofs.GET(new Request("https://test.local/api/portal-proof?link=" + encodeURIComponent(link)));
  const asked = [];
  const realFetch = globalThis.fetch;
  // The new S3 address lacks this file; the old server still has it.
  globalThis.fetch = async (input) => {
    const url = String(input);
    asked.push(new URL(url).hostname);
    return new Response("x", { status: url.includes("depiback.eyouthlearning.com") ? 206 : 403 });
  };
  try {
    const moved = await open("https://depi-green.s3.eu-west-2.amazonaws.com/media/status_proof_screenshot/Gig_1.pdf");
    assert.equal(moved.status, 302);
    assert.equal(moved.headers.get("location"), "https://depiback.eyouthlearning.com/media/status_proof_screenshot/Gig_1.pdf", "the capitals and path kept");
    assert.deepEqual(asked, ["depi-green.s3.eu-west-2.amazonaws.com", "depiback.eyouthlearning.com"], "the address the sheet gives is tried first");
    asked.length = 0;
    const other = await open("https://example.org/anything.pdf");
    assert.equal(other.status, 400);
    assert.match((await other.json()).error, /ministry portal/);
    assert.equal(asked.length, 0, "nothing else is ever fetched");
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("the whole workbook also holds orders, session feedback and the portal sheets with our QC, each in the scope the app shows", async () => {
  await dbExec("DELETE FROM rate_limits");
  const { unzipSync, strFromU8 } = await import("fflate");
  const exporter = await route("export");
  current = { id: "owner", email: "owner@example.com" };
  const book = await exporter.GET(new Request("https://test.local/api/export?module=workbook"));
  assert.equal(book.status, 200, await book.clone().text());
  const files = unzipSync(new Uint8Array(await book.arrayBuffer()));
  const tabs = [...strFromU8(files["xl/workbook.xml"]).matchAll(/<sheet name="([^"]+)"/g)].map((m) => m[1]);
  for (const tab of ["students", "account_orders", "session_feedback", "coordinator_feedback", "portal_students", "portal_gigs", "portal_qc_reviews"])
    assert.ok(tabs.includes(tab), tab + " in " + tabs.join(","));
  // A supervisor's portal tab: their own students only.
  const all = await (await exporter.GET(new Request("https://test.local/api/export?module=portal_students"))).text();
  current = { id: "supervisor-login", email: "staff-nour@example.invalid" };
  const theirs = await exporter.GET(new Request("https://test.local/api/export?module=portal_students"));
  assert.equal(theirs.status, 200, await theirs.clone().text());
  const lines = (await theirs.text()).trim().split("\n").length;
  assert.ok(lines <= all.trim().split("\n").length, "never more than the leaders'");
  const ids = new Set(((await (await api.GET()).json()).students || []).map((x) => x.id)); // the students the app shows them
  const rows = await dbRows("SELECT student_id FROM portal_students WHERE batch_id=(SELECT batch_id FROM portal_uploads WHERE sheet='students' AND status='Active' ORDER BY committed_at DESC LIMIT 1) AND student_id IS NOT NULL");
  assert.equal(lines - 1, rows.filter((r) => ids.has(r.student_id)).length, "exactly the supervisor's students on the sheet");
  current = { id: "owner", email: "owner@example.com" };
});

test("a student who has graduated on the portal is given no client account (13 Nov 2026)", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const pupil = await dbRow(
    `SELECT s.id,s.group_id FROM students s WHERE s.lifecycle='Active' AND s.group_id NOT LIKE 'DEMO-%'
       AND NOT EXISTS (SELECT 1 FROM service_links l WHERE l.student_id=s.id) AND NOT EXISTS (SELECT 1 FROM accounts a WHERE a.student_id=s.id) ORDER BY s.id DESC LIMIT 1 OFFSET 3`,
  );
  await dbExec("UPDATE students SET group_id=? WHERE id=?", await asServiceGroup(pupil.group_id, "DKH5_DRT1_S1"), pupil.id);
  const at = new Date().toISOString();
  await dbExec(
    "INSERT INTO service_links(id,student_id,slot,url,normalized_url,platform,auto_status,auto_result,auto_checked_at,qc_status,qc_comment,qc_actor,qc_at,revision,account_id,submitted_at,updated_at) VALUES('SLK-AUDIT-GRAD',?,1,?,?,'Kafiil','Needs Review','{}',?,'Locked',NULL,NULL,?,1,NULL,?,?)",
    pupil.id, "https://kafiil.com/x/audit-grad", "https://kafiil.com/x/audit-grad", at, at, at, at,
  );
  await dbExec("INSERT INTO accounts(id,platform,label,status,credits) VALUES('ACC-AUDIT-GRAD','Kafeel','audit-grad@example.com','Available',0)");
  // The latest students sheet says the student has graduated.
  let batch = (await dbRow("SELECT batch_id FROM portal_uploads WHERE sheet='students' AND status='Active' ORDER BY committed_at DESC LIMIT 1"))?.batch_id;
  const made = !batch;
  if (made) {
    batch = "PB-AUDIT-GRAD";
    await dbExec("INSERT INTO portal_uploads(id,sheet,batch_id,status,file_name,rows_total,rows_linked,mapping,uploaded_by,created_at,committed_at) VALUES('PU-AUDIT-GRAD','students',?,'Active','s.xlsx',1,1,'{}','owner',?,?)", batch, at, at);
  }
  await dbExec("INSERT INTO portal_students(id,batch_id,student_id,portal_id,full_name,final_status,proof_links) VALUES('PS-AUDIT-GRAD',?,?,'P-AUDIT-GRAD','Graduate','Graduated','[]')", batch, pupil.id);
  try {
    await check("account_link_sweep", {});
    assert.equal((await dbRow("SELECT account_id FROM service_links WHERE id='SLK-AUDIT-GRAD'")).account_id, null, "a graduate gets no account");
    // Not graduated, the same student is given one.
    await dbExec("UPDATE portal_students SET final_status='Started' WHERE id='PS-AUDIT-GRAD'");
    await check("account_link_sweep", {});
    assert.ok((await dbRow("SELECT account_id FROM service_links WHERE id='SLK-AUDIT-GRAD'")).account_id, "a student still working towards three gigs gets one");
  } finally {
    await dbExec("DELETE FROM portal_students WHERE id='PS-AUDIT-GRAD'");
    if (made) await dbExec("DELETE FROM portal_uploads WHERE id='PU-AUDIT-GRAD'");
  }
});

test("an account shows its student's gigs on the portal; a students sheet that says Graduated counts the account, and a keeper releases it (25 Dec 2026)", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const portal = await route("portal");
  const send = async (body) =>
    (await portal.POST(new Request("https://test.local/api/portal", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }))).json();
  const upload = async (sheet, mapping, rows) => {
    const begun = await send({ action: "begin", sheet, mapping, total: rows.length, file_name: sheet + ".xlsx" });
    assert.ok(begun.batch, JSON.stringify(begun));
    assert.equal((await send({ action: "chunk", batch: begun.batch, rows })).error, undefined);
    const done = await send({ action: "commit", batch: begun.batch, ...(await portalYes(begun.batch)) });
    assert.equal(done.error, undefined, done.error);
    return done;
  };
  // The student linked to the account by the previous test.
  const pupil = await dbRow("SELECT s.id,s.email FROM service_links l JOIN students s ON s.id=l.student_id WHERE l.id='SLK-AUDIT-GRAD'");
  assert.ok(pupil?.email, "the previous test linked a student with an email");
  const studentsMap = { ID: "portal_id", Email: "email", "Full Name": "full_name", "Final Status": "final_status" };
  const gigsMap = { ID: "portal_gig_id", "Student ID": "portal_student_id", Title: "title", Proof: "proof_url", Status: "status", "Trainer Status": "trainer_status", "Provider Status": "provider_status", "Auditor Status": "auditor_status" };
  const gig = (id, status, trainer) => ({ portal_gig_id: id, portal_student_id: "PT-1", title: id, proof_url: "https://proof.example.org/" + id, status, trainer_status: trainer, provider_status: "", auditor_status: "" });
  await upload("students", studentsMap, [{ portal_id: "PT-1", email: pupil.email, full_name: "Tracker", final_status: "Started" }]);
  await upload("gigs", gigsMap, [gig("PT-G1", "Approved", "Approved"), gig("PT-G2", "Pending", "Pending")]);
  const view = await (await api.GET()).json();
  const row = view.accounts.find((a) => a.student_id === pupil.id) || view.accounts.find((a) => a.second?.student_id === pupil.id);
  assert.ok(row, "the account is in the workspace");
  const tracker = row.student_id === pupil.id ? row.portal : row.second.portal;
  assert.deepEqual([tracker.approved, tracker.pending, tracker.graduated], [1, 1, false], "one approved, one waiting for the coach");
  // The next students sheet says Graduated. Until 25 December 2026 the upload
  // itself took the account back; now it only says how many places are waiting.
  const freedBefore = Number((await dbRow("SELECT count(*) n FROM audit_events WHERE action='account_freed_graduated'")).n);
  const done = await upload("students", studentsMap, [{ portal_id: "PT-1", email: pupil.email, full_name: "Tracker", final_status: "Graduated" }]);
  assert.equal(done.released, undefined, "the upload releases nothing");
  assert.ok(done.release_waiting >= 1, JSON.stringify(done));
  assert.ok((await dbRow("SELECT account_id FROM service_links WHERE id='SLK-AUDIT-GRAD'")).account_id, "the graduate still holds the account");
  assert.equal(Number((await dbRow("SELECT count(*) n FROM audit_events WHERE action='account_freed_graduated'")).n), freedBefore);
  const page = async () => (await portal.GET(new Request("https://test.local/api/portal"))).json();
  let shown = await page();
  assert.deepEqual([shown.releaseWaiting, shown.canRelease], [done.release_waiting, true], "an account keeper is shown the count and may release");
  const sheetShown = (await dbRow("SELECT batch_id FROM portal_uploads WHERE sheet='students' AND status='Active'")).batch_id;
  assert.equal(shown.releaseBatch, sheetShown, "with the students sheet the count was read from");
  assert.match(shown.releaseMark, /^[0-9a-f]{16}$/, "and a mark of which places those are");
  assert.ok(!shown.releaseMark.includes(pupil.id) && !JSON.stringify(shown).includes("ACC-AUDIT-GRAD"), "no ids of the places on the page");
  const agreed = { action: "release_graduates", batch: shown.releaseBatch, count: shown.releaseWaiting, mark: shown.releaseMark };
  // A supervisor uploads the sheets but does not keep the accounts: told the count, refused the release.
  await check("staff", { name: "Portal Supervisor", email: "portal-supervisor@example.com", roles: ["Team Supervisor"], team: "Target Team", reason: "Uploads the portal sheets; not an account keeper" });
  const supervisor = { id: "portal-supervisor-login", email: "portal-supervisor@example.com" };
  current = supervisor;
  shown = await page();
  assert.deepEqual([shown.releaseWaiting, shown.canRelease, shown.canUpload], [done.release_waiting, false, true]);
  assert.equal(shown.releaseBatch, sheetShown);
  assert.equal(shown.releaseMark, null, "the mark is for the keepers");
  assert.match((await send(agreed)).error, /keep the accounts/);
  assert.ok((await dbRow("SELECT account_id FROM service_links WHERE id='SLK-AUDIT-GRAD'")).account_id, "a refusal releases nothing");
  // A coordinator neither uploads nor keeps accounts.
  const coordinator = await dbRow("SELECT id,email FROM users WHERE roles LIKE '%Operations Coordinator%' AND roles NOT LIKE '%Admin%' AND active=1 AND id NOT LIKE 'DEMO-%' LIMIT 1");
  current = { id: coordinator.id, email: coordinator.email };
  assert.match((await send(agreed)).error, /uploaded by supervisors/);
  current = { id: "owner", email: "owner@example.com" };
  // What the keeper agreed to is a number, read from one students sheet. Without both, with another
  // number, or once another students sheet is in use, nothing is released and the keeper is told the
  // number as it is now.
  const post = (body) => portal.POST(new Request("https://test.local/api/portal", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
  const untouched = async (why) => {
    assert.ok((await dbRow("SELECT account_id FROM service_links WHERE id='SLK-AUDIT-GRAD'")).account_id, why);
    assert.equal(Number((await dbRow("SELECT count(*) n FROM audit_events WHERE action='account_freed_graduated'")).n), freedBefore, why);
  };
  const { mark: _mark, ...withoutMark } = agreed;
  for (const stale of [
    { action: "release_graduates" },
    { ...agreed, count: agreed.count + 1 },
    { ...agreed, count: String(agreed.count) },
    { ...agreed, batch: "PBATCH-not-this-one" },
    withoutMark,
    { ...agreed, mark: "0123456789abcdef" },
  ]) {
    const answer = await post(stale);
    assert.equal(answer.status, 409, JSON.stringify(stale));
    const body = await answer.json();
    assert.deepEqual([body.needs_confirmation, body.waiting, body.batch, body.mark], [true, agreed.count, sheetShown, agreed.mark]);
    assert.match(body.error, /changed since you were shown them/);
    await untouched("a release that does not match what was shown releases nothing");
  }
  // While the keeper reads the notice, a supervisor uploads the next students sheet, and a second
  // graduate of the keeper's count is no longer one: the click that follows is about the old sheet.
  const other = await dbRow("SELECT s.id,s.email FROM students s WHERE s.lifecycle='Active' AND s.group_id NOT LIKE 'DEMO-%' AND s.email IS NOT NULL AND s.id<>? AND NOT EXISTS (SELECT 1 FROM accounts a WHERE a.student_id=s.id) AND NOT EXISTS (SELECT 1 FROM service_links l WHERE l.student_id=s.id) AND (SELECT count(*) FROM students x WHERE lower(x.email)=lower(s.email))=1 ORDER BY s.id LIMIT 1", pupil.id);
  await dbExec("INSERT INTO accounts(id,platform,label,status,credits,student_id) VALUES('ACC-AUDIT-GRAD-2','Kafeel','audit-grad-2@example.com','Available',0,?)", other.id);
  const two = [{ portal_id: "PT-1", email: pupil.email, full_name: "Tracker", final_status: "Graduated" }, { portal_id: "PT-2", email: other.email, full_name: "Second", final_status: "Graduated" }];
  await upload("students", studentsMap, two);
  shown = await page();
  assert.equal(shown.releaseWaiting, agreed.count + 1, "two graduates hold a place now");
  const seen = { action: "release_graduates", batch: shown.releaseBatch, count: shown.releaseWaiting, mark: shown.releaseMark };
  // As many places as the keeper was shown, on the same sheet, but not the same places: the second
  // graduate's account was swapped for another while the keeper read the notice. Nothing is released.
  await dbExec("UPDATE accounts SET student_id=NULL WHERE id='ACC-AUDIT-GRAD-2'");
  await dbExec("INSERT INTO accounts(id,platform,label,status,credits,student_id) VALUES('ACC-AUDIT-GRAD-3','Kafeel','audit-grad-3@example.com','Available',0,?)", other.id);
  let answer = await post(seen);
  assert.equal(answer.status, 409, "the same number, other places");
  let fresh = await answer.json();
  assert.deepEqual([fresh.waiting, fresh.batch, fresh.mark === seen.mark], [seen.count, seen.batch, false], "told the number as it is now, with the new mark");
  await untouched("nothing was released on places nobody was shown");
  assert.equal((await dbRow("SELECT student_id FROM accounts WHERE id='ACC-AUDIT-GRAD-3'")).student_id, other.id);
  await dbExec("DELETE FROM accounts WHERE id='ACC-AUDIT-GRAD-3'");
  await dbExec("UPDATE accounts SET student_id=? WHERE id='ACC-AUDIT-GRAD-2'", other.id);
  assert.equal((await page()).releaseMark, seen.mark, "the same places give the same mark");
  await upload("students", studentsMap, [two[0], { ...two[1], final_status: "Started" }]);
  answer = await post(seen);
  assert.equal(answer.status, 409, "the number shown was read from a sheet that is no longer in use");
  fresh = await answer.json();
  assert.deepEqual([fresh.waiting, fresh.batch === seen.batch], [agreed.count, false], "told the number and the sheet as they are now");
  await untouched("nothing was released on the old number");
  assert.equal((await dbRow("SELECT student_id FROM accounts WHERE id='ACC-AUDIT-GRAD-2'")).student_id, other.id, "the student who is not a graduate any more keeps the account");
  // Asked again with the new number, the keeper releases: the account goes back to the pool, audited.
  const released = await send({ action: "release_graduates", batch: fresh.batch, count: fresh.waiting, mark: fresh.mark });
  assert.equal(released.error, undefined, released.error);
  assert.equal((await dbRow("SELECT student_id FROM accounts WHERE id='ACC-AUDIT-GRAD-2'")).student_id, other.id, "only the places that were counted");
  await dbExec("DELETE FROM accounts WHERE id='ACC-AUDIT-GRAD-2'");
  assert.deepEqual([released.released, released.stopped, released.left, released.waiting], [agreed.count, false, 0, 0]);
  assert.equal((await dbRow("SELECT account_id FROM service_links WHERE id='SLK-AUDIT-GRAD'")).account_id, null);
  assert.equal(await dbRow("SELECT id FROM accounts WHERE student_id=?", pupil.id), null);
  assert.ok(await dbRow("SELECT id FROM audit_events WHERE action='account_freed_graduated' AND previous LIKE ?", "%" + pupil.id + "%"), "audited");
  shown = await page();
  assert.equal(shown.releaseWaiting, 0);
  assert.equal((await send({ action: "release_graduates", batch: fresh.batch, count: 0, mark: shown.releaseMark })).released, 0, "nothing left to release");
});

test("two releases of one graduate's place at the same moment return an order's credit once (25 Dec 2026)", async () => {
  current = { id: "owner", email: "owner@example.com" };
  const at = new Date().toISOString();
  const pupil = await dbRow("SELECT s.id,g.coordinator FROM students s JOIN groups g ON g.id=s.group_id WHERE s.lifecycle='Active' AND s.group_id NOT LIKE 'DEMO-%' AND g.coordinator IS NOT NULL ORDER BY s.id LIMIT 1");
  // An account with 30 of credit left after an order that took 20, still in progress.
  await dbExec("INSERT INTO accounts(id,platform,label,status,credits,student_id) VALUES('ACC-TWICE-1','Kafeel','twice@example.com','Available',30,?)", pupil.id);
  await dbExec("INSERT INTO account_orders(id,account_id,student_id,coordinator,status,created_at,updated_at) VALUES('ORD-TWICE-1','ACC-TWICE-1',?,?,'In Progress',?,?)", pupil.id, pupil.coordinator, at, at);
  await dbExec("INSERT INTO account_credit_ledger(id,account_id,delta,balance_after,reason,actor,created_at) VALUES('CR-TWICE-1','ACC-TWICE-1',-20,30,'Order placed [order ORD-TWICE-1]','owner',?)", at);
  await build({
    entryPoints: ["lib/service-followup.ts"],
    bundle: true,
    platform: "node",
    format: "esm",
    outfile: join(testDirectory, "followup.mjs"),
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
  const mod = await import(pathToFileURL(join(testDirectory, "followup.mjs")).href);
  const place = { account_id: "ACC-TWICE-1", label: "twice@example.com", student_id: pupil.id };
  const keeper = { id: "owner" };
  try {
    // The mark of a set of places is the same in any order, and another set has another.
    const elsewhere = { account_id: "ACC-TWICE-2", label: "elsewhere@example.com", student_id: pupil.id };
    assert.equal(await mod.graduatePlacesMark([place, elsewhere]), await mod.graduatePlacesMark([elsewhere, place]));
    assert.notEqual(await mod.graduatePlacesMark([place]), await mod.graduatePlacesMark([elsewhere]));
    // A release agreed on a students sheet that is no longer in use stops before the next place,
    // and says so: nothing of that place is touched.
    const stale = await mod.releaseGraduatedAccounts(keeper, { places: [place], batch: "PBATCH-no-longer-in-use" });
    assert.deepEqual(stale, { released: 0, stopped: true, left: 1 });
    assert.equal((await dbRow("SELECT student_id FROM accounts WHERE id='ACC-TWICE-1'")).student_id, pupil.id, "the place is kept");
    assert.equal((await dbRow("SELECT status FROM account_orders WHERE id='ORD-TWICE-1'")).status, "In Progress", "the order is still open");
    // Two keepers press Release at the same moment: both read the order while it is still open, and
    // both worked out the same 20 to give back. Then each saves.
    const one = await mod.prepareGraduateRelease(place, keeper);
    const two = await mod.prepareGraduateRelease(place, keeper);
    await one.run();
    await two.run();
    assert.equal(Number((await dbRow("SELECT credits FROM accounts WHERE id='ACC-TWICE-1'")).credits), 50, "the order's 20 came back once, not twice");
    const refunds = await dbRows("SELECT delta,balance_after FROM account_credit_ledger WHERE account_id='ACC-TWICE-1' AND reason LIKE 'Refund:%'");
    assert.deepEqual(refunds.map((r) => [Number(r.delta), Number(r.balance_after)]), [[20, 50]], "one refund line");
    const order = await dbRow("SELECT status,cancelled_at,note FROM account_orders WHERE id='ORD-TWICE-1'");
    assert.equal(order.status, "Cancelled");
    assert.ok(Number.isFinite(Date.parse(order.cancelled_at)), "the cancel time reads as a time");
    assert.equal(order.note.split("Closed:").length, 2, "the order is closed once");
    assert.equal((await dbRow("SELECT student_id FROM accounts WHERE id='ACC-TWICE-1'")).student_id, null, "the place is free");
    // A third save, long after, changes nothing either.
    await (await mod.prepareGraduateRelease(place, keeper)).run();
    assert.equal(Number((await dbRow("SELECT credits FROM accounts WHERE id='ACC-TWICE-1'")).credits), 50);
  } finally {
    // The credit history cannot be deleted, so the account stays, off the system.
    await dbExec("UPDATE accounts SET status='Retired' WHERE id='ACC-TWICE-1'");
  }
});

test("a portal sheet that would take records away is held for a yes, and each upload records what it changed (25 Dec 2026)", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const portal = await route("portal");
  const post = (body) => portal.POST(new Request("https://test.local/api/portal", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
  const stage = async (sheet, mapping, rows, total = rows.length) => {
    const begun = await (await post({ action: "begin", sheet, mapping, total, file_name: sheet + "-next.xlsx" })).json();
    assert.ok(begun.batch, JSON.stringify(begun));
    assert.equal((await post({ action: "chunk", batch: begun.batch, rows })).status, 200);
    return begun.batch;
  };
  const studentsMap = { ID: "portal_id", Email: "email", "Full Name": "full_name", "Final Status": "final_status" };
  const pupil = (i, final) => ({ portal_id: "CMP-" + i, email: `cmp-${i}@example.org`, full_name: "Compared " + i, final_status: final });
  const twenty = Array.from({ length: 20 }, (_, i) => pupil(i + 1, i < 2 ? "Graduated" : "Started"));
  // The sheet in use, set up with a yes: it replaces the earlier tests' sheet wholesale.
  let batch = await stage("students", studentsMap, twenty);
  assert.equal((await post({ action: "commit", batch, ...(await portalYes(batch)) })).status, 200);
  const inUse = batch;

  // Two students fewer (10%), and one graduate who no longer is: nothing is replaced.
  const eighteen = twenty.slice(0, 18).map((r, i) => (i === 1 ? { ...r, final_status: " started " } : r));
  batch = await stage("students", studentsMap, eighteen);
  let answer = await post({ action: "commit", batch });
  assert.equal(answer.status, 409);
  let body = await answer.json();
  assert.equal(body.needs_confirmation, true);
  assert.equal(body.in_use, inUse, "the refusal names the sheet the reasons are about");
  assert.deepEqual(body.changes, { first: false, rows_before: 20, rows_now: 18, missing_now: 2, graduates_now: 1, graduates_before: 2, no_longer_graduated: 1 });
  assert.deepEqual(body.reasons.map((r) => r.code), ["rows", "missing", "graduates", "ungraduated"]);
  assert.ok(body.reasons.every((r) => typeof r.text === "string" && r.text.length > 20), "each reason is a sentence");
  assert.equal((await dbRow("SELECT status FROM portal_uploads WHERE batch_id=?", inUse)).status, "Active", "the sheet in use stays");
  assert.equal(Number((await dbRow("SELECT count(*) n FROM portal_students WHERE batch_id=?", inUse)).n), 20);
  assert.deepEqual(
    [(await dbRow("SELECT status FROM portal_uploads WHERE batch_id=?", batch)).status, Number((await dbRow("SELECT count(*) n FROM portal_students WHERE batch_id=?", batch)).n)],
    ["Staging", 18],
    "the staged upload survives the refusal",
  );
  assert.equal(await dbRow("SELECT id FROM audit_events WHERE action='Portal sheet uploaded' AND entity_id=?", batch), null, "a refusal writes nothing");
  // Only a real yes counts: the word in quotes is not one, and neither is a yes that does not say
  // which sheet it is about.
  assert.equal((await post({ action: "commit", batch, confirm: "true", in_use: inUse })).status, 409);
  assert.equal((await post({ action: "commit", batch, confirm: true })).status, 409);
  assert.equal((await post({ action: "commit", batch, confirm: true, in_use: null })).status, 409);
  const meanwhile = await (await portal.GET(new Request("https://test.local/api/portal"))).json();
  assert.equal(meanwhile.active.students.batch_id, inUse, "the page still reads the sheet in use");
  assert.equal(meanwhile.students.length, 20);
  // While this person reads the reasons, someone else's upload comes into use: the same 20 students,
  // one more of them Graduated. It takes nothing away, so it replaces at once.
  const held = batch;
  current = { id: "portal-supervisor-login", email: "portal-supervisor@example.com" };
  const theirs = await stage("students", studentsMap, twenty.map((r, i) => (i === 2 ? { ...r, final_status: "Graduated" } : r)));
  assert.equal((await post({ action: "commit", batch: theirs })).status, 200);
  current = { id: "owner", email: "owner@example.com" };
  // "Replace anyway" was about the sheet that is gone: refused again, with the reasons worked out
  // against the sheet in use now, and nothing replaced.
  answer = await post({ action: "commit", batch: held, confirm: true, in_use: inUse });
  assert.equal(answer.status, 409);
  body = await answer.json();
  assert.deepEqual([body.needs_confirmation, body.changed, body.in_use], [true, true, theirs]);
  assert.match(body.error, /sheet in use changed/);
  assert.deepEqual(body.changes, { first: false, rows_before: 20, rows_now: 18, missing_now: 2, graduates_now: 1, graduates_before: 3, no_longer_graduated: 2 });
  assert.deepEqual(
    [(await dbRow("SELECT status FROM portal_uploads WHERE batch_id=?", theirs)).status, Number((await dbRow("SELECT count(*) n FROM portal_students WHERE batch_id=? AND lower(trim(final_status))='graduated'", theirs)).n)],
    ["Active", 3],
    "the other person's sheet is still the one in use, whole",
  );
  assert.equal((await dbRow("SELECT status FROM portal_uploads WHERE batch_id=?", held)).status, "Staging", "and the held upload is still held");
  // The yes to what was just shown goes through.
  batch = held;
  answer = await post({ action: "commit", batch, confirm: true, in_use: body.in_use });
  assert.equal(answer.status, 200);
  body = await answer.json();
  assert.deepEqual([body.rows, body.skipped, body.changes.missing_now], [18, 0, 2]);
  assert.equal(await dbRow("SELECT id FROM portal_uploads WHERE batch_id=?", theirs), null, "the replaced sheet is gone");
  assert.equal(Number((await dbRow("SELECT count(*) n FROM portal_students")).n), 18);
  // The audit row carries the figures: counts only.
  let audit = JSON.parse((await dbRow("SELECT value FROM audit_events WHERE action='Portal sheet uploaded' AND entity_id=?", batch)).value);
  assert.deepEqual(audit.changes, { first: false, rows_before: 20, rows_now: 18, missing_now: 2, graduates_now: 1, graduates_before: 3, no_longer_graduated: 2 });
  assert.deepEqual(audit.confirmed, ["rows", "missing", "graduates", "ungraduated"]);
  assert.equal(audit.skipped, 0);
  assert.ok(!JSON.stringify(audit).includes("Compared"), "no names in the record");

  // The next export, a little bigger: replaced at once. Two of its rows have no ID and are reported.
  const nineteen = [...eighteen, pupil(21, "Graduated"), { portal_id: "", email: "no-id@example.org", full_name: "No ID" }, { email: "no-id-2@example.org", full_name: "No ID either" }];
  batch = await stage("students", studentsMap, nineteen);
  answer = await post({ action: "commit", batch });
  assert.equal(answer.status, 200);
  body = await answer.json();
  assert.deepEqual([body.rows, body.skipped], [19, 2], "21 rows announced, 19 stored");
  assert.deepEqual(body.changes, { first: false, rows_before: 18, rows_now: 19, missing_now: 0, graduates_now: 2, graduates_before: 1, no_longer_graduated: 0 });
  audit = JSON.parse((await dbRow("SELECT value FROM audit_events WHERE action='Portal sheet uploaded' AND entity_id=?", batch)).value);
  assert.deepEqual([audit.skipped, audit.confirmed, audit.changes.rows_now], [2, undefined, 19]);

  // A file of the same size that holds other students: two of the 19 in use are gone and two others
  // came. The row count says nothing; the IDs do.
  const swapped = nineteen.slice(0, 19).map((r, i) => (i >= 16 && i < 18 ? pupil(40 + i, "Started") : r));
  batch = await stage("students", studentsMap, swapped);
  answer = await post({ action: "commit", batch });
  assert.equal(answer.status, 409);
  body = await answer.json();
  assert.deepEqual([body.reasons.map((r) => r.code), body.changes.rows_before, body.changes.rows_now, body.changes.missing_now], [["missing"], 19, 19, 2]);
  assert.match(body.reasons[0].text, /2 of the 19 students/);
  assert.equal((await (await post({ action: "cancel", batch })).json()).ok, true);
  assert.equal(Number((await dbRow("SELECT count(*) n FROM portal_students")).n), 19, "the students sheet in use is as it was");

  // The gigs sheet: fewer gigs asks too, and cancelling clears what was staged.
  const gigsMap = { ID: "portal_gig_id", "Student ID": "portal_student_id", Title: "title" };
  const gig = (i, student) => ({ portal_gig_id: "CMP-G" + i, portal_student_id: student, title: "Gig " + i });
  const ten = Array.from({ length: 10 }, (_, i) => gig(i + 1, i < 7 ? "CMP-1" : "NOT-IN-THE-STUDENTS-SHEET"));
  batch = await stage("gigs", gigsMap, ten);
  assert.equal((await post({ action: "commit", batch, ...(await portalYes(batch)) })).status, 200);
  batch = await stage("gigs", gigsMap, ten.slice(0, 5));
  answer = await post({ action: "commit", batch });
  assert.equal(answer.status, 409);
  body = await answer.json();
  // Half the gigs, and one of the two students the gigs in use belong to has none in this file.
  assert.deepEqual([body.reasons.map((r) => r.code), body.changes.missing_now, body.changes.rows_before, body.changes.rows_now], [["rows", "missing"], 5, 10, 5]);
  assert.deepEqual([body.changes.named_before, body.changes.named_missing, body.changes.orphans_before, body.changes.orphans_now], [2, 1, 3, 0]);
  assert.equal((await (await post({ action: "cancel", batch })).json()).ok, true);
  assert.equal(Number((await dbRow("SELECT count(*) n FROM portal_gigs")).n), 10, "the gigs sheet in use is as it was");
  // The same ten gigs with the Student ID column mapped to the wrong column: every row is there, and
  // none of them belongs to a student of the students sheet.
  batch = await stage("gigs", gigsMap, ten.map((g, i) => ({ ...g, portal_student_id: "Title " + i })));
  answer = await post({ action: "commit", batch });
  assert.equal(answer.status, 409);
  body = await answer.json();
  assert.deepEqual(body.reasons.map((r) => r.code), ["missing", "orphans"]);
  assert.deepEqual(
    [body.changes.rows_before, body.changes.rows_now, body.changes.missing_now, body.changes.named_before, body.changes.named_missing, body.changes.orphans_before, body.changes.orphans_now],
    [10, 10, 0, 2, 2, 3, 10],
  );
  // A gigs file is measured against the students sheet as well, so its yes names both sheets: when
  // the students sheet is replaced meanwhile, the yes is about figures that no longer hold.
  const gigsHeld = batch;
  const seen = { in_use: body.in_use, students_in_use: body.students_in_use };
  assert.equal(seen.students_in_use, (await dbRow("SELECT batch_id FROM portal_uploads WHERE sheet='students' AND status='Active'")).batch_id);
  assert.equal((await post({ action: "commit", batch: gigsHeld, confirm: true, in_use: seen.in_use })).status, 409, "a yes that names only the gigs sheet");
  batch = await stage("students", studentsMap, nineteen.slice(0, 19));
  assert.equal((await post({ action: "commit", batch })).status, 200, "the same students again: replaced at once");
  answer = await post({ action: "commit", batch: gigsHeld, confirm: true, ...seen });
  assert.equal(answer.status, 409);
  body = await answer.json();
  assert.deepEqual([body.changed, body.in_use, body.students_in_use], [true, seen.in_use, batch], "asked again, against the students sheet in use now");
  assert.equal(Number((await dbRow("SELECT count(*) n FROM portal_gigs WHERE batch_id=?", seen.in_use)).n), 10, "the gigs sheet in use is untouched");
  batch = gigsHeld;
  assert.equal((await (await post({ action: "cancel", batch })).json()).ok, true);
  // The next export of the same gigs, no worse matched than the one in use, replaces at once.
  batch = await stage("gigs", gigsMap, [...ten, gig(11, "CMP-2")]);
  answer = await post({ action: "commit", batch });
  assert.equal(answer.status, 200, "three unmatched gigs of eleven is a smaller share than three of ten");
  assert.equal((await dbRow("SELECT status FROM portal_uploads WHERE batch_id=?", batch)).status, "Active");
  batch = await stage("gigs", gigsMap, ten);
  assert.equal((await post({ action: "commit", batch, ...(await portalYes(batch)) })).status, 200);

  // The two sheets are checked against each other: gigs whose student the
  // students sheet does not have, and how far apart the two were uploaded.
  const page = async () => (await portal.GET(new Request("https://test.local/api/portal"))).json();
  let shown = await page();
  assert.equal(shown.sheetCheck.orphan_gigs, 3);
  assert.ok(shown.sheetCheck.apart_hours < 1, JSON.stringify(shown.sheetCheck));
  await dbExec("UPDATE portal_uploads SET committed_at=? WHERE sheet='gigs' AND status='Active'", new Date(Date.now() - 8 * 3600000).toISOString());
  shown = await page();
  assert.ok(shown.sheetCheck.apart_hours >= 7.9 && shown.sheetCheck.apart_hours <= 8.1, JSON.stringify(shown.sheetCheck));
});

test("the remembered portal mapping is set by Project Operations and administrators only (25 Dec 2026)", async () => {
  await dbExec("DELETE FROM rate_limits");
  const portal = await route("portal");
  const send = async (body) =>
    (await portal.POST(new Request("https://test.local/api/portal", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }))).json();
  const remembered = async () => JSON.parse((await dbRow("SELECT mapping FROM import_mappings WHERE module='portal_students' AND name='DEPI portal export'")).mapping);
  current = { id: "owner", email: "owner@example.com" };
  const before = await remembered();
  // A supervisor's own mapping serves their upload and is kept on its row; the shared one stays.
  current = { id: "portal-supervisor-login", email: "portal-supervisor@example.com" };
  const theirs = { "Portal No": "portal_id", Mail: "email" };
  let begun = await send({ action: "begin", sheet: "students", mapping: theirs, total: 1, file_name: "supervisor.xlsx" });
  assert.ok(begun.batch, JSON.stringify(begun));
  assert.equal(begun.mapping_remembered, false);
  assert.deepEqual(JSON.parse((await dbRow("SELECT mapping FROM portal_uploads WHERE batch_id=?", begun.batch)).mapping), theirs);
  assert.deepEqual(await remembered(), before, "the shared mapping is not overwritten");
  assert.equal((await (await portal.GET(new Request("https://test.local/api/portal"))).json()).setsMapping, false);
  assert.equal((await send({ action: "cancel", batch: begun.batch })).ok, true);
  // Project Operations (without the administrator role) sets it for everyone.
  current = { id: "ops-only-login", email: "ops-only@example.com" };
  const ops = { "Student No": "portal_id", "E-mail": "email", Final: "final_status" };
  begun = await send({ action: "begin", sheet: "students", mapping: ops, total: 1, file_name: "ops.xlsx" });
  assert.equal(begun.mapping_remembered, true, JSON.stringify(begun));
  assert.deepEqual(await remembered(), ops);
  assert.equal((await send({ action: "cancel", batch: begun.batch })).ok, true);
  // And so does an administrator.
  current = { id: "owner", email: "owner@example.com" };
  begun = await send({ action: "begin", sheet: "students", mapping: before, total: 1, file_name: "admin.xlsx" });
  assert.equal(begun.mapping_remembered, true);
  assert.deepEqual(await remembered(), before);
  assert.equal((await send({ action: "cancel", batch: begun.batch })).ok, true);
  assert.equal((await (await portal.GET(new Request("https://test.local/api/portal"))).json()).setsMapping, true);
});

test("the spreadsheet import refuses gigs and evidence, and a contact needs no screenshot (25 Dec 2026)", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  // Refused at the door with the words /api/operations uses, not after a whole sheet is checked.
  for (const kind of ["gigs", "evidence"]) {
    const refused = await importPost({ module: kind, rows: [{ student_id: "S10001" }] });
    assert.match(refused.error, /Gigs now come from the portal sheets/, kind);
  }
  const contact = { student_id: "S10001", channel: "WhatsApp", outcome: "Responded", occurred_at: new Date().toISOString(), next_action: "Follow up", owner: "owner", due: "2027-01-01T00:00:00Z" };
  // The template's own row: a proof_id column left empty.
  let preview = await importPost({ module: "contacts", rows: [{ ...contact, proof_id: "", notes: "" }] });
  assert.equal(preview.error, undefined, preview.error);
  assert.deepEqual([preview.rows[0].status, preview.rows[0].errors], ["Ready", []]);
  // And without the column at all. What is still required is still asked for.
  preview = await importPost({ module: "contacts", rows: [contact, { ...contact, outcome: "" }] });
  assert.equal(preview.rows[0].status, "Ready");
  assert.deepEqual(preview.rows[1].errors.map((e) => e.field), ["outcome"]);
  assert.ok(preview.columns.includes("proof_id"), "the column is still allowed");
});

test("the Accounts password list is logged once per person per ten minutes, not once per reload", async () => {
  // The screen asked for the whole list on every page reload and each ask wrote a row:
  // 13,077 of 54,711 rows on the live system by 28 December 2026.
  const api = await route("credentials");
  const list = async () => {
    const r = await api.POST(new Request("https://test.local/api/credentials", { method: "POST", body: JSON.stringify({ action: "list" }) }));
    assert.equal(r.status, 200, JSON.stringify(await r.clone().json().catch(() => ({}))));
  };
  globalThis.__testEnv.CREDENTIAL_ENCRYPTION_KEY = "a".repeat(64);
  current = { id: "owner", email: "owner@example.com" };
  const rows = async () => Number((await dbRow("SELECT count(*) n FROM audit_events WHERE action='Account passwords listed'")).n);
  const before = await rows();
  // Earlier tests in this file already listed as this person a moment ago, so the first listing is made
  // eleven minutes "later" than any of them: nothing is inside its ten minutes, so it writes a row.
  const realNow = Date.now;
  Date.now = () => realNow() + 11 * 60000;
  try {
    await list();
  } finally {
    Date.now = realNow;
  }
  assert.equal((await rows()) - before, 1, "a listing with nothing in the last ten minutes writes a row");
  for (let i = 0; i < 3; i++) await list();
  assert.equal((await rows()) - before, 1, "three more inside the next ten minutes write nothing");
});

test("Team activity counts the staff's actions from the log, for the administrators only, with no record or personal detail (28 Dec 2026)", async () => {
  await dbExec("DELETE FROM rate_limits");
  const activity = await route("team-activity");
  // Ten saves of one record by one person inside one minute: rework and a burst at once.
  const minute = Math.floor((Date.now() - 60 * 60 * 1000) / 60000) * 60000;
  for (let i = 0; i < 10; i++)
    await dbExec(
      "INSERT INTO audit_events(id,actor,action,entity_id,previous,value,reason,request_id,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
      "EV-TA-PROBE-" + i, "staff-sara", "Team activity probe", "SES-TA-PROBE", JSON.stringify({ note: "old words" }), JSON.stringify({ email: "x@example.invalid", national_id: "29801011234567" }), "private reason", "REQ-TA-PROBE-" + i, new Date(minute + i * 4000).toISOString(),
    );
  current = { id: "owner", email: "owner@example.com" };
  const keysIn = (v, out = new Set()) => {
    if (Array.isArray(v)) v.forEach((x) => keysIn(x, out));
    else if (v && typeof v === "object")
      for (const [k, x] of Object.entries(v)) {
        out.add(k);
        keysIn(x, out);
      }
    return out;
  };
  for (const period of ["7d", "30d", "round", "nonsense"]) {
    const response = await activity.GET(new Request("https://test.local/api/team-activity?period=" + period));
    const r = await response.json();
    assert.equal(response.status, 200, r.error);
    assert.equal(r.period, period === "nonsense" ? "30d" : period);
    const f = r.figures;
    for (const k of ["actions", "people", "idle_accounts", "active_accounts", "outside_actions", "outside_share", "non_staff_actions"]) assert.equal(typeof f[k], "number", k);
    assert.ok(f.actions >= 10, "the probe is counted");
    // Every way of adding them up gives the same total.
    assert.equal(r.people.reduce((n, p) => n + p.actions, 0), f.actions);
    assert.equal(r.by_role.reduce((n, x) => n + x.actions, 0), f.actions);
    assert.equal(r.kinds.reduce((n, k) => n + k.events, 0), f.actions);
    assert.equal(r.hours.length, 24);
    assert.equal(r.hours.reduce((n, h) => n + h.count, 0), f.actions, "every action falls in one Cairo hour");
    assert.equal(r.weekdays.reduce((n, d) => n + d.count, 0), f.actions);
    assert.equal(r.people.length, f.people);
    assert.equal(r.idle.length, f.idle_accounts);
    assert.ok(r.people.every((p) => p.days >= 1 && typeof p.name === "string"));
    const probe = r.kinds.find((k) => k.action === "Team activity probe");
    assert.deepEqual([probe.events, probe.people, probe.records, probe.per_record], [10, 1, 1, 10]);
    assert.deepEqual(r.rework.find((x) => x.action === "Team activity probe"), { action: "Team activity probe", records: 1, worst: 10 });
    assert.deepEqual(r.bursts.find((x) => x.action === "Team activity probe"), { action: "Team activity probe", bursts: 1, events: 10 });
    assert.equal(r.people.find((p) => p.name === "Sara Ahmed").actions >= 10, true);
    assert.ok(!r.people.some((p) => p.name === "Owner" || /demo/i.test(p.name)), "the owner's @example.com sign-in and demo accounts are left out");
    for (const k of ["open", "not_overdue", "late_1_7", "late_8_30", "late_31_plus"]) assert.equal(typeof r.waiting.tasks[k], "number", k);
    assert.equal(r.waiting.tasks.open, r.waiting.tasks.not_overdue + r.waiting.tasks.late_1_7 + r.waiting.tasks.late_8_30 + r.waiting.tasks.late_31_plus);
    assert.ok(r.waiting.notifications.unread <= r.waiting.notifications.total);
    // Counts and staff names only.
    const keys = keysIn(r);
    assert.deepEqual(["email", "national_id", "entity_id", "value", "previous", "reason", "phone"].filter((k) => keys.has(k)), []);
    const text = JSON.stringify(r);
    for (const leak of ["@", "29801011234567", "old words", "private reason", "SES-TA-PROBE", "staff-sara"]) assert.ok(!text.includes(leak), leak);
  }
  // Nobody else, and no demo sign-in.
  for (const id of ["staff-coach", "staff-sara", "staff-quality", "staff-nour", "staff-board", "staff-coach-ops", "staff-quality-lead"]) {
    current = { id, email: id + "@example.invalid" };
    const response = await activity.GET(new Request("https://test.local/api/team-activity?period=7d"));
    const refused = await response.json();
    assert.equal(response.status, 403, id);
    assert.ok(refused.error && !refused.figures, id + " does not read it");
  }
  current = { id: "DEMO-COORD", email: "demo.coordinator@example.com" };
  if (await dbRow("SELECT id FROM users WHERE id='DEMO-COORD' AND active=1")) {
    const response = await activity.GET(new Request("https://test.local/api/team-activity"));
    assert.equal(response.status, 403);
    assert.match((await response.json()).error, /demo/i);
  }
  current = { id: "owner", email: "owner@example.com" };
});

// 31 December 2026: the v2 feed route reads the sheets in use and the upload history. The same SQL runs on SQLite and on PostgreSQL here (a join to the staff table, a timestamp compared with an ISO string, the audit value read as text or as an object).
test("the Portal feed reads the sheets in use and the upload history, and the quality team is not shown them", async () => {
  await dbExec("DELETE FROM rate_limits");
  current = { id: "owner", email: "owner@example.com" };
  const portal = await route("portal");
  const feed = await route("portal-feed");
  const post = async (body) =>
    (await portal.POST(new Request("https://test.local/api/portal", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }))).json();
  const begun = await post({ action: "begin", sheet: "students", mapping: { ID: "portal_id", Email: "email", "Full Name": "full_name" }, total: 2, file_name: "feed-students.xlsx" });
  assert.ok(begun.batch, JSON.stringify(begun));
  await post({
    action: "chunk",
    batch: begun.batch,
    rows: [
      { portal_id: "FEED-P1", email: "feed-1@example.org", full_name: "Feed one" },
      { portal_id: "FEED-P2", email: "feed-2@example.org", full_name: "Feed two" },
    ],
  });
  const done = await post({ action: "commit", batch: begun.batch, ...(await portalYes(begun.batch)) });
  assert.equal(done.error, undefined, done.error);
  const read = async (query = "") => (await feed.GET(new Request("https://test.local/api/portal-feed" + query))).json();
  const plain = await read();
  assert.equal(plain.error, undefined, plain.error);
  assert.equal(plain.shown, true);
  assert.equal(plain.canUpload, true);
  assert.equal(plain.students.rows, 2);
  assert.ok(plain.students.at, "the students sheet carries the time it was committed");
  assert.equal(plain.history, undefined, "the history is only read when it is asked for");
  const full = await read("?history=1");
  assert.equal(full.error, undefined, full.error);
  assert.ok(Array.isArray(full.history) && full.history.length >= 1, "the upload is in the history");
  assert.equal(full.history[0].sheet, "students");
  assert.equal(full.history[0].rows, 2);
  assert.ok(Number.isFinite(Date.parse(full.history[0].at)), "the history time is a date");
  assert.doesNotMatch(JSON.stringify(full), /feed-1@example\.org|FEED-P1/, "no student's details travel in the feed");
  await dbExec("DELETE FROM rate_limits");
  current = { id: "staff-quality-lead", email: "staff-quality-lead@example.invalid" };
  assert.deepEqual(await read("?history=1"), { shown: false }, "the quality team is not shown when the sheets were uploaded or by whom");
  current = { id: "owner", email: "owner@example.com" };
});
