import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { build } from "esbuild";
import {
  activityPeriods,
  cairoParts,
  outsideWorkingHours,
  overdueEdges,
  parsePeriod,
  perRecord,
  periodStart,
  rolesOf,
  shapeActivity,
  share,
  sinceBound,
  teamActivityRoles,
  weekdayOrder,
} from "../lib/domain/team-activity.ts";

// Team activity (28 December 2026): the administrators' view of how the staff
// use the system, counted from the activity log. The rules first, then the
// route against its own small SQLite database where every figure is known.
// The same route also runs on PostgreSQL in tests/integration.test.mjs (both
// PostgreSQL suites import that file).

const DAY = 24 * 60 * 60 * 1000;

test("only the administrators read it", () => {
  assert.deepEqual(teamActivityRoles, ["Operations Systems / Admin"]);
});

test("the period is one of three, and anything else is the last 30 days", () => {
  assert.deepEqual([...activityPeriods], ["7d", "30d", "round"]);
  for (const p of activityPeriods) assert.equal(parsePeriod(p), p);
  for (const bad of [null, undefined, "", "1d", "ROUND", "7", 7, {}, "30d "]) assert.equal(parsePeriod(bad), "30d", String(bad));
  const now = Date.parse("2026-12-28T10:00:00.000Z");
  assert.equal(periodStart("7d", now), "2026-12-21T10:00:00.000Z");
  assert.equal(periodStart("30d", now), "2026-11-28T10:00:00.000Z");
  assert.equal(periodStart("round", now), null, "the whole round has no start: the log began with it");
  assert.equal(sinceBound("round", now), "1970-01-01T00:00:00.000Z");
  assert.equal(sinceBound("7d", now), "2026-12-21T10:00:00.000Z");
});

test("shares and per-record figures round to one decimal and never divide by nothing", () => {
  assert.equal(share(1, 3), 33.3);
  assert.equal(share(2, 3), 66.7);
  assert.equal(share(27, 100), 27);
  assert.equal(share(5, 0), 0);
  assert.equal(share(0, 0), 0);
  assert.equal(share("4", "8"), 50, "numbers that arrive as text are read");
  assert.equal(perRecord(12, 12), 1);
  assert.equal(perRecord(5, 1), 5);
  assert.equal(perRecord(10, 3), 3.3);
  assert.equal(perRecord(3, 0), null);
});

test("hours are Cairo hours, winter and summer, and 09:00–22:00 is working time", () => {
  // 28 December 2026 is a Monday; Cairo is UTC+2 in winter.
  assert.deepEqual(cairoParts("2026-12-28T21:30:00.000Z"), { day: "2026-12-28", hour: 23, weekday: "Monday" });
  assert.deepEqual(cairoParts("2026-12-28T22:30:00.000Z"), { day: "2026-12-29", hour: 0, weekday: "Tuesday" });
  // Egypt keeps summer time (UTC+3) from the end of April to the end of October.
  assert.deepEqual(cairoParts("2026-07-01T21:30:00.000Z"), { day: "2026-07-02", hour: 0, weekday: "Thursday" });
  assert.equal(cairoParts("2026-07-01 06:15:00+00").hour, 9, "PostgreSQL's text form reads the same");
  assert.deepEqual(
    Array.from({ length: 24 }, (_, h) => h).filter(outsideWorkingHours),
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 22, 23],
  );
  assert.deepEqual([...weekdayOrder], ["Friday", "Saturday", "Sunday", "Monday", "Tuesday", "Wednesday", "Thursday"], "the programme week");
});

test("the overdue edges are now, a week ago and thirty days ago", () => {
  const now = Date.parse("2026-12-28T10:00:00.000Z");
  assert.deepEqual(overdueEdges(now), { now: "2026-12-28T10:00:00.000Z", week: "2026-12-21T10:00:00.000Z", month: "2026-11-28T10:00:00.000Z" });
});

test("roles read from a list or a row's JSON, in the order of the rules", () => {
  assert.deepEqual(rolesOf('["Quality Member","Operations Coordinator"]'), ["Operations Coordinator", "Quality Member"]);
  assert.deepEqual(rolesOf(["Coach"]), ["Coach"]);
  assert.deepEqual(rolesOf("not json"), []);
  assert.deepEqual(rolesOf(null), []);
});

