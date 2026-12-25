"use client";

// What each coach, coordinator and supervisor is owed for Round 5, worked out
// from the system's records and the post-round report's rules, for the
// administrators only (12 December 2026; see app/api/round-payments and
// lib/domain/round-payments). Amounts are in Egyptian pounds.

import { Fragment, useEffect, useState } from "react";
import { Download } from "lucide-react";
import { useT } from "@/lib/i18n/context";
import { toWorkbook } from "@/lib/spreadsheet";
import { SearchableSelect } from "@/components/searchable-select";
import { estimateDifference, failureText, signedAmount, sortPayees, type PayeeSort } from "@/lib/domain/followup-lists";
import { GroupId } from "./group-tag";
import { RoundPaymentsErp, erpSheets } from "./round-payments-erp";
import { FollowupState } from "./followup-ui";

type Row = Record<string, any>;
type Tab = "coaches" | "coordinators" | "supervisors" | "erp" | "how";

const money = (n: number) => Math.round(Number(n) || 0).toLocaleString("en-US");
const Amount = ({ n }: { n: number }) => <bdi dir="ltr" className="pay-amount">{money(n)}</bdi>;
// What the system works out minus the report's estimate, with its sign (25 December 2026).
const Difference = ({ value, estimate }: { value: number; estimate?: number }) => {
  const diff = estimateDifference(value, estimate);
  return <bdi dir="ltr" className={"pay-amount pay-diff" + (diff ? (diff > 0 ? " is-over" : " is-under") : "")}>{signedAmount(diff)}</bdi>;
};

