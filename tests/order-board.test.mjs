import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { build } from "esbuild";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

import {
  attentionStates,
  BULK_LIMIT,
  boardFilter,
  bulkPlan,
  cardKey,
  checkMove,
  columnOf,
  creditStrip,
  daysSinceMove,
  goalReached,
  groupCards,
  isStuck,
  moveSteps,
  moveTargets,
  orderBoardKeys,
  releaseForm,
  runMoves,
  sideReason,
  summarize,
  waitsForKeeper,
} from "../lib/domain/order-board.ts";
import { STUCK_AFTER_DAYS } from "../lib/domain/buy-next.ts";
import { dialogBody, orderCostBody } from "../lib/domain/money-actions.ts";
import { ar } from "../lib/i18n/ar.ts";

// The Order board of Service operations (31 December 2026, private version):
// its rules on made-up rows, the board drawn in English and Arabic, and the
// moves it sends checked against /api/operations on an in-memory database,
// the same way the table's picker is checked in tests/integration.test.mjs.
// Every name, email and number here is invented. The clock is pinned: every
// date is relative to NOW, never to today.

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-31T10:00:00.000Z");
const ago = (days, hours = 0) => new Date(NOW - days * DAY - hours * 3_600_000).toISOString();

const order = (id, status, extra = {}) => ({ id, status, amount: null, created_at: ago(10), updated_at: ago(1), note: null, proof_id: null, ...extra });
/** One service row as operations.tsx builds it: the account, its student, the latest order and the state. */
const row = (id, latest = null, extra = {}) => ({
  id: "ACC-" + id,
  label: "acc-" + id.toLowerCase() + "@example.com",
  platform: "Kafeel",
  status: "Assigned",
  credits: 12,
  student_id: "S-" + id,
  student_name: "Student " + id,
  student_group: "TEST_G1",
  linked_at: ago(20),
  portal: { approved: 1, pending: 0, rejected: 0, graduated: false },
  latest,
  state: latest?.status || "No order yet",
  ...extra,
});
const keeper = { keepsAccounts: true };
const coordinator = { keepsAccounts: false };

// ---------------------------------------------------------------- rules

test("each order state has its column, and an account needing attention goes to the side lane", () => {
  assert.equal(columnOf(row("A")), "ready");
  assert.equal(columnOf(row("B", order("O1", "Buy"))), "buy");
  assert.equal(columnOf(row("C", order("O2", "In Progress"))), "progress");
  assert.equal(columnOf(row("D", order("O3", "Done"))), "done");
  assert.equal(columnOf(row("E", order("O4", "Proof Uploaded"))), "poh");
  assert.equal(columnOf(row("F", order("O5", "Cancelled"))), "side");
  assert.equal(sideReason(row("F", order("O5", "Cancelled"))), "Cancelled");
  for (const state of attentionStates) {
    const r = row("G", order("O6", "In Progress"), { status: state });
    assert.equal(columnOf(r), "side", state);
    assert.equal(sideReason(r), state);
  }
  assert.equal(sideReason(row("A")), null);
  assert.deepEqual(attentionStates, ["Blocked", "Access Issue", "Funding Block", "Under Review", "Locked"], "the Accounts tab's attention list");
});

test("stuck is the Buy-next panel's rule: an open order with no change for more than five days", () => {
  assert.equal(STUCK_AFTER_DAYS, 5);
  assert.equal(isStuck(row("A", order("O1", "In Progress", { updated_at: ago(5, 1) })), NOW), true);
  assert.equal(isStuck(row("A", order("O1", "Buy", { updated_at: ago(6) })), NOW), true);
  assert.equal(isStuck(row("A", order("O1", "Done", { updated_at: ago(9) })), NOW), true, "Done waits for the POH: still open");
  assert.equal(isStuck(row("A", order("O1", "In Progress", { updated_at: ago(4, 23) })), NOW), false);
  assert.equal(isStuck(row("A", order("O1", "Proof Uploaded", { updated_at: ago(30) })), NOW), false, "a finished order is never stuck");
  assert.equal(isStuck(row("A", order("O1", "Cancelled", { updated_at: ago(30) })), NOW), false);
  assert.equal(isStuck(row("A"), NOW), false, "no order, nothing stuck");
  assert.equal(daysSinceMove(row("A", order("O1", "Buy", { updated_at: ago(3, 2) })), NOW), 3);
  assert.equal(daysSinceMove(row("A"), NOW), 20, "with no order: since the place was given");
  assert.equal(daysSinceMove(row("A", null, { linked_at: null }), NOW), null);
});

