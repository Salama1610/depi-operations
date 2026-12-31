"use client";

// Review mode of Portal gigs QC (31 December 2026, the private version): one
// gig in focus at a time, the students closest to graduation first, and the
// keyboard doing the work (A approve, R reject, S skip, J/K or the arrows to
// move, O open the proof, ? the keys). Every key has a button beside it, the
// buttons are big enough for a thumb, and no key fires while typing in a box.
//
// A decision is the same /api/portal-qc "decide" call, with the same fields,
// that the gig card's own buttons send (decideInput in
// lib/domain/portal-gig-review); every refusal of the server is shown as it
// comes. The proof is still opened before any decision, as the server asks.
// Undo puts the last gig decided here back to waiting, which is the server's
// own "reopen" (status Pending): the decision stays in the gig's history.
//
// Reject reasons are chips written into the existing comment in a fixed form
// ("[reason: Proof unclear] the reviewer's words") until the reasons have a
// column of their own.

import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Check, ChevronDown, ChevronUp, Circle, ExternalLink, Keyboard, RotateCcw, SkipForward, X } from "lucide-react";
import { toast } from "sonner";
import { useLocale, useT } from "@/lib/i18n/context";
import { QcThread } from "@/components/qc-thread";
import { ProofReplacedChip } from "./qc-reconcile";
import { coachStatusOf } from "@/lib/domain/portal-figures";
import {
  decideInput,
  encodeRejectComment,
  gigsToGraduate,
  nextAfter,
  rejectProblem,
  rejectReasons,
  reviewKeyAction,
  type ReviewAction,
  type Standing,
} from "@/lib/domain/portal-gig-review";
import { safeHref } from "@/lib/safe-href";
import { proofHref } from "@/lib/portal-proof-link";

type Row = Record<string, any>;

/** The keys, as the help lists them. */
const keyHelp: [string, string][] = [
  ["A", "Approve"],
  ["R", "Reject (then 1 to 5 for the reasons, Enter to send)"],
  ["S", "Skip for now"],
  ["J / ↓", "Next gig"],
  ["K / ↑", "Previous gig"],
  ["O", "Open the proof"],
  ["G", "Open the gig"],
  ["U", "Undo the last decision"],
  ["?", "Show or hide the keys"],
  ["Esc", "Close"],
];

