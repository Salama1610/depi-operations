// Who to buy for next, which orders are stuck, and which accounts are about to
// run out of credit (25 December 2026).
//
// The goal for each student is three approved gigs on the ministry portal. The
// team keeps client accounts on the marketplaces, holds credit on them and
// buys students' services through them. Until now who got the next order was
// decided from memory and spreadsheets, an order left "in progress" was noticed
// only when somebody looked, and an account out of credit was noticed when an
// order could not be paid. These three lists are worked out from what is
// already recorded. They change nothing.
//
// The rule for "Ready to buy" (25 December 2026, after review): it is said only when a
// purchase there is clearly right. When the records cannot tell, the line says
// what is missing instead (no approved service on the place, marked in use with
// no order recorded, the account needs a top-up, the demo does not record
// orders), and the student is listed as something to sort out first.
//
// Pure on purpose: plain rows in, plain rows out, no database and no React, so
// /api/buy-next, the panel and tests/buy-next.test.mjs read the same rules.
// Which rows a person is given is the route's business (the Client accounts
// tab's own rules); this file decides only what the rows mean.

import { buysServices, requiredServicePlatforms } from "./service-links.ts";
import { buyNextLevels, type Level } from "./levels.ts";

/** The goal: three approved gigs on the portal, as every screen counts them (portalGraduation). */
export const GIG_GOAL = 3;

/** The most accounts one student holds: accountsPerStudent in lib/service-followup (the tests check the two agree). */
export const PLACES_PER_STUDENT = 3;

/**
 * An open order with no change for more than this many days is stuck. Five is
 * a first choice (25 December 2026), not a rule anyone has set: about a
 * working week, longer than a small service should take. Change it here.
 */
export const STUCK_AFTER_DAYS = 5;

/**
 * The fewest priced orders a usual cost is read from. Three is a first choice
 * too (25 December 2026): with fewer, one odd price would decide it.
 */
export const MIN_PRICED_ORDERS = 3;

/**
 * An order's steps, as /api/operations moves them (account_order_status):
 * Buy (bought, the student has not started), In Progress, Done (the
 * marketplace work is finished, the POH still to upload), then Proof
 * Uploaded, which is finished; or Cancelled. The first three are open.
 */
export const openOrderStatuses: readonly string[] = ["Buy", "In Progress", "Done"];
/** The open orders whose marketplace work is still going on. */
const inFlightStatuses: readonly string[] = ["Buy", "In Progress"];
export const DONE = "Done";
export const FINISHED = "Proof Uploaded";
export const CANCELLED = "Cancelled";

/**
 * The account states an order can be placed in now. Every other state (blocked,
 * an access issue, a funding block, under review, cooldown, locked, retired)
 * waits for the people who keep the accounts.
 */
export const usableAccountStatuses: readonly string[] = ["Available", "Assigned"];
/** What a coordinator says about an account that cannot be used (accounts.coordinator_state). */
const brokenStates = ["Does not work", "Needs a new account"];
/**
 * The coordinator's word that the account is being used. With no order
 * recorded on the place, an order may simply not be recorded yet
 * (releaseUnusedPlace in lib/service-followup reads it the same way), so the
 * place is not offered for a purchase.
 */
export const IN_USE = "In use";
/** Accounts that are off the system or never given out again: no credit warning for them. */
const shelvedStatuses = ["Retired", "Locked"];
/** The lifecycles of a student who is still in the programme; an open order of anyone else waits for nobody. */
const enrolledLifecycles = ["Active", "Paused"];

/**
 * One plain-language line: an English key the screen translates, with its
 * values. `translate` names the values that are English keys themselves (a
 * lifecycle), which the screen translates too.
 */
export type Step = { text: string; values?: Record<string, string | number>; translate?: string[] };
/** The line in English with its values filled in, for tests and logs. */
export const stepText = (step: Step) => step.text.replace(/\{(\w+)\}/g, (_, key) => String(step.values?.[key] ?? ""));

