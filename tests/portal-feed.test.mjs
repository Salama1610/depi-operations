import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { build } from "esbuild";
import {
  addedAndGone,
  changeFeed,
  compareGigsFile,
  compareStudentsFile,
  historyLine,
  mappedRows,
  portalAsOf,
  portalTotals,
  sheetKindOf,
  sheetsApart,
} from "../lib/domain/portal-feed.ts";

// The Portal feed (31 December 2026, slice "feed"): the rules first, then the
// read-only route against its own small SQLite database. The clock is pinned;
// every name, address and file here is made up.

const NOW = Date.parse("2026-12-31T12:00:00.000Z");
const realNow = Date.now;
Date.now = () => NOW;
after(() => {
  Date.now = realNow;
});
const H = 3600000;
const ago = (ms) => new Date(NOW - ms).toISOString();

// ---- The rules ------------------------------------------------------------------

test("the data is as of the OLDER sheet; null when nothing was uploaded", () => {
  assert.deepEqual(portalAsOf({ at: ago(1 * H), by: "Mona Example" }, { at: ago(5 * H), by: "Hany Sample" }), { at: ago(5 * H), by: "Hany Sample", sheet: "gigs", both: true });
  assert.deepEqual(portalAsOf({ at: ago(2 * H), by: "Mona Example" }, null), { at: ago(2 * H), by: "Mona Example", sheet: "students", both: false });
  assert.equal(portalAsOf(null, { at: null }), null);
});

test("two sheets apart: only over 6 hours, naming the older one", () => {
  assert.equal(sheetsApart(ago(0), ago(6 * H)), null, "exactly 6 hours is not over the limit");
  assert.deepEqual(sheetsApart(ago(0), ago(9 * H)), { older: "gigs", newer: "students", hours: 9, days: 0 });
  assert.deepEqual(sheetsApart(ago(50 * H), ago(0)), { older: "students", newer: "gigs", hours: 50, days: 2 });
  assert.equal(sheetsApart(null, ago(0)), null);
});

test("which sheet a file is, from its headings", () => {
  assert.equal(sheetKindOf(["ID", "Student ID", "Title", "Status"]), "gigs");
  assert.equal(sheetKindOf(["ID", "Email", "Full Name", "Final Status"]), "students");
  assert.equal(sheetKindOf(["Something", "Else"]), null);
});

const mapping = { ID: "portal_id", Email: "email", "Final Status": "final_status", "Approved Gigs": "approved_gigs", Ignored: "" };
const fileStudents = [
  { ID: "P-1", Email: "nour@example.com", "Final Status": "Graduated", "Approved Gigs": "3", Ignored: "x" },
  { ID: "P-2", Email: "karim@example.com", "Final Status": "In Progress", "Approved Gigs": "1" },
  { ID: "", Email: "no-id@example.com" },
];
const inUseStudents = [
  { portal_id: "P-1", email: "nour@example.com", final_status: "Graduated", approved_gigs: 3 },
  { portal_id: "P-2", email: "karim@example.com", final_status: "In Progress", approved_gigs: 1 },
];

test("the columns are renamed to the fields they fill, as the upload sends them", () => {
  assert.deepEqual(mappedRows([fileStudents[0]], mapping), [{ portal_id: "P-1", email: "nour@example.com", final_status: "Graduated", approved_gigs: "3" }]);
});

test("a students file identical to the sheet in use is recognised; a changed one is counted", () => {
  const same = compareStudentsFile(mappedRows(fileStudents, mapping), inUseStudents, 2, { file: "Students.xlsx", inUse: "students.xlsx" });
  assert.equal(same.identical, true);
  assert.equal(same.rowsFile, 2, "the row with no ID is not stored, so not counted");
  assert.equal(same.sameName, true, "the name is compared without case");
  const changed = compareStudentsFile(
    mappedRows([{ ...fileStudents[0] }, { ...fileStudents[1], "Final Status": "Graduated" }, { ID: "P-3", Email: "laila@example.com" }], mapping),
    inUseStudents.concat([{ portal_id: "P-9", final_status: "Withdrawn" }]),
    3,
  );
  assert.deepEqual([changed.added, changed.gone, changed.changed, changed.identical], [1, 1, 1, false]);
  const first = compareStudentsFile(mappedRows(fileStudents, mapping), null, null);
  assert.deepEqual([first.rowsInUse, first.identical], [null, false], "nothing in use: nothing to compare");
});

