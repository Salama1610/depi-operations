// The money screens' wording and counts (25 December 2026, wave 3 UI): what a
// button that spends, refunds or moves accounts says, the charge a refund
// gives back, what an account in the pool needs next, the counts the bulk
// confirmations state, and the request bodies they send. Pure: it reads the
// lists the page already holds and changes nothing. Every number here mirrors
// the rule the server applies (app/api/operations/route.ts); where the page
// cannot know the number, the wording says so instead of guessing.

type Row = Record<string, any>;

/** A sentence to translate: the English key, its values, and which values are themselves keys. */
export type LabelSpec = { key: string; values?: Record<string, string | number>; translate?: string[] };

const money = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const cents = (v: number) => Math.round(v * 100) / 100;

/** An amount in dollars, without a sign: "$12.5". */
export const usd = (v: unknown) => "$" + money.format(Math.abs(Number(v) || 0));

/** A change of credit with its sign: "+$8" or "−$8" (the minus sign, not a hyphen). */
export const signedUsd = (v: number) => (v >= 0 ? "+" : "\u2212") + usd(v);

/**
 * The charge a refund gives back for a cancelled or failed gig: the first debit
 * recorded against it, as refund_credit does on the server. The page holds the
 * latest 1,000 credit changes only, so an old charge may be missing: `amount`
 * is then null and the wording does not name a number.
 */
export function refundFor(gig: Row, ledger: Row[], accounts: Row[]) {
  const charges = ledger
    .filter((e) => e.gig_id === gig.id && Number(e.delta) < 0)
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  const account = accounts.find((a) => a.id === gig.account_id) || null;
  const amount = charges.length ? cents(Math.abs(Number(charges[0].delta))) : null;
  const now = account ? cents(Number(account.credits || 0)) : null;
  return { amount, account, now, after: amount !== null && now !== null ? cents(now + amount) : null };
}

// A cancelled order gives back what was charged for it, not its price: the
// server charged at most the credit the account held, and nothing for an
// order priced before charging began (orderCreditJobs). The page cannot be
// sure it holds every credit change of an order, so the cancel wording names
// no number (25 December 2026, review of the money screens).

/**
 * The pickers' "nothing yet" choice. The list under a picker cannot highlight
 * an item whose value is empty, so "No price yet" and "No order yet" could not
 * be reached with the keyboard; they carry this value instead, and it is
 * turned back into "" before anything is sent.
 */
export const NONE = "none";
export const toPick = (v: unknown) => (v === "" || v === null || v === undefined ? NONE : String(v));
export const fromPick = (v: string) => (v === NONE ? "" : v);

// What the money screens send, kept here so a test notices if one changes:
// a dropped `preview: true` would add accounts instead of counting them.
/** account_repeat_purchases: the preview counts and writes nothing; the run adds the accounts. */
export const repeatPurchasesBody = (preview: boolean): Row => (preview ? { preview: true } : {});
/** account_link_sweep: the whole catch-up, nothing to choose. */
export const linkSweepBody = (): Row => ({});
/** service_qc_assign with no student: the whole queue, shared out. */
export const shareOutBody = (): Row => ({});
/** account_order_cost: the price picked, as the same string the old select sent ("" clears it). */
export const orderCostBody = (row: Row, choice: string): Row => ({ account_id: row.id, student_id: row.student_id, amount: fromPick(choice) });
/** account_service_status from its dialog (the POH or a cancellation): only the fields the server reads. */
export const serviceStatusBody = (form: Row): Row => ({
  account_id: form.account_id,
  student_id: form.student_id,
  status: form.status,
  note: form.note ?? "",
  proof_id: form.proof_id ?? "",
});
/**
 * What the action dialog sends. The dialog's form carries a default for every
 * kind of record (owner, due date, channel…), and the server writes the request
 * into the audit row, so the service-status dialog sends only its own fields.
 */
export const dialogBody = (action: string, form: Row): Row => (action === "account_service_status" ? serviceStatusBody(form) : form);

/** A request the server had already done answers `replayed` and nothing else: say that, not "0 accounts". */
const already: LabelSpec = { key: "This was already done: it was not run a second time." };

/** What an account in the pool needs next, from what the row already shows. */
export type Need = "attention" | "no-credit" | "no-coordinator";
export function accountNeeds(account: Row, attention: string[]): Need[] {
  // A retired account needs nothing: it is kept for its history.
  if (account.status === "Retired") return [];
  const needs: Need[] = [];
  if (attention.includes(account.status)) needs.push("attention");
  // The same line the credit column draws in red (credit at or below zero).
  if (Number(account.credits) <= 0) needs.push("no-credit");
  if (!account.coordinator_id) needs.push("no-coordinator");
  return needs;
}

