"use client";

// Pieces of the Follow-up and Administration tabs (25 December 2026, UI wave,
// slice "ui-followup"): the Cases register's filters and counts, a search box
// for a list that has none, and one loading / error block with a retry. They
// live here, not in app/operations.tsx, so the big file only mounts them. The
// tables themselves are still drawn by operations.tsx (its generic() and
// paginate()), so every column and button there stays where it was.

import { useState, type ReactNode } from "react";
import { RefreshCw } from "lucide-react";
import { useT } from "@/lib/i18n/context";
import { SearchableSelect } from "@/components/searchable-select";
import {
  caseCounts,
  caseFilterDefaults,
  caseFiltersNarrowing,
  caseInStatus,
  caseSeverities,
  filterCases,
  type CaseFilters,
  type CaseStatusFilter,
} from "@/lib/domain/followup-lists";

type Row = Record<string, any>;
export type Pager = [number, (n: number) => void];

/** The event the console listens for to open a tab (app/operations.tsx, beside loadWeekly). */
export const openModuleEvent = "depi:open-module";

/**
 * Opens another tab of the console the way the sidebar does: the console's
 * own goTo runs, so the address bar changes, the page's search and filter are
 * reset, and the workspace already in memory is reused. A plain link would
 * reload the whole page. Outside the console (nobody answers the event) the
 * address changes and the console's back-and-forward handling shows the tab.
 */
export function openModule(id: string, event?: React.MouseEvent) {
  if (event && (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0)) return;
  event?.preventDefault();
  const answered = !window.dispatchEvent(new CustomEvent(openModuleEvent, { detail: id, cancelable: true }));
  if (answered) return;
  const href = "/" + id;
  if (window.location.pathname !== href) window.history.pushState(null, "", href);
  window.dispatchEvent(new PopStateEvent("popstate"));
  window.scrollTo({ top: 0 });
}

/** Loading, or a failure with a way to try again, said to screen readers too. */
export function FollowupState({
  kind,
  title,
  text,
  onRetry,
}: {
  kind: "loading" | "error";
  title: string;
  text?: string;
  onRetry?: () => void;
}) {
  const t = useT();
  return (
    <div
      className={"followup-state is-" + kind}
      role={kind === "error" ? "alert" : "status"}
      aria-live={kind === "error" ? "assertive" : "polite"}
    >
      <strong>{title}</strong>
      {text ? <p>{text}</p> : null}
      {onRetry ? (
        <button type="button" className="small-btn" onClick={onRetry}>
          <RefreshCw size={14} aria-hidden="true" /> {t("Try again")}
        </button>
      ) : null}
    </div>
  );
}

/**
 * A search box above a list that had none (the staff directory). It narrows
 * what is shown only; the list underneath is drawn by the caller.
 */
export function LocalSearch<T>({
  rows,
  label,
  placeholder,
  match,
  empty,
  children,
}: {
  rows: T[];
  /** Label, placeholder and the no-match line arrive translated. */
  label: string;
  placeholder?: string;
  match: (row: T, query: string) => boolean;
  empty: string;
  children: (shown: T[]) => ReactNode;
}) {
  const t = useT();
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const shown = q ? rows.filter((r) => match(r, q)) : rows;
  return (
    <>
      <div className="local-search">
        <label className="field">
          {label}
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={placeholder} />
        </label>
        <small className="local-search-count" aria-live="polite">
          {t("{v0} of {v1}", { v0: shown.length, v1: rows.length })}
        </small>
      </div>
      {shown.length || !q ? children(shown) : <p className="local-search-empty">{empty}</p>}
    </>
  );
}

const statusChoices: { value: CaseStatusFilter; label: string; count: keyof ReturnType<typeof caseCounts> }[] = [
  { value: "open", label: "Open", count: "open" },
  { value: "waiting", label: "Waiting", count: "waiting" },
  { value: "closed", label: "Closed", count: "closed" },
  { value: "all", label: "All", count: "all" },
];
const statusTitles: Record<CaseStatusFilter, string> = {
  open: "Open cases",
  waiting: "Cases waiting",
  closed: "Closed cases",
  all: "All cases",
};

/**
 * The Cases register's filters, counts and order. It opens on the open cases
 * (every case not Closed, so Resolved and Verified ones, which still need
 * someone, stay in view), the most severe and the soonest due first, 25 to a
 * page; closed cases are one click away. The shell's search box still
 * searches, and now also finds a case by the student's name, the owner's name
 * or the group.
 */
