"use client";

// What each coach, coordinator and supervisor is owed for Round 5, worked out
// from the system's records and the post-round report's rules, for the
// administrators only (12 December 2026; see app/api/round-payments and
// lib/domain/round-payments). Amounts are in Egyptian pounds.

import { Fragment, useEffect, useState } from "react";
import { Download } from "lucide-react";
import { useT } from "@/lib/i18n/context";
import { toWorkbook } from "@/lib/spreadsheet";
import { GroupId } from "./group-tag";
import { RoundPaymentsErp, erpSheets } from "./round-payments-erp";

type Row = Record<string, any>;
type Tab = "coaches" | "coordinators" | "supervisors" | "erp" | "how";

const money = (n: number) => Math.round(Number(n) || 0).toLocaleString("en-US");
const Amount = ({ n }: { n: number }) => <bdi dir="ltr" className="pay-amount">{money(n)}</bdi>;

export function RoundPayments() {
  const t = useT();
  const [data, setData] = useState<Row | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<Tab>("coaches");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());

  useEffect(() => {
    fetch("/api/round-payments", { cache: "no-store" })
      .then(async (r) => {
        const v = await r.json().catch(() => null);
        if (!r.ok || !v || v.error) throw new Error(v?.error || "Unable to load the payments.");
        setData(v);
      })
      .catch((e) => setError(e.message));
  }, []);

  if (error) return <div className="panel"><small role="alert">{t(error)}</small></div>;
  if (!data) return <div className="panel"><small>{t("Loading…")}</small></div>;
  const d: Row = data;
  const rates: Row = data.rates;
  const totals: Row = data.totals;
  const estimates: Row | null = data.estimates;

  const list: Row[] = tab === "how" || tab === "erp" ? [] : data[tab];
  const q = query.trim().toLowerCase();
  const shown = list.filter((p) => !q || String(p.name).toLowerCase().includes(q) || p.groups.some((g: Row) => String(g.group_id).toLowerCase().includes(q)));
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

  const tile = (label: string, value: number, estimate?: number) => (
    <span>
      <strong><Amount n={value} /></strong>
      {label}
      {typeof estimate === "number" && <small>{t("Report estimate: {v0}", { v0: money(estimate) })}</small>}
    </span>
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
        <div className="mini-stats">
          {tile(t("Sessions pay"), totals.sessions_pay, estimates?.sessions_pay)}
          {tile(t("Coach commission"), totals.coach_commission, estimates?.coach_commission)}
          {tile(t("Coordinator commission"), totals.coordinator_commission, estimates?.coordinator_commission)}
          {tile(t("Supervisor commission"), totals.supervisor_commission, estimates?.supervisor_commission)}
          {tile(t("Total"), totals.total, estimates?.total)}
        </div>
        {data.open_sessions > 0 && (
          <small className="footnote">{t("{v0} sessions are still open and are paid when they are closed.", { v0: data.open_sessions })}</small>
        )}
        <div className="portal-gap-tools">
          <div className="chip-row" role="group" aria-label={t("Pay for")}>
            {(["coaches", "coordinators", "supervisors", "erp", "how"] as Tab[]).map((k) => (
              <button key={k} type="button" className={"ca-chip" + (tab === k ? " is-on" : "")} aria-pressed={tab === k} onClick={() => setTab(k)}>
                {t(k === "coaches" ? "Coaches" : k === "coordinators" ? "Coordinators" : k === "supervisors" ? "Supervisors" : k === "erp" ? "ERP coaches and attendance" : "How it is calculated")}
              </button>
            ))}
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
          <label className="field">
            {t(who)}
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("Search by person or group")} />
          </label>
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
