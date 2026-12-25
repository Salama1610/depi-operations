import test, { after } from "node:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import { build } from "esbuild";
import { proofKey } from "../lib/domain/portal-review.ts";
import { proofHref } from "../lib/portal-proof-link.ts";

// Three gates that disagreed with the screens in front of them, as fixed on
// 25 December 2026: the POH upload (/api/files), the portal proof opener
// (/api/portal-proof) and the reports figures (/api/reports). Each is called
// here as each kind of person, on the in-memory database the integration
// suite uses, with made-up people and students.

const testDirectory = fs.mkdtempSync(join(tmpdir(), "depi-access-gates-"));
after(() => fs.rmSync(testDirectory, { recursive: true, force: true }));

const sqlite = new DatabaseSync(":memory:");
sqlite.exec("PRAGMA foreign_keys=ON");
for (const file of fs.readdirSync("drizzle").filter((f) => f.endsWith(".sql")).sort()) sqlite.exec(fs.readFileSync("drizzle/" + file, "utf8"));

let current = { id: "admin-1", email: "admin-1@example.com" };
const as = (id) => {
  current = { id, email: id.toLowerCase() + "@example.com" };
};
globalThis.__testSupabaseUser = () => ({ id: current.id, email: current.email, user_metadata: { full_name: current.email } });
const supabaseAuthMock = {
  name: "test-supabase-auth",
  setup(b) {
    b.onResolve({ filter: /supabase\/server$/ }, () => ({ path: "supabase-server", namespace: "auth-mock" }));
    b.onLoad({ filter: /.*/, namespace: "auth-mock" }, () => ({
      contents: "export const getSupabaseUser=async()=>globalThis.__testSupabaseUser();export const isSupabaseConfigured=()=>true;export const createSupabaseServerClient=async()=>({auth:{}})",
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
/** The file store: remembers what was put, so a test can see an upload arrived. */
const stored = new Map();
const BUCKET = {
  async put(key, value) {
    stored.set(key, value);
    return { key };
  },
  async get() {
    return null;
  },
  async delete(key) {
    stored.delete(key);
  },
};
globalThis.__testEnv = { DB, BUCKET, LOCAL_DATA_FALLBACK: "1" };
globalThis.__testHeaders = () => new Headers();
const row = (sql, ...args) => sqlite.prepare(sql).get(...args) || null;
const exec = (sql, ...args) => sqlite.prepare(sql).run(...args);

async function route(name) {
  const output = join(testDirectory, "route-" + name + ".mjs");
  await build({
    entryPoints: ["app/api/" + name + "/route.ts"],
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

// The people: one of each kind the three gates tell apart. All made up.
const person = (id, roles, team = null) =>
  exec("INSERT INTO users(id,email,name,roles,scopes,active,team) VALUES(?,?,?,?,?,1,?)", id, id.toLowerCase() + "@example.com", "Test " + id, JSON.stringify(roles), "[]", team);
person("admin-1", ["Operations Systems / Admin"]);
person("po-1", ["Project Operations"]);
person("hb-1", ["Higher Board"]);
person("coachops-1", ["Coach Operations"]);
person("coachops-2", ["Coach Operations"]);
person("sup-a", ["Team Supervisor"], "Target Team");
person("sup-b", ["Team Supervisor"], "Target Team");
person("coord-a", ["Operations Coordinator"], "Target Team");
person("coord-b", ["Operations Coordinator"], "Target Team");
person("coach-a", ["Coach"]);
person("coach-b", ["Coach"]);
person("coach-portal", ["Coach"]);
person("ql-1", ["Quality Lead"]);
person("qm-1", ["Quality Member"]);
person("norole-1", []);
person("DEMO-COORD", ["Operations Coordinator"], "Service Team");

const at = "2026-12-01T09:00:00.000Z";
exec("INSERT INTO policies(id,name,status,config,created_by,created_at) VALUES('R5-test','Round 5','Active','{}','admin-1',?)", at);
const group = (id, coordinator, supervisor, coach) =>
  exec(
    "INSERT INTO groups(id,name,track,provider,coordinator,supervisor,coach,pathway,start_date,status,policy_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
    id, "Group " + id, "Graphic Design", "Test Provider", coordinator, supervisor, coach, "Freelancing", "2026-10-01", "Active", "R5-test",
  );
group("GA", "coord-a", "sup-a", "coach-a");
group("GB", "coord-b", "sup-b", "coach-b");
const student = (id, groupId) => exec("INSERT INTO students(id,name,group_id,email,created_at) VALUES(?,?,?,?,?)", id, "Student " + id, groupId, id.toLowerCase() + "@example.com", at);
student("SA1", "GA");
student("SB1", "GB");
// A client account with coachops-2 written on it as its coordinator.
exec("INSERT INTO accounts(id,platform,label,status,credits,coordinator_id) VALUES('ACC-T1','Kafeel','test-account@example.com','Available',0,'coachops-2')");

const png = () => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])], "poh.png", { type: "image/png" });

test("an order's proof is uploaded by the people who may record the order, and nobody else", async () => {
  const files = await route("files");
  const upload = async (who, studentId) => {
    as(who);
    const f = new FormData();
    f.append("file", png());
    f.append("purpose", "poh");
    f.append("student_id", studentId);
    const r = await files.POST(new Request("https://test.local/api/files", { method: "POST", body: f }));
    return { status: r.status, ...(await r.json()) };
  };
  const refused = /uploaded by the people who record the order/;

  // The supervisor is offered the order dialog and may record the order; the old list refused their screenshot.
  const supervisor = await upload("sup-a", "SA1");
  assert.equal(supervisor.error, undefined, supervisor.error);
  assert.ok(supervisor.id, "the upload is recorded");
  const saved = row("SELECT student_id,recorder FROM attachments WHERE id=?", supervisor.id);
  assert.deepEqual({ ...saved }, { student_id: "SA1", recorder: "sup-a" });
  assert.equal(row("SELECT count(*) n FROM audit_events WHERE entity_id=? AND action='Screenshot uploaded'", supervisor.id).n, 1, "with its audit row");
  assert.equal(stored.size, 1, "and the file is stored");

  for (const who of ["coord-a", "po-1", "hb-1", "admin-1"]) {
    const r = await upload(who, "SA1");
    assert.equal(r.error, undefined, `${who}: ${r.error}`);
  }
  // Written on a client account as its coordinator: they may record that account's orders, so they may upload.
  assert.equal((await upload("coachops-2", "SA1")).error, undefined);

  // The retired flow's roles: a coach and the Quality Lead could upload, and have no order to attach it to.
  for (const who of ["coach-a", "ql-1", "qm-1", "coachops-1", "norole-1"]) {
    const r = await upload(who, "SA1");
    assert.match(r.error || "", refused, who);
    assert.equal(r.status, 400, who);
  }
  // The scope check stays: a coordinator uploads for their own students only.
  assert.match((await upload("coord-a", "SB1")).error, /not found within your assigned scope/);
  assert.match((await upload("sup-a", "SB1")).error, /not found within your assigned scope/);
  // And only a POH is taken, as before.
  as("coord-a");
  const other = new FormData();
  other.append("file", png());
  other.append("purpose", "gig");
  other.append("student_id", "SA1");
  assert.match((await (await files.POST(new Request("https://test.local/api/files", { method: "POST", body: other }))).json()).error, /Only the POH/);
  assert.equal(row("SELECT count(*) n FROM attachments").n, 6, "nothing was stored for anyone refused");
});

test("the reports figures answer the people the Reports tab is shown to, and nobody else", async () => {
  exec("DELETE FROM rate_limits");
  const reports = await route("reports");
  const get = async (who, query = "from=&to=") => {
    as(who);
    const r = await reports.GET(new Request("https://test.local/api/reports?" + query));
    return { status: r.status, body: r.headers.get("content-type")?.includes("json") ? await r.json() : await r.text() };
  };
  for (const who of ["sup-a", "po-1", "coachops-1", "hb-1", "admin-1"]) {
    const r = await get(who);
    assert.equal(r.status, 200, `${who}: ${JSON.stringify(r.body).slice(0, 200)}`);
    assert.ok(r.body.activity && Array.isArray(r.body.groups), who + " gets the figures");
  }
  // Before, any signed-in member of staff got the figures of everything in their scope by typing the address.
  for (const who of ["coord-a", "coach-a", "ql-1", "qm-1", "norole-1"]) {
    const r = await get(who);
    assert.equal(r.status, 400, who);
    assert.match(r.body.error, /role does not permit/, who);
    assert.equal(r.body.activity, undefined, who);
  }
  // A supervisor still gets only their own groups' figures.
  assert.deepEqual((await get("sup-a")).body.groups.map((g) => g.group_id ?? g.id), ["GA"]);
  // Exporting keeps its own, narrower list: Higher Board reads the figures and does not export them.
  const board = await get("hb-1", "format=csv&from=&to=");
  assert.equal(board.status, 400);
  assert.match(board.body.error, /Importing and exporting spreadsheets/);
  assert.equal((await get("sup-a", "format=csv&from=&to=")).status, 200);
});

test("a portal proof opens for the people whose screens link to it, and a coordinator or coach opens only their own students'", async () => {
  exec("DELETE FROM rate_limits");
  const proofs = await route("portal-proof");
  // The two sheets in use: SA1 and SB1 are on the portal, each with a gig and its proof.
  exec("INSERT INTO portal_uploads(id,sheet,batch_id,status,rows_total,uploaded_by,created_at,committed_at) VALUES('PUP-S','students','PB-S','Active',2,'po-1',?,?)", at, at);
  exec("INSERT INTO portal_uploads(id,sheet,batch_id,status,rows_total,uploaded_by,created_at,committed_at) VALUES('PUP-G','gigs','PB-G','Active',4,'po-1',?,?)", at, at);
  exec("INSERT INTO portal_students(id,batch_id,student_id,portal_id,full_name) VALUES('PS-A','PB-S','SA1','PORTAL-A','Student SA1')");
  exec("INSERT INTO portal_students(id,batch_id,student_id,portal_id,full_name) VALUES('PS-B','PB-S','SB1','PORTAL-B','Student SB1')");
  const base = "https://depi-green.s3.eu-west-2.amazonaws.com/media/status_proof_screenshot/";
  const proofA = base + "Gig_A1.pdf";
  const proofB = base + "Gig_B1.pdf";
  // As a sheet cell can hold it: a space and Arabic letters, which the browser rewrites in the link.
  const proofArabic = "https://depiback.eyouthlearning.com/media/status_proof_screenshot/لقطة شاشة A1.png";
  // A gig whose own link is a file on the portal; the duplicates lists link it the same way.
  const gigFileA = "https://depiback.eyouthlearning.com/media/gig_files/Work_A1.pdf";
  const gig = (id, portalStudent, proof, url = "https://khamsat.com/service/" + id) =>
    exec(
      "INSERT INTO portal_gigs(id,batch_id,portal_gig_id,portal_student_id,title,url,proof_url,proof_key) VALUES(?,?,?,?,?,?,?,?)",
      "PGG-" + id, "PB-G", id, portalStudent, "Gig " + id, url, proof, proofKey({ proof_url: proof, portal_gig_id: id }),
    );
  gig("A1", "PORTAL-A", proofA);
  gig("A2", "PORTAL-A", proofArabic);
  gig("A3", "PORTAL-A", null, gigFileA);
  gig("B1", "PORTAL-B", proofB);
  // The portal names coach-portal the coach of GB, whose coach here is coach-b.
  exec("INSERT INTO portal_coaches(group_id,coach_name,coach_email,coach_user_id,uploaded_by,uploaded_at) VALUES('GB','Test coach','coach-portal@example.com','coach-portal','po-1',?)", at);

  const asked = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    asked.push(String(input));
    return new Response("x", { status: 206 });
  };
  // The link exactly as the pages build it (lib/portal-proof-link).
  const open = async (who, link) => {
    as(who);
    asked.length = 0;
    const r = await proofs.GET(new Request("https://test.local" + proofHref(link)));
    return { status: r.status, location: r.headers.get("location"), error: r.status === 302 ? null : (await r.json()).error, fetched: asked.length };
  };
  const notTheirs = /not on a gig of one of your students/;
  try {
    // A coordinator: their own students' proofs, however the sheet wrote the link.
    for (const link of [proofA, proofArabic, gigFileA]) {
      const r = await open("coord-a", link);
      assert.equal(r.status, 302, `${link}: ${r.error}`);
      assert.equal(r.location, new URL(link).href);
    }
    // Another coordinator's student, or a path that is on no gig of theirs: refused before anything is fetched.
    for (const link of [proofB, base + "Somebody_elses.pdf", base + "gig_a1.pdf.bak"]) {
      const r = await open("coord-a", link);
      assert.equal(r.status, 400, link);
      assert.match(r.error, notTheirs);
      assert.equal(r.fetched, 0, "nothing is fetched for a refusal");
    }
    assert.equal((await open("coord-b", proofB)).status, 302);
    assert.match((await open("coord-b", proofA)).error, notTheirs);

    // A coach: the gigs of their groups here, and of the groups the portal names them the coach of.
    assert.equal((await open("coach-a", proofA)).status, 302);
    assert.match((await open("coach-a", proofB)).error, notTheirs);
    assert.equal((await open("coach-b", proofB)).status, 302);
    assert.equal((await open("coach-portal", proofB)).status, 302, "the portal's coach for the group");
    assert.match((await open("coach-portal", proofA)).error, notTheirs);

    // The people who read the whole cohort on the portal view open any proof, in the sheet or not
    // (the quality team's queue keeps proofs a later sheet dropped).
    for (const who of ["admin-1", "po-1", "hb-1", "coachops-1", "sup-a", "ql-1", "qm-1"]) {
      assert.equal((await open(who, proofB)).status, 302, who);
      assert.equal((await open(who, base + "Left_the_sheet.pdf")).status, 302, who);
    }

    // No role, no proof screen; and a demo sign-in never reaches real students' files.
    const nobody = await open("norole-1", proofA);
    assert.match(nobody.error, /role does not permit/);
    assert.equal(nobody.fetched, 0);
    const demo = await open("DEMO-COORD", proofA);
    assert.equal(demo.status, 400);
    assert.match(demo.error, /not available in the demo/);
    assert.equal(demo.fetched, 0);

    // Still only the portal's own file servers, for everyone.
    as("admin-1");
    asked.length = 0;
    const elsewhere = await proofs.GET(new Request("https://test.local/api/portal-proof?link=" + encodeURIComponent("https://example.org/anything.pdf")));
    assert.equal(elsewhere.status, 400);
    assert.match((await elsewhere.json()).error, /ministry portal/);
    assert.equal(asked.length, 0);

    // With no sheet in use there is nothing of theirs to open.
    exec("UPDATE portal_uploads SET status='Replaced' WHERE sheet='gigs'");
    assert.match((await open("coord-a", proofA)).error, notTheirs);
    assert.equal((await open("ql-1", proofA)).status, 302);
  } finally {
    globalThis.fetch = realFetch;
  }
});