/**
 * Every line this file can give, so a test proves each has its Arabic. Two of
 * them were already on the dashboard and keep its wording.
 */
export const stepLines = [
  "No account place: needs one first",
  "Has a place on {v0}, no order yet",
  "Has a place on {v0}, its last order was cancelled",
  "Has a place on {v0}, but no approved service on it yet",
  "Has a place on {v0}, but the account needs a top-up first",
  "Has a place on {v0}: the demo does not record orders",
  "Marked in use on {v0}, no order recorded",
  "Waiting on an order placed today",
  "Waiting on an order placed yesterday",
  "Waiting on an order placed {v0} days ago",
  "Waiting for a finished order to show on the portal",
  "Waiting on a gig pending on the portal",
  "Waiting on {v0} gigs pending on the portal",
  "Their place on {v0} cannot be used now: the account needs attention",
  "Every place they hold is used: needs another place",
  "Holds three places, all used: the people who keep the accounts decide what next",
  "Bought, the student has not started",
  "In progress: waiting for the student to deliver",
  "Waiting for the coordinator's proof",
  "The student is no longer active ({v0})",
  "Usually {v0} on this account (median of {v1} orders)",
  "Usually {v0} on {v1} (median of {v2} orders)",
  "No prices recorded to compare with: listed because no credit is left",
] as const;

type Value = string | number | null | undefined;

export type BuyNextStudent = {
  id: string;
  name?: Value;
  group_id?: Value;
  lifecycle?: Value;
  /** Whether the scope rule (scopeSql) shows this person the student. A student on one of their accounts is theirs either way. */
  in_scope?: boolean | number | null;
  /** Approved services on Kafiil and Nafezly: the ones a client account can buy. */
  approved_services?: Value;
  /** From the portal sheets in use (lib/domain/portal-figures). */
  approved?: Value;
  /** Gigs on the portal waiting for the coach or the auditor. */
  pending?: Value;
  graduated?: boolean | null;
};

export type BuyNextAccount = {
  id: string;
  label?: Value;
  platform?: Value;
  status?: Value;
  credits?: Value;
  pending_credits?: Value;
  coordinator_state?: Value;
  /** The account's first student, when this person may see them, and the service it buys from them. */
  student_id?: Value;
  service_link_id?: Value;
  linked_at?: Value;
  /** The second student whose service it buys, when this person may see them, and that service. */
  second?: { student_id?: Value; service_link_id?: Value } | null;
};

export type BuyNextOrder = {
  id: string;
  account_id: string;
  student_id: string;
  status: string;
  amount?: Value;
  created_at?: Value;
  updated_at?: Value;
  done_at?: Value;
  proof_at?: Value;
  coordinator?: Value;
  student_name?: Value;
  /** The student's lifecycle (students.lifecycle), for the stuck list. */
  student_lifecycle?: Value;
  group_id?: Value;
  account_label?: Value;
  account_platform?: Value;
};

/** A service link on a place: whose it is and whether our quality team approved it. */
export type BuyNextService = {
  id: Value;
  student_id?: Value;
  qc_status?: Value;
  platform?: Value;
};

const DAY = 86_400_000;
const text = (v: Value) => (v === null || v === undefined ? "" : String(v));
const number = (v: Value) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const time = (v: Value) => {
  const n = Date.parse(text(v));
  return Number.isNaN(n) ? null : n;
};
const daysSince = (v: Value, now: number) => {
  const at = time(v);
  return at === null ? null : Math.max(0, Math.floor((now - at) / DAY));
};
const cents = (v: number) => Math.round(v * 100) / 100;
const isOpen = (o: BuyNextOrder) => openOrderStatuses.includes(o.status);
/** A price was written on the order. A zero says nothing about what an order costs. */
const priced = (o: BuyNextOrder) => o.status !== CANCELLED && text(o.amount).trim() !== "" && number(o.amount) > 0;
const money = (v: number) => "$" + String(cents(v));

