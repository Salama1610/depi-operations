import assert from "node:assert/strict";
import fs from "node:fs";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { createServer } from "vite";

import {
  accountNeeds,
  cancelReturn,
  linkSweepLines,
  moneyLabelKeys,
  moneySubmitLabel,
  refundFor,
  repeatPreviewLines,
  shareOutReviewers,
  signedUsd,
  unlinkedAccounts,
  usd,
  waitingWithoutReviewer,
} from "../lib/domain/money-actions.ts";
import { ar } from "../lib/i18n/ar.ts";

// The money screens' confirmations and labels (25 December 2026, wave 3 UI):
// the pure rules on made-up rows, the markup of the new blocks in English and
// Arabic, and pattern checks on operations.tsx for the fixes that must stay
// (no native price select, the price before the state, no bulk action that
// runs on one click). Every name, email and number here is invented.

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (file) => fs.readFileSync(new URL("../" + file, import.meta.url), "utf8");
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

// React marks the seam between two text pieces with an empty comment; the
// checks read the text a person sees, so the marks are taken out.
async function render(locale, element) {
  const { LocaleProvider } = await vite.ssrLoadModule("/lib/i18n/context.tsx");
  return renderToStaticMarkup(React.createElement(LocaleProvider, { locale }, element)).replaceAll("<!-- -->", "");
}
const money = () => vite.ssrLoadModule("/app/money-actions.tsx");

// ---------- amounts ----------

test("amounts read as dollars, and a change carries a real minus sign", () => {
  assert.equal(usd(50), "$50");
  assert.equal(usd(12.5), "$12.5");
  assert.equal(usd("7.256"), "$7.26");
  assert.equal(signedUsd(8), "+$8");
  assert.equal(signedUsd(-8), "\u2212$8");
  assert.equal(signedUsd(0), "+$0");
});

// ---------- refunds and cancellations ----------

test("a refund gives back the gig's first charge, and says the credit after it", () => {
  const ledger = [
    { gig_id: "G-1", delta: -3, created_at: "2026-11-02T10:00:00Z" },
    { gig_id: "G-1", delta: -5, created_at: "2026-11-01T10:00:00Z" },
    { gig_id: "G-2", delta: -9, created_at: "2026-11-01T10:00:00Z" },
  ];
  const accounts = [{ id: "ACC-1", label: "client.one@example.com", platform: "Kafeel", credits: 12, status: "Assigned" }];
  const refund = refundFor({ id: "G-1", account_id: "ACC-1" }, ledger, accounts);
  assert.equal(refund.amount, 5, "the earliest charge, as the server picks it");
  assert.equal(refund.now, 12);
  assert.equal(refund.after, 17);
  assert.equal(refund.account.label, "client.one@example.com");

  const unknown = refundFor({ id: "G-9", account_id: "ACC-1" }, ledger, accounts);
  assert.equal(unknown.amount, null, "a charge the page did not load names no number");
  assert.equal(unknown.after, null);
});

test("a cancellation returns the current order's price, and nothing for a finished or unpriced one", () => {
  const orders = [
    { account_id: "A", student_id: "S", status: "Proof Uploaded", amount: 9, created_at: "2026-12-03" },
    { account_id: "A", student_id: "S", status: "Buy", amount: 6, created_at: "2026-12-02" },
    { account_id: "A", student_id: "S", status: "Done", amount: 4, created_at: "2026-12-01" },
  ];
  assert.equal(cancelReturn(orders, "A", "S"), 6, "the latest order without a POH");
  assert.equal(cancelReturn([{ account_id: "A", student_id: "S", status: "Buy", amount: null, created_at: "x" }], "A", "S"), null);
  assert.equal(cancelReturn([{ account_id: "A", student_id: "S", status: "Cancelled", amount: 5, created_at: "x" }], "A", "S"), null);
  assert.equal(cancelReturn(orders.slice(0, 1), "A", "S"), null, "only a finished order: nothing goes back");
  assert.equal(cancelReturn(orders, "A", "OTHER"), null);
});

// ---------- the pool ----------

test("an account's needs come from its state, credit and coordinator; a retired one needs nothing", () => {
  const attention = ["Blocked", "Access Issue", "Funding Block", "Under Review", "Locked"];
  assert.deepEqual(accountNeeds({ status: "Available", credits: 20, coordinator_id: "U1" }, attention), []);
  assert.deepEqual(accountNeeds({ status: "Blocked", credits: 0, coordinator_id: null }, attention), ["attention", "no-credit", "no-coordinator"]);
  assert.deepEqual(accountNeeds({ status: "Available", credits: -1, coordinator_id: "U1" }, attention), ["no-credit"]);
  assert.deepEqual(accountNeeds({ status: "Retired", credits: 0, coordinator_id: null }, attention), []);
});