test("the goal: three approved gigs or graduated, and such a student waits for a keeper", () => {
  assert.equal(goalReached({ approved: 3 }), true);
  assert.equal(goalReached({ approved: 2, graduated: true }), true);
  assert.equal(goalReached({ approved: 2, pending: 1 }), false);
  assert.equal(goalReached(null), false);
  assert.equal(waitsForKeeper(row("A", null, { portal: { approved: 3 } })), true);
  assert.equal(waitsForKeeper(row("A", null, { portal: { approved: 3 }, status: "Retired" })), false);
  assert.equal(waitsForKeeper(row("A")), false);
});

test("a move asks only what its step needs", () => {
  const priced = row("A", order("O1", "In Progress", { amount: 5 }));
  const unpriced = row("B", order("O2", "In Progress"));
  const none = row("C");
  assert.deepEqual(checkMove(unpriced, "Buy", coordinator), { ok: true, needsPrice: false, needsReason: false, offersScreenshot: false, takeBack: false, goalWarning: false });
  assert.equal(checkMove(unpriced, "Done", coordinator).needsPrice, true);
  assert.equal(checkMove(unpriced, "Proof Uploaded", coordinator).needsPrice, true);
  assert.equal(checkMove(none, "Done", coordinator).needsPrice, true, "no order yet: the price starts it");
  assert.equal(checkMove(priced, "Done", coordinator).needsPrice, false);
  assert.equal(checkMove(row("Z", order("O9", "In Progress", { amount: 0 })), "Done", coordinator).needsPrice, false, "a price of 0 is a price, as the server reads it");
  assert.equal(checkMove(priced, "Proof Uploaded", coordinator).offersScreenshot, true);
  assert.equal(checkMove(priced, "Cancelled", coordinator).needsReason, true);
  assert.equal(checkMove(priced, "In Progress", coordinator).ok, false, "already there");
  // The POH finishes the order: only a keeper takes it back, and nobody cancels it from the board.
  const finished = row("D", order("O3", "Proof Uploaded", { amount: 5 }));
  assert.equal(checkMove(finished, "Done", coordinator).ok, false);
  assert.match(checkMove(finished, "Done", coordinator).reason, /finished/);
  assert.equal(checkMove(finished, "Done", keeper).takeBack, true);
  assert.equal(checkMove(finished, "Cancelled", keeper).ok, false);
  assert.equal(checkMove(finished, "In Progress", coordinator).ok, true, "a new order, as the table's picker starts one");
  // Buying again for a student at the goal is allowed, with a warning.
  const done = row("E", null, { portal: { approved: 3 } });
  assert.equal(checkMove(done, "Buy", coordinator).goalWarning, true);
  assert.equal(checkMove(done, "Cancelled", coordinator).goalWarning, false);
});