/**
 * When an order's work was finished: a Done order when the marketplace work
 * was (done_at), a Proof Uploaded one when its POH was (proof_at); the last
 * change when the time was not kept. Null for an order still in flight.
 */
function finishedAt(o: BuyNextOrder) {
  if (o.status === DONE) return time(o.done_at) ?? time(o.updated_at);
  if (o.status === FINISHED) return time(o.proof_at) ?? time(o.updated_at);
  return null;
}

/** The middle value; for an even count, halfway between the two middle ones. */
export function median(values: readonly number[]) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return cents(sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2);
}

/** Whether an order can be placed on the account now. */
export function usableAccount(a: BuyNextAccount) {
  return usableAccountStatuses.includes(text(a.status)) && !brokenStates.includes(text(a.coordinator_state));
}

/**
 * A service a client account may buy: approved by our quality team (Locked)
 * on Kafiil or Nafezly, the marketplaces the accounts are on. The same notion
 * the rest of the app buys by: linkAccountKey and assignAccountPlace give an
 * account only to such a service, and approved_services counts them.
 */
export function approvedForBuying(link: BuyNextService | null | undefined) {
  return Boolean(link) && text(link!.qc_status) === "Locked" && (requiredServicePlatforms as readonly string[]).includes(text(link!.platform));
}

type Place = { account: BuyNextAccount; studentId: string; serviceId: string; orders: BuyNextOrder[] };

/**
 * Each student's places: an account whose first or second student they are,
 * with the service it buys from them. A retired account is off the system and
 * is no place (studentAccountsSql in lib/service-followup counts the same way).
 */
function placesByStudent(accounts: readonly BuyNextAccount[], orders: readonly BuyNextOrder[]) {
  const ordersAt = new Map<string, BuyNextOrder[]>();
  for (const o of orders) {
    const key = o.account_id + "|" + o.student_id;
    ordersAt.set(key, [...(ordersAt.get(key) || []), o]);
  }
  const places = new Map<string, Place[]>();
  for (const a of accounts) {
    if (text(a.status) === "Retired") continue;
    const seats: [string, string][] = [
      [text(a.student_id), text(a.service_link_id)],
      [text(a.second?.student_id), text(a.second?.service_link_id)],
    ];
    for (const [sid, serviceId] of seats) {
      if (!sid) continue;
      const list = places.get(sid) || [];
      if (list.some((p) => p.account.id === a.id)) continue;
      list.push({ account: a, studentId: sid, serviceId, orders: ordersAt.get(a.id + "|" + sid) || [] });
      places.set(sid, list);
    }
  }
  return places;
}

export type QueueStage = "buy" | "check" | "needs-place" | "waiting";

/**
 * Where one place stands: used (an order on it that is not cancelled), not
 * usable now (the account's state), marked in use with no order recorded, no
 * approved service on it, the account needs a top-up, or free to buy on.
 */
export type PlaceState = "used" | "unusable" | "in-use" | "no-service" | "top-up" | "free";

export type QueueRow = {
  student_id: string;
  student_name: string;
  group_id: string;
  /** Approved gigs on the portal, and those waiting for the coach or the auditor there. */
  approved: number;
  pending: number;
  /** Approved gigs still missing to reach three. */
  needed: number;
  open_orders: number;
  places: { account_id: string; account_label: string; platform: string; status: string; usable: boolean; state: PlaceState; orders: number; open: number }[];
  stage: QueueStage;
  level: Level;
  step: Step;
  /** The account the next order goes on, when there is one to buy on now. */
  next_account_id: string | null;
  next_account_label: string | null;
  /** The last order (not a cancelled one), or failing that when the first place was given. */
  waiting_since: string | null;
  days_waiting: number | null;
};

function waitingLine(days: number | null): Step {
  if (!days) return { text: "Waiting on an order placed today" };
  if (days === 1) return { text: "Waiting on an order placed yesterday" };
  return { text: "Waiting on an order placed {v0} days ago", values: { v0: days } };
}

