"use client";

// The Order board of Service operations (31 December 2026, private version;
// design document section 6a). The same rows the table shows this person, as
// cards in columns that follow an order's life: Ready to buy, Buy, In progress,
// Done (POH to upload), POH uploaded, and a side lane for cancelled orders and
// accounts that need attention. A card moves with "Move to…" or the keyboard;
// several move with one bar. Every move sends the request the table's status
// picker sends (lib/domain/order-board moveSteps), through the console's own
// mutate, so every server rule and refusal still applies.
//
// The table stays as it is, one switch away (ServiceViews).

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { Check, Clock3, ExternalLink, LayoutGrid, Rows3, Unlock, X } from "lucide-react";
import { useDir, useT } from "@/lib/i18n/context";
import { STUCK_AFTER_DAYS } from "@/lib/domain/buy-next";
import {
  boardColumns,
  boardFilter,
  bulkPlan,
  cardKey,
  checkMove,
  columnLabels,
  columnOf,
  creditStrip,
  daysSinceMove,
  goalReached,
  groupCards,
  isStuck,
  moveSteps,
  moveTargets,
  priceKnown,
  runMoves,
  sideReason,
  summarize,
  targetLabels,
  waitsForKeeper,
  type CardPlace,
  type MoveResult,
  type MoveTarget,
} from "@/lib/domain/order-board";
import { GroupId } from "./group-tag";

type Row = Record<string, any>;
type Step = { text: string; values?: Record<string, string | number>; translate?: string[] };
type Pop = { key: string; target: MoveTarget | null; price: string; note: string; error: string };

const VIEW_KEY = "depi-service-view";
const money = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const usd = (v: unknown) => "$" + money.format(Number(v) || 0);
/** An amount inside a translated sentence, kept left to right so Arabic does not show "5$". */
const usdIn = (v: unknown) => "\u2066" + usd(v) + "\u2069";
/** The prices the table's price picker offers (1 to 20 dollars, 16 November 2026). */
const prices = Array.from({ length: 20 }, (_, i) => String(i + 1));
/** Cards drawn per column before "Show more": a coordinator has a few dozen, a keeper several hundred. */
const PAGE = 25;
const places: CardPlace[] = [...boardColumns, "side"];
const sideChoices = ["All", "Cancelled", "Blocked", "Access Issue", "Funding Block", "Under Review", "Locked"];
/** "Locked" reads as approved elsewhere (service links): an account that is locked says what it means, as in the pool. */
const stateLabel = (state: string) => (state === "Locked" ? "Locked: not given out again" : state);

/**
 * Board | Table (31 December 2026): the board opens first in the private
 * version; the table is the one people know, unchanged, one click away. The
 * choice is remembered on this device.
 */
export function ServiceViews({ board, children }: { board: ReactNode; children: ReactNode }) {
  const t = useT();
  const [view, setView] = useState<"board" | "table">("board");
  useEffect(() => {
    try {
      if (localStorage.getItem(VIEW_KEY) === "table") setView("table");
    } catch {
      // Private browsing: the board stays the default.
    }
  }, []);
  const choose = (v: "board" | "table") => {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      // Not remembered; the switch still works.
    }
  };
  return (
    <div className={`ob-view-wrap${view === "table" ? " is-table" : ""}`}>
      <div className="ob-views" role="group" aria-label={t("View")}>
        <button type="button" aria-pressed={view === "board"} onClick={() => choose("board")}>
          <LayoutGrid size={15} /> {t("Board")}
        </button>
        <button type="button" aria-pressed={view === "table"} onClick={() => choose("table")}>
          <Rows3 size={15} /> {t("Table")}
        </button>
      </div>
      {view === "board" ? board : children}
    </div>
  );
}