test("the figures add up from the grouped rows, and an empty period is empty", () => {
  const now = Date.parse("2026-12-28T10:00:00.000Z");
  const raw = {
    users: [
      { id: "a", name: "Amal", roles: '["Operations Coordinator"]', active: 1 },
      { id: "b", name: "Bassem", roles: '["Operations Coordinator"]', active: true },
      { id: "c", name: "Carla", roles: '["Quality Member"]', active: 1 },
      { id: "d", name: "Dina", roles: '["Coach"]', active: 0 },
    ],
    byActorAction: [
      { actor: "a", action: "complete_task", n: 6 },
      { actor: "a", action: "contact", n: 2 },
      { actor: "c", action: "session_attendance", n: "4" },
      { actor: "d", action: "contact", n: 1 },
      { actor: "stranger", action: "contact", n: 50 },
    ],
    kinds: [
      { action: "complete_task", n: 6, people: 1, records: 6 },
      { action: "contact", n: 3, people: 2, records: 2 },
      { action: "session_attendance", n: 4, people: 1, records: 1 },
    ],
    // 07:30 and 21:30 UTC on 27 Dec: 09:30 and 23:30 in Cairo.
    hours: [
      { first_at: "2026-12-27T07:30:00.000Z", n: 9 },
      { first_at: "2026-12-27T21:30:00.000Z", n: 4 },
    ],
    days: [
      { actor: "a", first_at: "2026-12-27T07:30:00.000Z" },
      { actor: "a", first_at: "2026-12-27T21:05:00.000Z" },
      { actor: "a", first_at: "2026-12-27T22:05:00.000Z" },
      { actor: "c", first_at: "2026-12-27T21:30:00.000Z" },
    ],
    lastSeen: [{ actor: "a", last_at: "2026-12-27T22:05:00.000Z" }],
    rework: [{ action: "session_attendance", records: 1, worst: 4 }],
    bursts: [{ action: "complete_task", bursts: 1, events: "10" }],
    nonStaff: 7,
    tasks: { open_tasks: 4, not_due: 1, late_week: 1, late_month: null, late_long: 2 },
    notifications: { total: 10, unread: 9 },
  };
  const r = shapeActivity(raw, "7d", now);
  assert.deepEqual(r.figures, { actions: 13, people: 3, idle_accounts: 1, active_accounts: 3, outside_actions: 4, outside_share: 30.8, non_staff_actions: 7 });
  assert.deepEqual(r.people.map((p) => [p.name, p.actions, p.days, p.top_action, p.active]), [
    ["Amal", 8, 2, "complete_task", true],
    ["Carla", 4, 1, "session_attendance", true],
    ["Dina", 1, 0, "contact", false],
  ]);
  assert.equal(r.top5_share, 100);
  assert.deepEqual(r.by_role.map((x) => [x.roles.join("+"), x.accounts, x.acted, x.actions, x.share]), [
    ["Operations Coordinator", 2, 1, 8, 61.5],
    ["Quality Member", 1, 1, 4, 30.8],
    ["Coach", 0, 1, 1, 7.7],
  ]);
  assert.deepEqual(r.kinds.map((k) => [k.action, k.per_record]), [["complete_task", 1], ["session_attendance", 4], ["contact", 1.5]]);
  assert.equal(r.hours[9].count, 9);
  assert.equal(r.hours[23].count, 4);
  assert.equal(r.hours.length, 24);
  assert.deepEqual(r.weekdays.find((d) => d.day === "Sunday"), { day: "Sunday", count: 13 });
  assert.deepEqual(r.idle, [{ name: "Bassem", roles: ["Operations Coordinator"], last_at: null }]);
  assert.deepEqual(r.bursts, [{ action: "complete_task", bursts: 1, events: 10 }]);
  assert.deepEqual(r.waiting.tasks, { open: 4, not_overdue: 1, late_1_7: 1, late_8_30: 0, late_31_plus: 2 });
  assert.deepEqual(r.waiting.notifications, { total: 10, unread: 9, unread_share: 90 });
  assert.equal(r.since, "2026-12-21T10:00:00.000Z");

  const none = shapeActivity({ ...raw, byActorAction: [], kinds: [], hours: [], days: [], rework: [], bursts: [], nonStaff: 0 }, "round", now);
  assert.deepEqual([none.figures.actions, none.figures.people, none.figures.outside_share, none.top5_share, none.people.length, none.kinds.length], [0, 0, 0, 0, 0, 0]);
  assert.equal(none.idle.length, 3, "every active account is idle");
  assert.equal(none.since, null, "no first moment when nothing was recorded");
});