const placeLines: Record<"in-use" | "top-up" | "no-service", string> = {
  "in-use": "Marked in use on {v0}, no order recorded",
  "top-up": "Has a place on {v0}, but the account needs a top-up first",
  "no-service": "Has a place on {v0}, but no approved service on it yet",
};

/**
 * The queue: the students who are not at three approved gigs yet, closest to
 * three first (two approved, then one, then none), and in each of those the
 * longest without an order first. Each row says what the next step is.
 *
 * Who is in it: an active student who holds a place on one of the person's
 * accounts, or one the person sees who is in a service group and has an
 * approved Kafiil or Nafezly service but no place yet. A student who has
 * graduated (the portal's Final Status, or the Management & ERP track), been
 * revoked or withdrawn is not active or is graduated, and gets nothing more.
 *
 * What counts as on its way: the gigs pending on the portal, the orders whose
 * marketplace work is still going on (Buy, In Progress), and an order whose
 * work is finished (Done, or Proof Uploaded) after the gigs sheet in use was
 * uploaded. An order and a portal gig cannot be linked (neither records the
 * other), so this is the conservative reading: an order finished before the
 * sheet in use is taken to be on that sheet already, approved, pending or
 * rejected, and is not counted a second time; one finished after it cannot be
 * on the sheet yet. When those already cover the gigs still missing, the
 * student is waiting, not to buy for.
 *
 * Otherwise the next order goes on a free place: usable, no order on it yet or
 * only cancelled ones (a place buys once; only a place with no order, or a
 * cancelled one, may move), an approved service on it, not marked in use, and
 * its account not on the low-credit list. A place marked in use with no order
 * recorded may hold an order nobody recorded: when such places could cover
 * what is missing, nothing is offered until it is settled. With no free place,
 * the line says what the nearest place lacks.
 *
 * `ordersRecorded` is false for a demo sign-in: /api/operations does not take
 * an order from the demo (demoActions), so the line says so instead of asking
 * for one.
 */
