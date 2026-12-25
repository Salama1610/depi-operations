import test, { after } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import { build } from "esbuild";
import ts from "typescript";
import {
  buyQueue,
  lowCredit,
  median,
  MIN_PRICED_ORDERS,
  PLACES_PER_STUDENT,
  stepLines,
  stepText,
  STUCK_AFTER_DAYS,
  stuckOrders,
  usableAccount,
} from "../lib/domain/buy-next.ts";
import { buyNextLevels, cueTone } from "../lib/domain/levels.ts";
import { ar } from "../lib/i18n/ar.ts";

// The buy-next panel (25 December 2026): the three lists' rules on made-up
// rows, then /api/buy-next on the in-memory database the other route suites
// use, as each kind of person. Every name, email and number here is invented.

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-25T10:00:00.000Z");
const ago = (days, hours = 0) => new Date(NOW - days * DAY - hours * 3_600_000).toISOString();

const pupil = (id, extra = {}) => ({
  id,
  name: "Student " + id,
  group_id: "ALX5_DRT1_S1",
  lifecycle: "Active",
  in_scope: true,
  approved_services: 1,
  approved: 0,
  pending: 0,
  graduated: false,
  ...extra,
});
const account = (id, extra = {}) => ({
  id,
  label: id.toLowerCase() + "@example.com",
  platform: "Kafiil",
  status: "Assigned",
  credits: 20,
  pending_credits: 0,
  coordinator_state: null,
  student_id: null,
  linked_at: ago(30),
  second: null,
  ...extra,
});
const order = (id, accountId, studentId, status, extra = {}) => ({
  id,
  account_id: accountId,
  student_id: studentId,
  status,
  amount: null,
  created_at: ago(3),
  updated_at: ago(3),
  proof_at: null,
  coordinator: "coord-a",
  student_name: "Student " + studentId,
  group_id: "ALX5_DRT1_S1",
  account_label: accountId.toLowerCase() + "@example.com",
  account_platform: "Kafiil",
  ...extra,
});
const queueOf = (input) => buyQueue({ now: NOW, gigsSheetAt: ago(1), orders: [], ...input });
const rowOf = (rows, id) => rows.find((r) => r.student_id === id);

// ---------------------------------------------------------------- the queue

test("the queue: two approved first, then one, then none; inside each, the longest since the last order", () => {
  const rows = queueOf({
    students: [
      pupil("S0-PLACED", { approved: 0 }),
      pupil("S1", { approved: 1 }),
      pupil("S2-NEW", { approved: 2 }),
      pupil("S2-OLD", { approved: 2 }),
      pupil("S0-NEVER", { approved: 0 }),
    ],
    accounts: [
      account("A-S0", { student_id: "S0-PLACED", linked_at: ago(50) }),
      account("A-S1", { student_id: "S1", linked_at: ago(40) }),
      account("A-NEW", { student_id: "S2-NEW", linked_at: ago(10) }),
      account("A-OLD", { student_id: "S2-OLD", linked_at: ago(60) }),
    ],
    orders: [
      // S2-OLD's last order was 20 days ago, before the sheet; S2-NEW has had no order, their place is 10 days old.
      order("O-OLD", "A-OLD", "S2-OLD", "Proof Uploaded", { created_at: ago(20), updated_at: ago(15), proof_at: ago(15), amount: 5 }),
    ],
  });
  assert.deepEqual(
    rows.map((r) => r.student_id),
    // S0-NEVER has neither an order nor a place: the longest wait of all in their rank.
    ["S2-OLD", "S2-NEW", "S1", "S0-NEVER", "S0-PLACED"],
  );
  assert.equal(rowOf(rows, "S2-OLD").waiting_since, ago(20), "the last order, not the place");
  assert.equal(rowOf(rows, "S2-OLD").days_waiting, 20);
  assert.equal(rowOf(rows, "S2-NEW").waiting_since, ago(10), "no order: since the place was given");
  assert.equal(rowOf(rows, "S0-NEVER").waiting_since, null);
  assert.equal(rowOf(rows, "S0-NEVER").days_waiting, null);
  assert.equal(rowOf(rows, "S1").needed, 2);
});

test("a cancelled order is not a last order", () => {
  const rows = queueOf({
    students: [pupil("S-A", { approved: 1 }), pupil("S-B", { approved: 1 })],
    accounts: [account("A-A", { student_id: "S-A", linked_at: ago(30) }), account("A-B", { student_id: "S-B", linked_at: ago(5) })],
    orders: [order("O-X", "A-B", "S-B", "Cancelled", { created_at: ago(2) })],
  });
  assert.equal(rowOf(rows, "S-B").waiting_since, ago(5));
  assert.deepEqual(rows.map((r) => r.student_id), ["S-A", "S-B"]);
});