test("Assign the N shown counts only the accounts it really sends", () => {
  const pool = [{ id: "1", student_id: "S1" }, { id: "2", student_id: null }, { id: "3" }, { id: "4", student_id: "S4" }];
  assert.deepEqual(unlinkedAccounts(pool).map((a) => a.id), ["2", "3"]);
});

// ---------- the share-out on Quality ----------

test("the share-out counts each waiting student once, on the lead's side, without the revoked", () => {
  const links = [
    { student_id: "S1", group_id: "G1", qc_status: "Pending", qc_actor: null },
    { student_id: "S1", group_id: "G1", qc_status: "Needs Correction", qc_actor: null },
    { student_id: "S2", group_id: "G1", qc_status: "Pending", qc_actor: "QM1" },
    { student_id: "S3", group_id: "G1", qc_status: "Locked", qc_actor: null },
    { student_id: "S4", group_id: "DEMO-G", qc_status: "Pending", qc_actor: null },
    { student_id: "S5", group_id: "G2", qc_status: "Pending", qc_actor: null },
  ];
  assert.equal(waitingWithoutReviewer(links, { demo: false }), 2);
  assert.equal(waitingWithoutReviewer(links, { demo: false, revoked: (id) => id === "S5" }), 1);
  assert.equal(waitingWithoutReviewer(links, { demo: true }), 1);
  assert.equal(shareOutReviewers([{ id: "QM1" }, { id: "DEMO-QM" }], false).length, 1);
});

// ---------- the sweeps' sentences ----------

test("the repeat-purchase preview says what it would add, or that there is nothing to add", () => {
  const lines = repeatPreviewLines({ planned: 5, students: 3, skipped: 2, on: { Kafeel: 4, Nafezly: 1 } });
  assert.equal(lines.length, 2);
  assert.deepEqual(lines[0].values, { v0: 5, v1: 3, v2: 4, v3: 1 });
  assert.deepEqual(lines[1].values, { v0: 2 });
  const none = repeatPreviewLines({ planned: 0, students: 0, skipped: 0 });
  assert.equal(none.length, 1);
  assert.match(none[0].key, /^Nothing to add now/);
});

test("the link sweep's message reports what the server says it did", () => {
  const lines = linkSweepLines({ linked: 4, candidates: 6, tasks: 1, no_account_on: ["Kafeel"], same_marketplace: 2 });
  assert.deepEqual(lines[0].values, { v0: 4, v1: 6, v2: 1 });
  assert.deepEqual(lines[1].values, { v0: "Kafeel" });
  assert.deepEqual(lines[2].values, { v0: 2 });
  assert.equal(linkSweepLines({ linked: 0, candidates: 0, tasks: 0 }).length, 1);
});

// ---------- the action dialog's button ----------