/** The accounts "Assign the N shown" really sends: the ones not linked to a student. */
export const unlinkedAccounts = (pool: Row[]) => pool.filter((a) => !a.student_id);

/**
 * The students "Distribute waiting students evenly" would hand out, counted on
 * the service links this page loaded: an open link (not approved) with no
 * reviewer, on the lead's own side (demo or real), whose student is not
 * revoked. The server counts again when it runs; this is the page's count.
 */
export function waitingWithoutReviewer(links: Row[], opts: { demo: boolean; revoked?: (studentId: string) => boolean }) {
  const students = new Set<string>();
  for (const l of links) {
    if (l.qc_actor || l.qc_status === "Locked") continue;
    if (String(l.group_id || "").startsWith("DEMO-") !== opts.demo) continue;
    if (opts.revoked?.(String(l.student_id))) continue;
    students.add(String(l.student_id));
  }
  return students.size;
}

/** The reviewers a share-out spreads over: active Quality Members who do not lead, on the lead's side. */
export const shareOutReviewers = (reviewers: Row[], demo: boolean) => reviewers.filter((r) => String(r.id || "").startsWith("DEMO-") === demo);

/** The lines the repeat-purchase confirmation shows, from the server's preview. */
export function repeatPreviewLines(plan: Row): LabelSpec[] {
  const planned = Number(plan.planned) || 0;
  const students = Number(plan.students) || 0;
  const skipped = Number(plan.skipped) || 0;
  const lines: LabelSpec[] = [];
  if (planned)
    lines.push({
      key: "{v0} accounts would be added to {v1} students: {v2} on Kafeel and {v3} on Nafezly.",
      values: { v0: planned, v1: students, v2: Number(plan.on?.Kafeel) || 0, v3: Number(plan.on?.Nafezly) || 0 },
    });
  else lines.push({ key: "Nothing to add now: no student short of three accounts can take one of the places left." });
  if (skipped) lines.push({ key: "{v0} students short of three accounts get none: there are not enough places that fit all of theirs.", values: { v0: skipped } });
  return lines;
}

/** What the repeat purchases added, from the run's answer, for the message after it. */
export function repeatRunLines(result: Row): LabelSpec[] {
  if (result?.replayed) return [already];
  const lines: LabelSpec[] = [
    { key: "{v0} accounts added to {v1} students for repeat purchases", values: { v0: Number(result.linked) || 0, v1: Number(result.students) || 0 } },
  ];
  if (Number(result.refused) > 0)
    lines.push({ key: "{v0} could not be added: the account or the service changed while it ran.", values: { v0: Number(result.refused) } });
  return lines;
}

/** The share-out's message: the server answers with no count, so the message names none. */
export const shareOutLines = (result: Row): LabelSpec[] =>
  result?.replayed ? [already] : [{ key: "The waiting students without a reviewer were shared out among the reviewers." }];

/** What the link sweep did, from its answer, for the message after it runs. */
export function linkSweepLines(result: Row): LabelSpec[] {
  if (result?.replayed) return [already];
  const lines: LabelSpec[] = [
    {
      key: "{v0} accounts linked. {v1} students had an approved service without an account. {v2} tasks opened for rejected links.",
      values: { v0: Number(result.linked) || 0, v1: Number(result.candidates) || 0, v2: Number(result.tasks) || 0 },
    },
  ];
  const missing: string[] = Array.isArray(result.no_account_on) ? result.no_account_on.map(String) : [];
  if (missing.length) lines.push({ key: "No free account on {v0}: add one.", values: { v0: missing.join(", ") } });
  if (Number(result.same_marketplace) > 0)
    lines.push({ key: "{v0} services wait for an account on the other marketplace.", values: { v0: Number(result.same_marketplace) } });
  return lines;
}

/** Account states the status dialog unblocks from (the same list as its "Available (unblock)" option). */
const blockedStates = ["Blocked", "Access Issue", "Funding Block"];

/**
 * The submit button of the action dialog, named for what it does and the
 * amount it moves, for the actions that spend, refund or move accounts.
 * Null for every other action: the dialog keeps its own label.
 */