// ---------------------------------------------------------------------------
// The route, on its own small database
// ---------------------------------------------------------------------------

const folder = fs.mkdtempSync(join(tmpdir(), "depi-team-activity-"));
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
let current = { id: "ta-admin", email: "ta-admin@test.invalid" };
globalThis.__testSupabaseUser = () => ({ id: current.id, email: current.email, user_metadata: { full_name: current.email } });
globalThis.__testHeaders = () => new Headers();

const routeFile = join(folder, "team-activity.mjs");
await build({
  entryPoints: ["app/api/team-activity/route.ts"],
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

const now = Date.now();
const at = (ms) => new Date(ms).toISOString();
/** A moment in the last week that is 23:xx in Cairo. */
let lateNight = now - DAY;
while (cairoParts(lateNight).hour !== 23) lateNight -= 60 * 60 * 1000;
lateNight = Math.floor(lateNight / 3600000) * 3600000 + 5 * 60 * 1000;
/** Twelve tasks closed inside one clock minute, two hours ago. */
const burstMinute = Math.floor((now - 2 * 60 * 60 * 1000) / 60000) * 60000;

const users = [
  ["ta-admin", "ta-admin@test.invalid", "Owner Admin", ["Operations Systems / Admin"], 1],
  ["ta-coord-a", "ta-coord-a@test.invalid", "Amal Coordinator", ["Operations Coordinator"], 1],
  ["ta-coord-b", "ta-coord-b@test.invalid", "Bassem Coordinator", ["Operations Coordinator"], 1],
  ["ta-quality", "ta-quality@test.invalid", "Carla Quality", ["Quality Member"], 1],
  ["ta-coach", "ta-coach@test.invalid", "Dina Coach", ["Coach"], 1],
  ["ta-gone", "ta-gone@test.invalid", "Ehab Former", ["Coach"], 0],
  ["DEMO-TA", "demo.ta@example.com", "Demo Admin", ["Operations Systems / Admin"], 1],
  ["ta-sample", "ta-sample@example.com", "Sample Person", ["Operations Coordinator"], 1],
  ["system-unassigned-ta", "system-ta@test.invalid", "Unassigned", ["Operations Coordinator"], 1],
];
for (const [id, email, name, roles, active] of users)
  sqlite.prepare("INSERT INTO users(id,email,name,roles,scopes,active) VALUES(?,?,?,?,?,?)").run(id, email, name, JSON.stringify(roles), "[]", active);

let seq = 0;
const audit = (actorId, action, entity, ms) =>
  sqlite
    .prepare("INSERT INTO audit_events(id,actor,action,entity_id,previous,value,reason,request_id,created_at) VALUES(?,?,?,?,?,?,?,?,?)")
    .run("EV-TA-" + ++seq, actorId, action, entity, JSON.stringify({ secret: "previous text" }), JSON.stringify({ email: "someone@test.invalid", national_id: "29801011234567" }), "a private reason", "REQ-TA-" + seq, at(ms));
for (let i = 0; i < 12; i++) audit("ta-coord-a", "complete_task", "TASK-" + i, burstMinute + i * 3000);
for (let i = 0; i < 5; i++) audit("ta-quality", "session_attendance", "SES-TA-1", lateNight + i * 60000);
audit("ta-gone", "contact", "S-TA-1", now - 3 * DAY);
audit("ta-coach", "session_confirm", "SES-TA-2", now - 10 * DAY);
audit("ta-admin", "staff", "ta-coach", now - 40 * DAY);
// Left out: demo sign-ins, @example.com addresses and the placeholders.
for (const who of ["DEMO-TA", "ta-sample", "system-unassigned-ta"]) audit(who, "contact", "S-TA-1", now - DAY);
// Not staff: a student and the automation, counted apart.
for (let i = 0; i < 4; i++) audit("S-TA-STUDENT", "Service link submitted", "LINK-" + i, now - DAY);
audit("system", "Reminder sent", "S-TA-1", now - DAY);

const task = (id, owner, due, status = "Open") =>
  sqlite.prepare("INSERT INTO tasks(id,student_id,title,owner,due,category,priority,status,source,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)").run(id, null, "Call", owner, at(due), "Contact", "Normal", status, null, at(now - 50 * DAY));
task("T-TA-1", "ta-coord-a", now + DAY);
task("T-TA-2", "ta-coord-a", now - 3 * DAY);
task("T-TA-3", "ta-coord-b", now - 10 * DAY);
task("T-TA-4", "ta-coord-b", now - 40 * DAY);
task("T-TA-5", "ta-quality", now - 45 * DAY);
task("T-TA-6", "ta-quality", now - 45 * DAY, "Completed");
task("DEMO-T-TA", "ta-quality", now - 45 * DAY);
task("T-TA-DEMO-OWNER", "DEMO-TA", now - 45 * DAY);

const notice = (id, recipient, read) =>
  sqlite.prepare("INSERT INTO notifications(id,recipient,title,entity_type,entity_id,severity,source,created_at,read_at) VALUES(?,?,?,?,?,?,?,?,?)").run(id, recipient, "Note", "student", "S-TA-1", "Info", "test:" + id, at(now - DAY), read ? at(now) : null);
notice("N-TA-1", "ta-coord-a", true);
notice("N-TA-2", "ta-coord-a", false);
notice("N-TA-3", "ta-coord-b", false);
notice("N-TA-4", "DEMO-TA", false);
notice("N-TA-5", "ta-sample", false);

const ask = async (who, period) => {
  current = { id: who, email: who + "@test.invalid" };
  const response = await route.GET(new Request("https://test.local/api/team-activity" + (period === undefined ? "" : "?period=" + period)));
  return { status: response.status, body: await response.json() };
};

/** Every key anywhere in a JSON value. */
function keysIn(value, out = new Set()) {
  if (Array.isArray(value)) for (const v of value) keysIn(v, out);
  else if (value && typeof value === "object")
    for (const [k, v] of Object.entries(value)) {
      out.add(k);
      keysIn(v, out);
    }
  return out;
}
const forbidden = ["email", "national_id", "entity_id", "value", "previous", "reason", "phone", "id", "actor"];

test("an administrator reads the last week's figures, counted right", async () => {
  const { status, body } = await ask("ta-admin", "7d");
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.period, "7d");
  const burstOutside = Array.from({ length: 12 }, (_, i) => cairoParts(burstMinute + i * 3000).hour).filter(outsideWorkingHours).length;
  assert.deepEqual(body.figures, {
    actions: 18,
    people: 3,
    idle_accounts: 3,
    active_accounts: 5,
    outside_actions: 5 + burstOutside + (outsideWorkingHours(cairoParts(now - 3 * DAY).hour) ? 1 : 0),
    outside_share: share(5 + burstOutside + (outsideWorkingHours(cairoParts(now - 3 * DAY).hour) ? 1 : 0), 18),
    non_staff_actions: 5,
  });
  assert.deepEqual(body.people.map((p) => [p.name, p.actions, p.top_action, p.top_count, p.active]), [
    ["Amal Coordinator", 12, "complete_task", 12, true],
    ["Carla Quality", 5, "session_attendance", 5, true],
    ["Ehab Former", 1, "contact", 1, false],
  ]);
  assert.ok(body.people.every((p) => p.days === 1 || p.days === 2), "a day or two each");
  assert.equal(body.top5_share, 100);
  assert.deepEqual(
    body.kinds.map((k) => [k.action, k.events, k.people, k.records, k.per_record]),
    [["complete_task", 12, 1, 12, 1], ["session_attendance", 5, 1, 1, 5], ["contact", 1, 1, 1, 1]],
  );
  assert.deepEqual(body.rework, [{ action: "session_attendance", records: 1, worst: 5 }]);
  assert.deepEqual(body.bursts, [{ action: "complete_task", bursts: 1, events: 12 }]);
  assert.equal(body.hours[23].count >= 5, true, "the late-night attendance is at 23:00 Cairo time");
  assert.equal(body.hours.reduce((n, h) => n + h.count, 0), 18);
  assert.equal(body.weekdays.reduce((n, d) => n + d.count, 0), 18);
  assert.deepEqual(
    body.by_role.map((r) => [r.roles.join("+"), r.accounts, r.acted, r.actions]),
    [["Operations Coordinator", 2, 1, 12], ["Quality Member", 1, 1, 5], ["Coach", 1, 1, 1], ["Operations Systems / Admin", 1, 0, 0]],
  );
  // Idle: the oldest last action first, never-acted first of all.
  assert.deepEqual(body.idle.map((p) => [p.name, Boolean(p.last_at)]), [["Bassem Coordinator", false], ["Owner Admin", true], ["Dina Coach", true]]);
  assert.deepEqual(body.waiting.tasks, { open: 5, not_overdue: 1, late_1_7: 1, late_8_30: 1, late_31_plus: 2 });
  assert.deepEqual(body.waiting.notifications, { total: 3, unread: 2, unread_share: 66.7 });
});

test("the whole round counts the older actions, and an unknown period is the last 30 days", async () => {
  const round = (await ask("ta-admin", "round")).body;
  assert.equal(round.figures.actions, 20);
  assert.equal(round.figures.idle_accounts, 1, "only the coordinator who never acted");
  assert.equal(round.since, at(now - 40 * DAY), "the first staff action in the log");
  const month = (await ask("ta-admin", "bogus")).body;
  assert.equal(month.period, "30d");
  assert.equal(month.figures.actions, 19, "the coach's action of ten days ago, not the admin's of forty");
  assert.equal((await ask("ta-admin")).body.period, "30d", "no period at all is the last 30 days too");
});

test("an empty period says so with zeros, not blanks", async () => {
  sqlite.exec("DELETE FROM rate_limits");
  const saved = sqlite.prepare("SELECT count(*) n FROM audit_events").get().n;
  sqlite.exec("CREATE TEMP TABLE ta_keep AS SELECT * FROM audit_events; DELETE FROM audit_events;");
  try {
    const { status, body } = await ask("ta-admin", "7d");
    assert.equal(status, 200);
    assert.deepEqual([body.figures.actions, body.figures.people, body.people.length, body.kinds.length, body.rework.length, body.bursts.length], [0, 0, 0, 0, 0, 0]);
    assert.equal(body.idle.length, 5, "every active staff account is idle");
    assert.ok(body.idle.every((p) => p.last_at === null));
  } finally {
    sqlite.exec("INSERT INTO audit_events SELECT * FROM ta_keep; DROP TABLE ta_keep;");
    assert.equal(sqlite.prepare("SELECT count(*) n FROM audit_events").get().n, saved);
  }
});

test("the answer holds counts and staff names only: no email, ID, record or text of a change", async () => {
  const { body } = await ask("ta-admin", "round");
  const keys = keysIn(body);
  assert.deepEqual(forbidden.filter((k) => keys.has(k)), [], "no such key anywhere in the answer");
  const text = JSON.stringify(body);
  for (const leak of ["@", "29801011234567", "previous text", "a private reason", "S-TA-", "SES-TA-", "TASK-", "LINK-", "ta-coord-a", "Demo Admin", "Sample Person", "Unassigned"])
    assert.ok(!text.includes(leak), "the answer does not contain " + leak);
});

test("nobody but an administrator reads it, and a demo sign-in is refused even as an administrator", async () => {
  for (const who of ["ta-coach", "ta-coord-a", "ta-quality"]) {
    const { status, body } = await ask(who, "7d");
    assert.equal(status, 403, who);
    assert.ok(body.error && !body.figures, who + " is refused");
  }
  current = { id: "DEMO-TA", email: "demo.ta@example.com" };
  const response = await route.GET(new Request("https://test.local/api/team-activity?period=7d"));
  const body = await response.json();
  assert.equal(response.status, 403);
  assert.match(body.error, /demo/i);
});
