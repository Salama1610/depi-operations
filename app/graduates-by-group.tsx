"use client";

// Each coordinator's and each coach's share of graduates, group by group, at the
// reader's own level (11 December 2026; see app/api/graduate-groups): every
// coordinator and coach for Coach Operations and the leaders, the groups one
// supervises or coordinates, or the groups a coach coaches, for them.

import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { useT } from "@/lib/i18n/context";
import { toWorkbook } from "@/lib/spreadsheet";
import { GroupId } from "./group-tag";

type Row = Record<string, any>;

function Share({ pct }: { pct: number }) {
  return (
    <span className="grad-share">
      <span className="grad-share-bar" aria-hidden="true"><span style={{ inlineSize: pct + "%" }} /></span>
      <strong><bdi dir="ltr">{pct}%</bdi></strong>
    </span>
  );
}

/** `startOpen` is whether the table opens expanded. It starts closed everywhere (25 December 2026): the table is a second job on the page. */
export function GraduatesByGroup({ startOpen = false }: { startOpen?: boolean }) {
  const t = useT();
  const [data, setData] = useState<Row | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<"coordinator" | "coach" | null>(null);

  useEffect(() => {
    fetch("/api/graduate-groups", { cache: "no-store" })
      .then(async (r) => {
        const v = await r.json().catch(() => null);
        if (!r.ok || !v || v.error) throw new Error(v?.error || "Unable to load the graduates per group.");
        setData(v);
      })
      .catch((e) => setError(e.message));
  }, []);

  if (error) return <div className="panel portal-gap"><small role="alert">{t(error)}</small></div>;
  if (data && !data.sheet) return null;

  // A coach has one table, theirs; the others choose between coordinators and coaches.
  const who: "coordinator" | "coach" = data?.coach_only ? "coach" : picked || data?.opens || "coordinator";
  const q = query.trim().toLowerCase();
  const everyone: Row[] = (who === "coach" ? data?.by_person?.coaches : data?.by_person?.coordinators) || [];
  const personName = (p: Row, as = who) => p.person_name || p.person_id || t(as === "coach" ? "No coach" : "No coordinator");
  // The search finds a person or a group.
  const people: Row[] = everyone
    .map((p) => ({ ...p, groups: p.groups.filter((g: Row) => !q || String(p.person_name ?? "").toLowerCase().includes(q) || String(g.group_id).toLowerCase().includes(q)) }))
    .filter((p) => p.groups.length);
  const groupCount = everyone.reduce((n, p) => n + p.groups.length, 0);
  const note = (n: number) => (n > 0 ? <small className="footnote"> {t("of them {v0} Management & ERP", { v0: n })}</small> : null);

  // Every coordinator and coach the reader may see, whatever the search.
  function download() {
    const perPerson = (key: "coordinators" | "coaches") =>
      (data?.by_person?.[key] || []).flatMap((p: Row) => [
        { Person: personName(p, key === "coaches" ? "coach" : "coordinator"), Group: "All groups", Students: p.students, Graduated: p.graduated, "Graduated (%)": p.graduated_pct, "Of them Management & ERP": p.by_track },
        ...p.groups.map((g: Row) => ({ Person: personName(p, key === "coaches" ? "coach" : "coordinator"), Group: g.group_id, Students: g.students, Graduated: g.graduated, "Graduated (%)": g.graduated_pct, "Of them Management & ERP": g.by_track })),
      ]);
    const file = toWorkbook(
      data?.coach_only
        ? [{ name: "Graduates per group", rows: perPerson("coaches") }]
        : [
            { name: "Per coordinator and group", rows: perPerson("coordinators") },
            { name: "Per coach and group", rows: perPerson("coaches") },
          ],
    );
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([file as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    a.download = `graduates-per-group-${new Date().toISOString().slice(0, 10)}.xlsx`;
    a.click();
  }

  return (
    <details className="panel portal-gap" open={startOpen}>
      <summary>{t(data?.coach_only ? "Graduates per group" : "Graduates per person and group")}</summary>
      {!data ? (
        <small>{t("Loading…")}</small>
      ) : (
        <>
          <small className="footnote">
            {t("Each person's students who have graduated, group by group, as a share of that group's students. A person's own line is all their groups together. Management & ERP students count as graduates.")}
            {data.own && <> {t("Your own groups only.")}</>}
          </small>
          <div className="portal-gap-tools">
            {!data.coach_only && (
              <div className="chip-row" role="group" aria-label={t("Whose groups")}>
                {(["coordinator", "coach"] as const).map((k) => (
                  <button key={k} type="button" className={"ca-chip" + (who === k ? " is-on" : "")} aria-pressed={who === k} onClick={() => setPicked(k)}>
                    {t(k === "coach" ? "By coach" : "By coordinator")}
                  </button>
                ))}
              </div>
            )}
            {groupCount > 8 && (
              <label className="field">
                {t(who === "coach" ? "Coach" : "Coordinator")}
                <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("Search by person or group")} />
              </label>
            )}
            <button type="button" className="small-btn" onClick={download} disabled={!groupCount}>
              <Download size={14} /> {t("Download graduates per group (Excel)")}
            </button>
          </div>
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
                    <td><bdi dir="ltr">{p.graduated}</bdi>{note(p.by_track)}</td>
                    <td><Share pct={p.graduated_pct} /></td>
                  </tr>
                  {p.groups.map((g: Row) => (
                    <tr key={g.group_id}>
                      <td />
                      <td><GroupId id={g.group_id} /></td>
                      <td>{(who === "coach" ? g.coordinator_name : g.coach_name) || "—"}</td>
                      <td><bdi dir="ltr">{g.students}</bdi></td>
                      <td><bdi dir="ltr">{g.graduated}</bdi>{note(g.by_track)}</td>
                      <td><Share pct={g.graduated_pct} /></td>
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
        </>
      )}
    </details>
  );
}
