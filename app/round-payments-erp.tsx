"use client";

// The Management & ERP part of the Round 5 payments page, for the
// administrators only (13 December 2026): what the ERP coaches are paid and how
// the ERP students attended, from the EUI Coaching workbook. Shown apart from
// the other totals (see app/api/round-payments and lib/domain/round-payments-erp).

import { Fragment, useState } from "react";
import { useT } from "@/lib/i18n/context";
import { GroupId } from "./group-tag";

type Row = Record<string, any>;
type Part = "pay" | "groups" | "students" | "differences";
type Filter = "all" | "none" | "few" | "differs";

const money = (n: number) => Math.round(Number(n) || 0).toLocaleString("en-US");
const Amount = ({ n }: { n: number }) => <bdi dir="ltr" className="pay-amount">{money(n)}</bdi>;
const day = (iso: string) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const euiStatus = (s: string) => (s === "ACTIVE" ? "Active" : s === "NOT ACTIVE" ? "Not active" : s === "DROPOUT" ? "Dropout" : s);
// Whether the two records disagree about the student being in the programme.
const statusDiffers = (s: Row) => (s.system_status === "Active") !== (s.status === "ACTIVE");

/** The sheets of the Excel download that belong to this part. */
export function erpSheets(erp: Row | null) {
  const out: { name: string; rows: Row[] }[] = [];
  if (erp?.pay) {
    out.push({
      name: "ERP coach pay",
      rows: erp.pay.people.map((p: Row) => ({
        Coach: p.name,
        "In the system": p.in_system ? "Yes" : "No",
        "Sessions held": p.sessions,
        "Covered for another coach": p.covered,
        "Sessions pay (EGP)": p.sessions_pay,
        "Discussion day (EGP)": p.discussion_pay,
        "Total (EGP)": p.total,
        "Workbook total (EGP)": p.sheet_total ?? "",
      })),
    });
    out.push({
      name: "ERP sessions paid",
      rows: erp.pay.people.flatMap((p: Row) => p.held.map((h: Row) => ({ Coach: p.name, Group: h.group, Date: h.date, Covering: h.covering ? "Yes" : "No", "Pay (EGP)": erp.pay.rates.session }))),
    });
  }
  if (erp?.attendance) {
    const a = erp.attendance;
    out.push({
      name: "ERP attendance by group",
      rows: a.groups.map((g: Row) => ({
        Group: g.group,
        "EUI trainer": g.trainer ?? "",
        "Our coach": g.system_coach ?? "",
        Students: g.students,
        ...Object.fromEntries(a.dates.map((d: string, i: number) => ["Present " + d, g.present[i]])),
        "Present in all": g.present_total,
        "Possible": g.possible,
        "Rate (%)": g.rate,
      })),
    });
    out.push({
      name: "ERP attendance by student",
      rows: a.students.map((s: Row) => ({
        Student: s.name ?? "",
        "TP ID": s.tp,
        Group: s.group,
        "Group with us": s.system_group ?? "",
        "EUI status": s.status,
        "Our status": s.system_status ?? "",
        "Sessions attended": s.count,
        ...Object.fromEntries(a.dates.map((d: string, i: number) => ["Present " + d, s.present[i] ? "Yes" : "No"])),
      })),
    });
  }
  return out;
}

