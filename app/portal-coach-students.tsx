"use client";

// Each coach's students by where they stand on the ministry portal, for Coach
// Operations and the administrators (see lib/domain/portal-coach-students),
// and the coaches ranked from the furthest behind, as a workbook to download.

import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { useT } from "@/lib/i18n/context";
import { graduateSplit } from "@/lib/domain/portal-figures";
import { toWorkbook } from "@/lib/spreadsheet";
import { slowAfterDays } from "@/lib/domain/portal-coach-students";
import { GroupId } from "./group-tag";

type Row = Record<string, any>;

export function PortalCoachStudents() {
  const t = useT();
  const [data, setData] = useState<Row | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  // Whose groups the per-person table shows (9 December 2026).
  const [who, setWho] = useState<"coordinator" | "coach">("coordinator");

  useEffect(() => {
    fetch("/api/portal-coach-students", { cache: "no-store" })
      .then(async (r) => {
        const v = await r.json().catch(() => null);
        if (!r.ok || !v || v.error) throw new Error(v?.error || "Unable to load the coaches' students.");
        setData(v);
      })
      .catch((e) => setError(e.message));
  }, []);

  if (error) return <div className="panel portal-gap"><small role="alert">{t(error)}</small></div>;
  if (data && !data.sheet) return null;

  const coachName = (c: Row) => c.coach_name || c.coach_id || t("No coach");
  const q = query.trim().toLowerCase();
  const coaches: Row[] = (data?.coaches || []).filter((c: Row) => !q || String(coachName(c)).toLowerCase().includes(q));
  const ranking: Row[] = (data?.ranking || []).filter((c: Row) => !q || String(coachName(c)).toLowerCase().includes(q));
  // Each group's share of graduates (13 November 2026); the search finds a group or its coach.
  const groups: Row[] = (data?.groups || []).filter((g: Row) => !q || String(g.group_id).toLowerCase().includes(q) || String(coachName(g)).toLowerCase().includes(q));
  // Each coordinator's, or coach's, groups with their share of graduates; the search finds a person or a group.
  const people: Row[] = ((who === "coach" ? data?.by_person?.coaches : data?.by_person?.coordinators) || [])
    .map((p: Row) => ({ ...p, groups: p.groups.filter((g: Row) => !q || String(p.person_name ?? "").toLowerCase().includes(q) || String(g.group_id).toLowerCase().includes(q)) }))
    .filter((p: Row) => p.groups.length);
  const personName = (p: Row) => p.person_name || p.person_id || t(who === "coach" ? "No coach" : "No coordinator");
  // Every coach in the workbook, whatever the search.
  function download() {
    const perPerson = (key: "coordinators" | "coaches") =>
      (data?.by_person?.[key] || []).flatMap((p: Row) => [
        { Person: personName({ ...p }), Group: "All groups", Students: p.students, Graduated: p.graduated, "Graduated (%)": p.graduated_pct, "Of them Management & ERP": p.by_track },
        ...p.groups.map((g: Row) => ({ Person: personName({ ...p }), Group: g.group_id, Students: g.students, Graduated: g.graduated, "Graduated (%)": g.graduated_pct, "Of them Management & ERP": g.by_track })),
      ]);
    const file = toWorkbook([
      { name: "Per coordinator and group", rows: perPerson("coordinators") },
      { name: "Per coach and group", rows: perPerson("coaches") },
      {
        name: "Coach ranking",
        rows: (data?.ranking || []).map((c: Row) => ({
          Rank: c.rank,
          Coach: coachName(c),
          Groups: c.groups,
          "Assigned students": c.assigned,
          Started: c.started,
          Graduated: c.graduated,
          "Graduated (%)": c.graduated_pct,
          "Not started": c.not_started,
          "Not on the portal": c.no_status,
          "Not started or not on the portal": c.not_moving,
          "Share of students (%)": c.not_moving_pct,
          "Gigs waiting for the coach": c.waiting,
          [`Waiting over ${slowAfterDays} days`]: c.slow,
          "Longest wait (days)": c.oldest_days ?? "",
        })),
      },
      {
        name: "Graduates per group",
        rows: (data?.groups || []).map((g: Row) => ({
          Group: g.group_id,
          Coach: coachName(g),
          Students: g.assigned,
          Graduated: g.graduated,
          "Graduated (%)": g.graduated_pct,
          Started: g.started,
          "Not started": g.not_started,
          "Not on the portal": g.no_status,
        })),
      },
    ]);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([file as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    a.download = `coach-ranking-${new Date().toISOString().slice(0, 10)}.xlsx`;
    a.click();
  }
  const counts = (c: Row) =>
    [c.assigned, c.started, c.not_started, c.graduated, c.no_status].map((n, i) => (
      <td key={i}><bdi dir="ltr">{n}</bdi></td>
    ));

  return (
    <details className="panel portal-gap">
      <summary>
        {data
          ? t("Coaches' students: {v0} assigned, {v1} started, {v2} not started, {v3} graduated", { v0: data.total.assigned, v1: data.total.started, v2: data.total.not_started, v3: data.total.graduated })
          : t("Coaches' students")}
        {data && data.by_track > 0 && <small className="footnote"> ({graduateSplit(t, data.total.graduated, data.by_track)})</small>}
      </summary>
      {!data ? (
        <small>{t("Loading…")}</small>
      ) : (
        <>
          <small className="footnote">
            {t("From the latest students sheet: each student is counted once, by the portal's Final Status, under the coach of their group in our system (not the portal's coach). No portal status: not on the sheet yet, or the sheet gives no status.")}
          </small>
          <div className="portal-gap-tools">
            <label className="field">
              {t("Coach")}
              <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("Search by coach or group")} />
            </label>
          </div>
          <div className="table-wrap">
            <table className="portal-table">
              <thead>
                <tr>
                  <th>{t("Coach")}</th>
                  <th>{t("Groups")}</th>
                  <th>{t("Assigned students")}</th>
                  <th>{t("Started")}</th>
                  <th>{t("Not started")}</th>
                  <th>{t("Graduated")}</th>
                  <th>{t("No portal status")}</th>
                  <th>{t("Graduated (%)")}</th>
                </tr>
              </thead>
              <tbody>
                {coaches.map((c) => (
                  <tr key={c.coach_id || "none"}>
                    <td><strong>{coachName(c)}</strong></td>
                    <td><bdi dir="ltr">{c.groups}</bdi></td>
                    {counts(c)}
                    <td>
                      <span className="grad-share">
                        <span className="grad-share-bar" aria-hidden="true"><span style={{ inlineSize: c.graduated_pct + "%" }} /></span>
                        <strong><bdi dir="ltr">{c.graduated_pct}%</bdi></strong>
                      </span>
                    </td>
                  </tr>
                ))}
                {!coaches.length && (
                  <tr>
                    <td colSpan={8}>{t("Nothing in this list.")}</td>
                  </tr>
                )}
              </tbody>
              <tfoot>
                <tr>
                  <th>{t("Total")}</th>
                  <td />
                  {counts(data.total)}
                  <td><strong><bdi dir="ltr">{data.total.assigned ? Math.round((data.total.graduated / data.total.assigned) * 100) : 0}%</bdi></strong></td>
                </tr>
              </tfoot>
            </table>
          </div>

          <div className="portal-gap-tools">
            <h3>{t("Graduates per person and group")}</h3>
            <div className="chip-row" role="group" aria-label={t("Whose groups")}>
              {(["coordinator", "coach"] as const).map((k) => (
                <button key={k} type="button" className={"ca-chip" + (who === k ? " is-on" : "")} aria-pressed={who === k} onClick={() => setWho(k)}>
                  {t(k === "coach" ? "By coach" : "By coordinator")}
                </button>
              ))}
            </div>
          </div>
          <small className="footnote">{t("Each person's students who have graduated, group by group, as a share of that group's students. A person's own line is all their groups together. Management & ERP students count as graduates.")}</small>
          <div className="table-wrap">
            <table className="portal-table">
              <thead>
                <tr>
                  <th>{t(who === "coach" ? "Coach" : "Coordinator")}</th>
                  <th>{t("Group")}</th>
                  <th>{t(who === "coach" ? "Coordinator" : "Coach")}</th>
                  <th>{t("Students")}</th>
                  <th>{t("Graduated")}</th>
                  <th>{t("Graduated (%)")}</th>
                </tr>
              </thead>
              {people.map((p) => (
                <tbody key={p.person_id || "none"}>
                  <tr className="is-open">
                    <td><strong>{personName(p)}</strong></td>
                    <td>{t("{v0} groups", { v0: p.groups.length })}</td>
                    <td />
                    <td><bdi dir="ltr">{p.students}</bdi></td>
                    <td>
                      <bdi dir="ltr">{p.graduated}</bdi>
                      {p.by_track > 0 && <small className="footnote"> {t("of them {v0} Management & ERP", { v0: p.by_track })}</small>}
                    </td>
                    <td>
                      <span className="grad-share">
                        <span className="grad-share-bar" aria-hidden="true"><span style={{ inlineSize: p.graduated_pct + "%" }} /></span>
                        <strong><bdi dir="ltr">{p.graduated_pct}%</bdi></strong>
                      </span>
                    </td>
                  </tr>
                  {p.groups.map((g: Row) => (
                    <tr key={g.group_id}>
                      <td />
                      <td><GroupId id={g.group_id} /></td>
                      <td>{(who === "coach" ? g.coordinator_name : g.coach_name) || "—"}</td>
                      <td><bdi dir="ltr">{g.students}</bdi></td>
                      <td>
                        <bdi dir="ltr">{g.graduated}</bdi>
                        {g.by_track > 0 && <small className="footnote"> {t("of them {v0} Management & ERP", { v0: g.by_track })}</small>}
                      </td>
                      <td>
                        <span className="grad-share">
                          <span className="grad-share-bar" aria-hidden="true"><span style={{ inlineSize: g.graduated_pct + "%" }} /></span>
                          <strong><bdi dir="ltr">{g.graduated_pct}%</bdi></strong>
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              ))}
              {!people.length && (
                <tbody>
                  <tr>
                    <td colSpan={6}>{t("Nothing in this list.")}</td>
                  </tr>
                </tbody>
              )}
            </table>
          </div>

          <div className="portal-gap-tools">
            <h3>{t("Graduates per group")}</h3>
          </div>
          <small className="footnote">{t("Each group's students who have graduated on the portal, as a share of the group's students, the highest first.")}</small>
          <div className="table-wrap">
            <table className="portal-table">
              <thead>
                <tr>
                  <th>{t("Group")}</th>
                  <th>{t("Coach")}</th>
                  <th>{t("Students")}</th>
                  <th>{t("Graduated")}</th>
                  <th>{t("Graduated (%)")}</th>
                  <th>{t("Started")}</th>
                  <th>{t("Not started")}</th>
                  <th>{t("No portal status")}</th>
                </tr>
              </thead>
              <tbody>
                {groups.map((g) => (
                  <tr key={g.group_id}>
                    <td><strong><GroupId id={g.group_id} /></strong></td>
                    <td>{coachName(g)}</td>
                    <td><bdi dir="ltr">{g.assigned}</bdi></td>
                    <td><bdi dir="ltr">{g.graduated}</bdi></td>
                    <td>
                      <span className="grad-share">
                        <span className="grad-share-bar" aria-hidden="true"><span style={{ inlineSize: g.graduated_pct + "%" }} /></span>
                        <strong><bdi dir="ltr">{g.graduated_pct}%</bdi></strong>
                      </span>
                    </td>
                    <td><bdi dir="ltr">{g.started}</bdi></td>
                    <td><bdi dir="ltr">{g.not_started}</bdi></td>
                    <td><bdi dir="ltr">{g.no_status}</bdi></td>
                  </tr>
                ))}
                {!groups.length && (
                  <tr>
                    <td colSpan={8}>{t("Nothing in this list.")}</td>
                  </tr>
                )}
              </tbody>
              <tfoot>
                <tr>
                  <th>{t("Total")}</th>
                  <td />
                  <td><bdi dir="ltr">{data.total.assigned}</bdi></td>
                  <td><bdi dir="ltr">{data.total.graduated}</bdi></td>
                  <td><strong><bdi dir="ltr">{data.total.assigned ? Math.round((data.total.graduated / data.total.assigned) * 100) : 0}%</bdi></strong></td>
                  <td><bdi dir="ltr">{data.total.started}</bdi></td>
                  <td><bdi dir="ltr">{data.total.not_started}</bdi></td>
                  <td><bdi dir="ltr">{data.total.no_status}</bdi></td>
                </tr>
              </tfoot>
            </table>
          </div>

          <div className="portal-gap-tools">
            <h3>{t("Coaches ranked, furthest behind first")}</h3>
            <button type="button" className="small-btn" onClick={download} disabled={!(data.ranking || []).length}>
              <Download size={14} /> {t("Download the ranking and graduates per group (Excel)")}
            </button>
          </div>
          <small className="footnote">
            {t(
              "Rank 1 is the coach furthest behind. Two measures, each ranking the coaches on its own: the share of their students not started on the portal or not on its students sheet yet, and their students' gigs waiting for the coach's decision for more than {v0} days. The overall rank adds the two, so neither outweighs the other.",
              { v0: slowAfterDays },
            )}
          </small>
          <div className="table-wrap">
            <table className="portal-table">
              <thead>
                <tr>
                  <th>{t("Rank")}</th>
                  <th>{t("Coach")}</th>
                  <th>{t("Assigned students")}</th>
                  <th>{t("Not started or not on the portal")}</th>
                  <th>{t("Share of students")}</th>
                  <th>{t("Gigs waiting for the coach")}</th>
                  <th>{t("Waiting over {v0} days", { v0: slowAfterDays })}</th>
                  <th>{t("Longest wait (days)")}</th>
                </tr>
              </thead>
              <tbody>
                {ranking.map((c) => (
                  <tr key={c.coach_id}>
                    <td><strong><bdi dir="ltr">{c.rank}</bdi></strong></td>
                    <td><strong>{coachName(c)}</strong></td>
                    <td><bdi dir="ltr">{c.assigned}</bdi></td>
                    <td><bdi dir="ltr">{c.not_moving}</bdi></td>
                    <td><bdi dir="ltr">{c.not_moving_pct}%</bdi></td>
                    <td><bdi dir="ltr">{c.waiting}</bdi></td>
                    <td><bdi dir="ltr">{c.slow}</bdi></td>
                    <td><bdi dir="ltr">{c.oldest_days ?? "—"}</bdi></td>
                  </tr>
                ))}
                {!ranking.length && (
                  <tr>
                    <td colSpan={8}>{t("Nothing in this list.")}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </details>
  );
}