export function PortalGigReview({
  queue,
  busy,
  send,
  standingOf,
}: {
  /** The gigs waiting for this person's verdict, in review order (lib/domain/portal-gig-review reviewQueue). */
  queue: Row[];
  busy: boolean;
  /** The page's own POST to /api/portal-qc; resolves to whether the server accepted it. */
  send: (values: Row) => Promise<boolean>;
  /** The student standing of a review row (lib/domain/portal-gig-review standingFor). */
  standingOf: (review: Row) => Standing;
}) {
  const t = useT();
  const tag = useLocale() === "ar" ? "ar-EG-u-nu-latn" : "en-GB";
  const ids = useMemo(() => queue.map((g) => String(g.portal_gig_id)), [queue]);
  // The gig in focus, and where it stood, so the one taking its place is shown once it leaves the queue.
  const [cur, setCur] = useState<{ id: string | null; at: number }>({ id: null, at: 0 });
  const [skipped, setSkipped] = useState<Set<string>>(() => new Set());
  const [opened, setOpened] = useState<Set<string>>(() => new Set());
  const [rejecting, setRejecting] = useState(false);
  const [reasons, setReasons] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [help, setHelp] = useState(false);
  const [history, setHistory] = useState<{ id: string; status: string; title: string }[]>([]);
  const [decided, setDecided] = useState(0);
  const proofLink = useRef<HTMLAnchorElement>(null);
  const firstChip = useRef<HTMLButtonElement>(null);

  // The gig in focus; once it leaves the queue (decided), the one now in its place.
  const found = cur.id ? ids.indexOf(cur.id) : -1;
  const pos = found >= 0 ? found : Math.min(cur.at, Math.max(0, ids.length - 1));
  const item: Row | null = queue[pos] || null;
  const id = item ? String(item.portal_gig_id) : null;
  // A new gig starts with no reasons picked.
  useEffect(() => {
    setRejecting(false);
    setReasons([]);
    setNote("");
  }, [id]);
  useEffect(() => {
    if (rejecting) firstChip.current?.focus();
  }, [rejecting]);

  const needsProof = Boolean(item?.proof_url) && !opened.has(String(id));
  const markOpened = (gig: string) => setOpened((s) => new Set(s).add(gig));
  const go = (next: string | null) => setCur({ id: next, at: next && ids.includes(next) ? ids.indexOf(next) : pos });
  const move = (step: number) => {
    if (!ids.length) return;
    go(ids[Math.max(0, Math.min(ids.length - 1, pos + step))]);
  };
  const proofFirst = () => {
    toast.error(t("Open the proof before you approve or reject the gig."));
    proofLink.current?.focus();
  };

  async function decide(status: "Approved" | "Rejected") {
    if (!item || !id || busy) return;
    if (needsProof) return proofFirst();
    let comment = "";
    if (status === "Rejected") {
      const problem = rejectProblem(reasons, note);
      if (problem) {
        toast.error(t(problem));
        return;
      }
      comment = encodeRejectComment(reasons, note);
    }
    const next = nextAfter(ids, id, skipped);
    if (await send(decideInput(id, status, comment, opened.has(id)))) {
      setHistory((h) => [...h, { id, status, title: String(item.title || "") }]);
      setDecided((n) => n + 1);
      go(next);
    }
  }

  async function undo() {
    const last = history[history.length - 1];
    if (!last) {
      toast.error(t("Nothing to undo yet."));
      return;
    }
    if (busy) return;
    // The server's reopen: the gig goes back to waiting, its decision stays in its history.
    if (await send(decideInput(last.id, "Pending", "", false))) {
      setHistory((h) => h.slice(0, -1));
      setDecided((n) => Math.max(0, n - 1));
      go(last.id);
    }
  }

  function act(a: ReviewAction) {
    switch (a.kind) {
      case "help":
        return setHelp((v) => !v);
      case "cancel":
        if (help) return setHelp(false);
        return setRejecting(false);
      case "approve":
        return void decide("Approved");
      case "reject":
        if (!item) return;
        if (needsProof) return proofFirst();
        return setRejecting(true);
      case "send":
        return void decide("Rejected");
      case "reason": {
        const r = rejectReasons[a.index];
        return setReasons((list) => (list.includes(r) ? list.filter((x) => x !== r) : [...list, r]));
      }
      case "skip": {
        if (!id) return;
        const later = new Set(skipped).add(id);
        setSkipped(later);
        return go(nextAfter(ids, id, later));
      }
      case "next":
        return move(1);
      case "prev":
        return move(-1);
      case "openProof":
        if (!item?.proof_url || !id) return;
        markOpened(id);
        window.open(proofHref(item.proof_url), "_blank", "noopener,noreferrer");
        return;
      case "openGig":
        if (item?.url) window.open(safeHref(item.url), "_blank", "noopener,noreferrer");
        return;
      case "undo":
        return void undo();
    }
  }

  // One listener for the page while review mode is open; it always runs the latest act().
  const latest = useRef(act);
  const rejectingNow = useRef(rejecting);
  useEffect(() => {
    latest.current = act;
    rejectingNow.current = rejecting;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const a = reviewKeyAction(
        { key: e.key, code: e.code, shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, target: e.target as HTMLElement },
        { rejecting: rejectingNow.current },
      );
      if (!a) return;
      e.preventDefault();
      latest.current(a);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const total = decided + ids.length;
  const standing = item ? standingOf(item) : undefined;
  const goalText = (() => {
    if (!item) return "";
    if (!standing) return t("No portal figures for this student yet");
    if (standing.graduated) return t("Graduated on the portal: this gig does not change that");
    const need = gigsToGraduate(standing);
    const approved = Number(standing.approved) || 0;
    if (need === 0) return t("{v0} gigs approved on the portal: already enough to graduate", { v0: approved });
    return need === 1
      ? t("{v0} of 3 gigs approved on the portal: one more and the student graduates", { v0: approved })
      : t("{v0} of 3 gigs approved on the portal", { v0: approved });
  })();

  // What the system can check for this gig, each with its state in words.
  type CheckRow = { key: string; state: "ok" | "todo" | "flag" | "info"; text: string };
  const checks: CheckRow[] = item
    ? [
        item.proof_url
          ? { key: "proof", state: needsProof ? "todo" : "ok", text: needsProof ? t("Proof not opened yet (needed before a decision)") : t("Proof opened") }
          : { key: "proof", state: "info", text: t("No proof link on this gig") },
        (item.same_proof || []).length
          ? { key: "same-proof", state: "flag", text: t("Same proof as gig {v0}", { v0: item.same_proof.join(", ") }) }
          : { key: "same-proof", state: "ok", text: t("No other gig uses this proof link") },
        !item.proof_checked
          ? { key: "picture", state: "info", text: t("Picture not compared with the others yet") }
          : (item.same_picture || []).length
            ? { key: "picture", state: "flag", text: t("Same picture as the proof of gig {v0}", { v0: item.same_picture.join(", ") }) }
            : { key: "picture", state: "ok", text: t("No other gig has this picture") },
        (item.same_link_day || []).length
          ? { key: "link-day", state: "flag", text: t("Same link entered the same day as gig {v0}", { v0: item.same_link_day.join(", ") }) }
          : { key: "link-day", state: "ok", text: t("Link not entered twice the same day") },
        Number(item.in_sheet)
          ? { key: "sheet", state: "ok", text: t("In the latest gigs sheet") }
          : { key: "sheet", state: "flag", text: t("No longer in the latest gigs sheet") },
        { key: "coach", state: "info", text: t("Coach on the portal: {v0}", { v0: coachStatusOf(item) ? t(coachStatusOf(item)) : t("Pending") }) },
      ]
    : [];
  const stateWord = { ok: t("Done"), todo: t("To do"), flag: t("Look"), info: t("Note") };
  const StateIcon = ({ s }: { s: CheckRow["state"] }) =>
    s === "ok" ? <Check size={14} aria-hidden="true" /> : s === "flag" ? <AlertTriangle size={14} aria-hidden="true" /> : <Circle size={14} aria-hidden="true" />;
  const preview = encodeRejectComment(reasons, note);

  return (
    <section className="panel pgr" aria-labelledby="pgr-title">
      <div className="pgr-top">
        <div className="pgr-count">
          <h3 id="pgr-title">
            {ids.length ? t("{v0} of {v1} waiting", { v0: pos + 1, v1: ids.length }) : t("Nothing waiting for your review.")}
          </h3>
          <div
            className="pgr-bar"
            role="progressbar"
            aria-label={t("Decided in this sitting")}
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={decided}
            aria-valuetext={t("{v0} of {v1} decided in this sitting", { v0: decided, v1: total })}
          >
            <span style={{ inlineSize: total ? `${(100 * decided) / total}%` : "0%" }} />
          </div>
          <small>{t("{v0} of {v1} decided in this sitting", { v0: decided, v1: total })}</small>
        </div>
        <div className="pgr-tools">
          <button type="button" className="small-btn" aria-expanded={help} onClick={() => setHelp((v) => !v)}>
            <Keyboard size={14} aria-hidden="true" /> {t("Keys")} <kbd>?</kbd>
          </button>
          <button type="button" className="small-btn" disabled={busy || !history.length} onClick={() => void undo()} title={t("Puts the last gig you decided here back to waiting for review")}>
            <RotateCcw size={14} aria-hidden="true" /> {t("Undo last")} <kbd>U</kbd>
          </button>
        </div>
      </div>

      {help && (
        <div className="pgr-help" role="note" aria-label={t("Keyboard keys")}>
          <dl>
            {keyHelp.map(([k, what]) => (
              <div key={k}>
                <dt><kbd>{k}</kbd></dt>
                <dd>{t(what)}</dd>
              </div>
            ))}
          </dl>
          <small>{t("The keys do nothing while you are typing in a box.")}</small>
        </div>
      )}

      {!item ? (
        <div className="pgr-empty">
          <Check size={28} aria-hidden="true" />
          <p>{decided ? t("Queue clear: {v0} decided in this sitting.", { v0: decided }) : t("Nothing waiting for your review.")}</p>
          <small>{t("New gigs arrive with the next gigs sheet upload.")}</small>
        </div>
      ) : (
        <>
          <div className="pgr-grid">
            <article className="pgr-item" aria-labelledby="pgr-gig-title">
              <div className="pgr-student">
                <strong>{item.student_name || item.portal_student_id}</strong>
                <small className="table-subline">
                  <bdi>{[item.group_id, item.track, item.provider].filter(Boolean).join(" · ") || t("Not linked")}</bdi>
                </small>
                <p className={"pgr-goal" + (standing && gigsToGraduate(standing) === 1 ? " is-close" : "")}>{goalText}</p>
              </div>
              <div className="pgr-gig">
                <h4 id="pgr-gig-title" className="wrap-text">{item.title || t("Untitled gig")}</h4>
                <small className="table-subline">
                  {[
                    item.category,
                    item.price != null ? "$" + Number(item.price).toLocaleString("en-US", { maximumFractionDigits: 2 }) : null,
                    item.created_on ? new Date(item.created_on).toLocaleDateString(tag) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </small>
                {skipped.has(String(id)) && <span className="cue is-info">{t("Skipped before")}</span>}
              </div>
              <div className="pgr-links">
                {item.proof_url && (
                  <a
                    ref={proofLink}
                    className={"small-btn pgr-big" + (needsProof ? " pqc-proof-due" : "")}
                    href={proofHref(item.proof_url)}
                    target="_blank"
                    rel="noreferrer"
                    onClick={() => markOpened(String(id))}
                    onAuxClick={() => markOpened(String(id))}
                  >
                    {needsProof ? <ExternalLink size={14} aria-hidden="true" /> : <Check size={14} aria-hidden="true" />}
                    {needsProof ? t("Open the proof") : t("Proof opened")} <kbd>O</kbd>
                  </a>
                )}
                {item.url && (
                  <a className="small-btn pgr-big" href={safeHref(item.url)} target="_blank" rel="noreferrer">
                    <ExternalLink size={14} aria-hidden="true" /> {t("Open the gig")} <kbd>G</kbd>
                  </a>
                )}
              </div>
              {item.portal_comment && <small className="wrap-text">{item.portal_comment}</small>}
              <ProofReplacedChip notes={item.notes} status={item.status} />
              <QcThread notes={item.notes} />
            </article>
            <aside className="pgr-checks" aria-labelledby="pgr-checks-title">
              <h4 id="pgr-checks-title">{t("Checks before you decide")}</h4>
              <ul>
                {checks.map((c) => (
                  <li key={c.key} className={"pgr-check is-" + c.state}>
                    <StateIcon s={c.state} />
                    <span className="pgr-check-word">{stateWord[c.state]}</span>
                    <span className="wrap-text">{c.text}</span>
                  </li>
                ))}
              </ul>
              <small>{t("These are the checks the system can make. Check the gig itself against the team's SOP.")}</small>
            </aside>
          </div>

          <div className="pgr-decide" role="region" aria-label={t("Decision")}>
            {rejecting ? (
              <div className="pgr-reject">
                <p className="pgr-reject-title">
                  <strong>{t("Why is it rejected?")}</strong> <small>{t("Pick one or more, then send. The coach reads them with your words. In the box, Ctrl+Enter sends.")}</small>
                </p>
                <div className="pgr-chips" role="group" aria-label={t("Reasons")}>
                  {rejectReasons.map((r, i) => (
                    <button
                      key={r}
                      ref={i === 0 ? firstChip : undefined}
                      type="button"
                      className="pgr-chip"
                      aria-pressed={reasons.includes(r)}
                      onClick={() => act({ kind: "reason", index: i })}
                    >
                      <kbd>{i + 1}</kbd> {reasons.includes(r) ? <Check size={14} aria-hidden="true" /> : null} {t(r)}
                    </button>
                  ))}
                </div>
                <label className="fr-note-label">
                  {t("Your words for the coach (needed for Other)")}
                  <textarea
                    rows={2}
                    maxLength={2000}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    // Inside the box Enter is a new line; Ctrl+Enter sends and Esc closes, as the hint says.
                    onKeyDown={(e) => {
                      if (e.key === "Escape") {
                        e.preventDefault();
                        setRejecting(false);
                      } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                        e.preventDefault();
                        act({ kind: "send" });
                      }
                    }}
                  />
                </label>
                {preview && (
                  <small className="pgr-preview">
                    {t("Saved in the comment as:")} <bdi dir="ltr">{preview}</bdi>
                  </small>
                )}
                <div className="pgr-actions">
                  <button type="button" className="small-btn pqc-reject pgr-big" disabled={busy} onClick={() => act({ kind: "send" })}>
                    <X size={16} aria-hidden="true" /> {t("Send the rejection")} <kbd>Enter</kbd>
                  </button>
                  <button type="button" className="small-btn pgr-big" disabled={busy} onClick={() => setRejecting(false)}>
                    {t("Cancel")} <kbd>Esc</kbd>
                  </button>
                </div>
              </div>
            ) : (
              <div className="pgr-actions">
                <button type="button" className="small-btn pqc-approve pgr-big" disabled={busy} aria-disabled={needsProof || undefined} onClick={() => act({ kind: "approve" })}>
                  <Check size={16} aria-hidden="true" /> {t("Approve")} <kbd>A</kbd>
                </button>
                <button type="button" className="small-btn pqc-reject pgr-big" disabled={busy} aria-disabled={needsProof || undefined} onClick={() => act({ kind: "reject" })}>
                  <X size={16} aria-hidden="true" /> {t("Reject")} <kbd>R</kbd>
                </button>
                <button type="button" className="small-btn pgr-big" disabled={busy} onClick={() => act({ kind: "skip" })}>
                  <SkipForward size={16} aria-hidden="true" /> {t("Skip")} <kbd>S</kbd>
                </button>
                <span className="pgr-move">
                  <button type="button" className="small-btn pgr-big" disabled={pos <= 0} onClick={() => move(-1)} aria-label={t("Previous gig")}>
                    <ChevronUp size={16} aria-hidden="true" /> <kbd>K</kbd>
                  </button>
                  <button type="button" className="small-btn pgr-big" disabled={pos >= ids.length - 1} onClick={() => move(1)} aria-label={t("Next gig")}>
                    <ChevronDown size={16} aria-hidden="true" /> <kbd>J</kbd>
                  </button>
                </span>
                {needsProof && <small className="pqc-proof-hint">{t("Open the proof first. Approve and Reject unlock once you have opened it.")}</small>}
              </div>
            )}
          </div>

          <details className="pgr-queue" open>
            <summary>{t("Queue, closest to graduation first ({v0})", { v0: ids.length })}</summary>
            <ol>
              {queue.map((g, i) => {
                const s = standingOf(g);
                const need = s ? gigsToGraduate(s) : null;
                return (
                  <li key={g.portal_gig_id}>
                    <button type="button" aria-current={i === pos ? "true" : undefined} onClick={() => go(String(g.portal_gig_id))}>
                      <span className="pgr-q-title wrap-text">{g.title || t("Untitled gig")}</span>
                      <small>
                        {g.student_name || g.portal_student_id}
                        {" · "}
                        {need === null ? t("no portal figures") : need === 0 ? t("already enough") : t("{v0} more to graduate", { v0: need })}
                        {skipped.has(String(g.portal_gig_id)) ? " · " + t("skipped") : ""}
                      </small>
                    </button>
                  </li>
                );
              })}
            </ol>
          </details>
        </>
      )}
    </section>
  );
}