const gigMapping = { ID: "portal_gig_id", "Student ID": "portal_student_id", Status: "status", "Auditor Status": "auditor_status" };
const fileGigs = [
  { ID: "G-1", "Student ID": "P-1", Status: "Approved", "Auditor Status": "Approved" },
  { ID: "G-2", "Student ID": "P-1", Status: "Pending", "Auditor Status": "Pending" },
  { ID: "G-3", "Student ID": "P-2", Status: "Rejected", "Auditor Status": "" },
];
const gigCounts = [
  { portal_student_id: "P-1", total: 2, approved: 1, rejected: 0, audit_pending: 1 },
  { portal_student_id: "P-2", total: 1, approved: 0, rejected: 1, audit_pending: 0 },
];

test("a gigs file is compared by each student's counts", () => {
  const same = compareGigsFile(mappedRows(fileGigs, gigMapping), gigCounts, 3);
  assert.equal(same.identical, true);
  assert.deepEqual(same.approved, { inUse: 1, file: 1 });
  const moved = compareGigsFile(mappedRows(fileGigs.map((g) => (g.ID === "G-2" ? { ...g, Status: "Approved" } : g)).concat([{ ID: "G-4", "Student ID": "P-2", Status: "Pending" }]), gigMapping), gigCounts, 3);
  assert.deepEqual([moved.identical, moved.changed, moved.added, moved.gone], [false, 2, 1, 0]);
  assert.deepEqual(moved.approved, { inUse: 1, file: 2 });
});

test("added and gone from the counts the commit returns", () => {
  assert.deepEqual(addedAndGone({ first: false, rows_before: 100, rows_now: 105, missing_now: 2 }), { added: 7, gone: 2 });
  assert.deepEqual(addedAndGone({ first: true, rows_before: 0, rows_now: 50, missing_now: 0 }), { added: 50, gone: 0 });
  assert.deepEqual(addedAndGone(undefined), { added: null, gone: null });
});

test("what changed: counts and the notable moves, never names", () => {
  const before = portalTotals({
    students: [{ student_id: "S1", final_status: "Graduated" }, { student_id: null }, { student_id: "S9", industry: 1 }],
    gigCounts: [{ total: 4, approved: 2, rejected: 1, audit_pending: 1 }],
  });
  assert.deepEqual(before, { students: 2, linked: 1, graduated: 1, gigs: 4, approved: 2, rejected: 1, pending: 1 }, "Depi Industry rows left out, as on the tab");
  const students = changeFeed("students", { rows: 12, skipped: 1, release_waiting: 2, changes: { first: false, rows_before: 10, rows_now: 12, missing_now: 1, graduates_before: 3, graduates_now: 5, no_longer_graduated: 1 } }, before, { ...before, linked: 3 });
  assert.deepEqual(
    students.map((l) => [l.key, l.values, l.tone]),
    [
      ["{v0} students in the sheet ({v1} before).", { v0: 12, v1: 10 }, "info"],
      ["{v0} new students in the sheet.", { v0: 3 }, "good"],
      ["{v0} students left the sheet.", { v0: 1 }, "warn"],
      ["Graduates: {v0} → {v1}.", { v0: 3, v1: 5 }, "good"],
      ["{v0} students are no longer marked Graduated.", { v0: 1 }, "warn"],
      ["Linked to our students: {v0} → {v1}.", { v0: 1, v1: 3 }, "info"],
      ["{v0} account places of graduates wait for an account keeper.", { v0: 2 }, "warn"],
      ["{v0} rows of the file were left out: they have no ID.", { v0: 1 }, "warn"],
    ],
  );
  const nothing = changeFeed("gigs", { rows: 4, changes: { first: false, rows_before: 4, rows_now: 4, missing_now: 0 } }, before, before);
  assert.deepEqual(nothing.map((l) => l.key), ["{v0} gigs in the sheet ({v1} before).", "Nothing else changed: the file matched the sheet in use."]);
  const firstGigs = changeFeed("gigs", { rows: 9, changes: { first: true, rows_before: 0, rows_now: 9, missing_now: 0, orphans_now: 2 } }, null, null);
  assert.deepEqual(firstGigs.map((l) => l.key), ["First gigs sheet: {v0} gigs.", "{v0} gigs name a student who is not in the students sheet."]);
  for (const l of [...students, ...nothing, ...firstGigs]) for (const v of Object.values(l.values)) assert.equal(typeof v, "number", "only counts go into the lines");
});

test("a history line from the activity log's entry; an old entry without counts is unknown, not zero", () => {
  const value = JSON.stringify({ sheet: "gigs", rows: 412, linked: 400, file: "gigs.xlsx", skipped: 0, changes: { first: false, rows_before: 403, rows_now: 412, missing_now: 3 } });
  assert.deepEqual(historyLine({ created_at: "2026-12-31 10:00:00+00", by: "Mona Example", value }), {
    at: "2026-12-31T10:00:00.000Z",
    by: "Mona Example",
    sheet: "gigs",
    rows: 412,
    added: 12,
    gone: 3,
    first: false,
    file: "gigs.xlsx",
  });
  const old = historyLine({ created_at: ago(H), by: null, value: JSON.stringify({ sheet: "students", rows: 10 }) });
  assert.deepEqual([old.added, old.gone, old.sheet], [null, null, "students"]);
  assert.equal(historyLine({ created_at: ago(H), value: "{not json" }).sheet, null);
});