export function OrderBoard({
  rows,
  accounts,
  requests,
  platforms,
  controls,
  canMove,
  keepsAccounts,
  unlocks,
  send,
  afterChange,
  onStudent,
  onPohDialog,
  onRelease,
  queue: givenQueue,
  now: givenNow,
}: {
  /** The rows the table shows with the same filters (svcShown): the board never shows more. */
  rows: Row[];
  /** The accounts and requests behind the Accounts tab's capacity cards, for the credit strip. */
  accounts: Row[];
  requests: Row[];
  platforms: readonly string[];
  /** The table's own filters and state tiles, so both views filter the same way. */
  controls?: ReactNode;
  /** The table's check for showing the status picker on a row. */
  canMove: (row: Row) => boolean;
  keepsAccounts: boolean;
  /** Holds the account-unlock right (the only people who release a place). */
  unlocks: boolean;
  /** The console's mutate: posts one action to /api/operations and throws the server's refusal. */
  send: (action: string, body: Row) => Promise<unknown>;
  /** The console's afterAction: reloads the workspace. */
  afterChange: (action?: string) => void;
  onStudent?: (id: string) => void;
  /** Opens the classic POH dialog for a row (the screenshot is uploaded there). */
  onPohDialog?: (row: Row) => void;
  /** Opens the Accounts tab's release dialog for a row. */
  onRelease?: (row: Row) => void;
  /** The Buy-next list, for tests; read from /api/buy-next otherwise. */
  queue?: Row[] | null;
  now?: number;
}) {
  const t = useT();
  const dir = useDir();
  const now = givenNow ?? Date.now();
  const who = { keepsAccounts };
  const boardRef = useRef<HTMLDivElement>(null);

  // The Buy-next order and its one-line reasons, read from the route the
  // Buy-next panel reads (lib/domain/buy-next buyQueue), again when the orders
  // or the credit change. Someone the route refuses sees the column without them.
  const [fetched, setFetched] = useState<Row[] | null>(null);
  const changeKey = useMemo(
    () => rows.map((r) => [r.id, r.student_id, r.latest?.id, r.latest?.status, r.latest?.updated_at, r.credits].join(",")).join(";"),
    [rows],
  );
  useEffect(() => {
    if (givenQueue !== undefined) return;
    let live = true;
    fetch("/api/buy-next", { cache: "no-store" })
      .then((r) => r.json())
      .then((v) => live && setFetched(Array.isArray(v?.queue) ? v.queue : null))
      .catch(() => live && setFetched(null));
    return () => {
      live = false;
    };
  }, [changeKey, givenQueue]);
  const queue = useMemo(() => (givenQueue !== undefined ? givenQueue || [] : fetched || []), [givenQueue, fetched]);
  const queueOf = useMemo(() => new Map<string, Row>(queue.map((q, i) => [String(q.student_id), { ...q, rank: i + 1 }])), [queue]);

  const [stuckOnly, setStuckOnly] = useState(false);
  const [keeperOnly, setKeeperOnly] = useState(false);
  const [side, setSide] = useState("All");
  const [phoneColumn, setPhoneColumn] = useState<CardPlace>("ready");
  const [more, setMore] = useState<Record<string, number>>({});
  const [pop, setPop] = useState<Pop | null>(null);
  const [working, setWorking] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkTarget, setBulkTarget] = useState<MoveTarget>("In Progress");
  const [bulkNote, setBulkNote] = useState("");
  const [bulkPrices, setBulkPrices] = useState<Record<string, string>>({});
  const [pricing, setPricing] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [results, setResults] = useState<MoveResult[] | null>(null);

  const shown = boardFilter(rows, { stuckOnly, keeperOnly, side }, now);
  const grouped = groupCards(shown, queue.map((q) => String(q.student_id)), now);
  const stuckCount = rows.filter((r) => isStuck(r, now)).length;
  const keeperCount = rows.filter(waitsForKeeper).length;
  const strip = creditStrip(accounts, requests, platforms).filter((s) => s.accounts || s.requests);
  const byKey = useMemo(() => new Map(rows.map((r) => [cardKey(r), r])), [rows]);
  const chosen = [...selected].map((k) => byKey.get(k)).filter(Boolean) as Row[];
  const plan = bulkPlan(chosen, bulkTarget, who);
  const busy = Boolean(working) || Boolean(progress);

  const nameOf = (r: Row) => String(r.student_name || r.student_id || "");
  const line = (step?: Step | null) =>
    step ? t(step.text, step.values && Object.fromEntries(Object.entries(step.values).map(([k, v]) => [k, step.translate?.includes(k) ? t(String(v)) : v]))) : "";
  const label = (place: CardPlace) => t(columnLabels[place]);
  const daysText = (r: Row) => {
    const days = daysSinceMove(r, now);
    if (days === null) return "";
    if (!r.latest) return days === 0 ? t("Place given today") : days === 1 ? t("Place given yesterday") : t("Place given {v0} days ago", { v0: days });
    return days === 0 ? t("Moved today") : days === 1 ? t("Moved yesterday") : t("{v0} days since the last move", { v0: days });
  };

  // ---------------------------------------------------------------- one card

  async function apply(row: Row, target: MoveTarget, input: { price?: string; note?: string }) {
    const key = cardKey(row);
    let steps;
    try {
      steps = moveSteps(row, target, input, who);
    } catch (e: any) {
      setPop((p) => (p ? { ...p, error: t(e.message) } : p));
      return;
    }
    setWorking(key);
    const [result] = await runMoves([{ row, steps }], send);
    setWorking(null);
    if (result.ok) {
      toast.success(t("{v0}: moved to {v1}", { v0: nameOf(row), v1: t(targetLabels[target]) }));
      setPop(null);
      afterChange("account_service_status");
    } else {
      const said = t(result.error || "") + (result.priceSaved ? " " + t("The price was saved.") : "");
      toast.error(said);
      setPop((p) => (p ? { ...p, error: said } : p));
      if (result.priceSaved) afterChange("account_order_cost");
    }
  }

  function pick(row: Row, target: MoveTarget) {
    const check = checkMove(row, target, who);
    if (!check.ok) {
      setPop((p) => (p ? { ...p, target: null, error: t(check.reason) } : p));
      return;
    }
    // A move that asks nothing goes at once; the rest ask only what they need.
    if (!check.needsPrice && !check.needsReason && !check.offersScreenshot && !check.takeBack && !check.goalWarning) void apply(row, target, {});
    else setPop((p) => (p ? { ...p, target, error: "" } : p));
  }

  async function toPohDialog(row: Row, price: string) {
    // The price first when it is missing, as the table asks; then the classic POH dialog, where the screenshot is uploaded.
    if (!priceKnown(row.latest)) {
      if (!(Number(price) > 0)) {
        setPop((p) => (p ? { ...p, error: t("Choose the price paid before marking the order Done or uploading the POH.") } : p));
        return;
      }
      setWorking(cardKey(row));
      const [result] = await runMoves([{ row, steps: moveSteps(row, "Done", { price }, who).slice(0, 1) }], send);
      setWorking(null);
      if (!result.ok) {
        toast.error(t(result.error || ""));
        setPop((p) => (p ? { ...p, error: t(result.error || "") } : p));
        return;
      }
      afterChange("account_order_cost");
    }
    setPop(null);
    onPohDialog?.(row);
  }

  function movePop(row: Row) {
    if (!pop || pop.key !== cardKey(row)) return null;
    const target = pop.target;
    const check = target ? checkMove(row, target, who) : null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setPop(null);
        focusCard(cardKey(row));
      } else if (!target && /^[1-5]$/.test(e.key)) {
        e.preventDefault();
        pick(row, moveTargets[Number(e.key) - 1]);
      }
    };
    return (
      <div className="ob-pop" role="group" aria-label={target ? t("Move to {v0}", { v0: t(targetLabels[target]) }) : t("Move to…")} onKeyDown={onKey}>
        {!target || !check?.ok ? (
          <>
            <div className="ob-pop-options">
              {moveTargets.map((to, i) => (
                <button key={to} type="button" autoFocus={i === 0} disabled={busy} aria-current={row.latest?.status === to ? "true" : undefined} onClick={() => pick(row, to)}>
                  <kbd>{i + 1}</kbd> {t(targetLabels[to])}
                  {row.latest?.status === to && <small> · {t("now")}</small>}
                </button>
              ))}
            </div>
          </>
        ) : (
          <form
            className="ob-pop-detail"
            onSubmit={(e) => {
              e.preventDefault();
              void apply(row, target, { price: pop.price, note: pop.note });
            }}
          >
            <strong>{check.takeBack ? t("Take the POH back") : t("Move to {v0}", { v0: t(targetLabels[target]) })}</strong>
            {check.takeBack && <small>{t("Puts this order back to Done, with its price; the POH is taken off it")}</small>}
            {check.goalWarning && <small className="ob-warn">{t("Goal reached: this student needs no more buying. Move only if you are sure.")}</small>}
            {check.needsPrice && (
              <label className="ob-field">
                {t("Price paid (required)")}
                <select autoFocus required value={pop.price} onChange={(e) => setPop({ ...pop, price: e.target.value, error: "" })}>
                  <option value="">{t("Choose the price")}</option>
                  {prices.map((p) => (
                    <option key={p} value={p}>{"$" + p}</option>
                  ))}
                </select>
              </label>
            )}
            {!check.needsPrice && (target === "Done" || target === "Proof Uploaded") && !check.takeBack && <small>{t("Price already written: {v0}", { v0: usdIn(row.latest?.amount) })}</small>}
            {check.needsReason && (
              <label className="ob-field">
                {t("Why it was cancelled")}
                <input autoFocus required minLength={3} value={pop.note} onChange={(e) => setPop({ ...pop, note: e.target.value, error: "" })} />
              </label>
            )}
            {check.offersScreenshot && (
              <small>
                {keepsAccounts
                  ? t("This finishes the order. You can put it back to Done afterwards with Take the POH back. A screenshot of the proof is optional.")
                  : t("This finishes the order. Only the people who keep the accounts can put it back to Done. A screenshot of the proof is optional.")}
              </small>
            )}
            <div className="ob-pop-actions">
              <button type="submit" className="primary small" disabled={busy} autoFocus={!check.needsPrice && !check.needsReason}>
                {check.takeBack ? t("Take the POH back") : t("Move to {v0}", { v0: t(targetLabels[target]) })}
              </button>
              {check.offersScreenshot && onPohDialog && (
                <button type="button" className="small-btn" disabled={busy} onClick={() => void toPohDialog(row, pop.price)}>
                  {t("Add a screenshot first…")}
                </button>
              )}
              <button type="button" className="small-btn" onClick={() => setPop({ ...pop, target: null, error: "" })}>
                {t("Back")}
              </button>
            </div>
          </form>
        )}
        {pop.error && (
          <p className="ob-pop-error" role="alert">
            {pop.error}
          </p>
        )}
        <button type="button" className="small-btn ob-pop-close" onClick={() => setPop(null)}>
          <X size={14} /> {t("Close")} <kbd>Esc</kbd>
        </button>
      </div>
    );
  }

  // ---------------------------------------------------------------- keyboard

  function focusCard(key: string) {
    requestAnimationFrame(() => boardRef.current?.querySelector<HTMLElement>(`[data-card="${CSS.escape(key)}"]`)?.focus());
  }
  function onCardKey(e: KeyboardEvent<HTMLElement>, row: Row) {
    if (e.target !== e.currentTarget) return;
    const key = cardKey(row);
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) {
      e.preventDefault();
      const columns = [...(boardRef.current?.querySelectorAll<HTMLElement>(".ob-col") || [])]
        .filter((c) => c.offsetParent !== null)
        .map((c) => [...c.querySelectorAll<HTMLElement>("[data-card]")])
        .filter((list) => list.length);
      const ci = columns.findIndex((list) => list.includes(e.currentTarget));
      if (ci < 0) return;
      let col = ci;
      let at = columns[ci].indexOf(e.currentTarget);
      if (e.key === "ArrowDown") at = Math.min(columns[ci].length - 1, at + 1);
      else if (e.key === "ArrowUp") at = Math.max(0, at - 1);
      else {
        // Columns run from the reading start: in Arabic the next column is on the left.
        const step = (e.key === "ArrowRight") === (dir !== "rtl") ? 1 : -1;
        col = Math.max(0, Math.min(columns.length - 1, ci + step));
        at = Math.min(at, columns[col].length - 1);
      }
      columns[col][at].focus();
      columns[col][at].scrollIntoView({ block: "nearest", inline: "nearest" });
    } else if ((e.key === "Enter" || e.key === "m" || e.key === "M") && canMove(row)) {
      e.preventDefault();
      setPop({ key, target: null, price: "", note: "", error: "" });
    } else if (e.key === " " && canMove(row)) {
      e.preventDefault();
      toggle(key);
    } else if (e.key === "Escape") setPop(null);
  }
  function toggle(key: string) {
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
    setPricing(false);
  }

  // ---------------------------------------------------------------- several cards

  async function runBulk() {
    const target = bulkTarget;
    const items = [];
    for (const row of plan.eligible) {
      try {
        items.push({ row, steps: moveSteps(row, target, { price: bulkPrices[cardKey(row)], note: bulkNote }, who) });
      } catch (e: any) {
        toast.error(t(e.message));
        return;
      }
    }
    setResults(null);
    setProgress({ done: 0, total: items.length });
    const out = await runMoves(items, send, (done, total) => setProgress({ done, total }));
    setProgress(null);
    setPricing(false);
    setResults(out);
    const sum = summarize(out);
    // Only the refused stay selected, so they can be tried again.
    setSelected(new Set(out.filter((r) => !r.ok).map((r) => cardKey(r.row))));
    if (sum.refused) toast.error(t("{v0} moved, {v1} refused", { v0: sum.moved, v1: sum.refused }));
    else toast.success(t("{v0} moved to {v1}", { v0: sum.moved, v1: t(targetLabels[target]) }));
    afterChange("account_service_status");
  }

  // ---------------------------------------------------------------- drawing

  const goalChip = (p: Row | null | undefined) => {
    if (!p) return <small className="ob-goal-none">{t("No gigs on the portal yet")}</small>;
    const said = t("{v0} approved, {v1} pending, {v2} rejected on the portal", { v0: Number(p.approved) || 0, v1: Number(p.pending) || 0, v2: Number(p.rejected) || 0 });
    return (
      <span className="ob-goal-chip" title={said}>
        <span className="sr-only">{said}</span>
        <span aria-hidden="true">✓ <bdi dir="ltr">{Number(p.approved) || 0}</bdi></span>
        <span aria-hidden="true">⏳ <bdi dir="ltr">{Number(p.pending) || 0}</bdi></span>
        <span aria-hidden="true">✗ <bdi dir="ltr">{Number(p.rejected) || 0}</bdi></span>
      </span>
    );
  };

  const card = (row: Row, place: CardPlace) => {
    const key = cardKey(row);
    const movable = canMove(row);
    const stuck = isStuck(row, now);
    const reached = goalReached(row.portal);
    const why = sideReason(row);
    const q = place === "ready" ? queueOf.get(String(row.student_id)) : null;
    const isSelected = selected.has(key);
    const keeper = waitsForKeeper(row);
    const aria = [nameOf(row), label(place), stuck ? t("Stuck") : "", isSelected ? t("Selected") : ""].filter(Boolean).join(", ");
    return (
      <article
        key={key}
        className={"ob-card" + (isSelected ? " is-selected" : "") + (working === key ? " is-working" : "")}
        tabIndex={0}
        data-card={key}
        aria-label={aria}
        aria-busy={working === key || undefined}
        onKeyDown={(e) => onCardKey(e, row)}
      >
        <div className="ob-card-top">
          {movable && (
            <label className="ob-check">
              <input type="checkbox" checked={isSelected} disabled={Boolean(progress)} onChange={() => toggle(key)} aria-label={t("Select {v0}", { v0: nameOf(row) })} />
            </label>
          )}
          <span className="ob-who">
            {onStudent ? (
              <button type="button" className="text-link" onClick={() => onStudent(String(row.student_id))}>
                <strong>{nameOf(row)}</strong>
              </button>
            ) : (
              <strong>{nameOf(row)}</strong>
            )}
            <small>
              <bdi>{row.student_id}</bdi>
              {row.student_group ? <> · <GroupId id={row.student_group} /></> : null}
            </small>
          </span>
        </div>
        <div className="ob-chips">
          {goalChip(row.portal)}
          {stuck && (
            <span className="cue is-warn" title={t("No change for more than {v0} days", { v0: STUCK_AFTER_DAYS })}>
              <Clock3 size={12} /> {t("Stuck")}
            </span>
          )}
          {why && <span className={"cue " + (why === "Cancelled" ? "is-info" : "is-bad")}>{why === "Cancelled" ? t("Canceled") : t(stateLabel(why))}</span>}
          {why && why !== "Cancelled" && <span className="cue is-info">{row.latest ? t(targetLabels[row.latest.status as MoveTarget] || row.latest.status) : t("No order yet")}</span>}
        </div>
        {reached ? (
          <p className="ob-reached">
            <Check size={14} /> {t("Goal reached: no more buying")}
          </p>
        ) : q ? (
          <p className="ob-why">
            <strong>#{q.rank}</strong> {line(q.step)}
            {q.next_account_id === row.id && <> · {t("the next order goes on this account")}</>}
          </p>
        ) : null}
        {row.latest?.status === "Cancelled" && row.latest?.note && <p className="ob-note">{t("Reason: {v0}", { v0: row.latest.note })}</p>}
        <div className="ob-acc">
          <bdi dir="ltr">{row.label}</bdi>
          <span>{row.platform}</span>
          <span>{t("Credit {v0}", { v0: usdIn(row.credits) })}</span>
        </div>
        <div className="ob-foot">
          <span className={stuck ? "is-late" : ""}>{daysText(row)}</span>
          <strong>{priceKnown(row.latest) ? <bdi dir="ltr">{usd(row.latest.amount)}</bdi> : t("No price yet")}</strong>
        </div>
        {row.latest?.proof_id && (
          <a className="text-link" href={"/api/files?id=" + row.latest.proof_id} target="_blank" rel="noreferrer">
            {t("Open the proof")} <ExternalLink size={11} />
          </a>
        )}
        {keeper &&
          (unlocks && onRelease ? (
            <button type="button" className="small-btn ob-release" onClick={() => onRelease(row)}>
              <Unlock size={14} /> {row.use === 2 ? t("Second student's gigs done: free their place") : t("Gigs done: give the account to someone else")}
            </button>
          ) : (
            <small className="ob-keeper">{t("Waiting for a keeper to free this place")}</small>
          ))}
        {movable && (
          <button
            type="button"
            className="small-btn ob-move"
            aria-expanded={pop?.key === key}
            disabled={busy}
            onClick={() => setPop(pop?.key === key ? null : { key, target: null, price: "", note: "", error: "" })}
          >
            {t("Move to…")} <kbd>M</kbd>
          </button>
        )}
        {movePop(row)}
      </article>
    );
  };

  const column = (place: CardPlace) => {
    const cards = grouped[place];
    const limit = more[place] || PAGE;
    const sideCounts = place === "side" ? rows.filter((r) => columnOf(r) === "side") : [];
    return (
      <section key={place} className={"ob-col" + (place === "side" ? " is-side" : "") + (phoneColumn === place ? " is-picked" : "")} aria-labelledby={"ob-h-" + place}>
        <div className="ob-col-head">
          <h3 id={"ob-h-" + place}>{label(place)}</h3>
          <span className="count">{cards.length}</span>
        </div>
        {place === "side" && (
          <label className="ob-field ob-side-pick">
            <span className="sr-only">{t("Show")}</span>
            <select value={side} onChange={(e) => setSide(e.target.value)}>
              {sideChoices.map((s) => (
                <option key={s} value={s}>
                  {(s === "All" ? t("All") : s === "Cancelled" ? t("Canceled") : t(stateLabel(s))) + " (" + (s === "All" ? sideCounts.length : sideCounts.filter((r) => sideReason(r) === s).length) + ")"}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="ob-cards">
          {cards.slice(0, limit).map((r) => card(r, place))}
          {!cards.length && <p className="ob-empty">{t("Nothing here")}</p>}
          {cards.length > limit && (
            <button type="button" className="small-btn" onClick={() => setMore({ ...more, [place]: limit + PAGE })}>
              {t("Show more ({v0} left)", { v0: cards.length - limit })}
            </button>
          )}
        </div>
      </section>
    );
  };

  const resultSummary = results ? summarize(results) : null;

  return (
    <div className="ob">
      {controls}
      {strip.length > 0 && (
        <div className="ob-strips">
          {strip.map((s) => (
            <section key={s.platform} className={"ob-strip" + (s.short ? " is-short" : "")} aria-label={t("{v0} credit", { v0: s.platform })}>
              <strong className="ob-strip-name">{s.platform}</strong>
              <span>
                <b>{s.ready}</b> {t("ready accounts")}
              </span>
              <span>
                <b><bdi dir="ltr">{usd(s.credit)}</bdi></b> {t("credit available")}
              </span>
              <span>
                <b><bdi dir="ltr">{usd(s.needed)}</bdi></b> {t("needed by {v0} open requests", { v0: s.requests })}
              </span>
              {s.short ? <span className="cue is-warn">{t("Short {v0}", { v0: usdIn(s.short) })}</span> : <span className="cue is-ok">{t("Enough credit")}</span>}
            </section>
          ))}
        </div>
      )}
      <div className="ob-bar" role="group" aria-label={t("Board filters")}>
        <button type="button" className="ob-chip" aria-pressed={stuckOnly} onClick={() => setStuckOnly(!stuckOnly)} title={t("Open orders with no change for more than {v0} days", { v0: STUCK_AFTER_DAYS })}>
          <Clock3 size={14} /> {t("Stuck only · {v0}", { v0: stuckCount })}
        </button>
        <button
          type="button"
          className="ob-chip"
          aria-pressed={keeperOnly}
          onClick={() => setKeeperOnly(!keeperOnly)}
          title={unlocks ? t("Students who reached the goal and still hold their place: release each one from its card.") : t("Students who reached the goal and still hold their place: the people with the account-unlock right release them.")}
        >
          <Unlock size={14} /> {t("Waiting for a keeper · {v0}", { v0: keeperCount })}
        </button>
        <small className="ob-help" id="ob-help">
          {t("Arrow keys: move between cards. Enter or M: move a card. 1 to 5: choose where. Space: select. Esc: close.")}
        </small>
      </div>
      <div className="ob-picker" role="group" aria-label={t("Column to show")}>
        {places.map((place) => (
          <button key={place} type="button" className="ob-chip" aria-pressed={phoneColumn === place} onClick={() => setPhoneColumn(place)}>
            {label(place)} · {grouped[place].length}
          </button>
        ))}
      </div>
      {rows.length ? (
        <div className="ob-board" ref={boardRef} aria-describedby="ob-help">
          {places.map(column)}
        </div>
      ) : (
        <p className="ob-empty">{t("No service matches these filters")}</p>
      )}
      {results && resultSummary && (
        <section className="ob-results" role="status">
          <strong>{t("{v0} moved, {v1} refused", { v0: resultSummary.moved, v1: resultSummary.refused })}</strong>
          <small>{t("Each card was sent on its own, so this is not all or nothing: the cards moved stay moved.")}</small>
          {results.some((r) => !r.ok) && (
            <ul>
              {results
                .filter((r) => !r.ok)
                .map((r) => (
                  <li key={cardKey(r.row)}>
                    <strong>{nameOf(r.row)}</strong>: {t(r.error || "")}
                    {r.priceSaved ? " " + t("The price was saved.") : ""}
                  </li>
                ))}
            </ul>
          )}
          <button type="button" className="small-btn" onClick={() => setResults(null)}>
            {t("Close")}
          </button>
        </section>
      )}
      {selected.size > 0 && (
        <div className="ob-bulk" role="region" aria-label={t("Move the selected cards")}>
          {pricing && plan.needPrice.length > 0 && (
            <div className="ob-prices">
              <strong>{t("{v0} needs the price first", { v0: t(targetLabels[bulkTarget]) })}</strong>
              <table>
                <thead>
                  <tr>
                    <th>{t("Student")}</th>
                    <th>{t("Account")}</th>
                    <th>{t("Price paid")}</th>
                  </tr>
                </thead>
                <tbody>
                  {plan.needPrice.map((r) => (
                    <tr key={cardKey(r)}>
                      <td>{nameOf(r)}</td>
                      <td>
                        <bdi dir="ltr">{r.label}</bdi>
                      </td>
                      <td>
                        <select aria-label={t("Price for {v0}", { v0: nameOf(r) })} value={bulkPrices[cardKey(r)] || ""} onChange={(e) => setBulkPrices({ ...bulkPrices, [cardKey(r)]: e.target.value })}>
                          <option value="">{t("Choose the price")}</option>
                          {prices.map((p) => (
                            <option key={p} value={p}>{"$" + p}</option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="ob-bulk-row">
            <strong>{t("{v0} selected", { v0: selected.size })}</strong>
            <label className="ob-field ob-inline">
              {t("Move to")}
              <select value={bulkTarget} disabled={Boolean(progress)} onChange={(e) => { setBulkTarget(e.target.value as MoveTarget); setPricing(false); }}>
                {moveTargets.map((to) => (
                  <option key={to} value={to}>{t(targetLabels[to])}</option>
                ))}
              </select>
            </label>
            {bulkTarget === "Cancelled" && (
              <label className="ob-field ob-inline">
                {t("Why they were cancelled")}
                <input value={bulkNote} onChange={(e) => setBulkNote(e.target.value)} />
              </label>
            )}
            {progress ? (
              <span role="status">{t("Moving {v0} of {v1}…", { v0: progress.done + 1 > progress.total ? progress.total : progress.done + 1, v1: progress.total })}</span>
            ) : plan.needPrice.length && !pricing ? (
              <button type="button" className="primary small" onClick={() => setPricing(true)}>
                {t("Needs a price on {v0} cards", { v0: plan.needPrice.length })}
              </button>
            ) : (
              <button
                type="button"
                className="primary small"
                disabled={!plan.eligible.length || busy || (bulkTarget === "Cancelled" && bulkNote.trim().length < 3) || plan.needPrice.some((r) => !(Number(bulkPrices[cardKey(r)]) > 0))}
                onClick={() => void runBulk()}
              >
                {t("Move {v0} to {v1}", { v0: plan.eligible.length, v1: t(targetLabels[bulkTarget]) })}
              </button>
            )}
            {plan.skipped.length > 0 && (
              <small title={[...new Set(plan.skipped.map((s) => t(s.reason)))].join(" · ")}>
                {t("{v0} left out: {v1}", { v0: plan.skipped.length, v1: [...new Set(plan.skipped.map((s) => t(s.reason)))].join(" · ") })}
              </small>
            )}
            <button type="button" className="small-btn" disabled={Boolean(progress)} onClick={() => { setSelected(new Set()); setPricing(false); }}>
              {t("Clear the selection")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
