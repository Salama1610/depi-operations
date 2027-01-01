"use client";

// The staff evaluation at the end of the round (31 December 2026; see
// app/api/evaluation and lib/domain/evaluation). Everyone who was asked to rate
// someone finds those people here, with one 1 to 5 question set each and a
// comment under every rating. The Quality Lead and the administrators also get
// the control view: lists, progress, the numbers and bands, results and, for
// each person, what the raters wrote. Nobody reads their own result here.

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { Check, Download, Eye, Plus, RefreshCw, RotateCcw, Save, Send, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useLocale, useT } from "@/lib/i18n/context";
import { toWorkbook } from "@/lib/spreadsheet";
import { SearchableSelect } from "@/components/searchable-select";
import { checkAnswers, minExampleLength, questionsFor, ratingWords, relationLabel, type EvalClass, type Question } from "@/lib/domain/evaluation";

type Row = Record<string, any>;

// This branch has no shared loading and error view yet (the next version does), so the screen carries its own small one.
const failureText = (e: unknown): string =>
  e instanceof Error && !(e instanceof SyntaxError) && !(e instanceof TypeError) && e.message.trim()
    ? e.message
    : "The answer from the server did not arrive or could not be read. Check the connection and try again.";

function FollowupState({ kind, title, text, onRetry }: { kind: "loading" | "error"; title: string; text?: string; onRetry?: () => void }) {
  const t = useT();
  return (
    <div className="fr-panel" role={kind === "error" ? "alert" : "status"} aria-live={kind === "error" ? "assertive" : "polite"}>
      <strong>{title}</strong>
      {text ? <p className="footnote">{text}</p> : null}
      {onRetry ? (
        <button type="button" className="small-btn" onClick={onRetry}>
          <RefreshCw size={14} aria-hidden="true" /> {t("Try again")}
        </button>
      ) : null}
    </div>
  );
}
type Tab = "mine" | "results" | "progress" | "lists" | "numbers" | "settings" | "how";

const relations = ["manager", "worked_with", "team"] as const;
const classOrder = ["lead", "supervisor", "coordinator", "coach", "quality"];
const statusLabel: Record<string, string> = {
  complete: "Complete",
  partial: "Some numbers are missing",
  waiting: "Waiting for the manager's rating",
  needs_decision: "Needs a decision",
  excluded: "Left out",
};