test("graduated, revoked, withdrawn, inactive and three-approved students get nothing more", () => {
  const ids = ["GRAD", "REVOKED", "WITHDRAWN", "PAUSED", "THREE", "FOUR", "KEEP"];
  const rows = queueOf({
    students: [
      pupil("GRAD", { graduated: true }),
      pupil("REVOKED", { lifecycle: "Revoked" }),
      pupil("WITHDRAWN", { lifecycle: "Withdrawn" }),
      pupil("PAUSED", { lifecycle: "Paused" }),
      pupil("THREE", { approved: 3 }),
      pupil("FOUR", { approved: 4 }),
      pupil("KEEP", { approved: 1 }),
    ],
    // Every one of them holds a free place: still nobody but KEEP is listed.
    accounts: ids.map((id) => account("A-" + id, { student_id: id })),
  });
  assert.deepEqual(rows.map((r) => r.student_id), ["KEEP"]);
});

test("who is listed without a place: seen by this person, in a service group, with an approved Kafiil or Nafezly service", () => {
  const rows = queueOf({
    students: [
      pupil("READY"),
      pupil("NOT-MINE", { in_scope: false }),
      pupil("OTHER-GROUP", { group_id: "GT1" }),
      pupil("NO-SERVICE", { approved_services: 0 }),
      pupil("DEMO-S1", { group_id: "DEMO-G1" }),
      // A student of a paused group who still holds a place is still theirs to buy for.
      pupil("PAUSED-GROUP", { group_id: "CAI5_DRT1_S1", in_scope: false, approved_services: 0 }),
    ],
    accounts: [account("A-PG", { student_id: "PAUSED-GROUP" })],
  });
  assert.deepEqual(rows.map((r) => r.student_id).sort(), ["DEMO-S1", "PAUSED-GROUP", "READY"]);
  assert.equal(rowOf(rows, "READY").stage, "needs-place");
  assert.equal(stepText(rowOf(rows, "READY").step), "No account place: needs one first");
  assert.equal(rowOf(rows, "PAUSED-GROUP").stage, "buy");
});

test("the next step: a free place, a place whose order was cancelled, no place, an unusable place, every place used", () => {
  const rows = queueOf({
    students: [
      pupil("FREE"),
      pupil("CANCELLED"),
      pupil("BOTH"),
      pupil("NONE"),
      pupil("BLOCKED"),
      pupil("BROKEN"),
      pupil("USED"),
      pupil("FULL"),
      pupil("RETIRED"),
      pupil("SECOND"),
    ],
    accounts: [
      account("A-FREE", { student_id: "FREE" }),
      account("A-CAN", { student_id: "CANCELLED" }),
      account("A-BOTH-CAN", { student_id: "BOTH", linked_at: ago(40) }),
      account("A-BOTH-NEW", { student_id: "BOTH", linked_at: ago(20) }),
      account("A-BLOCKED", { student_id: "BLOCKED", status: "Blocked" }),
      account("A-BROKEN", { student_id: "BROKEN", coordinator_state: "Does not work" }),
      account("A-USED", { student_id: "USED" }),
      account("A-FULL-1", { student_id: "FULL" }),
      account("A-FULL-2", { student_id: "FULL" }),
      account("A-FULL-3", { student_id: "FULL" }),
      account("A-RETIRED", { student_id: "RETIRED", status: "Retired" }),
      // The second student of another student's account: a place too.
      account("A-SHARED", { student_id: "SOMEONE", second: { student_id: "SECOND" } }),
    ],
    orders: [
      order("O-CAN", "A-CAN", "CANCELLED", "Cancelled"),
      order("O-BOTH", "A-BOTH-CAN", "BOTH", "Cancelled"),
      order("O-USED", "A-USED", "USED", "Proof Uploaded", { proof_at: ago(20), updated_at: ago(20), created_at: ago(25) }),
      ...["1", "2", "3"].map((n) => order("O-FULL-" + n, "A-FULL-" + n, "FULL", "Proof Uploaded", { proof_at: ago(20), updated_at: ago(20), created_at: ago(25) })),
    ],
  });
  const line = (id) => stepText(rowOf(rows, id).step);
  assert.equal(line("FREE"), "Has a place on a-free@example.com, no order yet");
  assert.equal(rowOf(rows, "FREE").stage, "buy");
  assert.equal(rowOf(rows, "FREE").next_account_id, "A-FREE");
  assert.equal(rowOf(rows, "FREE").next_account_label, "a-free@example.com");
  assert.equal(rowOf(rows, "FREE").level, "act");
  // Only a place with no order, or with a cancelled one, takes the next order.
  assert.equal(line("CANCELLED"), "Has a place on a-can@example.com, its last order was cancelled");
  assert.equal(rowOf(rows, "CANCELLED").stage, "buy");
  assert.equal(rowOf(rows, "BOTH").next_account_id, "A-BOTH-NEW", "a place never bought on comes before a cancelled one");
  assert.equal(line("NONE"), "No account place: needs one first");
  assert.equal(rowOf(rows, "NONE").stage, "needs-place");
  assert.equal(rowOf(rows, "NONE").next_account_id, null);
  assert.equal(line("BLOCKED"), "Their place on a-blocked@example.com cannot be used now: the account needs attention");
  assert.equal(line("BROKEN"), "Their place on a-broken@example.com cannot be used now: the account needs attention");
  assert.equal(rowOf(rows, "BLOCKED").places[0].usable, false);
  assert.equal(line("USED"), "Every place they hold is used: needs another place");
  assert.equal(rowOf(rows, "USED").places[0].orders, 1);
  assert.equal(line("FULL"), "Holds three places, all used: the people who keep the accounts decide what next");
  assert.equal(rowOf(rows, "FULL").places.length, PLACES_PER_STUDENT);
  // A retired account is off the system: no place.
  assert.equal(line("RETIRED"), "No account place: needs one first");
  assert.equal(rowOf(rows, "RETIRED").places.length, 0);
  assert.equal(line("SECOND"), "Has a place on a-shared@example.com, no order yet");
  for (const r of rows) assert.equal(r.level, buyNextLevels[r.stage]);
});