test("a money dialog's button names the action and the amount", () => {
  const accounts = [{ id: "ACC-1", credits: 20, status: "Available" }];
  const label = (action, form, ctx = {}) => moneySubmitLabel(action, form, { accounts, ...ctx });
  assert.deepEqual(label("account_topup", { kind: "Top-up", amount: "50" }), { key: "Add a {v0} top-up", values: { v0: "$50" } });
  assert.deepEqual(label("account_topup", { amount: "" }), { key: "Add the top-up" });
  assert.deepEqual(label("account_topup", { kind: "Payment", amount: "30.5" }), { key: "Record a {v0} payment", values: { v0: "$30.5" } });
  assert.deepEqual(label("account_credit_change", { id: "ACC-1", amount: "12" }), { key: "Set the credit to {v0}", values: { v0: "$12" }, signed: "\u2212$8" });
  assert.deepEqual(label("account_credit_change", { id: "ACC-1", amount: "25" }).signed, "+$5");
  assert.deepEqual(label("account_credit_change", { id: "ACC-1", amount: "20" }), { key: "Set the credit to {v0}", values: { v0: "$20" } });
  assert.deepEqual(label("account_credit_change", { id: "ACC-1", amount: "" }), { key: "Set the credit" });

  const ledger = [{ gig_id: "G-1", delta: -7, created_at: "2026-11-01" }];
  assert.deepEqual(label("refund_credit", { id: "G-1", account_id: "ACC-1" }, { ledger }), { key: "Refund {v0} to the account", values: { v0: "$7" } });
  assert.deepEqual(label("refund_credit", { id: "G-2", account_id: "ACC-1" }, { ledger }), { key: "Refund the charge to the account" });

  assert.deepEqual(label("account_status", { status: "Blocked" }, { modal: { status: "Blocked" } }), { key: "Change the state" });
  assert.deepEqual(label("account_status", { status: "Retired" }, { modal: { status: "Available" } }), { key: "Retire the account" });
  assert.deepEqual(label("account_status", { status: "Available" }, { modal: { status: "Access Issue" } }), { key: "Unblock the account" });
  assert.deepEqual(label("account_status", { status: "Under Review" }, { modal: { status: "Available" } }), { key: "Move the account to {v0}", values: { v0: "Under Review" }, translate: ["v0"] });

  assert.deepEqual(label("account_unlock", {}, { modal: { student_id: "" } }), { key: "Release the account" });
  assert.deepEqual(label("account_unlock", {}, { modal: { student_id: "S2" } }), { key: "Free the second student's place" });

  const nameOf = (id) => (id === "U1" ? "Mona Example" : id);
  assert.deepEqual(label("account_coordinator", { account_ids: ["a", "b", "c"], coordinator_id: "U1" }, { nameOf }), { key: "Assign {v0} accounts to {v1}", values: { v0: 3, v1: "Mona Example" } });
  assert.deepEqual(label("account_coordinator", { account_ids: ["a"], coordinator_id: "U1" }, { nameOf }), { key: "Assign the account to {v0}", values: { v0: "Mona Example" } });
  assert.deepEqual(label("account_coordinator", { account_ids: ["a", "b"], coordinator_id: "" }), { key: "Take the coordinator off {v0} accounts", values: { v0: 2 } });

  const orders = [{ account_id: "ACC-1", student_id: "S1", status: "Buy", amount: 6, created_at: "2026-12-01" }];
  assert.deepEqual(label("account_service_status", { status: "Cancelled", account_id: "ACC-1", student_id: "S1" }, { orders }), { key: "Cancel the order and return {v0}", values: { v0: "$6" } });
  assert.deepEqual(label("account_service_status", { status: "Cancelled", account_id: "ACC-1", student_id: "S9" }, { orders }), { key: "Cancel the order" });
  assert.deepEqual(label("account_service_status", { status: "Proof Uploaded" }), { key: "Mark the POH uploaded (finishes the order)" });

  assert.equal(label("contact", {}), null, "other dialogs keep their own label");
  assert.equal(label("review", {}), null);
});

// ---------- translations ----------

/** Every literal passed to t("...") in a file. */
function literalKeys(file) {
  const source = read(file);
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const keys = new Set();
  const visit = (node) => {
    if (ts.isCallExpression(node) && node.expression.getText(sf) === "t" && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])) keys.add(node.arguments[0].text);
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return keys;
}
const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");

test("every string of the money blocks has an Arabic entry with the same placeholders", async () => {
  const { moneyComponentKeys } = await money();
  const keys = new Set([
    ...literalKeys("app/money-actions.tsx"),
    ...literalKeys("app/buy-next.tsx"),
    ...moneyLabelKeys,
    ...moneyComponentKeys,
    // Keys that reach t() through a variable in operations.tsx (the page
    // descriptions, the sentences passed to Phrase).
    "The client accounts: who works each one, its credit, its sign-in and the orders bought through it.",
    "An archive of the services recorded before 12 November 2026, kept to read. New gigs come from the portal sheets.",
    "Only the accounts not linked to a student are assigned: {v0} of the {v1} shown. An account linked to a student keeps its coordinator.",
    "This changes the amount by {v0}",
  ]);
  const missing = [...keys].filter((k) => !(k in ar));
  assert.deepEqual(missing, [], "strings without an Arabic entry");
  for (const k of keys) assert.equal(placeholders(ar[k]), placeholders(k), `placeholders differ for "${k}"`);
});

test("the ui-money block sits once, before the end of the dictionary, with CRLF line ends", () => {
  const source = read("lib/i18n/ar.ts");
  assert.equal(source.split("// next: ui-money").length, 2);
  const block = source.slice(source.indexOf("// next: ui-money"));
  assert.ok(!/[^\r]\n/.test(block), "every line of the block ends in CRLF");
});

// ---------- markup ----------

