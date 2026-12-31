// The Order board of Service operations (31 December 2026, private version).
//
// The table of Service operations moves one order at a time: the log shows the
// order state changed 2,086 times by 10 people and the price entered 598 times,
// row by row. The board shows the same rows as cards in columns that follow an
// order's life, and moves one card or several with the SAME request the
// table's status picker sends. Nothing here changes a server rule: Done and the
// POH still need the price first, a cancellation still needs a reason, only
// the keepers take a POH back, and every refusal the server gives is shown.
//
// Pure on purpose: rows in, rows out, no React and no network, so the board,
// its tests and the table read the same rules. The request bodies are built
// with the table's own helpers (lib/domain/money-actions), so a change to what
// the picker sends changes the board too.

import { GIG_GOAL, stuckOrders, type BuyNextOrder } from "./buy-next.ts";
import { orderCostBody, serviceStatusBody } from "./money-actions.ts";

type Row = Record<string, any>;

const DAY = 86_400_000;

/** The board's columns, in the order of an order's life. */
export const boardColumns = ["ready", "buy", "progress", "done", "poh"] as const;
export type BoardColumn = (typeof boardColumns)[number];
/** Where a card sits: a column, or the side lane (cancelled, or the account needs attention). */
export type CardPlace = BoardColumn | "side";

/** English keys of the column headings. */
export const columnLabels: Record<CardPlace, string> = {
  ready: "Ready to buy",
  buy: "Buy",
  progress: "In progress",
  done: "Done (POH to upload)",
  poh: "POH uploaded",
  side: "Canceled and attention",
};

/** The account states that need the keepers (the same list as the Accounts tab's "Need attention"). */
export const attentionStates: readonly string[] = ["Blocked", "Access Issue", "Funding Block", "Under Review", "Locked"];

/** The order state of each column ("No order yet" is a row with no order). */
const columnOfState: Record<string, BoardColumn | "side"> = {
  "No order yet": "ready",
  Buy: "buy",
  "In Progress": "progress",
  Done: "done",
  "Proof Uploaded": "poh",
  Cancelled: "side",
};

/** The card's key: one student's service on one account, as the table's rowKey. */
export const cardKey = (row: Row) => String(row.id) + ":" + String(row.student_id);

/**
 * Where a card sits. An account that needs attention puts the card in the
 * side lane whatever its order state, as the prototype does, so nobody buys on
 * a blocked account; the card still says where its order stands.
 */
export function columnOf(row: Row): CardPlace {
  if (attentionStates.includes(String(row.status ?? ""))) return "side";
  return columnOfState[String(row.state ?? "No order yet")] ?? "side";
}

/** Why a card is in the side lane: "Cancelled", or the account's state. Null for a card in a column. */
export function sideReason(row: Row): string | null {
  if (columnOf(row) !== "side") return null;
  return attentionStates.includes(String(row.status ?? "")) ? String(row.status) : "Cancelled";
}

/** Whether the order has its price written (as the picker and the server read it: zero counts). */
export const priceKnown = (order: Row | null | undefined) => Boolean(order) && order!.amount !== null && order!.amount !== undefined && order!.amount !== "";

/** Three approved gigs on the portal, or graduated: no more buying (the table's gigsDone). */
export const goalReached = (portal: Row | null | undefined) => Boolean(portal && (portal.graduated || Number(portal.approved) >= GIG_GOAL));

/** An open order with no change for more than STUCK_AFTER_DAYS days: the Buy-next panel's own rule (stuckOrders). */
export function isStuck(row: Row, now: number) {
  const o = row.latest;
  return Boolean(o && o.id) && stuckOrders([o as BuyNextOrder], now).length > 0;
}

/**
 * Whole days since the card last moved: its order's last change, or, with no
 * order yet, since the place was given. Null when nothing is recorded.
 */
export function daysSinceMove(row: Row, now: number): number | null {
  const at = row.latest ? row.latest.updated_at || row.latest.created_at : row.linked_at;
  const time = Date.parse(String(at ?? ""));
  return Number.isNaN(time) ? null : Math.max(0, Math.floor((now - time) / DAY));
}