test("a student whose open orders and pending gigs already cover what is missing is waiting, not to buy for", () => {
  const rows = queueOf({
    students: [
      pupil("SIX-DAYS", { approved: 2 }),
      pupil("TODAY", { approved: 2 }),
      pupil("YESTERDAY", { approved: 2 }),
      pupil("SHORT", { approved: 1 }),
      pupil("PENDING-TWO", { approved: 1, pending: 2 }),
      pupil("PENDING-ONE", { approved: 2, pending: 1 }),
      pupil("FINISHED-NEW", { approved: 2 }),
      pupil("FINISHED-OLD", { approved: 2 }),
    ],
    accounts: [
      account("A-SIX", { student_id: "SIX-DAYS" }),
      account("A-SIX-FREE", { student_id: "SIX-DAYS" }),
      account("A-TODAY", { student_id: "TODAY" }),
      account("A-YESTERDAY", { student_id: "YESTERDAY" }),
      account("A-SHORT", { student_id: "SHORT" }),
      account("A-SHORT-FREE", { student_id: "SHORT" }),
      account("A-PT", { student_id: "PENDING-TWO" }),
      account("A-PO", { student_id: "PENDING-ONE" }),
      account("A-FN", { student_id: "FINISHED-NEW" }),
      account("A-FO", { student_id: "FINISHED-OLD" }),
    ],
    orders: [
      order("O-SIX", "A-SIX", "SIX-DAYS", "In Progress", { created_at: ago(6), updated_at: ago(2) }),
      order("O-TODAY", "A-TODAY", "TODAY", "Buy", { created_at: ago(0, 3) }),
      order("O-YESTERDAY", "A-YESTERDAY", "YESTERDAY", "Done", { created_at: ago(1, 2) }),
      order("O-SHORT", "A-SHORT", "SHORT", "In Progress", { created_at: ago(4) }),
      // Finished after the gigs sheet in use was uploaded (a day ago): the sheet cannot show it yet.
      order("O-FN", "A-FN", "FINISHED-NEW", "Proof Uploaded", { created_at: ago(8), proof_at: ago(0, 5), updated_at: ago(0, 5) }),
      order("O-FO", "A-FO", "FINISHED-OLD", "Proof Uploaded", { created_at: ago(9), proof_at: ago(3), updated_at: ago(3) }),
    ],
  });
  const line = (id) => stepText(rowOf(rows, id).step);
  assert.equal(rowOf(rows, "SIX-DAYS").stage, "waiting", "a free place, but the open order covers the one gig missing");
  assert.equal(line("SIX-DAYS"), "Waiting on an order placed 6 days ago");
  assert.deepEqual(rowOf(rows, "SIX-DAYS").step.values, { v0: 6 });
  assert.equal(rowOf(rows, "SIX-DAYS").next_account_id, null);
  assert.equal(rowOf(rows, "SIX-DAYS").open_orders, 1);
  assert.equal(rowOf(rows, "SIX-DAYS").level, "none");
  assert.equal(line("TODAY"), "Waiting on an order placed today");
  assert.equal(line("YESTERDAY"), "Waiting on an order placed yesterday", "Done is still open: the proof is not up");
  // Two missing, one on its way: buy on the free place.
  assert.equal(rowOf(rows, "SHORT").stage, "buy");
  assert.equal(rowOf(rows, "SHORT").next_account_id, "A-SHORT-FREE");
  assert.equal(rowOf(rows, "SHORT").open_orders, 1);
  assert.equal(line("PENDING-TWO"), "Waiting on 2 gigs pending on the portal");
  assert.equal(line("PENDING-ONE"), "Waiting on a gig pending on the portal");
  assert.equal(line("FINISHED-NEW"), "Waiting for a finished order to show on the portal");
  // Finished before the sheet: the sheet already says what came of it.
  assert.equal(rowOf(rows, "FINISHED-OLD").stage, "needs-place");
  assert.equal(line("FINISHED-OLD"), "Every place they hold is used: needs another place");
});