test("the board sends exactly what the table's picker, price picker, dialog and take-back button send", () => {
  const src = fs.readFileSync(new URL("../app/operations.tsx", import.meta.url), "utf8");
  // The table's own calls, so this test fails if the table starts sending something else.
  assert.match(src, /else quick\("account_service_status", \{ account_id: r\.id, student_id: r\.student_id, status \}\);/);
  assert.match(src, /open\("account_service_status", \{ account_id: r\.id, status, student_id: r\.student_id, student_name: r\.student_name \|\| name\(r\.student_id\), account_label: r\.label, note: "", proof_id: "" \}\);/);
  assert.match(src, /quick\("account_order_cost", orderCostBody\(r, choice\)\)/);
  assert.match(src, /quick\("account_order_status", \{ id: latest\.id, status: "Done" \}\)/);
  assert.match(src, /await mutate\(modal!\.action, dialogBody\(modal!\.action, f\)\);/);

  const r = row("A", order("O1", "Buy"));
  // A plain state: the picker's quick(...) body.
  assert.deepEqual(moveSteps(r, "In Progress", {}, coordinator), [{ action: "account_service_status", body: { account_id: r.id, student_id: r.student_id, status: "In Progress" } }]);
  // A cancellation: the dialog's form, as open() fills it and the person types the reason, through dialogBody.
  const form = (status, note) => ({
    account_id: r.id, status, student_id: r.student_id, student_name: r.student_name, account_label: r.label, note, proof_id: "",
    owner: "coord-a", due: "2027-01-07T10:00", occurred_at: "2026-12-31T12:00", channel: "WhatsApp", outcome: "Responded", reason: "", checklist: [],
  });
  assert.deepEqual(moveSteps(r, "Cancelled", { note: "Student withdrew" }, coordinator), [
    { action: "account_service_status", body: dialogBody("account_service_status", form("Cancelled", "Student withdrew")) },
  ]);
  // Done with no price: the price picker's request, then the picker's.
  assert.deepEqual(moveSteps(r, "Done", { price: "7" }, coordinator), [
    { action: "account_order_cost", body: orderCostBody(r, "7") },
    { action: "account_service_status", body: { account_id: r.id, student_id: r.student_id, status: "Done" } },
  ]);
  // The POH with its price known: the dialog's request, with no screenshot.
  const priced = row("B", order("O2", "Done", { amount: 4 }));
  assert.deepEqual(moveSteps(priced, "Proof Uploaded", {}, coordinator), [
    { action: "account_service_status", body: { account_id: priced.id, student_id: priced.student_id, status: "Proof Uploaded", note: "", proof_id: "" } },
  ]);
  // A keeper's take-back: the table's button.
  const finished = row("C", order("O3", "Proof Uploaded", { amount: 4 }));
  assert.deepEqual(moveSteps(finished, "Done", {}, keeper), [{ action: "account_order_status", body: { id: "O3", status: "Done" } }]);
  // What is required is refused before anything is sent.
  assert.throws(() => moveSteps(r, "Done", {}, coordinator), /price paid/);
  assert.throws(() => moveSteps(r, "Done", { price: "0" }, coordinator), /price paid/);
  assert.throws(() => moveSteps(r, "Cancelled", { note: " " }, coordinator), /Say why/);
  assert.throws(() => moveSteps(finished, "Done", {}, coordinator), /finished/);
  assert.deepEqual(moveTargets, ["Buy", "In Progress", "Done", "Proof Uploaded", "Cancelled"], "keys 1 to 5");
});

test("a move of several cards says which need a price and which are left out", () => {
  const cards = [
    row("A", order("O1", "In Progress")),
    row("B", order("O2", "In Progress", { amount: 3 })),
    row("C"),
    row("D", order("O4", "Done", { amount: 2 })),
    row("E", order("O5", "Proof Uploaded", { amount: 2 })),
  ];
  const done = bulkPlan(cards, "Done", coordinator);
  assert.deepEqual(done.eligible.map((r) => r.id), ["ACC-A", "ACC-B", "ACC-C"]);
  assert.deepEqual(done.needPrice.map((r) => r.id), ["ACC-A", "ACC-C"], "needs a price on 2 cards");
  assert.deepEqual(done.skipped.map((s) => s.row.id), ["ACC-D", "ACC-E"]);
  assert.equal(bulkPlan(cards, "Done", keeper).eligible.length, 4, "a keeper takes the POH back");
  const buy = bulkPlan([row("F", null, { portal: { approved: 3 } }), row("G")], "Buy", coordinator);
  assert.deepEqual(buy.eligible.map((r) => r.id), ["ACC-G"]);
  assert.equal(buy.skipped[0].reason, "Goal reached: no more buying");
  const many = Array.from({ length: BULK_LIMIT + 3 }, (_, i) => row("M" + i));
  const capped = bulkPlan(many, "Buy", coordinator);
  assert.equal(capped.eligible.length, BULK_LIMIT);
  assert.equal(capped.skipped.length, 3);
});