/**
 * A student whose goal is reached still holds their place: the people with
 * the account-unlock right release it (the Accounts tab's "Gigs done" button).
 */
export const waitsForKeeper = (row: Row) => goalReached(row.portal) && String(row.status ?? "") !== "Retired";

/**
 * The release form the Accounts tab opens for the same student (the pool's
 * "Gigs done: give the account to someone else" and "Second student's gigs
 * done: free their place"): the board opens the same dialog with the same
 * values, so there is one release path.
 */
export function releaseForm(row: Row): Row {
  const second = row.use === 2;
  return {
    id: row.id,
    label: row.label,
    platform: row.platform,
    key_student: row.student_id,
    reason: row.portal?.graduated ? "Graduated on the portal" : "3 gigs approved on the portal",
    student_id: second ? row.student_id : "",
  };
}

// ---------------------------------------------------------------- moving

/** Where a card can be moved, in the order of the keys 1 to 5. */
export const moveTargets = ["Buy", "In Progress", "Done", "Proof Uploaded", "Cancelled"] as const;
export type MoveTarget = (typeof moveTargets)[number];

/** English keys of the move targets. */
export const targetLabels: Record<MoveTarget, string> = {
  Buy: "Buy",
  "In Progress": "In progress",
  Done: "Done (POH to upload)",
  "Proof Uploaded": "POH uploaded (finishes the order)",
  Cancelled: "Canceled",
};

export type MoveCheck =
  | {
      ok: true;
      /** The price must be chosen first (Done and the POH). */
      needsPrice: boolean;
      /** A reason is required (Cancelled). */
      needsReason: boolean;
      /** The POH can carry a screenshot, which the classic POH dialog uploads. */
      offersScreenshot: boolean;
      /** A keeper's "Take the POH back": the finished order goes back to Done. */
      takeBack: boolean;
      /** The student has reached the goal: buying again is allowed but probably not wanted. */
      goalWarning: boolean;
    }
  | { ok: false; reason: string };

/**
 * What a move needs, or why the board does not offer it. The same checks the
 * table's picker makes before it sends anything (app/operations.tsx
 * servicePicker), plus one the board adds: a finished order (POH) is not
 * cancelled from the board, because the server would record a new, separate
 * cancelled order and the card would then hide the POH.
 */
export function checkMove(row: Row, target: MoveTarget, who: { keepsAccounts: boolean }): MoveCheck {
  const latest = row.latest || null;
  const current = latest ? String(latest.status) : "No order yet";
  if (current === target) return { ok: false, reason: "This card is already there." };
  const finished = current === "Proof Uploaded";
  if (finished && target === "Done") {
    // The table's "Take the POH back" button, for the keepers only.
    if (!who.keepsAccounts) return { ok: false, reason: "This order is finished. To buy this service again choose Buy or In progress: that starts a new order with its own price." };
    return { ok: true, needsPrice: false, needsReason: false, offersScreenshot: false, takeBack: true, goalWarning: false };
  }
  if (finished && target === "Cancelled") return { ok: false, reason: "This order is finished with its POH: there is nothing open to cancel." };
  const pays = target === "Done" || target === "Proof Uploaded";
  return {
    ok: true,
    needsPrice: pays && !priceKnown(latest),
    needsReason: target === "Cancelled",
    offersScreenshot: target === "Proof Uploaded",
    takeBack: false,
    goalWarning: (target === "Buy" || target === "In Progress") && goalReached(row.portal),
  };
}

/** One request: the action and the body /api/operations is sent. */
export type MoveStep = { action: string; body: Row };

/**
 * The requests a move sends, in order. Exactly what the table sends:
 * - the price first when it is missing: account_order_cost, as the table's price picker (orderCostBody);
 * - a keeper's take-back: account_order_status { id, status: "Done" }, as the table's button;
 * - the POH and a cancellation: account_service_status through serviceStatusBody, as the table's dialog;
 * - any other state: account_service_status { account_id, student_id, status }, as the table's picker.
 * The price is the picker's value: a whole dollar amount as text ("5").
 */