export function moneySubmitLabel(
  action: string | undefined,
  form: Row,
  ctx: { modal?: Row | null; accounts?: Row[]; ledger?: Row[]; nameOf?: (id: string) => string },
): (LabelSpec & { signed?: string }) | null {
  const accounts = ctx.accounts || [];
  const amount = Number(form.amount);
  const typed = form.amount !== "" && form.amount !== undefined && form.amount !== null && Number.isFinite(amount);
  switch (action) {
    case "account_topup":
      if (form.kind === "Payment") return typed && amount > 0 ? { key: "Record a {v0} payment", values: { v0: usd(amount) } } : { key: "Record the payment" };
      return typed && amount > 0 ? { key: "Add a {v0} top-up", values: { v0: usd(amount) } } : { key: "Add the top-up" };
    case "account_credit_change": {
      if (!typed || amount < 0) return { key: "Set the credit" };
      const account = accounts.find((a) => a.id === form.id);
      const change = cents(amount - Number(account?.credits || 0));
      return change ? { key: "Set the credit to {v0}", values: { v0: usd(amount) }, signed: signedUsd(change) } : { key: "Set the credit to {v0}", values: { v0: usd(amount) } };
    }
    case "refund_credit": {
      const refund = refundFor(form, ctx.ledger || [], accounts);
      return refund.amount !== null ? { key: "Refund {v0} to the account", values: { v0: usd(refund.amount) } } : { key: "Refund the charge to the account" };
    }
    case "account_status": {
      const from = ctx.modal?.status;
      if (!form.status || form.status === from) return { key: "Change account status" };
      if (form.status === "Retired") return { key: "Retire the account" };
      if (form.status === "Available" && blockedStates.includes(from)) return { key: "Unblock the account" };
      return { key: "Move the account to {v0}", values: { v0: String(form.status) }, translate: ["v0"] };
    }
    case "account_unlock":
      // The first student's release frees the account; the second's frees their place on it.
      return ctx.modal?.student_id ? { key: "Free the second student's place" } : { key: "Release the account" };
    case "account_coordinator": {
      const count = Array.isArray(form.account_ids) ? form.account_ids.length : 0;
      if (form.coordinator_id) {
        const who = ctx.nameOf ? ctx.nameOf(String(form.coordinator_id)) : String(form.coordinator_id);
        return count === 1 ? { key: "Assign the account to {v0}", values: { v0: who } } : { key: "Assign {v0} accounts to {v1}", values: { v0: count, v1: who } };
      }
      if (form.slot === "second") return { key: "Take the second coordinator off" };
      return count === 1 ? { key: "Take the coordinator off the account" } : { key: "Take the coordinator off {v0} accounts", values: { v0: count } };
    }
    case "account_service_status": {
      if (form.status === "Proof Uploaded") return { key: "Mark the POH uploaded (finishes the order)" };
      // What was charged goes back, which can be less than the price, or nothing: no number (see above).
      return form.status === "Cancelled" ? { key: "Cancel the order and return what was charged for it" } : null;
    }
    default:
      return null;
  }
}

/** Every English key this file can produce, for the translation check. */
export const moneyLabelKeys = [
  "{v0} accounts would be added to {v1} students: {v2} on Kafeel and {v3} on Nafezly.",
  "Nothing to add now: no student short of three accounts can take one of the places left.",
  "{v0} students short of three accounts get none: there are not enough places that fit all of theirs.",
  "This was already done: it was not run a second time.",
  "{v0} accounts added to {v1} students for repeat purchases",
  "{v0} could not be added: the account or the service changed while it ran.",
  "The waiting students without a reviewer were shared out among the reviewers.",
  "{v0} accounts linked. {v1} students had an approved service without an account. {v2} tasks opened for rejected links.",
  "No free account on {v0}: add one.",
  "{v0} services wait for an account on the other marketplace.",
  "Record a {v0} payment",
  "Record the payment",
  "Add a {v0} top-up",
  "Add the top-up",
  "Set the credit",
  "Set the credit to {v0}",
  "Refund {v0} to the account",
  "Refund the charge to the account",
  "Change account status",
  "Retire the account",
  "Unblock the account",
  "Move the account to {v0}",
  "Free the second student's place",
  "Release the account",
  "Assign the account to {v0}",
  "Assign {v0} accounts to {v1}",
  "Take the second coordinator off",
  "Take the coordinator off the account",
  "Take the coordinator off {v0} accounts",
  "Mark the POH uploaded (finishes the order)",
  "Cancel the order and return what was charged for it",
];