test("Phrase isolates amounts in left-to-right bdi, in Arabic and in English", async () => {
  const { Phrase } = await money();
  const spec = { key: "Add a {v0} top-up", values: { v0: "$50" } };
  const en = await render("en", React.createElement(Phrase, { spec }));
  assert.equal(en, 'Add a <bdi dir="ltr">$50</bdi> top-up');
  const arHtml = await render("ar", React.createElement(Phrase, { spec }));
  assert.match(arHtml, /<bdi dir="ltr">\$50<\/bdi>/);
  assert.match(arHtml, /شحنًا/);
  assert.doesNotMatch(arHtml, /\u2063/, "no marker left behind");

  // A name is isolated without forcing its direction; a status value is translated.
  const named = await render("en", React.createElement(Phrase, { spec: { key: "Assign {v0} accounts to {v1}", values: { v0: 3, v1: "Mona Example" } } }));
  assert.equal(named, 'Assign <bdi dir="ltr">3</bdi> accounts to <bdi>Mona Example</bdi>');
  const status = await render("ar", React.createElement(Phrase, { spec: { key: "Move the account to {v0}", values: { v0: "Cooldown" }, translate: ["v0"] } }));
  assert.match(status, /فترة انتظار/);
});

test("the money button shows the signed change left to right, and falls back to the dialog's label", async () => {
  const { MoneySubmit } = await money();
  const html = await render("ar", React.createElement(MoneySubmit, { spec: { key: "Set the credit to {v0}", values: { v0: "$12" }, signed: "\u2212$8" }, fallback: "x" }));
  assert.match(html, /<bdi dir="ltr">\$12<\/bdi>/);
  assert.match(html, /<bdi dir="ltr">\(\u2212\$8\)<\/bdi>/);
  assert.equal(await render("en", React.createElement(MoneySubmit, { spec: null, fallback: "Save record" })), "Save record");
});

test("a confirmation names its action, offers Cancel, and states its error as an alert", async () => {
  const { ConfirmBody } = await money();
  const props = { confirm: "Add 5 accounts for 3 students", onConfirm() {}, onCancel() {} };
  const html = await render("en", React.createElement(ConfirmBody, props, React.createElement("strong", null, "5 accounts would be added")));
  assert.match(html, /aria-live="polite"/);
  assert.match(html, />Cancel</);
  assert.match(html, /<button type="button" class="primary">Add 5 accounts for 3 students<\/button>/);
  const failed = await render("en", React.createElement(ConfirmBody, { ...props, error: "Only the people who keep the accounts can run this.", disabled: true }, "x"));
  assert.match(failed, /role="alert"/);
  assert.match(failed, /class="primary" disabled=""/);
  const working = await render("ar", React.createElement(ConfirmBody, { ...props, busy: true }, "x"));
  assert.match(working, /class="primary" disabled="">جارٍ الحفظ…</);
  assert.match(working, /class="small-btn" disabled="">/, "Cancel waits while it saves");
});

test("the bulk buttons say they ask first (an ellipsis) and render no dialog until clicked", async () => {
  const { RepeatPurchases, LinkSweep, ShareOutEvenly } = await money();
  const send = async () => ({});
  const repeat = await render("en", React.createElement(RepeatPurchases, { busy: false, send, done() {} }));
  assert.match(repeat, /Use the places left for repeat purchases…/);
  assert.doesNotMatch(repeat, /role="dialog"/);
  const sweep = await render("en", React.createElement(LinkSweep, { busy: true, send, done() {} }));
  assert.match(sweep, /disabled=""/);
  assert.match(sweep, /Link accounts to eligible students…/);
  const share = await render("ar", React.createElement(ShareOutEvenly, { busy: false, waiting: 4, reviewers: 2, onConfirm: async () => true }));
  assert.match(share, /توزيع الطلاب المنتظرين بالتساوي…/);
});