export function RoundPayments() {
  const t = useT();
  const [data, setData] = useState<Row | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<Tab>("coaches");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  // Highest total first, the order the server sends (25 December 2026).
  const [sort, setSort] = useState<PayeeSort>("total");

  function load() {
    setError("");
    fetch("/api/round-payments", { cache: "no-store" })
      .then(async (r) => {
        const v = await r.json().catch(() => null);
        if (!r.ok || !v || v.error) throw new Error(v?.error || "Unable to load the payments.");
        setData(v);
      })
      .catch((e) => setError(failureText(e)));
  }
  useEffect(() => {
    load();
  }, []);

  if (error) return <div className="panel"><FollowupState kind="error" title={t("The payments could not be loaded.")} text={t(error)} onRetry={load} /></div>;
  if (!data) return <div className="panel"><FollowupState kind="loading" title={t("Loading the payments…")} /></div>;
  const d: Row = data;
  const rates: Row = data.rates;
  const totals: Row = data.totals;
  const estimates: Row | null = data.estimates;

  const list: Row[] = tab === "how" || tab === "erp" ? [] : data[tab];
  const q = query.trim().toLowerCase();
  const shown = sortPayees(
    list.filter((p) => !q || String(p.name).toLowerCase().includes(q) || p.groups.some((g: Row) => String(g.group_id).toLowerCase().includes(q))),
    sort,
  );
  const toggle = (id: string) => setOpen((s) => (s.has(id) ? new Set([...s].filter((x) => x !== id)) : new Set([...s, id])));

  function download() {
    const people = (rows: Row[], who: string) =>
      rows.map((p) => ({
        [who]: p.name,
        "Sessions held": p.sessions,
        "Covered for another coach": p.covered,
        "Sessions pay (EGP)": p.sessions_pay,
        Graduates: p.graduates,
        "Boost graduates": p.boost,
        "Commission (EGP)": p.commission,
        "Total (EGP)": p.total,
        ...Object.fromEntries(Object.entries(p.by_month || {}).map(([m, v]) => ["Sessions pay " + m, v])),
      }));
    const perGroup = (rows: Row[], who: string) =>
      rows.flatMap((p) =>
        p.groups.map((g: Row) => ({ [who]: p.name, Group: g.group_id, Sessions: g.sessions, "Sessions pay (EGP)": g.sessions_pay, Graduates: g.graduates, "Boost graduates": g.boost, "Commission (EGP)": g.commission })),
      );
    const file = toWorkbook([
      {
        name: "Summary",
        rows: [
          { Line: "Sessions pay (coaches)", "EGP": totals.sessions_pay, "Report estimate": estimates?.sessions_pay ?? "" },
          { Line: "Coach commission", "EGP": totals.coach_commission, "Report estimate": estimates?.coach_commission ?? "" },
          { Line: "Coordinator commission", "EGP": totals.coordinator_commission, "Report estimate": estimates?.coordinator_commission ?? "" },
          { Line: "Supervisor commission", "EGP": totals.supervisor_commission, "Report estimate": estimates?.supervisor_commission ?? "" },
          { Line: "Total", "EGP": totals.total, "Report estimate": estimates?.total ?? "" },
        ],
      },
      { name: "Coaches", rows: people(d.coaches, "Coach") },
      { name: "Coordinators", rows: people(d.coordinators, "Coordinator") },
      { name: "Supervisors", rows: people(d.supervisors, "Supervisor") },
      { name: "Coaches by group", rows: perGroup(d.coaches, "Coach") },
      { name: "Coordinators by group", rows: perGroup(d.coordinators, "Coordinator") },
      { name: "Supervisors by group", rows: perGroup(d.supervisors, "Supervisor") },
      ...erpSheets(d.erp ?? null),
    ]);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([file as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    a.download = `round-5-payments-${new Date().toISOString().slice(0, 10)}.xlsx`;
    a.click();
  }

  // Each line beside the report's estimate and the difference between them,
  // what the system works out minus the estimate (25 December 2026). The two
  // numbers were on the page already; the difference is only their subtraction.
  const lines: { label: string; value: number; estimate?: number }[] = [
    { label: t("Sessions pay"), value: totals.sessions_pay, estimate: estimates?.sessions_pay },
    { label: t("Coach commission"), value: totals.coach_commission, estimate: estimates?.coach_commission },
    { label: t("Coordinator commission"), value: totals.coordinator_commission, estimate: estimates?.coordinator_commission },
    { label: t("Supervisor commission"), value: totals.supervisor_commission, estimate: estimates?.supervisor_commission },
  ];
  const totalDiff = estimateDifference(totals.total, estimates?.total);
  const chip = (k: Tab, label: string) => (
    <button key={k} type="button" className={"ca-chip" + (tab === k ? " is-on" : "")} aria-pressed={tab === k} onClick={() => setTab(k)}>
      {label}
    </button>
  );
  const isCoach = tab === "coaches";
  const who = tab === "coaches" ? "Coach" : tab === "coordinators" ? "Coordinator" : "Supervisor";

  return (
    <div className="pay-view">
      <section className="panel">
        <h2>{t("Round 5 payments")}</h2>
        <small className="footnote">
          {t("Worked out from the system's records and the post-round report's rules, for each person. Amounts are in Egyptian pounds. Salaries and bonuses are not here.")}
        </small>
        {!data.sheet && <small className="footnote" role="alert">{t("No students sheet has been uploaded yet, so no graduate counts here.")}</small>}
        <div className="pay-headline">
          <span className="pay-headline-label">{t("Total")}</span>
          <strong><Amount n={totals.total} /> <small>{t("EGP")}</small></strong>
          {typeof estimates?.total === "number" && (
            <small>
              {t("Report estimate: {v0}", { v0: money(estimates.total) })} · {t("Difference")}{" "}
              <bdi dir="ltr" className="pay-amount">{signedAmount(totalDiff)}</bdi>
            </small>
          )}
        </div>
        <div className="table-wrap">
          <table className="portal-table pay-table pay-summary">
            <thead>
              <tr>
                <th>{t("Line")}</th>
                <th className="num">{t("From the system")}</th>
                <th className="num">{t("Report estimate")}</th>
                <th className="num">{t("Difference")}</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.label}>
                  <td>{l.label}</td>
                  <td className="num"><Amount n={l.value} /></td>
                  <td className="num">{typeof l.estimate === "number" ? <Amount n={l.estimate} /> : "—"}</td>
                  <td className="num"><Difference value={l.value} estimate={l.estimate} /></td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th>{t("Total")}</th>
                <td className="num"><strong><Amount n={totals.total} /></strong></td>
                <td className="num">{typeof estimates?.total === "number" ? <Amount n={estimates.total} /> : "—"}</td>
                <td className="num"><Difference value={totals.total} estimate={estimates?.total} /></td>
              </tr>
            </tfoot>
          </table>
        </div>
        <small className="footnote">{t("Difference is what the system works out minus the report's estimate: a plus sign means more than the estimate.")}</small>
        {data.open_sessions > 0 && (
          <small className="footnote">{t("{v0} sessions are still open and are paid when they are closed.", { v0: data.open_sessions })}</small>
        )}
        <div className="portal-gap-tools pay-views">
          {/* Two groups (25 December 2026): the three lists of people, then the two other views. */}
          <div className="pay-chip-group">
            <span className="pick-label" id="pay-people">{t("Pay for")}</span>
            <div className="chip-row ca-chips" role="group" aria-labelledby="pay-people">
              {chip("coaches", t("Coaches"))}
              {chip("coordinators", t("Coordinators"))}
              {chip("supervisors", t("Supervisors"))}
            </div>
          </div>
          <div className="pay-chip-group">
            <span className="pick-label" id="pay-other">{t("Other views")}</span>
            <div className="chip-row ca-chips" role="group" aria-labelledby="pay-other">
              {chip("erp", t("ERP coaches and attendance"))}
              {chip("how", t("How it is calculated"))}
            </div>
          </div>
          <button type="button" className="small-btn" onClick={download}>
            <Download size={14} /> {t("Download the payments (Excel)")}
          </button>
        </div>
      </section>

      {tab === "erp" ? (
        <RoundPaymentsErp erp={data.erp ?? null} />
      ) : tab !== "how" ? (
        <section className="panel">
          <div className="pay-list-tools">
            <label className="field">
              {t("Search people or groups")}
              <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("Search by person or group")} />
            </label>
            <span className="pick-field">
              <span className="pick-label">{t("Sort by")}</span>
              <SearchableSelect
                className="pick"
                label={t("Sort by")}
                value={sort}
                onChange={(v) => setSort(v === "name" ? "name" : "total")}
                options={[
                  { value: "total", label: t("Total, highest first") },
                  { value: "name", label: t("Name, A to Z") },
                ]}
              />
            </span>
          </div>
          <div className="table-wrap">
            <table className="portal-table pay-table">
              <thead>
                <tr>
                  <th>{t(who)}</th>
                  <th className="num">{t(isCoach ? "Sessions held" : "Graduates")}</th>
                  {isCoach && <th className="num">{t("Sessions pay")}</th>}
                  {isCoach && <th className="num">{t("Graduates")}</th>}
                  <th className="num">{t("Commission")}</th>
                  <th className="num">{t("Total")}</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((p) => (
                  <Fragment key={p.person_id}>
                    <tr className={open.has(p.person_id) ? "is-open" : ""}>
                      <td>
                        <button type="button" className="text-link" aria-expanded={open.has(p.person_id)} onClick={() => toggle(p.person_id)}>
                          <strong>{p.name}</strong>
                        </button>
                        <small className="footnote"> {t("{v0} groups", { v0: p.groups.length })}{p.covered > 0 && <> · {t("covered {v0} sessions", { v0: p.covered })}</>}</small>
                      </td>
                      <td className="num"><bdi dir="ltr">{isCoach ? p.sessions : p.graduates}</bdi></td>
                      {isCoach && <td className="num"><Amount n={p.sessions_pay} /></td>}
                      {isCoach && <td className="num"><bdi dir="ltr">{p.graduates}</bdi>{p.boost > 0 && <small className="footnote"> {t("of them {v0} boost", { v0: p.boost })}</small>}</td>}
                      <td className="num"><Amount n={p.commission} /></td>
                      <td className="num"><strong><Amount n={p.total} /></strong></td>
                    </tr>
                    {open.has(p.person_id) &&
                      p.groups.map((g: Row) => (
                        <tr key={p.person_id + g.group_id} className="pay-group-row">
                          <td><GroupId id={g.group_id} /> <small className="footnote">{t(g.kind === "Support" ? "Support group" : g.kind === "Outcome" ? "Outcome group" : "Other group")}</small></td>
                          <td className="num"><bdi dir="ltr">{isCoach ? g.sessions : g.graduates}</bdi></td>
                          {isCoach && <td className="num"><Amount n={g.sessions_pay} /></td>}
                          {isCoach && <td className="num"><bdi dir="ltr">{g.graduates}</bdi></td>}
                          <td className="num"><Amount n={g.commission} /></td>
                          <td className="num"><Amount n={g.sessions_pay + g.commission} /></td>
                        </tr>
                      ))}
                  </Fragment>
                ))}
                {!shown.length && (
                  <tr>
                    <td colSpan={isCoach ? 6 : 4}>{t("Nothing in this list.")}</td>
                  </tr>
                )}
              </tbody>
              <tfoot>
                <tr>
                  <th>{t("Total")}</th>
                  <td className="num"><bdi dir="ltr">{shown.reduce((n, p) => n + (isCoach ? p.sessions : p.graduates), 0)}</bdi></td>
                  {isCoach && <td className="num"><Amount n={shown.reduce((n, p) => n + p.sessions_pay, 0)} /></td>}
                  {isCoach && <td className="num"><bdi dir="ltr">{shown.reduce((n, p) => n + p.graduates, 0)}</bdi></td>}
                  <td className="num"><Amount n={shown.reduce((n, p) => n + p.commission, 0)} /></td>
                  <td className="num"><strong><Amount n={shown.reduce((n, p) => n + p.total, 0)} /></strong></td>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>
      ) : (
        <section className="panel">
          <h3>{t("The rules used")}</h3>
          <ul>
            <li>{t("Sessions: {v0} for each session held in an Outcome group and {v1} in a Support group, to the coach who held it. A coach who covered is paid at the group's rate.", { v0: rates.outcomeSession, v1: rates.supportSession })}</li>
            <li>{t("Coach commission: {v0} for each graduate of an Outcome group, and {v1} for each boost graduate when the boost list is loaded.", { v0: rates.coachGraduate, v1: rates.boostGraduate })}</li>
            <li>{t("Coordinator commission: {v0}, and supervisor commission: {v1}, for each graduate of a Support group.", { v0: rates.coordinatorGraduate, v1: rates.supervisorGraduate })}</li>
            <li>{t("A graduate is a student the portal labels Graduated, who is active. Management & ERP students, and anyone withdrawn, revoked or removed, get no coach commission.")}</li>
            <li>{t("A Support group is one with an active Support coach; an Outcome group, one with an active Outcome coach.")}</li>
            <li>{t("Management & ERP coaches are paid by the rule on the ERP tab (from the EUI Coaching workbook), not by these rules.")}</li>
            <li>{t("Not worked out here: salaries, bonuses and the Industry commission, which the system does not hold.")}</li>
          </ul>
          <h3>{t("Graduates by how they are paid")}</h3>
          <div className="table-wrap">
            <table className="portal-table pay-table">
              <thead>
                <tr><th>{t("Graduates")}</th><th className="num">{t("Count")}</th></tr>
              </thead>
              <tbody>
                <tr><td>{t("Paid coach commission")}</td><td className="num"><bdi dir="ltr">{data.graduates.coach}</bdi></td></tr>
                <tr><td>{t("of them at the boost rate")}</td><td className="num"><bdi dir="ltr">{data.graduates.boost}</bdi></td></tr>
                <tr><td>{t("In Support groups (paid to coordinators and supervisors)")}</td><td className="num"><bdi dir="ltr">{data.graduates.support_groups}</bdi></td></tr>
                <tr><td>{t("Management & ERP (no coach commission)")}</td><td className="num"><bdi dir="ltr">{data.graduates.management_erp}</bdi></td></tr>
                <tr><td>{t("Withdrawn, revoked or removed (left out)")}</td><td className="num"><bdi dir="ltr">{data.graduates.left_out}</bdi></td></tr>
                <tr><td>{t("In a group with no Outcome coach")}</td><td className="num"><bdi dir="ltr">{data.graduates.no_group_type}</bdi></td></tr>
              </tbody>
            </table>
          </div>
          <small className="footnote">
            {data.graduates.boost_listed
              ? t("{v0} students are on the boost list.", { v0: data.graduates.boost_listed })
              : t("The boost list is not loaded, so every graduate is paid at the normal rate.")}
          </small>
          <h3>{t("Sessions")}</h3>
          <small className="footnote">
            {t("{v0} sessions held and paid ({v1} Outcome, {v2} Support); {v3} held by a coach covering another; {v4} without a rate.", {
              v0: data.held.outcome + data.held.support,
              v1: data.held.outcome,
              v2: data.held.support,
              v3: data.held.covered,
              v4: data.held.unpaid,
            })}
          </small>
        </section>
      )}
    </div>
  );
}