export function RoundPaymentsErp({ erp }: { erp: Row | null }) {
  const t = useT();
  const [part, setPart] = useState<Part>("pay");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");

  if (!erp || (!erp.pay && !erp.attendance)) {
    return <section className="panel"><small>{t("The ERP pay and attendance have not been loaded yet.")}</small></section>;
  }
  const pay: Row | null = erp.pay;
  const att: Row | null = erp.attendance;
  const parts: Part[] = [...(pay ? (["pay"] as Part[]) : []), ...(att ? (["groups", "students", "differences"] as Part[]) : [])];
  const current: Part = parts.includes(part) ? part : parts[0];
  const toggle = (id: string) => setOpen((s) => (s.has(id) ? new Set([...s].filter((x) => x !== id)) : new Set([...s, id])));
  const label: Record<Part, string> = { pay: "Coach pay", groups: "Attendance by group", students: "Attendance by student", differences: "Differences from the system" };
  const dates: string[] = att?.dates || pay?.dates || [];
  const q = query.trim().toLowerCase();
  const students: Row[] = att
    ? att.students.filter((s: Row) => {
        if (filter === "none" && s.count !== 0) return false;
        if (filter === "few" && !(s.count >= 1 && s.count <= 2)) return false;
        if (filter === "differs" && !statusDiffers(s)) return false;
        return !q || String(s.name || "").toLowerCase().includes(q) || String(s.group).toLowerCase().includes(q);
      })
    : [];

  return (
    <>
      <section className="panel">
        <h2>{t("Management & ERP: coach pay and attendance")}</h2>
        <small className="footnote">
          {t("From the EUI Coaching workbook of 13 December 2026, shown apart from the totals above. The rule it shows: {v0} for each coaching session held, paid to whoever held it, and {v1} for the discussion day.", {
            v0: money(pay?.rates?.session ?? 1000),
            v1: money(pay?.rates?.discussion ?? 2000),
          })}
        </small>
        <div className="mini-stats">
          {pay && (
            <span>
              <strong><Amount n={pay.totals.total} /></strong>
              {t("ERP coach pay")}
              <small>{t("Workbook total: {v0}", { v0: money(pay.totals.sheet_total) })}</small>
            </span>
          )}
          {pay && <span><strong><bdi dir="ltr">{pay.totals.people}</bdi></strong>{t("People paid")}</span>}
          {pay && <span><strong><bdi dir="ltr">{pay.totals.sessions}</bdi></strong>{t("Sessions paid")}</span>}
          {att && (
            <span>
              <strong><bdi dir="ltr">{att.summary.rate}%</bdi></strong>
              {t("Attendance")}
              <small>{t("{v0} of {v1} attendances", { v0: att.summary.present, v1: att.summary.possible })}</small>
            </span>
          )}
        </div>
        <div className="chip-row" role="group" aria-label={t("Show")}>
          {parts.map((k) => (
            <button key={k} type="button" className={"ca-chip" + (current === k ? " is-on" : "")} aria-pressed={current === k} onClick={() => setPart(k)}>
              {t(label[k])}
            </button>
          ))}
        </div>
      </section>

      {current === "pay" && pay && (
        <section className="panel">
          {pay.mismatches.length ? (
            <small className="footnote" role="alert">{t("These differ from the workbook's own total: {v0}", { v0: pay.mismatches.join(", ") })}</small>
          ) : (
            <small className="footnote">{t("Every person's pay equals the workbook's own total.")}</small>
          )}
          {pay.totals.not_in_system > 0 && (
            <small className="footnote"> {t("{v0} of them have no account in the system under these names.", { v0: pay.totals.not_in_system })}</small>
          )}
          <div className="table-wrap">
            <table className="portal-table pay-table">
              <thead>
                <tr>
                  <th>{t("Coach")}</th>
                  <th className="num">{t("Sessions held")}</th>
                  <th className="num">{t("Covered")}</th>
                  <th className="num">{t("Sessions pay")}</th>
                  <th className="num">{t("Discussion day")}</th>
                  <th className="num">{t("Total")}</th>
                </tr>
              </thead>
              <tbody>
                {pay.people.map((p: Row) => (
                  <Fragment key={p.name}>
                    <tr className={open.has(p.name) ? "is-open" : ""}>
                      <td>
                        <button type="button" className="text-link" aria-expanded={open.has(p.name)} onClick={() => toggle(p.name)}>
                          <strong dir="auto">{p.name}</strong>
                        </button>
                        {!p.in_system && <small className="footnote"> {t("Not in the system")}</small>}
                      </td>
                      <td className="num"><bdi dir="ltr">{p.sessions}</bdi></td>
                      <td className="num"><bdi dir="ltr">{p.covered}</bdi></td>
                      <td className="num"><Amount n={p.sessions_pay} /></td>
                      <td className="num"><Amount n={p.discussion_pay} /></td>
                      <td className="num"><strong><Amount n={p.total} /></strong></td>
                    </tr>
                    {open.has(p.name) &&
                      p.held.map((h: Row) => (
                        <tr key={p.name + h.group + h.date} className="pay-group-row">
                          <td><GroupId id={h.group} /> <small className="footnote"><bdi dir="ltr">{day(h.date)}</bdi> · {t(h.covering ? "Cover" : "Own session")}</small></td>
                          <td className="num"><bdi dir="ltr">1</bdi></td>
                          <td className="num"><bdi dir="ltr">{h.covering ? 1 : 0}</bdi></td>
                          <td className="num"><Amount n={pay.rates.session} /></td>
                          <td className="num" />
                          <td className="num"><Amount n={pay.rates.session} /></td>
                        </tr>
                      ))}
                  </Fragment>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th>{t("Total")}</th>
                  <td className="num"><bdi dir="ltr">{pay.totals.sessions}</bdi></td>
                  <td className="num"><bdi dir="ltr">{pay.totals.covered}</bdi></td>
                  <td className="num"><Amount n={pay.totals.sessions_pay} /></td>
                  <td className="num"><Amount n={pay.totals.discussion_pay} /></td>
                  <td className="num"><strong><Amount n={pay.totals.total} /></strong></td>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>
      )}

      {current === "groups" && att && (
        <section className="panel">
          <small className="footnote">
            {t("{v0} of {v1} attendances ({v2}%) over {v3} sessions; {v4} students came to none, {v5} to one, {v6} to all.", {
              v0: att.summary.present,
              v1: att.summary.possible,
              v2: att.summary.rate,
              v3: dates.length,
              v4: att.summary.none,
              v5: att.summary.once,
              v6: att.summary.all,
            })}
          </small>
          <div className="table-wrap">
            <table className="portal-table pay-table">
              <thead>
                <tr>
                  <th>{t("Group")}</th>
                  <th>{t("EUI trainer")}</th>
                  <th>{t("Our coach")}</th>
                  <th className="num">{t("Students")}</th>
                  {dates.map((d) => <th key={d} className="num"><bdi dir="ltr">{day(d)}</bdi></th>)}
                  <th className="num">{t("Rate")}</th>
                </tr>
              </thead>
              <tbody>
                {att.groups.map((g: Row) => (
                  <tr key={g.group}>
                    <td><GroupId id={g.group} /></td>
                    <td dir="auto">{g.trainer || "—"}</td>
                    <td dir="auto">{g.system_coach || "—"}</td>
                    <td className="num"><bdi dir="ltr">{g.students}</bdi></td>
                    {g.present.map((n: number, i: number) => <td key={i} className="num"><bdi dir="ltr">{n}</bdi></td>)}
                    <td className="num"><strong><bdi dir="ltr">{g.rate}%</bdi></strong></td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th colSpan={3}>{t("Total")}</th>
                  <td className="num"><bdi dir="ltr">{att.summary.students}</bdi></td>
                  {att.summary.by_session.map((n: number, i: number) => <td key={i} className="num"><bdi dir="ltr">{n}</bdi></td>)}
                  <td className="num"><strong><bdi dir="ltr">{att.summary.rate}%</bdi></strong></td>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>
      )}

      {current === "students" && att && (
        <section className="panel">
          <div className="portal-gap-tools">
            <label className="field">
              {t("Student")}
              <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("Search by student or group")} />
            </label>
            <div className="chip-row" role="group" aria-label={t("Show")}>
              {(["all", "none", "few", "differs"] as Filter[]).map((k) => (
                <button key={k} type="button" className={"ca-chip" + (filter === k ? " is-on" : "")} aria-pressed={filter === k} onClick={() => setFilter(k)}>
                  {t(k === "all" ? "All" : k === "none" ? "Never came" : k === "few" ? "Came once or twice" : "Status differs")}
                </button>
              ))}
            </div>
          </div>
          <small className="footnote">{t("{v0} students", { v0: students.length })}</small>
          <div className="table-wrap">
            <table className="portal-table pay-table">
              <thead>
                <tr>
                  <th>{t("Student")}</th>
                  <th>{t("Group")}</th>
                  <th>{t("Type")}</th>
                  <th>{t("EUI status")}</th>
                  <th>{t("Our status")}</th>
                  <th className="num">{t("Sessions attended")}</th>
                  {dates.map((d) => <th key={d} className="num"><bdi dir="ltr">{day(d)}</bdi></th>)}
                </tr>
              </thead>
              <tbody>
                {students.map((s) => (
                  <tr key={s.tp}>
                    <td dir="auto">{s.name || <small className="footnote">{t("Not in our system")}</small>}</td>
                    <td><GroupId id={s.group} /></td>
                    <td>{t(s.type === "graduate" ? "University graduate" : "University student")}</td>
                    <td>{t(euiStatus(s.status))}</td>
                    <td>{s.system_status ? t(s.system_status) : "—"}</td>
                    <td className="num"><strong><bdi dir="ltr">{s.count}</bdi></strong></td>
                    {s.present.map((p: number, i: number) => <td key={i} className="num"><bdi dir="ltr">{p ? "✓" : "–"}</bdi></td>)}
                  </tr>
                ))}
                {!students.length && <tr><td colSpan={6 + dates.length}>{t("Nothing in this list.")}</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {current === "differences" && att && (
        <section className="panel">
          <ul>
            <li>{t("{v0} students we closed (withdrawn, revoked or removed) are still active at EUI; {v1} of them came to at least one session.", { v0: att.differences.closed_but_active, v1: att.differences.closed_but_active_attended })}</li>
            <li>{t("{v0} students are active with us but not active at EUI.", { v0: att.differences.active_but_inactive_at_eui })}</li>
            <li>{t("{v0} students are in a different group at EUI.", { v0: att.differences.group_moved.length })}</li>
            <li>{t("{v0} groups have a different coach at EUI.", { v0: att.differences.coach_differs.length })}</li>
            {att.differences.not_in_system > 0 && <li>{t("{v0} students are not in our system.", { v0: att.differences.not_in_system })}</li>}
          </ul>
          {att.differences.group_moved.length > 0 && (
            <div className="table-wrap">
              <table className="portal-table pay-table">
                <thead><tr><th>{t("Student")}</th><th>{t("At EUI")}</th><th>{t("With us")}</th></tr></thead>
                <tbody>
                  {att.differences.group_moved.map((m: Row) => (
                    <tr key={m.id || m.sheet_group + m.system_group}>
                      <td dir="auto">{m.name || "—"}</td>
                      <td><GroupId id={m.sheet_group} /></td>
                      <td><GroupId id={m.system_group} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {att.differences.coach_differs.length > 0 && (
            <div className="table-wrap">
              <table className="portal-table pay-table">
                <thead><tr><th>{t("Group")}</th><th>{t("EUI trainer")}</th><th>{t("Our coach")}</th></tr></thead>
                <tbody>
                  {att.differences.coach_differs.map((c: Row) => (
                    <tr key={c.group}>
                      <td><GroupId id={c.group} /></td>
                      <td dir="auto">{c.eui_trainer}</td>
                      <td dir="auto">{c.system_coach}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </>
  );
}