export function moveSteps(row: Row, target: MoveTarget, input: { price?: string; note?: string; proof_id?: string }, who: { keepsAccounts: boolean }): MoveStep[] {
  const check = checkMove(row, target, who);
  if (!check.ok) throw new Error(check.reason);
  if (check.takeBack) return [{ action: "account_order_status", body: { id: row.latest.id, status: "Done" } }];
  const steps: MoveStep[] = [];
  if (check.needsPrice) {
    const price = String(input.price ?? "").trim();
    if (!(Number(price) > 0)) throw new Error("Choose the price paid before marking the order Done or uploading the POH.");
    steps.push({ action: "account_order_cost", body: orderCostBody(row, price) });
  }
  if (check.needsReason && String(input.note ?? "").trim().length < 3) throw new Error("Say why the order was cancelled.");
  if (target === "Cancelled" || target === "Proof Uploaded")
    steps.push({
      action: "account_service_status",
      body: serviceStatusBody({ account_id: row.id, student_id: row.student_id, status: target, note: String(input.note ?? "").trim(), proof_id: input.proof_id ?? "" }),
    });
  else steps.push({ action: "account_service_status", body: { account_id: row.id, student_id: row.student_id, status: target } });
  return steps;
}

// ---------------------------------------------------------------- several at once

/** Most cards moved in one go: each costs one or two requests, and the server allows 180 a minute per person. */
export const BULK_LIMIT = 50;

export type BulkPlan = {
  /** The cards that will be sent. */
  eligible: Row[];
  /** The cards left out, each with why (an English key). */
  skipped: { row: Row; reason: string }[];
  /** The eligible cards that need a price before this move. */
  needPrice: Row[];
};

/**
 * Which of the selected cards a move to `target` sends. A card is left out
 * when the board would not offer the move for it alone, when the student has
 * reached the goal and the move would buy again, or past BULK_LIMIT.
 */
export function bulkPlan(rows: Row[], target: MoveTarget, who: { keepsAccounts: boolean }): BulkPlan {
  const plan: BulkPlan = { eligible: [], skipped: [], needPrice: [] };
  for (const row of rows) {
    const check = checkMove(row, target, who);
    if (!check.ok) plan.skipped.push({ row, reason: check.reason });
    else if (check.goalWarning) plan.skipped.push({ row, reason: "Goal reached: no more buying" });
    else if (plan.eligible.length >= BULK_LIMIT) plan.skipped.push({ row, reason: "More than 50 cards: move the rest in another go." });
    else {
      plan.eligible.push(row);
      if (check.needsPrice) plan.needPrice.push(row);
    }
  }
  return plan;
}

export type MoveResult = { row: Row; ok: boolean; error?: string; priceSaved?: boolean };

/**
 * Sends the moves one card at a time, each with the same requests as a single
 * move, and reports each card's result. There is no batch action on the
 * server, so this is not all-or-nothing: a card refused by the server keeps
 * its state, and one whose price was saved before its move was refused says so.
 */
export async function runMoves(
  items: { row: Row; steps: MoveStep[] }[],
  send: (action: string, body: Row) => Promise<unknown>,
  onProgress?: (done: number, total: number) => void,
): Promise<MoveResult[]> {
  const results: MoveResult[] = [];
  for (const [i, item] of items.entries()) {
    let priceSaved = false;
    try {
      for (const step of item.steps) {
        await send(step.action, step.body);
        if (step.action === "account_order_cost") priceSaved = true;
      }
      results.push({ row: item.row, ok: true });
    } catch (e: any) {
      results.push({ row: item.row, ok: false, error: String(e?.message || e), priceSaved });
    }
    onProgress?.(i + 1, items.length);
  }
  return results;
}