export function CasesRegister({
  cases,
  query,
  userId,
  describe,
  ownerName,
  children,
}: {
  cases: Row[];
  query: string;
  userId: string;
  /** Words the case row does not hold: the student's and owner's names, the group. */
  describe: (c: Row) => string;
  ownerName: (id: string) => string;
  /** Draws the table of one page of cases; `now` is the time the counts used, for the Overdue badge. */
  children: (rows: Row[], pager: Pager, now: number) => ReactNode;
}) {
  const t = useT();
  const [f, setF] = useState<CaseFilters>(caseFilterDefaults);
  // A new filter or search starts again on the first page.
  const key = JSON.stringify([f, query]);
  const [pager, setPager] = useState({ key, page: 1 });
  const page = pager.key === key ? pager.page : 1;
  const setPage = (n: number) => setPager({ key, page: n });

  // One time for the counts and the badges, so they always agree.
  const now = Date.now();
  // Everything but the status narrows first, so each status chip says how
  // many cases it would show.
  const base = filterCases(cases, { ...f, status: "all" }, { userId, query, describe });
  const counts = caseCounts(base, now);
  const rows = base.filter((c) => caseInStatus(c, f.status));
  const owners = [...new Set(cases.map((c) => c.owner).filter(Boolean))]
    .map((id: string) => ({ value: id, label: ownerName(id) }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const narrowing = caseFiltersNarrowing(f);

  return (
    <section className="panel cases-register">
      <div className="panel-heading">
        <h2>{t(statusTitles[f.status])}</h2>
        <span className="count">{rows.length}</span>
      </div>
      <div className="cases-filters">
        <div className="ca-chips" role="group" aria-label={t("Case status")}>
          {statusChoices.map((s) => (
            <button
              key={s.value}
              type="button"
              className={"ca-chip" + (f.status === s.value ? " is-on" : "")}
              aria-pressed={f.status === s.value}
              onClick={() => setF({ ...f, status: s.value })}
            >
              {t(s.label)} <bdi dir="ltr">{counts[s.count]}</bdi>
            </button>
          ))}
        </div>
        <div className="ca-chips" role="group" aria-label={t("Severity")}>
          {["all", ...caseSeverities].map((s) => (
            <button
              key={s}
              type="button"
              className={"ca-chip" + (f.severity === s ? " is-on" : "")}
              aria-pressed={f.severity === s}
              onClick={() => setF({ ...f, severity: s })}
            >
              {s === "all" ? t("Every severity") : t(s)}
            </button>
          ))}
        </div>
        <span className="pick-field">
          <span className="pick-label">{t("Owner")}</span>
          <SearchableSelect
            className="pick"
            label={t("Owner")}
            value={f.owner}
            onChange={(owner) => setF({ ...f, owner })}
            options={[
              { value: "everyone", label: t("Everyone") },
              { value: "mine", label: t("Mine") },
              ...owners,
            ]}
          />
        </span>
        {narrowing > 0 && (
          <button type="button" className="small-btn" onClick={() => setF(caseFilterDefaults)}>
            {t("Clear filters")}
          </button>
        )}
      </div>
      <ul className="cases-counts" aria-label={t("Cases in this view")}>
        <li>
          <strong><bdi dir="ltr">{counts.open}</bdi></strong> {t("Open")}
        </li>
        <li className={counts.overdue ? "is-bad" : ""}>
          <strong><bdi dir="ltr">{counts.overdue}</bdi></strong> {t("Overdue")}
        </li>
        <li className={counts.urgent ? "is-bad" : ""}>
          <strong><bdi dir="ltr">{counts.urgent}</bdi></strong> {t("Urgent (S1 or S2)")}
        </li>
      </ul>
      <p className="footnote cases-note">
        {t("Resolved and Verified cases stay under Open until someone closes them. Overdue and Urgent are counted as on the Dashboard, which leaves Resolved cases out.")}
      </p>
      {rows.length ? (
        children(rows, [page, setPage], now)
      ) : (
        <div className="empty">
          <h3>{t(cases.length ? "No cases match these filters" : "No cases yet")}</h3>
          <p>
            {t(
              cases.length
                ? "Choose another status or severity, or clear the filters and the search."
                : "Cases appear here when a member of staff opens one, and when a session is still waiting for its confirmation.",
            )}
          </p>
          {cases.length > 0 && narrowing > 0 && (
            <button type="button" className="small-btn" onClick={() => setF(caseFilterDefaults)}>
              {t("Clear filters")}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