async function call(body?: Row, query = "") {
  const res = await fetch("/api/evaluation" + query, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" });
  const v = await res.json().catch(() => null);
  if (!res.ok || !v || v.error) throw new Error(v?.error || "The evaluation could not be reached.");
  return v;
}

const Num = ({ children }: { children: React.ReactNode }) => <bdi dir="ltr" className="num">{children}</bdi>;

// Status words use the app's own coloured cue, as the attendance and problem-report screens do.
const cueOf: Record<string, string> = { complete: "is-ok", partial: "is-warn", waiting: "is-warn", needs_decision: "is-bad", excluded: "is-info" };
const kindLabel = (c: string) => (c === "lead" ? "Lead" : c === "supervisor" ? "Supervisor" : c === "coordinator" ? "Coordinator" : c === "coach" ? "Coach" : "Quality member");

// The same bar the dashboards use: the share on the left, the count on the right.
/** A moment in Cairo time, written the way the reader's language writes it. */
function useWhen() {
  const tag = useLocale() === "ar" ? "ar-EG-u-nu-latn" : "en-GB";
  return (iso: string) => new Date(iso).toLocaleString(tag, { timeZone: "Africa/Cairo", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
}

/** The evaluation opens by itself at a set time; the Quality Lead and the administrators can switch that off. */
function AutoStart({ starts, notReady, act, busy }: { starts: Row | null; notReady: boolean; act: (b: Row) => Promise<boolean>; busy: boolean }) {
  const t = useT();
  const when = useWhen();
  return (
    <section className="fr-panel ev-view">
      {starts ? (
        <>
          <p className="footnote">{t("It opens by itself on {v0} (Cairo time): the lists are built from the group assignments and every rater is told once.", { v0: when(starts.at) })}</p>
          <div className="ev-actions">
            <button type="button" className="small-btn" disabled={busy} onClick={() => { if (window.confirm(t("Switch the automatic start off? The evaluation then opens only when you open it."))) act({ action: "auto_start", on: false }); }}>
              {t("Switch the automatic start off")}
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="footnote">{t("The automatic start is off. The evaluation opens only when you open it.")}</p>
          <div className="ev-actions">
            <button type="button" className="small-btn" disabled={busy} onClick={() => act({ action: "auto_start", on: true })}>
              {t("Switch the automatic start on")}
            </button>
          </div>
        </>
      )}
      {notReady && <p className="footnote">{t("The evaluation's tables are not created yet, so it cannot start. An administrator must apply the database update first.")}</p>}
    </section>
  );
}

/** Every other page is hidden from everyone while the evaluation is open; the Quality Lead and the administrators can switch that. */
function FocusSwitch({ focus, act, busy }: { focus: Row | null; act: (b: Row) => Promise<boolean>; busy: boolean }) {
  const t = useT();
  if (!focus) return null;
  // The pages everyone sees depend on this, so the page is loaded again once it is saved.
  const go = async (on: boolean) => {
    if (await act({ action: "focus", on })) window.location.reload();
  };
  return (
    <section className="fr-panel ev-view">
      <p className="footnote">
        {focus.on
          ? t("While the evaluation is open, every other page is hidden from everyone and the server refuses every other request, so people can see only this one. Closing the evaluation, or showing the other pages again, brings them back.")
          : t("The other pages stay visible while the evaluation is open.")}
      </p>
      <div className="ev-actions">
        {focus.on ? (
          <button type="button" className="small-btn" disabled={busy} onClick={() => { if (window.confirm(t("Show the other pages to everyone again?"))) go(false); }}>
            {t("Show the other pages again")}
          </button>
        ) : (
          <button type="button" className="small-btn" disabled={busy} onClick={() => { if (window.confirm(t("Hide every other page from everyone while the evaluation is open?"))) go(true); }}>
            {t("Hide the other pages while the evaluation is open")}
          </button>
        )}
      </div>
    </section>
  );
}

function Bar({ done, total, text }: { done: number; total: number; text: string }) {
  const t = useT();
  const pct = total ? Math.round((100 * done) / total) : 0;
  return (
    <div className="fr-bar">
      <span className="fr-bar-label"><bdi dir="ltr">{pct}%</bdi></span>
      <span className="fr-bar-track" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-label={t("Evaluations sent")}>
        <span className="fr-bar-fill" style={{ width: pct + "%" }} />
      </span>
      <span className="fr-bar-value">{text}</span>
    </div>
  );
}

// ------------------------------------------------------------------ a rater's form

function RaterForm({ item, locked, onChanged, preview = false }: { item: Row; locked: boolean; onChanged: () => void; preview?: boolean }) {
  const t = useT();
  const questions: Question[] = item.questions;
  const [answers, setAnswers] = useState<Record<string, { rating: number | null; comment: string }>>(() =>
    Object.fromEntries(questions.map((q) => [q.key, { rating: item.answers[q.key]?.rating ?? null, comment: item.answers[q.key]?.comment ?? "" }])),
  );
  const [overall, setOverall] = useState<string>(item.overall_comment || "");
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const sent = Boolean(item.submitted_at);
  const readOnly = locked || sent;
  const problem = checkAnswers(questions, answers, true);
  const left = questions.filter((q) => answers[q.key].rating === null).length;
  // The brief's own headings: the six for everyone, then those of the kind of work, numbered within each.
  const groups = questions.reduce<{ group: string; items: Question[] }[]>((acc, q) => {
    const last = acc[acc.length - 1];
    if (last && last.group === q.group) last.items.push(q);
    else acc.push({ group: q.group, items: [q] });
    return acc;
  }, []);
  const needsExample = (q: Question) => (answers[q.key].rating ?? 5) <= 2 && answers[q.key].comment.trim().length < minExampleLength;

  async function send(action: "save" | "submit") {
    if (preview) return;
    if (action === "submit") {
      setTried(true);
      if (problem) return toast.error(t(problem));
      if (!window.confirm(t("Send this evaluation? You cannot change it afterwards."))) return;
    }
    setBusy(true);
    try {
      await call({ action, assignment_id: item.id, answers, overall_comment: overall });
      toast.success(t(action === "submit" ? "Evaluation sent." : "Draft saved."));
      onChanged();
    } catch (e) {
      toast.error(t(failureText(e)));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="qr-form ev-form">
      <p className="ev-intro">{t("Rate each question from 1 (poor) to 5 (excellent). A rating of 1 or 2 needs a comment that gives an example.")}</p>
      {groups.map(({ group, items }) => (
        <section key={group} className="ev-group" aria-label={t(groupLabel[group] ?? group)}>
          <h4 className="ev-group-title">
            {t(groupLabel[group] ?? group)}
            <small>{t("{v0} questions", { v0: items.length })}</small>
          </h4>
          {items.map((q, i) => {
            const a = answers[q.key];
            const bad = tried && (a.rating === null || needsExample(q));
            const titleId = `evq-${item.id}-${q.key}`;
            return (
              <div key={q.key} role="group" aria-labelledby={titleId} className={"fr-panel ev-q" + (bad ? " is-bad" : "")}>
                <div className="ev-q-title" id={titleId}>
                  <span className="ev-q-num" aria-hidden="true">{i + 1}</span>
                  <span className="ev-q-text">
                    {t(q.text)}
                    {preview && q.serviceOnly && <small className="cue is-info ev-q-tag">{t("Shown only to the supervisor of a service group")}</small>}
                  </span>
                </div>
                <div className="ev-scale" dir="ltr" role="radiogroup" aria-label={t(q.text)}>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      role="radio"
                      aria-checked={a.rating === n}
                      disabled={readOnly}
                      title={t(ratingWords[n])}
                      className={"ca-chip" + (a.rating === n ? " is-on" : "")}
                      onClick={() => setAnswers({ ...answers, [q.key]: { ...a, rating: n } })}
                    >
                      {n}
                    </button>
                  ))}
                  <small className="footnote ev-word">{a.rating ? t(ratingWords[a.rating]) : ""}</small>
                </div>
                <textarea
                  value={a.comment}
                  maxLength={1000}
                  rows={2}
                  disabled={readOnly}
                  placeholder={t((a.rating ?? 5) <= 2 ? "Comment with an example (needed for a 1 or 2)" : "Comment (optional)")}
                  aria-label={t("Comment")}
                  onChange={(e) => setAnswers({ ...answers, [q.key]: { ...a, comment: e.target.value } })}
                />
                {bad && <small className="ev-error" role="alert">{t(a.rating === null ? "Choose a rating." : "A rating of 1 or 2 needs a comment that gives an example.")}</small>}
              </div>
            );
          })}
        </section>
      ))}
      <label className="fr-panel ev-overall fr-note-label">
        {t("Anything to add about this person (optional)")}
        <textarea value={overall} maxLength={2000} rows={3} disabled={readOnly} onChange={(e) => setOverall(e.target.value)} />
      </label>
      {readOnly ? (
        <small className="footnote">{t(sent ? "Sent. If something must change, ask the Quality Lead to reopen it." : "This evaluation is closed.")}</small>
      ) : preview ? (
        <small className="footnote">{t("Preview: nothing here is saved or sent.")}</small>
      ) : (
        <div className="qr-actions ev-actions">
          {left > 0 && <small className="footnote">{t("{v0} questions left", { v0: left })}</small>}
          <button type="button" className="small-btn" disabled={busy} onClick={() => send("save")}>
            <Save size={14} /> {t("Save draft")}
          </button>
          <button type="button" className="primary small" disabled={busy} onClick={() => send("submit")}>
            <Send size={14} /> {t("Send evaluation")}
          </button>
        </div>
      )}
    </div>
  );
}

const groupLabel: Record<string, string> = { everyone: "Everyone", coach: "Coaches", coordinator: "Coordinators", supervisor: "Supervisors", quality: "Quality members", lead: "Leads" };
const previewKinds: [EvalClass, string][] = [["coach", "Coach"], ["coordinator", "Coordinator"], ["supervisor", "Supervisor"], ["quality", "Quality member"], ["lead", "Lead"]];

/**
 * The forms exactly as a rater gets them, for the people who run the evaluation to read before it opens. It is the same
 * form with nothing to save or send, and it needs no cycle, so it can be read at any time.
 */
export function QuestionPreview({ initial = "coach", service = false }: { initial?: EvalClass; service?: boolean }) {
  const t = useT();
  const [kind, setKind] = useState<EvalClass>(initial);
  const [withService, setWithService] = useState(service);
  const shown = useMemo(() => questionsFor(kind, { serviceSupervisor: kind === "coordinator" && withService }), [kind, withService]);
  return (
    <div className="ev-view">
      <section className="fr-panel">
        <header>
          <h3>{t("The questions, as each person sees them")}</h3>
        </header>
        <p className="footnote">{t("This is a preview of the forms raters will fill in. Pick the kind of person being rated. Nothing here is saved or sent.")}</p>
        <div className="chip-row ca-chips" role="group" aria-label={t("The questions, as each person sees them")}>
          {previewKinds.map(([k, label]) => (
            <button key={k} type="button" className={"ca-chip" + (kind === k ? " is-on" : "")} aria-pressed={kind === k} onClick={() => setKind(k)}>
              {t(label)}
            </button>
          ))}
        </div>
        {kind === "coordinator" && (
          <label className="ca-check">
            <input type="checkbox" checked={withService} onChange={(e) => setWithService(e.target.checked)} />
            {t("Show the services question (only the supervisor of a service group is asked it)")}
          </label>
        )}
        <small className="footnote">{t("{v0} questions", { v0: shown.length })}</small>
      </section>
      <RaterForm key={kind + String(withService)} item={{ id: "preview", questions: shown, answers: {}, overall_comment: "", submitted_at: null }} locked={false} onChanged={() => {}} preview />
    </div>
  );
}

function Mine({ cycle, mine, starts, reload }: { cycle: Row | null; mine: Row[]; starts: Row | null; reload: () => void }) {
  const t = useT();
  const when = useWhen();
  const [open, setOpen] = useState<string | null>(null);
  if (!cycle || cycle.status === "Draft") {
    return (
      <section className="panel">
        <p className="footnote">{starts ? t("The staff evaluation opens by itself on {v0} (Cairo time). You will get a notification when it does.", { v0: when(starts.at) }) : t("The evaluation has not opened yet. You will get a notification when it does.")}</p>
      </section>
    );
  }
  if (!mine.length) return <section className="panel"><p className="footnote">{t("You have no one to rate in this evaluation.")}</p></section>;
  const sent = mine.filter((m) => m.submitted_at).length;
  const closed = cycle.status === "Closed";
  return (
    <div className="ev-view">
      <section className="fr-panel">
        <header>
          <h3>{cycle.name}</h3>
          {closed && <span className="cue is-info">{t("Closed")}</span>}
          {cycle.audience === "admins" && <span className="cue is-warn">{t("Trial: administrators only")}</span>}
        </header>
        <Bar done={sent} total={mine.length} text={t("{v0} of {v1} sent", { v0: sent, v1: mine.length })} />
      </section>
      <div className="qr-list">
        {mine.map((m) => {
          const state = m.submitted_at ? "Sent" : Object.keys(m.answers).length ? "Draft saved" : "Not started";
          return (
            <article key={m.id} className={"fr-panel qr-item" + (m.submitted_at ? "" : " is-open")}>
              <header>
                <div>
                  <strong>{m.ratee_name}</strong>
                  <small className="table-subline">{t(m.class_label)} · {t(relationLabel[m.relation as keyof typeof relationLabel])}</small>
                </div>
                <div className="ev-card-actions">
                  <span className={"cue " + (m.submitted_at ? "is-ok" : state === "Draft saved" ? "is-info" : "is-warn")}>{t(state)}</span>
                  <button type="button" className={"small-btn" + (open === m.id || m.submitted_at ? "" : " step-primary")} aria-expanded={open === m.id} onClick={() => setOpen(open === m.id ? null : m.id)}>
                    {t(open === m.id ? "Hide the form" : m.submitted_at || closed ? "See your answers" : "Give your rating")}
                  </button>
                </div>
              </header>
              {open === m.id && <RaterForm key={m.id + (m.submitted_at || "")} item={m} locked={closed} onChanged={reload} />}
            </article>
          );
        })}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ the control view

const unitText = (v: number | null | undefined, unit: string, t: (s: string) => string) =>
  v === null || v === undefined ? "—" : unit === "percent" ? `${v}%` : unit === "days" ? `${v} ${t("days")}` : String(v);

function Answers({ person }: { person: string }) {
  const t = useT();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    call(undefined, "?person=" + encodeURIComponent(person))
      .then((v) => setRows(v.detail))
      .catch((e) => setError(failureText(e)));
  }, [person]);
  if (error) return <small className="ev-error" role="alert">{t(error)}</small>;
  if (!rows) return <small className="footnote">{t("Loading…")}</small>;
  if (!rows.length) return <small className="footnote">{t("Nobody has sent an evaluation of this person yet.")}</small>;
  return (
    <div className="ev-answers">
      {rows.map((r, i) => (
        <div key={i} className="ev-answer">
          <strong>{r.rater_name}</strong> <span className="cue is-info">{t(relationLabel[r.relation as keyof typeof relationLabel])}</span>
          <ul>
            {r.answers.map((a: Row) => (
              <li key={a.key}>
                <span>{t(a.text)}</span> <Num>{a.rating ?? "—"}</Num>
                {a.comment && <q className="ev-comment">{a.comment}</q>}
              </li>
            ))}
          </ul>
          {r.overall_comment && <p className="ev-comment">{r.overall_comment}</p>}
        </div>
      ))}
    </div>
  );
}

function PersonDetail({ p, c, act, busy }: { p: Row; c: Row; act: (b: Row) => Promise<boolean>; busy: boolean }) {
  const t = useT();
  const [reading, setReading] = useState(false);
  const [entry, setEntry] = useState<Record<string, string>>({});
  const s = p.score;
  const manual: Row[] = c.manual;
  const noNumbers = s.status === "needs_decision" || p.decision;
  return (
    <div className="ev-detail">
      <div className="table-wrap">
      <table className="portal-table">
        <thead>
          <tr>
            <th>{t("System number")}</th>
            <th className="num">{t("Value")}</th>
            <th className="num">{t("Target")}</th>
            <th className="num">{t("Score")}</th>
            <th>{t("Where it comes from")}</th>
          </tr>
        </thead>
        <tbody>
          {s.system.items.map((i: Row) => {
            const m = c.metrics.find((x: Row) => x.key === i.key);
            return (
              <tr key={i.key}>
                <td>{t(i.label)}</td>
                <td className="num"><Num>{unitText(i.value, i.unit, t)}</Num>{i.detail && <small className="footnote"> <bdi dir="ltr">{i.detail}</bdi></small>}</td>
                <td className="num"><Num>{unitText(i.target, i.unit, t)}</Num></td>
                <td className="num">{i.score ?? <small className="footnote">{t(i.missing === "bands" ? "Bands not set" : "No value yet")}</small>}</td>
                <td>
                  {i.source === "manual" ? t("Entered by hand") : i.source === "system" ? t("From the system") : m?.manual ? t("To be entered by hand") : "—"}
                  {m?.manual && !c.frozen && (
                    <span className="ev-inline">
                      <input
                        className="ev-input"
                        type="number"
                        min={0}
                        step="any"
                        aria-label={t(i.label)}
                        value={entry[i.key] ?? ""}
                        placeholder={t("Value")}
                        onChange={(e) => setEntry({ ...entry, [i.key]: e.target.value })}
                      />
                      <button type="button" className="small-btn" disabled={busy || entry[i.key] === undefined || entry[i.key] === ""} onClick={() => act({ action: "set_number", ratee_id: p.id, metric_key: i.key, value: Number(entry[i.key]) })}>
                        <Check size={14} /> {t("Save")}
                      </button>
                      {manual.some((x) => x.ratee_id === p.id && x.metric_key === i.key) && (
                        <button type="button" className="small-btn" disabled={busy} onClick={() => act({ action: "clear_number", ratee_id: p.id, metric_key: i.key })}>
                          <Trash2 size={14} /> {t("Remove")}
                        </button>
                      )}
                    </span>
                  )}
                </td>
              </tr>
            );
          })}
          {!s.system.items.length && (
            <tr><td colSpan={5}><small className="footnote">{t("This person has no system numbers.")}</small></td></tr>
          )}
        </tbody>
      </table>
      </div>
      <div className="table-wrap">
      <table className="portal-table">
        <thead>
          <tr>
            <th>{t("Who rated")}</th>
            <th className="num">{t("Sent")}</th>
            {c.reads && <th className="num">{t("Average")}</th>}
            <th className="num">{t("Weight")}</th>
          </tr>
        </thead>
        <tbody>
          {relations.map((r) => (
            <tr key={r}>
              <td>{t(relationLabel[r])}</td>
              <td className="num"><Num>{p.raters[r].sent} / {p.raters[r].assigned}</Num></td>
              {c.reads && <td className="num"><Num>{s.ratings[r].mean ?? "—"}</Num></td>}
              <td className="num"><Num>{s.ratings[r].weight}%</Num></td>
            </tr>
          ))}
          <tr>
            <td>{t("System numbers")}</td>
            <td className="num">—</td>
            {c.reads && <td className="num"><Num>{s.system.score ?? "—"}</Num></td>}
            <td className="num"><Num>{s.system.weight}%</Num></td>
          </tr>
        </tbody>
      </table>
      </div>
      {s.notes.map((n: string) => <p key={n} className="footnote">{t(n)}</p>)}
      {noNumbers && !c.frozen && (
        <div className="ev-actions">
          <span className="pick-label">{t("No system number: your decision")}</span>
          <button type="button" className={"small-btn" + (p.decision?.decision === "ratings_only" ? " step-primary" : "")} disabled={busy} onClick={() => act({ action: "decide", ratee_id: p.id, decision: "ratings_only" })}>
            {t("Score from the ratings alone")}
          </button>
          <button type="button" className={"small-btn" + (p.decision?.decision === "exclude" ? " step-primary" : "")} disabled={busy} onClick={() => act({ action: "decide", ratee_id: p.id, decision: "exclude" })}>
            {t("Leave out of this round")}
          </button>
          {p.decision && (
            <button type="button" className="small-btn" disabled={busy} onClick={() => act({ action: "decide", ratee_id: p.id, decision: "clear" })}>
              <RotateCcw size={14} /> {t("Undo")}
            </button>
          )}
        </div>
      )}
      {c.reads && (
        <button type="button" className="small-btn" onClick={() => setReading(!reading)}>
          <Eye size={14} /> {t(reading ? "Hide the answers" : "Read the answers")}
        </button>
      )}
      {c.reads && reading && <Answers person={p.id} />}
    </div>
  );
}

function Results({ c, act, busy }: { c: Row; act: (b: Row) => Promise<boolean>; busy: boolean }) {
  const t = useT();
  const [q, setQ] = useState("");
  const [cls, setCls] = useState("all");
  const [open, setOpen] = useState<string | null>(null);
  const rows = useMemo(
    () =>
      (c.people as Row[])
        .filter((p) => (cls === "all" || p.class === cls) && (!q.trim() || p.name.toLowerCase().includes(q.trim().toLowerCase())))
        .sort((a, b) => classOrder.indexOf(a.class) - classOrder.indexOf(b.class) || (b.score.score ?? -1) - (a.score.score ?? -1) || a.name.localeCompare(b.name)),
    [c.people, q, cls],
  );
  const count = (k: string) => (c.people as Row[]).filter((p) => p.score.status === k).length;
  const reads = Boolean(c.reads);
  const cols = reads ? 8 : 6;
  return (
    <div className="ev-view">
      {!reads && <p className="footnote">{t("The scores, averages, answers and comments are hidden from you. The people who can read them are named under Settings.")}</p>}
      <div className="fr-kpis">
        <div><span>{t("People")}</span><strong><Num>{c.people.length}</Num></strong></div>
        <div className="is-ok"><span>{t(statusLabel.complete)}</span><strong><Num>{count("complete")}</Num></strong></div>
        <div className="is-warn"><span>{t(statusLabel.waiting)}</span><strong><Num>{count("waiting")}</Num></strong></div>
        <div className="is-warn"><span>{t(statusLabel.partial)}</span><strong><Num>{count("partial")}</Num></strong></div>
        <div className="is-bad"><span>{t(statusLabel.needs_decision)}</span><strong><Num>{count("needs_decision")}</Num></strong></div>
      </div>
      <div className="fr-filters">
        <label className="fr-date fr-search-field">
          {t("Search")}
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Search by name")} />
        </label>
        <SearchableSelect
          label={t("Kind of work")}
          value={cls}
          onChange={(v) => setCls(v || "all")}
          options={["all", ...classOrder].map((k) => ({ value: k, label: t(k === "all" ? "Everyone" : k === "lead" ? "Leads" : k === "supervisor" ? "Supervisors" : k === "coordinator" ? "Coordinators" : k === "coach" ? "Coaches" : "Quality members") }))}
        />
      </div>
      <section className="panel">
      <div className="table-wrap">
        <table className="portal-table ev-table">
          <thead>
            <tr>
              <th>{t("Person")}</th>
              {reads && <th className="num">{t("Score")}</th>}
              {reads && <th>{t("Result")}</th>}
              <th>{t("Status")}</th>
              <th className="num ev-opt">{t("System")}</th>
              <th className="num ev-opt">{t("Manager")}</th>
              <th className="num ev-opt">{t("Worked with them")}</th>
              <th className="num ev-opt">{t("Team")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <Fragment key={p.id}>
                <tr className={open === p.id ? "is-open" : ""}>
                  <td>
                    <button type="button" className="text-link" aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? null : p.id)}>{p.name}</button>
                    <small className="footnote"> {t(kindLabel(p.class))}{p.kind ? ` · ${p.kind}` : ""}</small>
                  </td>
                  {/* Until the manager has rated, the only number is the system's own: it stays in the System column, not here as a score. */}
                  {reads && <td className="num"><strong><Num>{p.score.status === "waiting" ? "—" : p.score.score ?? "—"}</Num></strong></td>}
                  {reads && <td>{p.score.label && p.score.status !== "waiting" ? t(p.score.label) : "—"}</td>}
                  <td><span className={"cue " + cueOf[p.score.status]}>{t(statusLabel[p.score.status])}</span></td>
                  <td className="num ev-opt"><Num>{p.score.system.score ?? "—"}</Num></td>
                  {relations.map((r) => (
                    <td key={r} className="num ev-opt">{reads && <Num>{p.score.ratings[r].mean ?? "—"}</Num>}<small className="footnote"> <bdi dir="ltr">{p.raters[r].sent}/{p.raters[r].assigned}</bdi></small></td>
                  ))}
                </tr>
                {open === p.id && (
                  <tr className="ev-detail-row">
                    <td colSpan={cols}><PersonDetail p={p} c={c} act={act} busy={busy} /></td>
                  </tr>
                )}
              </Fragment>
            ))}
            {!rows.length && <tr><td colSpan={cols}><small className="footnote">{t("No one matches.")}</small></td></tr>}
          </tbody>
        </table>
      </div>
      </section>
    </div>
  );
}