// ---- The route, on its own small database ---------------------------------------------

const folder = fs.mkdtempSync(join(tmpdir(), "depi-portal-feed-"));
after(() => fs.rmSync(folder, { recursive: true, force: true }));
const sqlite = new DatabaseSync(":memory:");
for (const file of fs.readdirSync("drizzle").filter((f) => f.endsWith(".sql")).sort()) sqlite.exec(fs.readFileSync("drizzle/" + file, "utf8"));
const query = (sql, args = []) => ({
  sql,
  args,
  bind: (...v) => query(sql, v),
  first: async () => sqlite.prepare(sql).get(...args) || null,
  all: async () => ({ results: sqlite.prepare(sql).all(...args) }),
  run: async () => ({ success: true, meta: { changes: sqlite.prepare(sql).run(...args).changes } }),
});
const DB = {
  prepare: query,
  async batch(jobs) {
    const out = [];
    for (const j of jobs) out.push(/^SELECT/i.test(j.sql.trim()) ? await j.all() : await j.run());
    return out;
  },
};
globalThis.__testEnv = { DB, BUCKET: {}, LOCAL_DATA_FALLBACK: "1" };
let current = { id: "pf-admin", email: "pf-admin@test.invalid" };
globalThis.__testSupabaseUser = () => ({ id: current.id, email: current.email, user_metadata: { full_name: current.email } });
globalThis.__testHeaders = () => new Headers();