test("the refund summary shows the account, the amount and the credit after", async () => {
  const { RefundSummary } = await money();
  const accounts = [{ id: "ACC-1", label: "client.one@example.com", platform: "Kafeel", credits: 12, status: "Assigned" }];
  const html = await render("en", React.createElement(RefundSummary, { gig: { id: "G-1", account_id: "ACC-1" }, ledger: [{ gig_id: "G-1", delta: -5, created_at: "2026-11-01" }], accounts }));
  assert.match(html, /client\.one@example\.com/);
  assert.match(html, /Refund <bdi dir="ltr">\$5<\/bdi>: the account&#x27;s credit goes from <bdi dir="ltr">\$12<\/bdi> to <bdi dir="ltr">\$17<\/bdi>\./);
  assert.match(html, /from Assigned to Cooldown/);
  assert.doesNotMatch(html, /ACC-1/, "the label, not the raw ID");
  const unknown = await render("en", React.createElement(RefundSummary, { gig: { id: "G-2", account_id: "ACC-1" }, ledger: [], accounts }));
  assert.match(unknown, /not among the credit changes this page loaded/);
});

test("the Accounts sub-tabs open on the pool, first in the list", async () => {
  const { AccountTabs } = await money();
  const { TabsList, TabsTrigger, TabsContent } = await vite.ssrLoadModule("/components/ui/tabs.tsx");
  const h = React.createElement;
  const html = await render(
    "en",
    h(AccountTabs, null, () =>
      h(
        React.Fragment,
        null,
        h(TabsList, null, h(TabsTrigger, { value: "pool" }, "Account pool"), h(TabsTrigger, { value: "buy-next" }, "Buy next")),
        h(TabsContent, { value: "buy-next" }, "BUY-NEXT-BODY"),
        h(TabsContent, { value: "pool" }, "POOL-BODY"),
      ),
    ),
  );
  assert.match(html, /POOL-BODY/);
  assert.doesNotMatch(html, /BUY-NEXT-BODY/, "Buy next loads only when its tab is opened");
  assert.match(html, /aria-selected="true"[^>]*>Account pool</);
});

// ---------- patterns on operations.tsx ----------

const operations = read("app/operations.tsx");
const between = (start, end) => {
  const from = operations.indexOf(start);
  assert.ok(from >= 0, "found " + start);
  const to = operations.indexOf(end, from);
  assert.ok(to > from, "found " + end);
  return operations.slice(from, to);
};

test("the price paid has no native select: it saves only on a deliberate choice", () => {
  const cost = between("const costCell = ", "const wordOn = ");
  assert.doesNotMatch(cost, /<select/);
  assert.match(cost, /<Pick/);
});

test("the price paid comes before the order state, in both service-operations views and on the pool", () => {
  const byGig = between('{ key: "password", label: t("Password"), render: (r) => passwordsCell([r]) }', "[svcGigPage, setSvcGigPage],");
  assert.ok(byGig.indexOf('key: "amount", label: t("Price paid")') > 0);
  assert.ok(byGig.indexOf('key: "amount"') < byGig.indexOf('key: "state", label: t("Order state")'));
  const sheet = between('<th className="svc-nafezly">{t("Password")}</th>', "</thead>");
  assert.ok(sheet.indexOf('t("Price paid")') < sheet.indexOf('t("Service 1")'));
  const rows = between("<td>{passwordsCell(s.nafezly)}</td>", "</tr>");
  assert.ok(rows.indexOf("costCell(s.rows)") < rows.indexOf("serviceStateCell(s.rows[0])"));
  const pairs = [...operations.matchAll(/\{setsServiceStatus\(r\) && (costCell|servicePicker)\(/g)].map((m) => m[1]);
  assert.deepEqual(pairs, ["costCell", "servicePicker", "costCell", "servicePicker"], "price then state, for the first and the second student");
});

test("no bulk or finishing action runs on one click", () => {
  assert.doesNotMatch(operations, /onClick=\{\(\) => quick\("account_repeat_purchases"/);
  assert.doesNotMatch(operations, /onClick=\{\(\) => quick\("account_link_sweep"/);
  assert.doesNotMatch(operations, /onClick=\{\(\) => quick\("service_qc_assign", \{\}\)\}/);
  // The POH goes through the service-status dialog, like a cancellation.
  assert.match(operations, /if \(status === "Cancelled" \|\| status === "Proof Uploaded"\)\s*open\("account_service_status"/);
  // "Upload POH" stays only as the team sheet's word in the download.
  assert.doesNotMatch(operations, /t\("Upload POH"\)/);
});

test("the action dialog's button goes through the money label, and Manage is two items", () => {
  assert.match(operations, /<MoneySubmit spec=\{moneySubmitLabel\(modal\?\.action, form,/);
  assert.match(operations, /fallback=\{t\("Save record"\)\}/);
  assert.doesNotMatch(operations, /label: t\("Manage"\)/);
  assert.match(operations, /open\("account_status", r\)/);
  assert.match(operations, /open\("account_signin", r\)/);
  assert.match(operations, /account_signin: "Sign-in details"/);
});

test("signed amounts on the money screens are not built by hand", () => {
  assert.doesNotMatch(operations, /\? "\+" : "−"/);
  assert.doesNotMatch(operations, /\? "\+\$" : "-\$"/);
});

test("the new money files use logical directions only", () => {
  for (const file of ["app/money-actions.tsx", "lib/domain/money-actions.ts"]) {
    const source = read(file);
    assert.doesNotMatch(source, /\b(text-left|text-right|ml-\d|mr-\d|pl-\d|pr-\d|left-\d|right-\d)\b/, file);
    assert.doesNotMatch(source, /(marginLeft|marginRight|paddingLeft|paddingRight|textAlign: "(left|right)")/, file);
  }
});