test("with no gigs sheet in use, every finished order counts as on its way", () => {
  const rows = buyQueue({
    now: NOW,
    gigsSheetAt: null,
    students: [pupil("S", { approved: 2 })],
    accounts: [account("A", { student_id: "S" })],
    orders: [order("O", "A", "S", "Proof Uploaded", { proof_at: ago(30) })],
  });
  assert.equal(rows[0].stage, "waiting");
});

test("the queue sends only what the panel shows", () => {
  const [row] = queueOf({ students: [pupil("S", { national_id: "TEST-NOT-AN-ID" })], accounts: [account("A", { student_id: "S", comments: "TEST-COMMENT", owner_name: "TEST-OWNER" })] });
  assert.deepEqual(Object.keys(row).sort(), [
    "approved", "days_waiting", "group_id", "level", "needed", "next_account_id", "next_account_label", "open_orders", "pending", "places", "stage", "step", "student_id", "student_name", "waiting_since",
  ]);
  assert.deepEqual(Object.keys(row.places[0]).sort(), ["account_id", "account_label", "open", "orders", "platform", "status", "usable"]);
});

test("which accounts take an order now", () => {
  assert.equal(usableAccount(account("A", { status: "Available" })), true);
  assert.equal(usableAccount(account("A", { status: "Assigned" })), true);
  for (const status of ["Blocked", "Access issue", "Under review", "Cooldown", "Locked", "Retired", "Funding blocked"]) assert.equal(usableAccount(account("A", { status })), false, status);
  for (const state of ["Does not work", "Needs a new account"]) assert.equal(usableAccount(account("A", { coordinator_state: state })), false, state);
  assert.equal(usableAccount(account("A", { coordinator_state: "Works" })), true);
});

// ---------------------------------------------------------------- stuck orders

test("stuck orders: open, no change for more than five days, the oldest first, with what each waits for", () => {
  assert.equal(STUCK_AFTER_DAYS, 5);
  const rows = stuckOrders(
    [
      order("IP-6", "A", "S1", "In Progress", { updated_at: ago(6), created_at: ago(9) }),
      order("IP-5", "A", "S1", "In Progress", { updated_at: ago(5), created_at: ago(9) }),
      order("IP-5h", "A", "S1", "In Progress", { updated_at: ago(5, 1), created_at: ago(9) }),
      order("BUY-9", "A", "S2", "Buy", { updated_at: ago(9), created_at: ago(9) }),
      order("DONE-7", "A", "S3", "Done", { updated_at: ago(7), created_at: ago(12) }),
      order("NO-UPDATE", "A", "S4", "In Progress", { updated_at: null, created_at: ago(8) }),
      order("FINISHED", "A", "S5", "Proof Uploaded", { updated_at: ago(30), created_at: ago(40) }),
      order("CANCELLED", "A", "S6", "Cancelled", { updated_at: ago(30), created_at: ago(40) }),
      order("FRESH", "A", "S7", "Buy", { updated_at: ago(1), created_at: ago(20) }),
    ],
    NOW,
  );
  assert.deepEqual(rows.map((r) => r.order_id), ["BUY-9", "NO-UPDATE", "DONE-7", "IP-6", "IP-5h"], "exactly five days is not stuck yet; a change resets the count");
  const by = (id) => rows.find((r) => r.order_id === id);
  assert.equal(by("BUY-9").days, 9);
  assert.equal(by("IP-5h").days, 5);
  assert.equal(stepText(by("BUY-9").waiting_for), "Bought, the student has not started");
  assert.equal(stepText(by("IP-6").waiting_for), "In progress: waiting for the student to deliver");
  assert.equal(stepText(by("DONE-7").waiting_for), "Waiting for the coordinator's proof");
  assert.equal(by("NO-UPDATE").updated_at, null);
  for (const r of rows) assert.equal(r.level, "act");
  assert.deepEqual(Object.keys(rows[0]).sort(), [
    "account_id", "account_label", "coordinator", "created_at", "days", "group_id", "level", "order_id", "platform", "status", "student_id", "student_name", "updated_at", "waiting_for",
  ]);
});