test("several cards are sent one at a time, and each card's result is reported", async () => {
  const a = row("A", order("O1", "In Progress"));
  const b = row("B", order("O2", "In Progress"));
  const c = row("C", order("O3", "Buy"));
  const sent = [];
  const send = async (action, body) => {
    sent.push([action, body.account_id || body.id]);
    if (action === "account_service_status" && body.account_id === "ACC-B") throw new Error("This student is another coordinator's: their group's coordinator manages their account orders.");
    return { ok: true };
  };
  const progress = [];
  const results = await runMoves(
    [a, b, c].map((r) => ({ row: r, steps: moveSteps(r, "Done", { price: "5" }, coordinator) })),
    send,
    (done, total) => progress.push(done + "/" + total),
  );
  assert.deepEqual(progress, ["1/3", "2/3", "3/3"]);
  assert.deepEqual(sent.map((s) => s.join(" ")), [
    "account_order_cost ACC-A", "account_service_status ACC-A",
    "account_order_cost ACC-B", "account_service_status ACC-B",
    "account_order_cost ACC-C", "account_service_status ACC-C",
  ]);
  assert.deepEqual(results.map((r) => r.ok), [true, false, true]);
  assert.equal(results[1].priceSaved, true, "the price went through before the move was refused, and the report says so");
  assert.match(results[1].error, /another coordinator's/);
  const sum = summarize(results);
  assert.equal(sum.moved, 2);
  assert.equal(sum.refused, 1);
  assert.equal(sum.reasons[0].count, 1);
});

test("the board's filters keep the right cards, and Ready to buy follows the Buy-next order", () => {
  const stuck = row("A", order("O1", "In Progress", { updated_at: ago(8) }));
  const fresh = row("B", order("O2", "In Progress", { updated_at: ago(1) }));
  const atGoal = row("C", null, { portal: { approved: 3 } });
  const cancelled = row("D", order("O4", "Cancelled", { updated_at: ago(2) }));
  const blocked = row("E", order("O5", "Buy"), { status: "Blocked" });
  const all = [stuck, fresh, atGoal, cancelled, blocked];
  const ids = (list) => list.map((r) => r.id);
  assert.deepEqual(ids(boardFilter(all, {}, NOW)), ids(all));
  assert.deepEqual(ids(boardFilter(all, { stuckOnly: true }, NOW)), ["ACC-A"]);
  assert.deepEqual(ids(boardFilter(all, { keeperOnly: true }, NOW)), ["ACC-C"]);
  assert.deepEqual(ids(boardFilter(all, { side: "Blocked" }, NOW)), ["ACC-A", "ACC-B", "ACC-C", "ACC-E"], "the side filter leaves the columns alone");
  assert.deepEqual(ids(boardFilter(all, { side: "Cancelled" }, NOW)), ["ACC-A", "ACC-B", "ACC-C", "ACC-D"]);

  const r1 = row("R1"), r2 = row("R2"), r3 = row("R3"), r4 = row("R4", null, { portal: { approved: 3 } });
  const places = groupCards([r1, r2, r3, r4, stuck, fresh], ["S-R3", "S-R1"], NOW);
  assert.deepEqual(ids(places.ready), ["ACC-R3", "ACC-R1", "ACC-R2", "ACC-R4"], "the Buy-next order, then the rest, the goal reached last");
  assert.deepEqual(ids(places.progress), ["ACC-A", "ACC-B"], "the longest without a move first");
});

test("the credit strip has the capacity cards' numbers, and says when credit is short", () => {
  const accounts = [
    { platform: "Kafeel", status: "Available", credits: 10 },
    { platform: "Kafeel", status: "Available", credits: 2.5 },
    { platform: "Kafeel", status: "Assigned", credits: 40 },
    { platform: "Nafezly", status: "Available", credits: 5 },
  ];
  const requests = [
    { platform: "Kafeel", status: "Submitted", value: 8 },
    { platform: "Nafezly", status: "Submitted", value: 6 },
    { platform: "Nafezly", status: "Submitted", value: 3 },
    { platform: "Nafezly", status: "Assigned", value: 50 },
  ];
  assert.deepEqual(creditStrip(accounts, requests, ["Kafeel", "Nafezly", "Khamsat"]), [
    { platform: "Kafeel", accounts: 3, ready: 2, credit: 12.5, requests: 1, needed: 8, short: 0 },
    { platform: "Nafezly", accounts: 1, ready: 1, credit: 5, requests: 2, needed: 9, short: 4 },
    { platform: "Khamsat", accounts: 0, ready: 0, credit: 0, requests: 0, needed: 0, short: 0 },
  ]);
});

test("the release opens the Accounts tab's own form, for the first student and for a second one", () => {
  const first = row("A", null, { portal: { approved: 3 } });
  assert.deepEqual(releaseForm(first), { id: "ACC-A", label: first.label, platform: "Kafeel", key_student: "S-A", reason: "3 gigs approved on the portal", student_id: "" });
  const second = row("B", null, { portal: { approved: 1, graduated: true }, use: 2 });
  assert.deepEqual(releaseForm(second), { id: "ACC-B", label: second.label, platform: "Kafeel", key_student: "S-B", reason: "Graduated on the portal", student_id: "S-B" });
  // The pool's buttons send these same fields (app/operations.tsx).
  const src = fs.readFileSync(new URL("../app/operations.tsx", import.meta.url), "utf8");
  assert.match(src, /go\("account_unlock", \{ \.\.\.base, key_student: r\.student_id, reason: r\.portal\?\.graduated \? "Graduated on the portal" : "3 gigs approved on the portal", student_id: "" \}\)/);
  assert.match(src, /const base = \{ id: r\.id, label: r\.label, platform: r\.platform \};/);
});

test("every line the rules give has its Arabic", () => {
  for (const key of orderBoardKeys) assert.ok(key in ar, key);
});

// ---------------------------------------------------------------- the board, drawn

const root = fileURLToPath(new URL("..", import.meta.url));
const vite = await createServer({ appType: "custom", configFile: false, root, resolve: { alias: { "@": root } }, server: { middlewareMode: true } });
after(async () => {
  await vite.close();
});
async function render(locale, element) {
  const { LocaleProvider } = await vite.ssrLoadModule("/lib/i18n/context.tsx");
  return renderToStaticMarkup(React.createElement(LocaleProvider, { locale }, element)).replaceAll("<!-- -->", "");
}

const boardRows = [
  row("Ready1", null, { student_name: "Mona Example" }),
  row("Goal1", null, { student_name: "Hany Example", portal: { approved: 3, pending: 0, rejected: 1 } }),
  row("Stuck1", order("O1", "In Progress", { updated_at: ago(8) }), { student_name: "Rana Example" }),
  row("Done1", order("O2", "Done", { amount: 6 }), { student_name: "Omar Example" }),
  row("Poh1", order("O3", "Proof Uploaded", { amount: 9 }), { student_name: "Laila Example" }),
  row("Cancel1", order("O4", "Cancelled", { note: "Student withdrew" }), { student_name: "Tarek Example" }),
  row("Blocked1", order("O5", "Buy"), { student_name: "Salma Example", status: "Blocked" }),
];
const boardProps = (extra = {}) => ({
  rows: boardRows,
  accounts: [{ platform: "Kafeel", status: "Available", credits: 3 }],
  requests: [{ platform: "Kafeel", status: "Submitted", value: 10 }],
  platforms: ["Kafeel", "Nafezly"],
  canMove: () => true,
  keepsAccounts: false,
  unlocks: false,
  send: async () => ({}),
  afterChange: () => {},
  queue: [{ student_id: "S-Ready1", step: { text: "Has a place on {v0}, no order yet", values: { v0: "acc-ready1@example.com" } }, next_account_id: "ACC-Ready1" }],
  now: NOW,
  ...extra,
});

test("the board draws its columns, cards, strip and pills in English", async () => {
  const { OrderBoard } = await vite.ssrLoadModule("/app/order-board.tsx");
  const html = await render("en", React.createElement(OrderBoard, boardProps()));
  for (const heading of ["Ready to buy", "Buy", "In progress", "Done (POH to upload)", "POH uploaded", "Canceled and attention"]) assert.match(html, new RegExp(">" + heading.replace(/[()]/g, "\\$&") + "<"), heading);
  for (const name of ["Mona Example", "Hany Example", "Rana Example", "Omar Example", "Laila Example", "Tarek Example", "Salma Example"]) assert.match(html, new RegExp(name));
  assert.match(html, /#1<\/strong> Has a place on acc-ready1@example.com, no order yet · the next order goes on this account/);
  assert.match(html, /Goal reached: no more buying/);
  assert.match(html, /Stuck/);
  assert.match(html, /Stuck only · 1/);
  assert.match(html, /Waiting for a keeper · 1/);
  assert.match(html, /Waiting for a keeper to free this place/, "no release button without the account-unlock right");
  assert.doesNotMatch(html, /give the account to someone else/);
  assert.match(html, /Short \u2066\$7\u2069/, "needed $10, $3 available; the amount kept left to right");
  assert.match(html, /Reason: Student withdrew/);
  assert.match(html, />Blocked</);
  assert.match(html, /1 approved, 0 pending, 0 rejected on the portal/, "the goal chip says itself in words, not only symbols");
  assert.match(html, /Move to…/);
  assert.match(html, /aria-label="Select Mona Example"/);
  assert.match(html, /\$6/);
  assert.match(html, /No price yet/);
  // Read-only for someone the table gives no picker, and the release for the account-unlock holders.
  const readOnly = await render("en", React.createElement(OrderBoard, boardProps({ canMove: () => false, unlocks: true, onRelease: () => {} })));
  assert.doesNotMatch(readOnly, /Move to…/);
  assert.doesNotMatch(readOnly, /type="checkbox"/);
  assert.match(readOnly, /Gigs done: give the account to someone else/);
});

test("the board and its switch are drawn in Arabic", async () => {
  const { OrderBoard, ServiceViews } = await vite.ssrLoadModule("/app/order-board.tsx");
  const html = await render("ar", React.createElement(ServiceViews, { board: React.createElement(OrderBoard, boardProps()) }, React.createElement("p", null, "TABLE")));
  assert.match(html, /aria-pressed="true"[^>]*>.*?اللوحة/s, "the board opens first");
  assert.doesNotMatch(html, /TABLE/);
  for (const word of ["جاهز للشراء", "متوقف", "تحقق الهدف: لا شراء بعد الآن", "انقل إلى…", "ينقص \u2066$7\u2069", "محظور"]) assert.match(html, new RegExp(word.replace(/[$]/g, "\\$")), word);
  for (const english of ["Ready to buy", "Stuck only", "Goal reached", "Move to…", "Waiting for a keeper"]) assert.doesNotMatch(html, new RegExp(english), english);
});

// ---------------------------------------------------------------- the moves, on /api/operations

const testDirectory = fs.mkdtempSync(join(tmpdir(), "depi-order-board-"));
after(() => fs.rmSync(testDirectory, { recursive: true, force: true }));
const sqlite = new DatabaseSync(":memory:");
sqlite.exec("PRAGMA foreign_keys=ON");
for (const file of fs.readdirSync("drizzle").filter((f) => f.endsWith(".sql")).sort()) sqlite.exec(fs.readFileSync("drizzle/" + file, "utf8"));
let current = { id: "coord-a", email: "coord-a@example.com" };
globalThis.__testSupabaseUser = () => ({ id: current.id, email: current.email, user_metadata: { full_name: current.email } });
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
globalThis.__testEnv = { DB, BUCKET: { async put() {}, async get() { return null; }, async delete() {} }, LOCAL_DATA_FALLBACK: "1" };
globalThis.__testHeaders = () => new Headers();
const exec = (sql, ...args) => sqlite.prepare(sql).run(...args);

let built;
async function operations() {
  if (built) return built;
  const output = join(testDirectory, "operations.mjs");
  await build({
    entryPoints: ["app/api/operations/route.ts"],
    bundle: true,
    platform: "node",
    format: "esm",
    outfile: output,
    logLevel: "silent",
    plugins: [
      { name: "native-sharp", setup: (b) => b.onResolve({ filter: /^sharp$/ }, () => ({ path: import.meta.resolve("sharp"), external: true })) },
      {
        name: "test-supabase-auth",
        setup(b) {
          b.onResolve({ filter: /supabase\/server$/ }, () => ({ path: "supabase-server", namespace: "auth-mock" }));
          b.onLoad({ filter: /.*/, namespace: "auth-mock" }, () => ({
            contents: "export const getSupabaseUser=async()=>globalThis.__testSupabaseUser();export const isSupabaseConfigured=()=>true;export const createSupabaseServerClient=async()=>({auth:{}})",
            loader: "js",
          }));
        },
      },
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
  built = await import(pathToFileURL(output).href);
  return built;
}
/** The console's mutate, reduced: one POST to /api/operations, the server's refusal thrown as it is. */
const sendAs = (who) => async (action, body) => {
  const api = await operations();
  current = { id: who, email: who + "@example.com" };
  exec("DELETE FROM rate_limits");
  const r = await api.POST(new Request("https://test.local/api/operations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, action, request_id: "req-" + Math.random() }) }));
  const v = await r.json();
  if (v.error) throw new Error(v.error);
  return v;
};

const at = "2026-12-01T09:00:00.000Z";
const person = (id, roles, team = null) =>
  exec("INSERT INTO users(id,email,name,roles,scopes,active,team) VALUES(?,?,?,?,?,1,?)", id, id + "@example.com", "Test " + id, JSON.stringify(roles), "[]", team);
person("coord-a", ["Operations Coordinator"], "Service Team");
person("coord-b", ["Operations Coordinator"], "Service Team");
person("po-1", ["Project Operations"]);
person("coach-a", ["Coach"]);
exec("INSERT INTO policies(id,name,status,config,created_by,created_at) VALUES('R5-test','Round 5','Active','{}','po-1',?)", at);
for (const [id, coord] of [["TEST_GA", "coord-a"], ["TEST_GB", "coord-b"]])
  exec(
    "INSERT INTO groups(id,name,track,provider,coordinator,supervisor,coach,pathway,start_date,status,policy_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
    id, "Group " + id, "Graphic Design", "Test Provider", coord, "po-1", "coach-a", "Freelancing", "2026-10-01", "Active", "R5-test",
  );
for (const [id, group] of [["S-1", "TEST_GA"], ["S-2", "TEST_GA"], ["S-3", "TEST_GB"]])
  exec("INSERT INTO students(id,name,group_id,email,lifecycle,national_id,created_at) VALUES(?,?,?,?,?,?,?)", id, "Student " + id, group, id.toLowerCase() + "@example.com", "Active", "TEST-NID-MARKER-" + id, at);
for (const [id, student] of [["ACC-1", "S-1"], ["ACC-2", "S-2"], ["ACC-3", "S-3"]])
  exec("INSERT INTO accounts(id,platform,label,status,credits,coordinator_id,student_id,linked_at) VALUES(?,?,?,?,?,?,?,?)", id, "Kafeel", id.toLowerCase() + "@example.com", "Assigned", 50, "coord-a", student, at);
const latestOf = (accountId) => sqlite.prepare("SELECT * FROM account_orders WHERE account_id=? ORDER BY created_at DESC, rowid DESC LIMIT 1").get(accountId) || null;
const card = (accountId, studentId) => ({ id: accountId, student_id: studentId, label: accountId.toLowerCase() + "@example.com", platform: "Kafeel", status: "Assigned", latest: latestOf(accountId), portal: null });

test("a card moved on the board goes through the same server rules as the table", async () => {
  const send = sendAs("coord-a");
  const step = async (target, input = {}) => {
    const [result] = await runMoves([{ row: card("ACC-1", "S-1"), steps: moveSteps(card("ACC-1", "S-1"), target, input, coordinator) }], send);
    return result;
  };
  assert.equal((await step("Buy")).ok, true);
  assert.equal(latestOf("ACC-1").status, "Buy", "no order yet: the move starts one, as the picker does");
  assert.equal((await step("In Progress")).ok, true);
  assert.equal((await step("Done", { price: "6" })).ok, true, "the price first, then Done");
  assert.equal(latestOf("ACC-1").status, "Done");
  assert.equal(Number(latestOf("ACC-1").amount), 6);
  assert.equal((await step("Proof Uploaded")).ok, true);
  assert.equal(latestOf("ACC-1").status, "Proof Uploaded");
  // The server's own refusals come back to the person, word for word.
  const raw = await runMoves([{ row: card("ACC-1", "S-1"), steps: [{ action: "account_order_status", body: { id: latestOf("ACC-1").id, status: "Done" } }] }], send);
  assert.equal(raw[0].ok, false, "only a keeper takes the POH back");
  assert.match(raw[0].error, /cannot become Done/);
  // A keeper can, through the same button's request.
  const back = await runMoves([{ row: card("ACC-1", "S-1"), steps: moveSteps(card("ACC-1", "S-1"), "Done", {}, keeper) }], sendAs("po-1"));
  assert.equal(back[0].ok, true);
  assert.equal(latestOf("ACC-1").status, "Done");
  // A cancellation keeps its reason, as the table's dialog does.
  const cancel = await runMoves([{ row: card("ACC-1", "S-1"), steps: moveSteps(card("ACC-1", "S-1"), "Cancelled", { note: "Test reason" }, coordinator) }], send);
  assert.equal(cancel[0].ok, true);
  assert.equal(latestOf("ACC-1").status, "Cancelled");
  assert.match(latestOf("ACC-1").note, /Test reason/);
});

test("several cards: each is sent on its own and a refusal leaves the others moved", async () => {
  const send = sendAs("coord-a");
  const cards = [card("ACC-2", "S-2"), card("ACC-3", "S-3")];
  const results = await runMoves(cards.map((r) => ({ row: r, steps: moveSteps(r, "In Progress", {}, coordinator) })), send);
  assert.deepEqual(results.map((r) => r.ok), [true, false]);
  assert.match(results[1].error, /another coordinator's|not found within your assigned scope/, "S-3 is coord-b's student: the server refuses, as for the table");
  assert.equal(latestOf("ACC-2").status, "In Progress");
  assert.equal(latestOf("ACC-3"), null, "nothing written for the refused card");
  assert.deepEqual(summarize(results), { moved: 1, refused: 1, reasons: [{ reason: results[1].error, count: 1 }] });
  assert.equal(cardKey(cards[0]), "ACC-2:S-2");
});