function Progress({ c }: { c: Row }) {
  const t = useT();
  const total = c.assignments.length;
  const sent = c.assignments.filter((a: Row) => a.sent).length;
  return (
    <div className="ev-view">
      <section className="fr-panel">
        <Bar done={sent} total={total} text={t("{v0} of {v1} evaluations sent", { v0: sent, v1: total })} />
      </section>
      <section className="panel">
      <div className="table-wrap">
        <table className="portal-table">
          <thead>
            <tr><th>{t("Rater")}</th><th className="num">{t("To rate")}</th><th className="num">{t("Sent")}</th><th className="num">{t("Left")}</th></tr>
          </thead>
          <tbody>
            {c.raters.map((r: Row) => (
              <tr key={r.id}>
                <td>{r.name}</td>
                <td className="num"><Num>{r.assigned}</Num></td>
                <td className="num"><Num>{r.sent}</Num></td>
                <td className="num"><strong><Num>{r.assigned - r.sent}</Num></strong></td>
              </tr>
            ))}
            {!c.raters.length && <tr><td colSpan={4}><small className="footnote">{t("The lists have not been built yet.")}</small></td></tr>}
          </tbody>
        </table>
      </div>
      </section>
    </div>
  );
}

/** Forms nobody has started that the rules no longer make: shown first, removed only when the manager says so. */
function Tidy({ act, busy }: { act: (b: Row) => Promise<boolean>; busy: boolean }) {
  const t = useT();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  async function check() {
    setChecking(true);
    setError("");
    try {
      setRows((await call(undefined, "?view=tidy")).tidy);
    } catch (e) {
      setError(failureText(e));
    } finally {
      setChecking(false);
    }
  }
  return (
    <div className="ev-tidy">
      <div className="ev-actions">
        <button type="button" className="small-btn" disabled={busy || checking} onClick={check}>
          <RefreshCw size={14} /> {t("Check for forms the rules no longer make")}
        </button>
        <small className="footnote">{t("Forms nobody has started that the rules no longer make. Forms added by hand, started or sent stay.")}</small>
      </div>
      {error && <small className="ev-error" role="alert">{t(error)}</small>}
      {rows && !rows.length && <small className="footnote">{t("Nothing to remove: every form nobody has started is one the rules make.")}</small>}
      {rows && rows.length > 0 && (
        <>
          <ul className="ev-plain">
            {rows.map((r) => (
              <li key={r.id}>
                <strong>{r.rater_name}</strong> → {r.ratee_name} <small className="footnote">{t(relationLabel[r.relation as keyof typeof relationLabel])}</small>
              </li>
            ))}
          </ul>
          <button
            type="button"
            className="small-btn step-primary"
            disabled={busy}
            onClick={async () => {
              if (window.confirm(t("Remove these {v0} forms? Nobody has started them.", { v0: rows.length })) && (await act({ action: "tidy_lists", ids: rows.map((r) => r.id) }))) setRows(null);
            }}
          >
            <Trash2 size={14} /> {t("Remove these {v0} forms", { v0: rows.length })}
          </button>
        </>
      )}
    </div>
  );
}