// ---------------------------------------------------------------- low credit

test("the usual cost is a median", () => {
  assert.equal(median([]), null);
  assert.equal(median([5]), 5);
  assert.equal(median([9, 4, 5]), 5);
  assert.equal(median([4, 5, 9, 20]), 7);
  assert.equal(median([1.1, 2.2]), 1.65);
  assert.equal(MIN_PRICED_ORDERS, 3);
});

test("low credit: below one usual order on the account, else on its marketplace; with no prices, only no credit", () => {
  const accounts = [
    account("K-OWN", { credits: 4.5, student_id: "S1", second: { student_id: "S2" } }),
    account("K-OWN-ENOUGH", { credits: 5 }),
    account("K-MARKET", { credits: 4 }),
    account("K-MARKET-ENOUGH", { credits: 7 }),
    account("N-NONE", { platform: "Nafezly", credits: 3 }),
    account("N-EMPTY", { platform: "Nafezly", credits: 0, pending_credits: 10 }),
    account("N-MINUS", { platform: "Nafezly", credits: -2 }),
    account("N-RETIRED", { platform: "Nafezly", credits: 0, status: "Retired" }),
    account("N-LOCKED", { platform: "Nafezly", credits: 0, status: "Locked" }),
    account("N-BLOCKED", { platform: "Nafezly", credits: 0, status: "Blocked" }),
  ];
  const priced = (id, accountId, amount, status = "Proof Uploaded") => order(id, accountId, "S1", status, { amount });
  const orders = [
    priced("P1", "K-OWN", 4),
    priced("P2", "K-OWN", 5),
    priced("P3", "K-OWN", 9),
    // A cancelled order's price went back on the account; a zero says nothing about a price.
    priced("P4", "K-OWN", 100, "Cancelled"),
    priced("P5", "K-OWN", 0),
    priced("P6", "K-OWN", null, "In Progress"),
    priced("P7", "K-OWN-ENOUGH", 5, "Done"),
    priced("P8", "K-MARKET", 20, "Done"),
  ];
  const { accounts: rows, priced: withPrice, orders: counted } = lowCredit(accounts, orders);
  assert.deepEqual(rows.map((r) => r.account_id), ["N-MINUS", "N-BLOCKED", "N-EMPTY", "K-MARKET", "K-OWN"], "the least credit first");
  const by = (id) => rows.find((r) => r.account_id === id);
  // Its own three priced orders: 4, 5, 9.
  assert.equal(by("K-OWN").basis, "account");
  assert.equal(by("K-OWN").typical_cost, 5);
  assert.equal(by("K-OWN").priced_orders, 3);
  assert.equal(by("K-OWN").shortfall, 0.5);
  assert.equal(by("K-OWN").students, 2);
  assert.equal(by("K-OWN").level, "watch");
  assert.equal(stepText(by("K-OWN").step), "Usually $5 on this account (median of 3 orders)");
  // One priced order of its own: Kafiil's five priced orders, 4, 5, 9, 5, 20.
  assert.equal(by("K-MARKET").basis, "marketplace");
  assert.equal(by("K-MARKET").typical_cost, 5);
  assert.equal(stepText(by("K-MARKET").step), "Usually $5 on Kafiil (median of 5 orders)");
  // No Nafezly prices at all: only the accounts with no credit left.
  assert.equal(by("N-EMPTY").basis, "none");
  assert.equal(by("N-EMPTY").typical_cost, null);
  assert.equal(by("N-EMPTY").shortfall, null);
  assert.equal(by("N-EMPTY").pending_credits, 10);
  assert.equal(by("N-EMPTY").level, "act");
  assert.equal(stepText(by("N-EMPTY").step), "No prices recorded to compare with: listed because no credit is left");
  assert.equal(by("N-MINUS").credits, -2);
  assert.equal(withPrice, 5, "priced orders: not cancelled, more than zero");
  assert.equal(counted, 7, "orders that count: every one not cancelled");
});

test("an account with credit and a usual cost below it is fine; an empty one is listed whatever its prices say", () => {
  const accounts = [account("K-FULL", { credits: 50 }), account("K-ZERO", { credits: 0 })];
  const orders = ["1", "2", "3"].map((n) => order("P" + n, "K-FULL", "S1", "Done", { amount: 6 }));
  const { accounts: rows } = lowCredit(accounts, orders);
  assert.deepEqual(rows.map((r) => [r.account_id, r.basis, r.typical_cost, r.level]), [["K-ZERO", "marketplace", 6, "act"]]);
});

// ---------------------------------------------------------------- the rules agree with the rest of the app