const routeFile = join(folder, "portal-feed.mjs");
await build({
  entryPoints: ["app/api/portal-feed/route.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: routeFile,
  logLevel: "silent",
  plugins: [
    {
      name: "native-sharp",
      setup(b) {
        b.onResolve({ filter: /^sharp$/ }, () => ({ path: import.meta.resolve("sharp"), external: true }));
      },
    },
    {
      name: "mocks",
      setup(b) {
        b.onResolve({ filter: /supabase\/server$/ }, () => ({ path: "supabase-server", namespace: "mock" }));
        b.onResolve({ filter: /^(cloudflare:workers|next\/headers)$/ }, (a) => ({ path: a.path, namespace: "mock" }));
        b.onLoad({ filter: /.*/, namespace: "mock" }, (a) => ({
          contents:
            a.path === "supabase-server"
              ? "export const getSupabaseUser=async()=>globalThis.__testSupabaseUser();export const isSupabaseConfigured=()=>true;export const createSupabaseServerClient=async()=>({auth:{}})"
              : a.path === "cloudflare:workers"
                ? "export const env=globalThis.__testEnv"
                : "export const headers=async()=>globalThis.__testHeaders()",
          loader: "js",
        }));
      },
    },
  ],
});
const route = await import(pathToFileURL(routeFile).href);

const users = [
  ["pf-admin", "Owner Admin", ["Operations Systems / Admin"]],
  ["pf-po", "Mona Example", ["Project Operations"]],
  ["pf-sup", "Hany Sample", ["Team Supervisor"]],
  ["pf-coord", "Amal Coordinator", ["Operations Coordinator"]],
  ["pf-coach", "Dina Coach", ["Coach"]],
  ["pf-qm", "Carla Quality", ["Quality Member"]],
  ["pf-ql", "Lina Lead", ["Quality Lead"]],
  ["DEMO-PF", "Demo Admin", ["Operations Systems / Admin"]],
];
for (const [id, name, roles] of users)
  sqlite.prepare("INSERT INTO users(id,email,name,roles,scopes,active) VALUES(?,?,?,?,?,?)").run(id, id + "@test.invalid", name, JSON.stringify(roles), "[]", 1);
const upload = (id, sheet, status, by, committed, rows) =>
  sqlite
    .prepare("INSERT INTO portal_uploads(id,sheet,batch_id,status,file_name,rows_total,rows_linked,mapping,uploaded_by,created_at,committed_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
    .run(id, sheet, "B-" + id, status, sheet + ".xlsx", rows, 0, "{}", by, committed || ago(48 * H), committed);
upload("S1", "students", "Active", "pf-po", ago(1 * H), 260);
upload("G1", "gigs", "Active", "pf-sup", ago(10 * H), 412);
upload("G0", "gigs", "Staging", "pf-po", null, 5);
let seq = 0;
const audit = (actorId, action, value, ms) =>
  sqlite
    .prepare("INSERT INTO audit_events(id,actor,action,entity_id,previous,value,reason,request_id,created_at) VALUES(?,?,?,?,?,?,?,?,?)")
    .run("EV-PF-" + ++seq, actorId, action, "B-x", null, JSON.stringify(value), null, "REQ-PF-" + seq, ago(ms));
audit("pf-po", "Portal sheet uploaded", { sheet: "students", rows: 260, linked: 250, file: "students.xlsx", skipped: 0, changes: { first: false, rows_before: 255, rows_now: 260, missing_now: 1 } }, 1 * H);
audit("pf-sup", "Portal sheet uploaded", { sheet: "gigs", rows: 412, linked: 410, file: "gigs.xlsx", skipped: 0, changes: { first: false, rows_before: 403, rows_now: 412, missing_now: 3 } }, 10 * H);
audit("pf-po", "Portal sheet uploaded", { sheet: "gigs", rows: 300, file: "old.xlsx" }, 40 * 24 * H);
audit("pf-po", "Portal student linked by hand", { student_id: "S-1" }, 2 * H);

const ask = async (who, qs = "") => {
  current = { id: who, email: who + "@test.invalid" };
  const response = await route.GET(new Request("https://test.local/api/portal-feed" + qs));
  return { status: response.status, body: await response.json() };
};
function keysIn(value, out = new Set()) {
  if (Array.isArray(value)) for (const v of value) keysIn(v, out);
  else if (value && typeof value === "object")
    for (const [k, v] of Object.entries(value)) {
      out.add(k);
      keysIn(v, out);
    }
  return out;
}

test("an uploader reads both sheets' times and who, and the last 30 days of uploads", async () => {
  const { status, body } = await ask("pf-po", "?history=1");
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.shown, true);
  assert.equal(body.canUpload, true);
  assert.equal(body.opensPortal, true);
  assert.deepEqual(body.students, { at: ago(1 * H), by: "Mona Example", rows: 260 });
  assert.deepEqual(body.gigs, { at: ago(10 * H), by: "Hany Sample", rows: 412 }, "the Active sheet, not the one still staging");
  assert.equal(body.historyDays, 30);
  assert.deepEqual(
    body.history.map((h) => [h.by, h.sheet, h.rows, h.added, h.gone]),
    [
      ["Mona Example", "students", 260, 6, 1],
      ["Hany Sample", "gigs", 412, 12, 3],
    ],
    "newest first; only upload entries; the one from 40 days ago is left out",
  );
  for (const k of ["email", "national_id", "actor", "value", "previous", "reason", "uploaded_by", "batch_id", "entity_id"]) assert.ok(!keysIn(body).has(k), k);
});

test("a coordinator sees the times but not the history; a coach has no Portal tab to go to", async () => {
  const coord = await ask("pf-coord", "?history=1");
  assert.equal(coord.status, 200);
  assert.equal(coord.body.shown, true);
  assert.equal(coord.body.canUpload, false);
  assert.equal(coord.body.history, undefined);
  assert.equal(coord.body.students.by, "Mona Example");
  const coach = await ask("pf-coach");
  assert.equal(coach.body.shown, true);
  assert.equal(coach.body.opensPortal, false);
});

test("the quality team is not shown upload times, as on the Portal tab; a leader who is also quality is", async () => {
  for (const who of ["pf-qm", "pf-ql"]) {
    const { status, body } = await ask(who, "?history=1");
    assert.equal(status, 200);
    assert.deepEqual(body, { shown: false }, who);
  }
  sqlite.prepare("UPDATE users SET roles=? WHERE id='pf-ql'").run(JSON.stringify(["Quality Lead", "Team Supervisor"]));
  const both = await ask("pf-ql", "?history=1");
  assert.equal(both.body.shown, true);
  assert.equal(both.body.history.length, 2);
});

test("a demo sign-in and someone who is not staff are refused", async () => {
  const demo = await ask("DEMO-PF");
  assert.notEqual(demo.status, 200);
  const stranger = await ask("nobody");
  assert.notEqual(stranger.status, 200);
});

test("the route writes nothing but its rate-limit counter", async () => {
  const count = (table) => sqlite.prepare(`SELECT count(*) n FROM ${table}`).get().n;
  const before = [count("portal_uploads"), count("audit_events")];
  await ask("pf-admin", "?history=1");
  assert.deepEqual([count("portal_uploads"), count("audit_events")], before);
  const source = fs.readFileSync("app/api/portal-feed/route.ts", "utf8");
  assert.doesNotMatch(source, /export async function (POST|PUT|PATCH|DELETE)/);
  assert.doesNotMatch(source, /\b(INSERT|UPDATE|DELETE)\b/);
});