function Lists({ c, cycle, act, busy }: { c: Row; cycle: Row; act: (b: Row) => Promise<boolean>; busy: boolean }) {
  const t = useT();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [rater, setRater] = useState("");
  const [relation, setRelation] = useState<string>("team");
  const editable = cycle.status !== "Closed";
  const people = (c.people as Row[]).filter((p) => !q.trim() || p.name.toLowerCase().includes(q.trim().toLowerCase())).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <div className="ev-view">
      <section className="fr-panel">
        {editable && (
          <div className="ev-actions">
            <button type="button" className="small-btn step-primary" disabled={busy} onClick={() => act({ action: "build_lists" })}>
              <Plus size={14} /> {t(cycle.status === "Draft" ? "Build the lists from the groups" : "Add anyone the lists missed")}
            </button>
            <small className="footnote">{t(cycle.status === "Draft" ? "This starts the lists again from the group assignments." : "Nobody who is already in the lists is changed.")}</small>
          </div>
        )}
        {editable && cycle.status === "Open" && <Tidy act={act} busy={busy} />}
        {c.notes.map((n: string) => <p key={n} className="footnote" role="alert">{t(n)}</p>)}
        {c.skipped.length > 0 && (
          <details>
            <summary>{t("Left out of the evaluation: {v0}", { v0: c.skipped.length })}</summary>
            <ul className="ev-plain">{c.skipped.map((s: Row) => <li key={s.id}><strong>{s.name}</strong> <small className="footnote">{t(s.why)}</small></li>)}</ul>
          </details>
        )}
      </section>
      <div className="fr-filters">
        <label className="fr-date fr-search-field">
          {t("Search")}
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Search by name")} />
        </label>
      </div>
      <section className="panel">
        <div className="table-wrap">
          <table className="portal-table">
            <thead>
              <tr>
                <th>{t("Person")}</th>
                <th>{t("Kind of work")}</th>
                <th className="num">{t("Sent")}</th>
              </tr>
            </thead>
            <tbody>
              {people.map((p) => {
                const mine = (c.assignments as Row[]).filter((a) => a.ratee_id === p.id);
                return (
                  <Fragment key={p.id}>
                    <tr className={open === p.id ? "is-open" : ""}>
                      <td><button type="button" className="text-link" aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? null : p.id)}><strong>{p.name}</strong></button></td>
                      <td>{t(kindLabel(p.class))}</td>
                      <td className="num"><bdi dir="ltr">{mine.filter((a) => a.sent).length}/{mine.length}</bdi></td>
                    </tr>
                    {open === p.id && (
                      <tr className="ev-detail-row">
                        <td colSpan={3}>
                          <div className="ev-detail">
                            {relations.map((r) => (
                              <div key={r}>
                                <span className="pick-label">{t(relationLabel[r])}</span>
                                <ul className="ev-raters">
                                  {mine.filter((a) => a.relation === r).map((a) => (
                                    <li key={a.id}>
                                      <span>{a.rater_name}</span>
                                      <span className={"cue " + (a.sent ? "is-ok" : a.answered ? "is-info" : "is-warn")}>{t(a.sent ? "Sent" : a.answered ? "Draft saved" : "Not started")}</span>
                                      {editable && a.sent && cycle.status === "Open" && (
                                        <button type="button" className="small-btn" disabled={busy} onClick={() => act({ action: "reopen", assignment_id: a.id })}><RotateCcw size={14} /> {t("Reopen")}</button>
                                      )}
                                      {editable && !a.sent && (
                                        <button type="button" className="small-btn" disabled={busy} onClick={() => act({ action: "remove_rater", assignment_id: a.id })}><Trash2 size={14} /> {t("Remove")}</button>
                                      )}
                                    </li>
                                  ))}
                                  {!mine.some((a) => a.relation === r) && <li><small className="footnote">{t("No one")}</small></li>}
                                </ul>
                              </div>
                            ))}
                            {editable && (
                              <div className="qr-form-row ev-add">
                                <SearchableSelect label={t("Add a rater")} value={rater} onChange={setRater} placeholder={t("Choose a person")} options={c.users.map((u: Row) => ({ value: u.id, label: u.name }))} />
                                <SearchableSelect label={t("How they know them")} value={relation} onChange={(v) => setRelation(v || "team")} options={relations.map((r) => ({ value: r, label: t(relationLabel[r]) }))} />
                                <button type="button" className="small-btn" disabled={busy || !rater} onClick={async () => { if (await act({ action: "add_rater", ratee_id: p.id, rater_id: rater, relation })) setRater(""); }}>
                                  <Plus size={14} /> {t("Add")}
                                </button>
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
              {!people.length && <tr><td colSpan={3}><small className="footnote">{t("No one matches.")}</small></td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function Numbers({ c, cycle, act, busy }: { c: Row; cycle: Row; act: (b: Row) => Promise<boolean>; busy: boolean }) {
  const t = useT();
  const [draft, setDraft] = useState<Record<string, string[]>>({});
  const editable = cycle.status !== "Closed";
  return (
    <div className="ev-view">
      <section className="fr-panel">
      <p className="footnote">{t("A number's score comes from how far it is from its target: 10 points or more above is a 5, at the target up to 10 above is a 4, up to 10 below is a 3, 10 to 20 below is a 2, more than 20 below is a 1. Session ratings, days and numbers where lower is better are scored on bands the manager sets here first.")}</p>
      </section>
      <section className="panel">
      <div className="table-wrap">
        <table className="portal-table">
          <thead>
            <tr>
              <th>{t("Number")}</th>
              <th>{t("For")}</th>
              <th className="num">{t("Target")}</th>
              <th>{t("Scores 5, 4, 3, 2 from")}</th>
              <th>{t("Who decides")}</th>
            </tr>
          </thead>
          <tbody>
            {(c.metrics as Row[]).map((m) => {
              const cut: string[] = draft[m.key] ?? (m.bands ?? { cutoffs: m.suggested ?? ["", "", "", ""] }).cutoffs.map(String);
              return (
                <tr key={m.key}>
                  <td>{t(m.label)}{m.manual && <small className="footnote"> {t("Entered by hand")}</small>}</td>
                  <td>{t(m.class === "coach" ? "Coaches" : m.class === "coordinator" ? "Coordinators" : m.class === "supervisor" ? "Supervisors" : "Quality members")}{m.kinds ? <small className="footnote"> {m.kinds.join(", ")}</small> : null}</td>
                  <td className="num">
                    {editable && !m.needs_bands && m.direction === "higher" ? (
                      <input className="ev-input" type="number" min={0} max={100} value={String(draft[m.key + ":t"]?.[0] ?? m.target)} aria-label={t("Target")} onChange={(e) => setDraft({ ...draft, [m.key + ":t"]: [e.target.value] })} onBlur={() => { const v = draft[m.key + ":t"]?.[0]; if (v !== undefined && Number(v) !== m.target) act({ action: "set_target", metric_key: m.key, target: Number(v) }); }} />
                    ) : (
                      <Num>{unitText(m.target, m.unit, t)}</Num>
                    )}
                  </td>
                  <td>
                    {m.needs_bands ? (
                      <span className="ev-inline" dir="ltr">
                        {cut.map((v, i) => (
                          <input key={i} className="ev-input" type="number" step="any" disabled={!editable} aria-label={`${t("Band")} ${5 - i}`} value={v} onChange={(e) => setDraft({ ...draft, [m.key]: cut.map((x, j) => (j === i ? e.target.value : x)) })} />
                        ))}
                        {editable && (
                          <button type="button" className="small-btn" disabled={busy || cut.some((v) => v === "")} onClick={() => act({ action: "set_bands", metric_key: m.key, cutoffs: cut.map(Number) })}>
                            <Save size={14} /> {t("Save")}
                          </button>
                        )}
                        <small className="footnote">{t(m.direction === "lower" ? "lower is better" : "higher is better")}</small>
                        {!m.bands && <small className="ev-error">{t("Not set: nobody is scored on it yet. What is shown is a suggestion until you save.")}</small>}
                      </span>
                    ) : (
                      <>
                        <bdi dir="ltr">{m.bands ? m.bands.cutoffs.join(" / ") : "—"}</bdi>
                        {m.ceiling && !c.config.ceilingTop && <small className="footnote"> {t("A 5 cannot be reached at a 100% target (see Settings).")}</small>}
                      </>
                    )}
                  </td>
                  <td>{t(m.set_by)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      </section>
    </div>
  );
}

function Settings({ c, cycle, act, busy }: { c: Row; cycle: Row; act: (b: Row) => Promise<boolean>; busy: boolean }) {
  const t = useT();
  const [pm, setPm] = useState("");
  const [sm, setSm] = useState("");
  const editable = cycle.status !== "Closed";
  const managers: string[] = c.config.projectManagers ?? [];
  const supervisorManagers: string[] = c.config.supervisorManagers ?? [];
  const name = (id: string) => c.users.find((u: Row) => u.id === id)?.name ?? id;
  return (
    <section className="fr-panel ev-view">
      <h3>{t("Project Manager")}</h3>
      <p className="footnote">{t("The Project Manager is not a role in the system, so name them here. They rate the leads: Project Operations, Coach Operations, the Quality Lead and Operations Systems.")}</p>
      <div className="chip-row">
        {managers.map((id) => (
          <span key={id} className="cue is-info ev-person">
            {name(id)}
            {editable && <button type="button" className="chip-x" aria-label={t("Remove")} onClick={() => act({ action: "settings", project_managers: managers.filter((m) => m !== id) })}>×</button>}
          </span>
        ))}
        {!managers.length && <small className="footnote">{t("No one named yet.")}</small>}
      </div>
      {editable && (
        <div className="qr-form-row ev-add">
          <SearchableSelect value={pm} onChange={setPm} options={c.users.map((u: Row) => ({ value: u.id, label: u.name }))} placeholder={t("Choose a person")} label={t("Choose a person")} />
          <button type="button" className="small-btn" disabled={busy || !pm || managers.includes(pm)} onClick={async () => { if (await act({ action: "settings", project_managers: [...managers, pm] })) setPm(""); }}>
            <Plus size={14} /> {t("Add")}
          </button>
        </div>
      )}
      <h3>{t("Who manages the supervisors")}</h3>
      <p className="footnote">{t("Name the person who manages the supervisors: they rate the supervisors, and the supervisors rate them. Nobody else counts, whatever role they hold. In a running evaluation, then use Add anyone the lists missed and Check for forms the rules no longer make under Who rates whom.")}</p>
      <div className="chip-row">
        {supervisorManagers.map((id) => (
          <span key={id} className="cue is-info ev-person">
            {name(id)}
            {editable && <button type="button" className="chip-x" aria-label={t("Remove")} onClick={() => act({ action: "settings", supervisor_managers: supervisorManagers.filter((m) => m !== id) })}>×</button>}
          </span>
        ))}
        {!supervisorManagers.length && <small className="footnote">{t("Not named: the Project Operations accounts that are not administrators manage them.")}</small>}
      </div>
      {editable && (
        <div className="qr-form-row ev-add">
          <SearchableSelect value={sm} onChange={setSm} options={c.users.map((u: Row) => ({ value: u.id, label: u.name }))} placeholder={t("Choose a person")} label={t("Choose a person")} />
          <button type="button" className="small-btn" disabled={busy || !sm || supervisorManagers.includes(sm)} onClick={async () => { if (await act({ action: "settings", supervisor_managers: [...supervisorManagers, sm] })) setSm(""); }}>
            <Plus size={14} /> {t("Add")}
          </button>
        </div>
      )}
      <h3>{t("Coaches in the same track")}</h3>
      <div className="chip-row ca-chips" role="group" aria-label={t("Coaches in the same track")}>
        {(["track", "kind"] as const).map((k) => (
          <button key={k} type="button" className={"ca-chip" + ((c.config.coachTeam ?? "track") === k ? " is-on" : "")} aria-pressed={(c.config.coachTeam ?? "track") === k} disabled={!editable || busy} onClick={() => act({ action: "settings", coach_team: k })}>
            {t(k === "track" ? "The groups' programme track" : "The kind of coaching (Outcome, Support, Management & ERP)")}
          </button>
        ))}
      </div>
      <small className="footnote">{t("Applies the next time the lists are built.")}</small>
      <h3>{t("Numbers with a target of 100%")}</h3>
      <p className="footnote">{t("Sessions held, attendance logged the same day and coordinators at 75% or more can never be 10 points above a 100% target, so as the brief is written their best score is 4. Switch this on to give the target itself a 5 and move the scale up one step.")}</p>
      <label className="ca-check">
        <input type="checkbox" checked={Boolean(c.config.ceilingTop)} disabled={!editable || busy} onChange={(e) => act({ action: "settings", ceiling_top: e.target.checked })} />
        {t("Reaching a 100% target scores 5")}
      </label>
    </section>
  );
}

/** Who may read the ratings. Everyone else who runs the evaluation sees only how far it has got. */
function Readers({ readers, act, busy }: { readers: Row | null; act: (b: Row) => Promise<boolean>; busy: boolean }) {
  const t = useT();
  const [pick, setPick] = useState("");
  if (!readers) return null;
  const chosen: Row[] = readers.people;
  const ids: string[] = chosen.map((p) => p.id);
  return (
    <section className="fr-panel ev-view">
      <h3>{t("Who can read the ratings")}</h3>
      <p className="footnote">{t("Only the people named here can read the scores, the averages, each person's answers and comments, and download the responses. Everyone else who runs the evaluation sees only who has answered. The person rated never sees who rated them.")}</p>
      <div className="chip-row">
        {chosen.map((p) => (
          <span key={p.id} className="cue is-info ev-person">
            {p.name}
            {readers.can_choose && ids.length > 1 && (
              <button
                type="button"
                className="chip-x"
                aria-label={t("Remove")}
                disabled={busy}
                onClick={() => {
                  if (window.confirm(t("Remove {v0} from the people who can read the ratings?", { v0: p.name }))) act({ action: "readers_set", ids: ids.filter((i) => i !== p.id) });
                }}
              >
                ×
              </button>
            )}
          </span>
        ))}
        {!chosen.length && <small className="footnote">{t("Nobody can read the ratings yet. An administrator chooses who.")}</small>}
      </div>
      {readers.can_choose ? (
        <div className="qr-form-row ev-add">
          <SearchableSelect
            value={pick}
            onChange={setPick}
            options={(readers.choices as Row[]).filter((p) => !ids.includes(p.id)).map((p) => ({ value: p.id, label: p.name }))}
            placeholder={t("Choose a person")}
            label={t("Choose a person")}
          />
          <button type="button" className="small-btn" disabled={busy || !pick} onClick={async () => { if (await act({ action: "readers_set", ids: [...ids, pick] })) setPick(""); }}>
            <Plus size={14} /> {t("Add")}
          </button>
        </div>
      ) : chosen.length ? (
        <small className="footnote">{t("Only the people named here can change this list.")}</small>
      ) : null}
    </section>
  );
}

function How() {
  const t = useT();
  return (
    <section className="fr-panel ev-view">
      <h3>{t("How one score out of 5 is worked out")}</h3>
      <ul className="ev-how">
        <li>{t("System numbers 50%, the manager 25%, the people who worked with them 15%, the team 10%.")}</li>
        <li>{t("Quality members: system numbers 50%, the Quality Lead 40%, the team 10%.")}</li>
        <li>{t("If a group of raters gives fewer than 3 answers, its weight moves to the manager.")}</li>
        <li>{t("A person with no system numbers is not counted as zero: the Quality Lead decides whether to score them from the ratings alone or leave them out.")}</li>
        <li>{t("4.5 to 5 Excellent; 3.5 to 4.4 Good; 2.5 to 3.4 Needs improvement; under 2.5 Below standard.")}</li>
        <li>{t("Backup coaches are not evaluated. Coaches who were replaced during the round are.")}</li>
        <li>{t("Nobody rates themselves, and nobody sees their own result here.")}</li>
        <li>{t("Only the people the administrators name can read the ratings and who gave them. The person rated never sees who rated them.")}</li>
      </ul>
    </section>
  );
}

function Control({ cycle, starts, notReady, focus, readers, reload }: { cycle: Row | null; starts: Row | null; notReady: boolean; focus: Row | null; readers: Row | null; reload: () => void }) {
  const t = useT();
  const when = useWhen();
  const [c, setC] = useState<Row | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<Tab>("results");
  const [name, setName] = useState("Staff evaluation, Round 5");

  const load = useCallback(() => {
    if (!cycle) return;
    setError("");
    call(undefined, "?view=control")
      .then((v) => setC(v.control))
      .catch((e) => setError(failureText(e)));
  }, [cycle]);
  useEffect(load, [load, cycle?.status]);

  async function act(body: Row) {
    setBusy(true);
    try {
      const v = await call(body);
      if (body.action === "build_lists") toast.success(t("Lists built: {v0} people, {v1} raters added.", { v0: v.people, v1: v.added }));
      else toast.success(t("Done."));
      load();
      if (["cycle_create", "cycle_open", "cycle_widen", "cycle_close", "auto_start", "readers_set"].includes(body.action)) reload();
      return true;
    } catch (e) {
      toast.error(t(failureText(e)));
      return false;
    } finally {
      setBusy(false);
    }
  }

  // The responses of every sent evaluation, in the columns of the Google Sheet the Quality Lead keeps them in.
  async function downloadResponses() {
    setBusy(true);
    try {
      const v = await call(undefined, "?view=responses");
      const file = toWorkbook([
        {
          name: "Responses",
          rows: (v.responses as Row[]).map((r) => ({
            Cycle: r.cycle,
            "Sent at": r.sent_at,
            Rater: r.rater,
            Person: r.ratee,
            "Kind of work": r.kind_of_work,
            "How they know them": r.relation,
            Question: r.question,
            Rating: r.rating ?? "",
            Comment: r.comment,
          })),
        },
      ]);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([file as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      a.download = `staff-evaluation-responses-${new Date().toISOString().slice(0, 10)}.xlsx`;
      a.click();
    } catch (e) {
      toast.error(t(failureText(e)));
    } finally {
      setBusy(false);
    }
  }

  function download() {
    if (!c) return;
    const file = toWorkbook([
      {
        name: "Results",
        rows: (c.people as Row[]).map((p) => ({
          Person: p.name,
          "Kind of work": p.class,
          ...(c.reads ? { Score: p.score.status === "waiting" ? null : p.score.score, Result: p.score.label } : {}),
          Status: statusLabel[p.score.status],
          "System score": p.score.system.score,
          ...(c.reads ? { "Manager average": p.score.ratings.manager.mean, "Worked with them average": p.score.ratings.worked_with.mean, "Team average": p.score.ratings.team.mean } : {}),
          "Manager sent": `${p.raters.manager.sent}/${p.raters.manager.assigned}`,
          "Worked with them sent": `${p.raters.worked_with.sent}/${p.raters.worked_with.assigned}`,
          "Team sent": `${p.raters.team.sent}/${p.raters.team.assigned}`,
        })),
      },
      {
        name: "System numbers",
        rows: (c.people as Row[]).flatMap((p) =>
          p.score.system.items.map((i: Row) => ({ Person: p.name, Number: i.label, Value: i.value, Target: i.target, Score: i.score, Source: i.source, Detail: i.detail ?? "" })),
        ),
      },
    ]);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([file as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    a.download = `staff-evaluation-${new Date().toISOString().slice(0, 10)}.xlsx`;
    a.click();
  }

  if (!cycle) {
    return (
      <div className="ev-control">
      <AutoStart starts={starts} notReady={notReady} act={act} busy={busy} />
      <FocusSwitch focus={focus} act={act} busy={busy} />
      <Readers readers={readers} act={act} busy={busy} />
      <section className="fr-panel ev-view">
        <h3>{t("Start the staff evaluation")}</h3>
        <p className="footnote">{t("You run the evaluation: build the lists, open it for the raters, follow who has answered, and close it to freeze the results.")}</p>
        <div className="ev-actions">
          <label className="fr-date ev-name">
            {t("Name")}
            <input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
          </label>
          <button type="button" className="primary small" disabled={busy || name.trim().length < 3} onClick={() => act({ action: "cycle_create", name })}>{t("Create")}</button>
        </div>
      </section>
      </div>
    );
  }
  if (error) return <div className="panel"><FollowupState kind="error" title={t("The evaluation could not be loaded.")} text={t(error)} onRetry={load} /></div>;
  if (!c) return <div className="panel"><FollowupState kind="loading" title={t("Loading the evaluation…")} /></div>;

  const chip = (k: Tab, label: string) => (
    <button key={k} type="button" className={"ca-chip" + (tab === k ? " is-on" : "")} aria-pressed={tab === k} onClick={() => setTab(k)}>{t(label)}</button>
  );
  return (
    <div className="ev-control">
      {cycle.status === "Draft" && <AutoStart starts={starts} notReady={notReady} act={act} busy={busy} />}
      {cycle.status !== "Closed" && <FocusSwitch focus={focus} act={act} busy={busy} />}
      {readers && !readers.people.length && tab !== "settings" && <Readers readers={readers} act={act} busy={busy} />}
      <section className="fr-panel">
        <header>
          <h3>{cycle.name}</h3>
          <span className={"cue " + (cycle.status === "Open" ? "is-ok" : cycle.status === "Draft" ? "is-warn" : "is-info")}>{t(cycle.status)}</span>
        </header>
        <div className="ev-actions">
          {cycle.status === "Draft" && (
            <button type="button" className="primary small" disabled={busy || !c.assignments.length} onClick={() => { if (window.confirm(t("Open the evaluation? Every rater is notified."))) act({ action: "cycle_open" }); }}>
              <Send size={14} /> {t("Open for the raters")}
            </button>
          )}
          {cycle.status === "Draft" && (
            <button
              type="button"
              className="small-btn"
              disabled={busy || !c.assignments.length}
              onClick={() => {
                const text = starts
                  ? t("Open the evaluation for the administrators only? Nobody else is told or sees it, and no page is hidden. It opens to all staff by itself on {v0} (Cairo time).", { v0: when(starts.at) })
                  : t("Open the evaluation for the administrators only? Nobody else is told or sees it, and no page is hidden. It opens to all staff only when you press the button.");
                if (window.confirm(text)) act({ action: "cycle_open", audience: "admins" });
              }}
            >
              <Send size={14} /> {t("Open for the administrators only")}
            </button>
          )}
          {cycle.status === "Open" && cycle.audience === "admins" && (
            <button type="button" className="primary small" disabled={busy} onClick={() => { if (window.confirm(t("Open the evaluation to all staff now? Every other rater is told, and the other pages are hidden unless you switched that off."))) act({ action: "cycle_widen" }); }}>
              <Send size={14} /> {t("Open to all staff now")}
            </button>
          )}
          {cycle.status === "Open" && (
            <button type="button" className="small-btn" disabled={busy} onClick={() => { if (window.confirm(t("Close the evaluation? The results are frozen and nobody can answer any more."))) act({ action: "cycle_close" }); }}>
              <Check size={14} /> {t("Close and freeze the results")}
            </button>
          )}
          <button type="button" className="small-btn" onClick={download}>
            <Download size={14} /> {t("Download the results")}
          </button>
          {c.reads && (
            <button type="button" className="small-btn" disabled={busy} onClick={downloadResponses}>
              <Download size={14} /> {t("Download the responses")}
            </button>
          )}
        </div>
        {cycle.status === "Open" && cycle.audience === "admins" && (
          <small className="footnote">
            {starts
              ? t("Open to the administrators only: nobody else is told or sees it, and no page is hidden. It opens to all staff by itself on {v0} (Cairo time).", { v0: when(starts.at) })
              : t("Open to the administrators only: nobody else is told or sees it, and no page is hidden. It opens to all staff only when you press the button.")}
          </small>
        )}
        {cycle.status === "Draft" && <small className="footnote">{t("Draft: raters see nothing until you open it. Name the Project Manager, set the bands and build the lists first.")}</small>}
        {c.frozen && <small className="footnote">{t("These results were frozen when the evaluation closed.")}</small>}
        <div className="chip-row ca-chips" role="group" aria-label={t("Evaluation views")}>
          {chip("results", "Results")}
          {chip("progress", "Progress")}
          {chip("lists", "Who rates whom")}
          {chip("numbers", "Numbers and bands")}
          {chip("settings", "Settings")}
          {chip("how", "How scores work")}
        </div>
      </section>
      {tab === "results" && <Results c={c} act={act} busy={busy} />}
      {tab === "progress" && <Progress c={c} />}
      {tab === "lists" && <Lists c={c} cycle={cycle} act={act} busy={busy} />}
      {tab === "numbers" && <Numbers c={c} cycle={cycle} act={act} busy={busy} />}
      {tab === "settings" && <Readers readers={readers} act={act} busy={busy} />}
      {tab === "settings" && <Settings c={c} cycle={cycle} act={act} busy={busy} />}
      {tab === "how" && <How />}
    </div>
  );
}

// ------------------------------------------------------------------ the page

export function Evaluation() {
  const t = useT();
  const [data, setData] = useState<Row | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<"mine" | "control" | "questions">("mine");

  const load = useCallback(() => {
    setError("");
    call()
      .then((v) => {
        setData(v);
        // The Quality Lead lands on the control view while there is something to run.
        setTab((cur) => (v.me.manages && cur === "mine" && !v.mine.length ? "control" : cur));
      })
      .catch((e) => setError(failureText(e)));
  }, []);
  useEffect(load, [load]);

  if (error) return <div className="panel"><FollowupState kind="error" title={t("The evaluation could not be loaded.")} text={t(error)} onRetry={load} /></div>;
  if (!data) return <div className="panel"><FollowupState kind="loading" title={t("Loading the evaluation…")} /></div>;
  const manages: boolean = data.me.manages;
  return (
    <div className="fr ev-page">
      <div className="fr-head">
        <div>
          <h2>{t("Staff evaluation")}</h2>
          <small>{t("Rate the people you worked with in this round. Each person ends with one score out of 5.")}</small>
        </div>
        <div className="detail-actions">
          <button type="button" className="small-btn" onClick={load}>
            <RefreshCw size={14} /> {t("Refresh")}
          </button>
        </div>
      </div>
      {manages && (
        <div className="chip-row ca-chips" role="group" aria-label={t("Staff evaluation")}>
          <button type="button" className={"ca-chip" + (tab === "mine" ? " is-on" : "")} aria-pressed={tab === "mine"} onClick={() => setTab("mine")}>
            {t("My evaluations")}{data.mine.length ? ` (${data.mine.filter((m: Row) => !m.submitted_at).length})` : ""}
          </button>
          <button type="button" className={"ca-chip" + (tab === "control" ? " is-on" : "")} aria-pressed={tab === "control"} onClick={() => setTab("control")}>
            {t("Run the evaluation")}
          </button>
          <button type="button" className={"ca-chip" + (tab === "questions" ? " is-on" : "")} aria-pressed={tab === "questions"} onClick={() => setTab("questions")}>
            {t("Preview the questions")}
          </button>
        </div>
      )}
      {manages && tab === "questions" ? <QuestionPreview /> : tab === "mine" || !manages ? <Mine cycle={data.cycle} mine={data.mine} starts={data.starts ?? null} reload={load} /> : <Control cycle={data.cycle} starts={data.starts ?? null} notReady={Boolean(data.not_ready)} focus={data.focus ?? null} readers={data.readers ?? null} reload={load} />}
    </div>
  );
}