test("three places a student, as lib/service-followup counts them", () => {
  const source = fs.readFileSync("lib/service-followup.ts", "utf8");
  const declared = source.match(/export const accountsPerStudent = (\d+);/);
  assert.ok(declared, "accountsPerStudent was found");
  assert.equal(PLACES_PER_STUDENT, Number(declared[1]));
});

test("the panel's levels are levels the cues know", () => {
  for (const [state, level] of Object.entries(buyNextLevels)) {
    assert.ok(Object.hasOwn(cueTone, level), state);
  }
});

const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");

test("every line of the panel and the route has its Arabic, with the same placeholders", () => {
  const keys = new Set(stepLines);
  const source = fs.readFileSync("app/buy-next.tsx", "utf8");
  const sf = ts.createSourceFile("buy-next.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const visit = (node) => {
    if (ts.isCallExpression(node) && node.expression.getText(sf) === "t" && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])) keys.add(node.arguments[0].text);
    ts.forEachChild(node, visit);
  };
  visit(sf);
  const refusal = fs.readFileSync("app/api/buy-next/route.ts", "utf8").match(/const refusal = "([^"]+)";/);
  assert.ok(refusal, "the route's refusal was found");
  keys.add(refusal[1]);
  assert.ok(keys.size > 50, "the panel's strings were found");
  const missing = [...keys].filter((k) => !(k in ar));
  assert.deepEqual(missing, [], "untranslated");
  for (const k of keys) assert.equal(placeholders(ar[k]), placeholders(k), k);
});

// ---------------------------------------------------------------- the route

const testDirectory = fs.mkdtempSync(join(tmpdir(), "depi-buy-next-"));
after(() => fs.rmSync(testDirectory, { recursive: true, force: true }));

const sqlite = new DatabaseSync(":memory:");
sqlite.exec("PRAGMA foreign_keys=ON");
for (const file of fs.readdirSync("drizzle").filter((f) => f.endsWith(".sql")).sort()) sqlite.exec(fs.readFileSync("drizzle/" + file, "utf8"));