export function buyQueue({
  students,
  accounts,
  orders,
  services = [],
  gigsSheetAt = null,
  now = Date.now(),
  ordersRecorded = true,
}: {
  students: readonly BuyNextStudent[];
  accounts: readonly BuyNextAccount[];
  orders: readonly BuyNextOrder[];
  /** The service links on the places (id, student, QC status, platform). */
  services?: readonly BuyNextService[];
  gigsSheetAt?: Value;
  now?: number;
  ordersRecorded?: boolean;
}): QueueRow[] {
  const places = placesByStudent(accounts, orders);
  const ordersOf = new Map<string, BuyNextOrder[]>();
  for (const o of orders) ordersOf.set(o.student_id, [...(ordersOf.get(o.student_id) || []), o]);
  const serviceById = new Map(services.map((l) => [text(l.id), l]));
  // The low-credit list of the same rows: an account on it is never offered for a purchase at the same time.
  const low = new Set(lowCredit(accounts, orders).accounts.map((a) => a.account_id));
  const sheetAt = time(gigsSheetAt);
  const rows: (QueueRow & { rank: number; since: number | null })[] = [];
  for (const s of students) {
    const id = text(s.id);
    if (!id || text(s.lifecycle) !== "Active" || s.graduated) continue;
    const approved = Math.max(0, number(s.approved));
    if (approved >= GIG_GOAL) continue;
    const held = places.get(id) || [];
    const group = text(s.group_id);
    const mayGetPlace = Boolean(Number(s.in_scope)) && (buysServices(group) || group.startsWith("DEMO-")) && number(s.approved_services) > 0;
    if (!held.length && !mayGetPlace) continue;

    const mine = ordersOf.get(id) || [];
    const open = mine.filter(isOpen);
    const inFlight = mine.filter((o) => inFlightStatuses.includes(o.status)).sort((a, b) => text(a.created_at).localeCompare(text(b.created_at)));
    const finishedSinceSheet = mine.filter((o) => {
      if (o.status !== DONE && o.status !== FINISHED) return false;
      const at = finishedAt(o);
      return sheetAt === null || at === null || at > sheetAt;
    });
    const pending = Math.max(0, number(s.pending));
    const needed = GIG_GOAL - approved;
    const onItsWay = pending + inFlight.length + finishedSinceSheet.length;

    const view = held
      .map((p) => {
        const kept = p.orders.filter((o) => o.status !== CANCELLED);
        const usable = usableAccount(p.account);
        const service = p.serviceId ? serviceById.get(p.serviceId) : undefined;
        const approvedService = approvedForBuying(service) && text(service?.student_id) === p.studentId;
        const state: PlaceState = kept.length
          ? "used"
          : !usable
            ? "unusable"
            : text(p.account.coordinator_state) === IN_USE
              ? "in-use"
              : !approvedService
                ? "no-service"
                : low.has(p.account.id)
                  ? "top-up"
                  : "free";
        return {
          place: p,
          usable,
          state,
          kept: kept.length,
          open: p.orders.filter(isOpen).length,
          cancelled: p.orders.length - kept.length,
        };
      })
      .sort((a, b) => text(a.place.account.linked_at).localeCompare(text(b.place.account.linked_at)) || text(a.place.account.label).localeCompare(text(b.place.account.label)));

    let stage: QueueStage;
    let step: Step;
    let next: BuyNextAccount | null = null;
    const labelOf = (v: (typeof view)[number]) => text(v.place.account.label);
    if (onItsWay >= needed) {
      stage = "waiting";
      if (inFlight.length) step = waitingLine(daysSince(inFlight[0].created_at, now));
      else if (finishedSinceSheet.length) step = { text: "Waiting for a finished order to show on the portal" };
      else step = pending === 1 ? { text: "Waiting on a gig pending on the portal" } : { text: "Waiting on {v0} gigs pending on the portal", values: { v0: pending } };
    } else {
      const inUse = view.filter((v) => v.state === "in-use");
      // Never ordered first, then the ones whose orders were all cancelled.
      const free = view.filter((v) => v.state === "free").sort((a, b) => a.cancelled - b.cancelled);
      // The nearest a place comes to being free, when none is: only an unrecorded order, only credit, then a service.
      const nearest = ["in-use", "top-up", "no-service"].map((state) => view.find((v) => v.state === state)).find(Boolean);
      const unusable = view.find((v) => v.state === "unusable");
      if (inUse.length && onItsWay + inUse.length >= needed) {
        // The places marked in use may already hold the orders that are missing.
        stage = "check";
        step = { text: placeLines["in-use"], values: { v0: labelOf(inUse[0]) } };
      } else if (free.length) {
        stage = "buy";
        const pick = free[0];
        if (!ordersRecorded) step = { text: "Has a place on {v0}: the demo does not record orders", values: { v0: labelOf(pick) } };
        else {
          next = pick.place.account;
          step = pick.cancelled
            ? { text: "Has a place on {v0}, its last order was cancelled", values: { v0: labelOf(pick) } }
            : { text: "Has a place on {v0}, no order yet", values: { v0: labelOf(pick) } };
        }
      } else if (nearest) {
        stage = "check";
        step = { text: placeLines[nearest.state as keyof typeof placeLines], values: { v0: labelOf(nearest) } };
      } else if (!view.length) {
        stage = "needs-place";
        step = { text: "No account place: needs one first" };
      } else if (unusable) {
        stage = "needs-place";
        step = { text: "Their place on {v0} cannot be used now: the account needs attention", values: { v0: labelOf(unusable) } };
      } else if (view.length < PLACES_PER_STUDENT) {
        stage = "needs-place";
        step = { text: "Every place they hold is used: needs another place" };
      } else {
        stage = "needs-place";
        step = { text: "Holds three places, all used: the people who keep the accounts decide what next" };
      }
    }

    // How long since their last order; with none, since their first place was given.
    const lastOrder = mine
      .filter((o) => o.status !== CANCELLED)
      .map((o) => text(o.created_at))
      .filter(Boolean)
      .sort()
      .pop();
    const firstPlace = view.map((v) => text(v.place.account.linked_at)).filter(Boolean).sort()[0];
    const waitingSince = lastOrder || firstPlace || null;
    rows.push({
      student_id: id,
      student_name: text(s.name),
      group_id: group,
      approved,
      pending,
      needed,
      open_orders: open.length,
      places: view.map((v) => ({
        account_id: v.place.account.id,
        account_label: labelOf(v),
        platform: text(v.place.account.platform),
        status: text(v.place.account.status),
        usable: v.usable,
        state: v.state,
        orders: v.kept,
        open: v.open,
      })),
      stage,
      level: buyNextLevels[stage],
      step,
      next_account_id: next ? next.id : null,
      next_account_label: next ? text(next.label) : null,
      waiting_since: waitingSince,
      days_waiting: waitingSince ? daysSince(waitingSince, now) : null,
      rank: Math.min(approved, GIG_GOAL - 1),
      since: time(waitingSince),
    });
  }
  // Closest to three first; then the longest wait, and never having been bought for is the longest of all.
  rows.sort(
    (a, b) =>
      b.rank - a.rank ||
      (a.since ?? -Infinity) - (b.since ?? -Infinity) ||
      a.student_name.localeCompare(b.student_name) ||
      a.student_id.localeCompare(b.student_id),
  );
  return rows.map(({ rank: _rank, since: _since, ...row }) => row);
}

