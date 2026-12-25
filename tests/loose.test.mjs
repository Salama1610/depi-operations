import test, { after } from "node:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import { build } from "esbuild";

// Two small corrections, tried through the routes themselves on the in-memory
// database the integration suite uses, with made-up people (25 December 2026):
//
//   - the single-task action and the tasks import take a task's priority from
//     the same rule as the bulk-task action: Normal, High or Urgent, Critical
//     stored as Urgent, anything else refused;
//   - the password-reset request is limited per address, per day and per network
//     address, and answers the same for an address that is registered and one
//     that is not.

const testDirectory = fs.mkdtempSync(join(tmpdir(), "depi-loose-"));
after(() => fs.rmSync(testDirectory, { recursive: true, force: true }));

const sqlite = new DatabaseSync(":memory:");
sqlite.exec("PRAGMA foreign_keys=ON");
for (const file of fs.readdirSync("drizzle").filter((f) => f.endsWith(".sql")).sort()) sqlite.exec(fs.readFileSync("drizzle/" + file, "utf8"));

let current = { id: "po-1", email: "po-1@example.com" };
globalThis.__testSupabaseUser = () => ({ id: current.id, email: current.email, user_metadata: { full_name: current.email } });
// The reset emails the sign-in service was asked to send, so a test can see which requests got through.
globalThis.__resetEmails = [];
const supabaseAuthMock = {
  name: "test-supabase-auth",
  setup(b) {
    b.onResolve({ filter: /supabase\/server$/ }, () => ({ path: "supabase-server", namespace: "auth-mock" }));
    b.onLoad({ filter: /.*/, namespace: "auth-mock" }, () => ({
      contents:
        "export const getSupabaseUser=async()=>globalThis.__testSupabaseUser();export const isSupabaseConfigured=()=>true;" +
        "export const createSupabaseServerClient=async()=>({auth:{resetPasswordForEmail:async(email)=>{globalThis.__resetEmails.push(email);return{data:{},error:null}}}})",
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
const DB = {
  prepare: query,
  async batch(jobs) {
    sqlite.exec("BEGIN");
    try {
      const r = [];
      for (const j of jobs) r.push(/^SELECT/i.test(j.sql.trim()) ? await j.all() : await j.run());
      sqlite.exec("COMMIT");
      return r;
    } catch (e) {
      sqlite.exec("ROLLBACK");
      throw e;
    }
  },
};
globalThis.__testEnv = { DB, BUCKET: {}, LOCAL_DATA_FALLBACK: "1" };
globalThis.__testHeaders = () => new Headers();
const row = (sql, ...args) => sqlite.prepare(sql).get(...args) || null;
const exec = (sql, ...args) => sqlite.prepare(sql).run(...args);

async function route(path) {
  const output = join(testDirectory, "route-" + path.replace(/\W+/g, "-") + ".mjs");
  await build({
    entryPoints: ["app/api/" + path + "/route.ts"],
    bundle: true,
    platform: "node",
    format: "esm",
    outfile: output,
    logLevel: "silent",
    plugins: [
      { name: "native-sharp", setup: (b) => b.onResolve({ filter: /^sharp$/ }, () => ({ path: import.meta.resolve("sharp"), external: true })) },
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
  return import(pathToFileURL(output).href);
}

exec("INSERT INTO users(id,email,name,roles,scopes,active,team) VALUES(?,?,?,?,?,1,NULL)", "po-1", "po-1@example.com", "Test Operations", JSON.stringify(["Project Operations"]), "[]");

const dueAt = "2027-01-20T10:00:00.000Z";
const taskNamed = (title) => row("SELECT priority,owner,status FROM tasks WHERE title=?", title);

test("a single task takes its priority from the one rule: nothing is Normal, Critical is Urgent, any other word is refused", async () => {
  const operations = await route("operations");
  const create = async (title, priority) => {
    const body = { action: "task", title, due: dueAt, category: "Follow-up" };
    if (priority !== undefined) body.priority = priority;
    const r = await operations.POST(new Request("https://test.local/api/operations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
    return { status: r.status, ...(await r.json()) };
  };
  for (const priority of ["Normal", "High", "Urgent"]) {
    const made = await create("Task " + priority, priority);
    assert.equal(made.error, undefined, made.error);
    assert.equal(taskNamed("Task " + priority).priority, priority);
  }
  assert.equal((await create("Task with nothing chosen")).error, undefined);
  assert.equal(taskNamed("Task with nothing chosen").priority, "Normal", "the default is unchanged");
  assert.equal((await create("Task with an empty priority", "")).error, undefined);
  assert.equal(taskNamed("Task with an empty priority").priority, "Normal");
  assert.equal((await create("Task from the older word", "Critical")).error, undefined);
  assert.equal(taskNamed("Task from the older word").priority, "Urgent");

  const before = row("SELECT count(*) n FROM tasks").n;
  for (const refused of ["urgent", "P1", "Whenever", "Low", 3]) {
    const made = await create("Refused " + refused, refused);
    assert.equal(made.status, 400, String(refused));
    assert.equal(made.error, "Choose a priority: Normal, High or Urgent.");
  }
  assert.equal(row("SELECT count(*) n FROM tasks").n, before, "a refused task is not written");
});

test("the tasks import reaches the same rule: a sheet row with a made-up priority is rejected, Critical is stored as Urgent", async () => {
  const importApi = await route("import");
  const rows = [
    { title: "Sheet task High", owner: "po-1", due: dueAt, priority: "High" },
    { title: "Sheet task Critical", owner: "po-1", due: dueAt, priority: "Critical" },
    { title: "Sheet task no priority", owner: "po-1", due: dueAt },
    { title: "Sheet task P1", owner: "po-1", due: dueAt, priority: "P1" },
  ];
  const send = async (payload) =>
    (await importApi.POST(new Request("https://test.local/api/import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }))).json();
  const result = await send({ module: "tasks", rows, confirm: true, batch_id: "IMPORT-TASKS-LOOSE" });
  assert.equal(result.error, undefined, result.error);
  assert.equal(result.created, 3);
  assert.equal(result.rejected, 1);
  assert.equal(taskNamed("Sheet task High").priority, "High");
  assert.equal(taskNamed("Sheet task Critical").priority, "Urgent");
  assert.equal(taskNamed("Sheet task no priority").priority, "Normal");
  assert.equal(taskNamed("Sheet task P1"), null);
  assert.match(result.errors[0].error, /Choose a priority: Normal, High or Urgent/);
  assert.equal(result.errors[0].row, 5, "the error names the sheet row (the header is row 1)");
});

// ---- Password-reset requests ---------------------------------------------------

test("password-reset requests are limited, and a refusal reads the same for an address that is registered and one that is not", async () => {
  // A registered student and an address nobody has, both made up.
  exec("INSERT INTO users(id,email,name,roles,scopes,active) VALUES(?,?,?,?,?,1)", "reg-1", "registered@example.com", "Registered Person", "[]", "[]");
  const reset = await route("auth/reset");
  const ask = async (email, address = "10.0.0.1", extra = {}) => {
    const r = await reset.POST(
      new Request("https://test.local/api/auth/reset", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-real-ip": address, ...extra },
        body: JSON.stringify({ email }),
      }),
    );
    return { status: r.status, ...(await r.json()) };
  };
  const sent = () => globalThis.__resetEmails.length;
  const sameAnswer = "If this email is registered, a reset link is on its way.";

  // The first three requests from one address for one email go through, and look the same whoever the email belongs to.
  for (const email of ["registered@example.com", "nobody-here@example.com"]) {
    const answers = [];
    for (let i = 0; i < 3; i++) answers.push(await ask(email, "10.0.0.1"));
    assert.deepEqual(answers.map((a) => [a.status, a.message]), [[200, sameAnswer], [200, sameAnswer], [200, sameAnswer]], email);
  }
  assert.equal(sent(), 6);

  // The fourth is refused, with the same words, whether or not the email exists, and no email is asked for.
  const registered = await ask("registered@example.com", "10.0.0.1");
  const unknown = await ask("nobody-here@example.com", "10.0.0.1");
  assert.equal(registered.status, 429);
  assert.deepEqual(registered, unknown);
  assert.equal(registered.error, "Too many reset requests. Wait a while and try again.");
  assert.equal(sent(), 6);
  // Case and spaces do not give a fresh count: the address is read the way the route reads it.
  assert.equal((await ask("  Registered@Example.com ", "10.0.0.1")).status, 429);

  // Another person at another address is not held up by it.
  assert.equal((await ask("someone-else@example.com", "10.0.0.2")).status, 200);
  assert.equal(sent(), 7);

  // The same email from other network addresses is capped for the day (20), so one stranger cannot flood a person's inbox.
  let answered = 0;
  for (let i = 0; i < 40; i++) {
    const r = await ask("victim@example.com", "10.1.0." + i);
    if (r.status === 200) answered++;
    else assert.equal(r.status, 429);
  }
  assert.equal(answered, 20);
  assert.equal(sent(), 7 + 20);

  // One network address cannot spray many addresses (100 in 15 minutes); a whole hub shares one, so the limit is loose.
  let fromOneAddress = 0;
  for (let i = 0; i < 130; i++) if ((await ask("person" + i + "@example.com", "10.9.9.9")).status === 200) fromOneAddress++;
  assert.equal(fromOneAddress, 100);

  // A request with no address, or one too long to be an address, is refused without counting and without an email.
  const before = sent();
  assert.equal((await ask("", "10.7.7.7")).status, 400);
  assert.equal((await ask("a".repeat(250) + "@example.com", "10.7.7.7")).status, 400);
  assert.equal(sent(), before);
  assert.equal(row("SELECT count(*) n FROM rate_limits WHERE id LIKE 'reset%10.7.7.7%'").n, 0);
});

test("a database that is down is an error, not a limit", async () => {
  const reset = await route("auth/reset");
  const broken = globalThis.__testEnv.DB;
  globalThis.__testEnv.DB = { prepare: () => { throw new Error("The database is unavailable."); }, batch: async () => { throw new Error("The database is unavailable."); } };
  const quiet = console.error;
  console.error = () => {};
  try {
    const r = await reset.POST(
      new Request("https://test.local/api/auth/reset", { method: "POST", headers: { "Content-Type": "application/json", "x-real-ip": "10.5.5.5" }, body: JSON.stringify({ email: "anyone@example.com" }) }),
    );
    assert.equal(r.status, 500);
    assert.equal((await r.json()).error, "Password reset is temporarily unavailable.");
  } finally {
    console.error = quiet;
    globalThis.__testEnv.DB = broken;
  }
});