let current = { id: "admin-1", email: "admin-1@example.com" };
const as = (id) => {
  current = { id, email: id.toLowerCase() + "@example.com" };
};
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
const route = () => (built ??= buildRoute());
async function buildRoute() {
  const output = join(testDirectory, "route-buy-next.mjs");
  await build({
    entryPoints: ["app/api/buy-next/route.ts"],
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
  return import(pathToFileURL(output).href);
}

// The people, all made up.
const person = (id, roles, team = null) =>
  exec("INSERT INTO users(id,email,name,roles,scopes,active,team) VALUES(?,?,?,?,?,1,?)", id, id.toLowerCase() + "@example.com", "Test " + id, JSON.stringify(roles), "[]", team);
person("admin-1", ["Operations Systems / Admin"]);
person("po-1", ["Project Operations"]);
person("sup-svc", ["Team Supervisor"], "Service Team");
person("sup-t", ["Team Supervisor"], "Target Team");
person("coord-a", ["Operations Coordinator"], "Service Team");
person("coord-b", ["Operations Coordinator"], "Service Team");
person("coord-c", ["Operations Coordinator"], "Target Team");
person("coach-a", ["Coach"]);
person("ql-1", ["Quality Lead"]);
person("coachops-1", ["Coach Operations"]);
person("norole-1", []);
person("DEMO-COORD", ["Operations Coordinator"], "Service Team");
person("DEMO-SUP", ["Team Supervisor"], "Service Team");

const at = "2026-12-01T09:00:00.000Z";
exec("INSERT INTO policies(id,name,status,config,created_by,created_at) VALUES('R5-test','Round 5','Active','{}','admin-1',?)", at);
const group = (id, coordinator, supervisor, track = "Graphic Design") =>
  exec(
    "INSERT INTO groups(id,name,track,provider,coordinator,supervisor,coach,pathway,start_date,status,policy_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
    id, "Group " + id, track, "Test Provider", coordinator, supervisor, "coach-a", "Freelancing", "2026-10-01", "Active", "R5-test",
  );
// Two service groups under the Service Team's supervisor, a Target Team group, and a demo group.
group("ALX5_DRT1_S1", "coord-a", "sup-svc");
group("DKH5_DRT2_S1", "coord-b", "sup-svc");
group("GT1", "coord-c", "sup-t");
group("DEMO-G1", "DEMO-COORD", "DEMO-SUP");
// A made-up marker where a national ID would be, so a leak is easy to see.
let nid = 0;
const student = (id, groupId, lifecycle = "Active") =>
  exec(
    "INSERT INTO students(id,name,group_id,email,lifecycle,national_id,created_at) VALUES(?,?,?,?,?,?,?)",
    id, "Student " + id, groupId, id.toLowerCase() + "@example.com", lifecycle, "TEST-NID-MARKER-" + ++nid, at,
  );
student("SA1", "ALX5_DRT1_S1");
student("SA2", "ALX5_DRT1_S1");
student("SA3", "ALX5_DRT1_S1");
student("SA4", "ALX5_DRT1_S1");
student("SA5", "ALX5_DRT1_S1", "Withdrawn");
student("SB1", "DKH5_DRT2_S1");
student("SB2", "DKH5_DRT2_S1");
student("SC1", "GT1");
student("DEMO-S1", "DEMO-G1");

const day = (n) => new Date(Date.now() - n * DAY).toISOString();
const accountRow = (id, platform, credits, studentId, coordinator) =>
  exec(
    "INSERT INTO accounts(id,platform,label,status,credits,coordinator_id,student_id,linked_at,comments,owner_name) VALUES(?,?,?,?,?,?,?,?,?,?)",
    id, platform, id.toLowerCase() + "@example.com", "Assigned", credits, coordinator, studentId, day(30), "TEST-COMMENT-MARKER", "TEST-OWNER-MARKER",
  );
accountRow("ACC-A1", "Kafiil", 50, "SA1", "coord-a");
accountRow("ACC-A2", "Kafiil", 0, "SA3", "coord-a");
accountRow("ACC-B1", "Nafezly", 0, "SB1", "coord-b");
accountRow("DEMO-ACC1", "Kafiil", 0, "DEMO-S1", "DEMO-COORD");
exec("INSERT INTO account_secrets(account_id,username,secret,iv,updated_by,updated_at) VALUES('ACC-A1','TEST-USERNAME-MARKER','TEST-PASSWORD-MARKER','TEST-IV','admin-1',?)", at);
const link = (id, studentId, platform, accountId = null) =>
  exec(
    "INSERT INTO service_links(id,student_id,slot,url,normalized_url,platform,qc_status,submitted_at,updated_at,account_id) VALUES(?,?,1,?,?,?,'Locked',?,?,?)",
    id, studentId, "https://example.com/" + id, "example.com/" + id, platform, at, at, accountId,
  );
// SA2 has an approved service and no place yet; SB2 (coord-b's) is the second student on coord-a's ACC-A1.
link("L-SA2", "SA2", "Kafiil");
link("L-SB2", "SB2", "Kafiil", "ACC-A1");
const orderRow = (id, accountId, studentId, coordinator, status, created, updated) =>
  exec(
    "INSERT INTO account_orders(id,account_id,student_id,coordinator,amount,note,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)",
    id, accountId, studentId, coordinator, null, "TEST-NOTE-MARKER", status, day(created), day(updated),
  );
orderRow("O-SA3", "ACC-A2", "SA3", "coord-a", "In Progress", 12, 10);
orderRow("O-SB1", "ACC-B1", "SB1", "coord-b", "Buy", 8, 8);
// The portal sheets in use: SA1 and SA3 have two approved gigs; SA4 has graduated.
exec("INSERT INTO portal_uploads(id,sheet,batch_id,status,uploaded_by,created_at,committed_at) VALUES('U-S','students','B-S','Active','admin-1',?,?)", at, at);
exec("INSERT INTO portal_uploads(id,sheet,batch_id,status,uploaded_by,created_at,committed_at) VALUES('U-G','gigs','B-G','Active','admin-1',?,?)", at, at);
for (const [sid, status] of [["SA1", "In Progress"], ["SA3", "In Progress"], ["SA4", "Graduated"]])
  exec("INSERT INTO portal_students(id,batch_id,student_id,portal_id,final_status) VALUES(?,?,?,?,?)", "PS-" + sid, "B-S", sid, "P-" + sid, status);
for (const sid of ["SA1", "SA3", "SA4"])
  for (const n of [1, 2]) exec("INSERT INTO portal_gigs(id,batch_id,portal_student_id,status) VALUES(?,?,?,?)", "PG-" + sid + "-" + n, "B-G", "P-" + sid, "Approved");

const call = async (api, who) => {
  as(who);
  exec("DELETE FROM rate_limits");
  const r = await api.GET();
  return { status: r.status, body: await r.json() };
};
const ids = (list, key) => list.map((r) => r[key]).sort();

test("the route: everyone who sees the Client accounts tab, each with their own accounts' rows only", async () => {
  const api = await route();

  const admin = await call(api, "admin-1");
  assert.equal(admin.status, 200, admin.body.error);
  assert.deepEqual(ids(admin.body.queue, "student_id"), ["SA1", "SA2", "SA3", "SB1", "SB2"], "graduated, withdrawn, demo and Target Team students are left out");
  assert.deepEqual(ids(admin.body.stuck, "order_id"), ["O-SA3", "O-SB1"]);
  assert.deepEqual(ids(admin.body.low, "account_id"), ["ACC-A2", "ACC-B1"], "no prices recorded: the accounts at zero, never a demo one");
  assert.equal(admin.body.stuck_after_days, 5);
  assert.deepEqual(admin.body.prices, { priced: 0, orders: 2 });
  const queue = (body, id) => body.queue.find((r) => r.student_id === id);
  assert.equal(queue(admin.body, "SA1").stage, "buy");
  assert.equal(queue(admin.body, "SA1").approved, 2);
  assert.equal(queue(admin.body, "SA1").next_account_id, "ACC-A1");
  assert.equal(queue(admin.body, "SA2").stage, "needs-place");
  assert.equal(queue(admin.body, "SA3").stage, "waiting", "two approved and an open order");
  assert.equal(queue(admin.body, "SB2").next_account_id, "ACC-A1", "the second student's place counts");
  assert.equal(admin.body.queue[0].approved, 2, "closest to three first");

  for (const who of ["po-1", "sup-svc"]) {
    const r = await call(api, who);
    assert.equal(r.status, 200, `${who}: ${r.body.error}`);
    assert.deepEqual(ids(r.body.queue, "student_id"), ["SA1", "SA2", "SA3", "SB1", "SB2"], who);
  }

  // A coordinator: their own accounts' students, orders and accounts, never the other coordinator's half.
  const a = await call(api, "coord-a");
  assert.equal(a.status, 200, a.body.error);
  assert.deepEqual(ids(a.body.queue, "student_id"), ["SA1", "SA2", "SA3"]);
  assert.deepEqual(ids(a.body.stuck, "order_id"), ["O-SA3"]);
  assert.deepEqual(ids(a.body.low, "account_id"), ["ACC-A2"]);
  assert.deepEqual(queue(a.body, "SA1").places.map((p) => p.account_id), ["ACC-A1"]);
  assert.doesNotMatch(JSON.stringify(a.body), /SB1|SB2|ACC-B1|coord-b/);

  const b = await call(api, "coord-b");
  assert.equal(b.status, 200, b.body.error);
  assert.deepEqual(ids(b.body.queue, "student_id"), ["SB1", "SB2"]);
  assert.deepEqual(ids(b.body.stuck, "order_id"), ["O-SB1"]);
  assert.deepEqual(ids(b.body.low, "account_id"), ["ACC-B1"], "ACC-A1 has credit; ACC-A2 is not theirs");
  assert.doesNotMatch(JSON.stringify(b.body), /SA1|SA2|SA3|ACC-A2/);

  // A demo sign-in sees the demo records and nothing else.
  const demo = await call(api, "DEMO-COORD");
  assert.equal(demo.status, 200, demo.body.error);
  assert.deepEqual(ids(demo.body.queue, "student_id"), ["DEMO-S1"]);
  assert.deepEqual(ids(demo.body.low, "account_id"), ["DEMO-ACC1"]);
  assert.deepEqual(demo.body.stuck, []);
  assert.doesNotMatch(JSON.stringify(demo.body), /"S[AB]\d|ACC-[AB]/);
});

test("the route refuses everyone without the Client accounts tab", async () => {
  const api = await route();
  const refused = /The buy-next list is for the people who see the Client accounts tab/;
  // Roles that never see the tab, and a coordinator and a supervisor of another team with no account.
  for (const who of ["coach-a", "ql-1", "coachops-1", "coord-c", "sup-t"]) {
    const r = await call(api, who);
    assert.equal(r.status, 400, who);
    assert.match(r.body.error || "", refused, who);
    assert.equal(r.body.queue, undefined, who);
  }
  const none = await call(api, "norole-1");
  assert.notEqual(none.status, 200);
  assert.equal(none.body.queue, undefined);
});

test("nothing secret leaves the route", async () => {
  const api = await route();
  for (const who of ["admin-1", "sup-svc", "coord-a", "coord-b"]) {
    const { status, body } = await call(api, who);
    assert.equal(status, 200, who);
    const text = JSON.stringify(body);
    for (const marker of ["TEST-NID-MARKER", "TEST-PASSWORD-MARKER", "TEST-USERNAME-MARKER", "TEST-IV", "TEST-COMMENT-MARKER", "TEST-OWNER-MARKER", "TEST-NOTE-MARKER", "example.com/L-"])
      assert.ok(!text.includes(marker), `${who}: ${marker}`);
    for (const key of ["national_id", "secret", "password", "username", "comments", "owner_name", "note", "email", "phone"])
      assert.ok(!text.includes(`"${key}"`), `${who}: ${key}`);
  }
});