export type StuckRow = {
  order_id: string;
  account_id: string;
  account_label: string;
  platform: string;
  student_id: string;
  student_name: string;
  group_id: string;
  coordinator: string | null;
  status: string;
  created_at: string | null;
  updated_at: string | null;
  /** Whole days since the order last changed. */
  days: number;
  waiting_for: Step;
  level: Level;
};

const waitingFor: Record<string, Step> = {
  Buy: { text: "Bought, the student has not started" },
  "In Progress": { text: "In progress: waiting for the student to deliver" },
  Done: { text: "Waiting for the coordinator's proof" },
};

/**
 * Open orders that nobody has moved for more than STUCK_AFTER_DAYS days, the
 * oldest first, with what each is waiting for. "Moved" is the order's last
 * change (updated_at): a new status, its price, a note. An open order of a
 * student who is no longer in the programme (neither Active nor Paused) waits
 * for nobody, and its line says so.
 */
export function stuckOrders(orders: readonly BuyNextOrder[], now = Date.now()): StuckRow[] {
  return orders
    .filter(isOpen)
    .map((o) => ({ o, at: time(o.updated_at) ?? time(o.created_at) }))
    .filter((x): x is { o: BuyNextOrder; at: number } => x.at !== null && now - x.at > STUCK_AFTER_DAYS * DAY)
    .sort((a, b) => a.at - b.at || a.o.id.localeCompare(b.o.id))
    .map(({ o, at }) => {
      const lifecycle = text(o.student_lifecycle);
      return {
        order_id: o.id,
        account_id: o.account_id,
        account_label: text(o.account_label),
        platform: text(o.account_platform),
        student_id: o.student_id,
        student_name: text(o.student_name),
        group_id: text(o.group_id),
        coordinator: text(o.coordinator) || null,
        status: o.status,
        created_at: text(o.created_at) || null,
        updated_at: text(o.updated_at) || null,
        days: Math.floor((now - at) / DAY),
        waiting_for:
          lifecycle && !enrolledLifecycles.includes(lifecycle)
            ? { text: "The student is no longer active ({v0})", values: { v0: lifecycle }, translate: ["v0"] }
            : waitingFor[o.status],
        level: buyNextLevels.stuck,
      };
    });
}