/** The results in one line's figures: how many moved, how many were refused, and the refusals grouped by reason. */
export function summarize(results: MoveResult[]) {
  const reasons = new Map<string, number>();
  for (const r of results) if (!r.ok) reasons.set(r.error || "", (reasons.get(r.error || "") || 0) + 1);
  return { moved: results.filter((r) => r.ok).length, refused: results.length - results.filter((r) => r.ok).length, reasons: [...reasons.entries()].map(([reason, count]) => ({ reason, count })) };
}

// ---------------------------------------------------------------- filters, order and figures

export type BoardFilters = {
  stuckOnly?: boolean;
  keeperOnly?: boolean;
  /** The side lane's own filter: "All", "Cancelled" or one of the attention states. */
  side?: string;
};

/** The cards the board's own filters keep (the table's filters are applied before, to the rows). */
export function boardFilter(rows: Row[], filters: BoardFilters, now: number) {
  return rows.filter((r) => {
    if (filters.stuckOnly && !isStuck(r, now)) return false;
    if (filters.keeperOnly && !waitsForKeeper(r)) return false;
    if (filters.side && filters.side !== "All" && columnOf(r) === "side" && sideReason(r) !== filters.side) return false;
    return true;
  });
}

/**
 * The cards of each place, ordered: Ready to buy in the Buy-next order
 * (closest to three approved gigs first, then the longest wait), with the
 * students the Buy-next list does not name after them and the ones who reached
 * the goal last; every other column the longest without a move first.
 */
export function groupCards(rows: Row[], queueOrder: string[], now: number) {
  const rank = new Map(queueOrder.map((id, i) => [id, i]));
  const places: Record<CardPlace, Row[]> = { ready: [], buy: [], progress: [], done: [], poh: [], side: [] };
  for (const r of rows) places[columnOf(r)].push(r);
  const name = (r: Row) => String(r.student_name ?? r.student_id ?? "");
  places.ready.sort(
    (a, b) =>
      Number(goalReached(a.portal)) - Number(goalReached(b.portal)) ||
      (rank.get(String(a.student_id)) ?? Infinity) - (rank.get(String(b.student_id)) ?? Infinity) ||
      (daysSinceMove(b, now) ?? -1) - (daysSinceMove(a, now) ?? -1) ||
      name(a).localeCompare(name(b)),
  );
  for (const place of ["buy", "progress", "done", "poh", "side"] as const)
    places[place].sort((a, b) => (daysSinceMove(b, now) ?? -1) - (daysSinceMove(a, now) ?? -1) || name(a).localeCompare(name(b)));
  return places;
}

/**
 * The credit strip, one entry per marketplace: the numbers of the Accounts
 * tab's capacity cards (ready accounts are the Available ones, the credit is
 * theirs, the need is the open requests' value), and how much is short when
 * the need is more than the credit.
 */
export function creditStrip(accounts: Row[], requests: Row[], platforms: readonly string[]) {
  const cents = (v: number) => Math.round(v * 100) / 100;
  const open = requests.filter((r) => r.status === "Submitted");
  return platforms.map((platform) => {
    const mine = accounts.filter((a) => a.platform === platform);
    const ready = mine.filter((a) => a.status === "Available");
    const credit = cents(ready.reduce((n, a) => n + Number(a.credits || 0), 0));
    const waiting = open.filter((r) => r.platform === platform);
    const needed = cents(waiting.reduce((n, r) => n + Number(r.value || 0), 0));
    return { platform, accounts: mine.length, ready: ready.length, credit, requests: waiting.length, needed, short: needed > credit ? cents(needed - credit) : 0 };
  });
}

/** Every English key this file gives to the screen, for the translation check. */
export const orderBoardKeys = [
  ...Object.values(columnLabels),
  ...Object.values(targetLabels),
  "This card is already there.",
  "This order is finished. To buy this service again choose Buy or In progress: that starts a new order with its own price.",
  "This order is finished with its POH: there is nothing open to cancel.",
  "Choose the price paid before marking the order Done or uploading the POH.",
  "Say why the order was cancelled.",
  "Goal reached: no more buying",
  "More than 50 cards: move the rest in another go.",
];