export type LowCreditRow = {
  account_id: string;
  account_label: string;
  platform: string;
  status: string;
  credits: number;
  pending_credits: number;
  /** What one more order usually costs on it; null when too few prices are recorded to say. */
  typical_cost: number | null;
  /** Where the usual cost was read from: this account's orders, its marketplace's, or nowhere. */
  basis: "account" | "marketplace" | "none";
  /** How many priced orders the usual cost was read from. */
  priced_orders: number;
  /** How much credit is missing for one usual order. */
  shortfall: number | null;
  /**
   * Open orders on the account with no price recorded: their cost has not
   * come off the credit yet, so the credit shown may already be spoken for.
   * A count only, as a caution: what they cost is not known.
   */
  unpriced_open: number;
  /** The students this person sees on the account. */
  students: number;
  level: Level;
  step: Step;
};

/**
 * Accounts whose credit is below what one more order usually costs on them.
 * The usual cost is the median price of the account's own priced orders when
 * it has at least MIN_PRICED_ORDERS of them, else the median of the priced
 * orders on accounts of the same marketplace, else unknown. A median, so one
 * odd price does not decide it; cancelled orders do not count (their price
 * went back on the account). An account with no credit left is listed
 * whatever its orders say. `orders` are the ones this person may see, so the
 * cost is read from what is on their screen.
 */
export function lowCredit(accounts: readonly BuyNextAccount[], orders: readonly BuyNextOrder[]) {
  const platformOf = new Map(accounts.map((a) => [a.id, text(a.platform)]));
  const byAccount = new Map<string, number[]>();
  const byPlatform = new Map<string, number[]>();
  const unpricedOpen = new Map<string, number>();
  const kept = orders.filter((o) => o.status !== CANCELLED);
  const withPrice = kept.filter(priced);
  for (const o of withPrice) {
    const amount = number(o.amount);
    byAccount.set(o.account_id, [...(byAccount.get(o.account_id) || []), amount]);
    const platform = platformOf.get(o.account_id) || text(o.account_platform);
    if (platform) byPlatform.set(platform, [...(byPlatform.get(platform) || []), amount]);
  }
  for (const o of kept) if (isOpen(o) && !priced(o)) unpricedOpen.set(o.account_id, (unpricedOpen.get(o.account_id) || 0) + 1);
  const rows: LowCreditRow[] = [];
  for (const a of accounts) {
    if (shelvedStatuses.includes(text(a.status))) continue;
    const own = byAccount.get(a.id) || [];
    const market = byPlatform.get(text(a.platform)) || [];
    const basis: LowCreditRow["basis"] = own.length >= MIN_PRICED_ORDERS ? "account" : market.length >= MIN_PRICED_ORDERS ? "marketplace" : "none";
    const sample = basis === "account" ? own : basis === "marketplace" ? market : [];
    const cost = median(sample);
    const credits = cents(number(a.credits));
    const empty = credits <= 0;
    if (!empty && !(cost !== null && credits < cost)) continue;
    const step: Step =
      basis === "account"
        ? { text: "Usually {v0} on this account (median of {v1} orders)", values: { v0: money(cost ?? 0), v1: sample.length } }
        : basis === "marketplace"
          ? { text: "Usually {v0} on {v1} (median of {v2} orders)", values: { v0: money(cost ?? 0), v1: text(a.platform), v2: sample.length } }
          : { text: "No prices recorded to compare with: listed because no credit is left" };
    rows.push({
      account_id: a.id,
      account_label: text(a.label),
      platform: text(a.platform),
      status: text(a.status),
      credits,
      pending_credits: cents(number(a.pending_credits)),
      typical_cost: cost,
      basis,
      priced_orders: sample.length,
      shortfall: cost === null ? null : cents(Math.max(0, cost - credits)),
      unpriced_open: unpricedOpen.get(a.id) || 0,
      students: [a.student_id, a.second?.student_id].filter((v) => text(v)).length,
      level: empty ? buyNextLevels["no-credit"] : buyNextLevels["low-credit"],
      step,
    });
  }
  rows.sort((a, b) => a.credits - b.credits || a.account_label.localeCompare(b.account_label));
  // How often prices are written at all, so the screen can say how far the usual cost can be trusted.
  return { accounts: rows, priced: withPrice.length, orders: kept.length };
}
