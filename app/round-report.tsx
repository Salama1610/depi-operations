"use client";

// The post-round report, for the administrators only (12 December 2026; see
// app/api/round-report and lib/domain/round-report). The words of the report
// are its own, in English; only the page around them is translated.

import { useEffect, useState } from "react";
import { useT } from "@/lib/i18n/context";

type Row = Record<string, any>;

// A column of figures reads better against its edge: the headings below name those columns.
const figureHeads = /^(#|total|paid|students|graduates|rate|share|count|open|total \(egp\)|share of 2,800)$/i;

function Block({ b }: { b: Row }) {
  if (b.type === "heading") return <h3>{b.text}</h3>;
  if (b.type === "text") return <p className="report-text">{b.text}</p>;
  if (b.type === "note") return <p className="report-note">{b.text}</p>;
  if (b.type === "list") {
    const Tag = b.ordered ? "ol" : "ul";
    return (
      <Tag>
        {b.items.map((i: string, n: number) => (
          <li key={n}>{i}</li>
        ))}
      </Tag>
    );
  }
  return (
    <div className="table-wrap">
      <table className="portal-table report-table">
        <thead>
          <tr>
            {b.head.map((h: string, i: number) => (
              <th key={i} className={figureHeads.test(h) ? "num" : undefined}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {b.rows.map((r: string[], n: number) => (
            <tr key={n}>
              {r.map((c, i) => (
                <td key={i} className={figureHeads.test(b.head[i]) ? "num" : undefined}>{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function RoundReport() {
  const t = useT();
  const [data, setData] = useState<Row | null>(null);
  const [error, setError] = useState("");
  const [which, setWhich] = useState(0);
  const [shown, setShown] = useState("");

  useEffect(() => {
    fetch("/api/round-report", { cache: "no-store" })
      .then(async (r) => {
        const v = await r.json().catch(() => null);
        if (!r.ok || !v || v.error) throw new Error(v?.error || "Unable to load the report.");
        setData(v);
      })
      .catch((e) => setError(e.message));
  }, []);

  if (error) return <div className="panel"><small role="alert">{t(error)}</small></div>;
  if (!data) return <div className="panel"><small>{t("Loading…")}</small></div>;
  const reports: Row[] = data.reports || [];
  if (!reports.length) return <div className="panel"><p className="footnote">{t("No report has been added yet.")}</p></div>;
  const report = reports[Math.min(which, reports.length - 1)];
  const sections: Row[] = report.sections;
  // One section at a time, or all of them in a row.
  const open = shown === "all" ? "all" : sections.some((s) => s.id === shown) ? shown : sections[0].id;

  return (
    <div className="report-view" dir="ltr">
      <section className="panel">
        <h2>{report.title}</h2>
        {report.subtitle && <p className="report-text">{report.subtitle}</p>}
        <small className="footnote" dir="auto">{t("Only the administrators can see this report.")}</small>
        {reports.length > 1 && (
          <label className="field">
            {t("Report")}
            <select value={which} onChange={(e) => (setWhich(Number(e.target.value)), setShown(""))}>
              {reports.map((r, i) => (
                <option key={r.key} value={i}>{r.title}</option>
              ))}
            </select>
          </label>
        )}
        <div className="chip-row" role="group" aria-label={t("Sections")}>
          {sections.map((s) => (
            <button key={s.id} type="button" className={"ca-chip" + (open === s.id ? " is-on" : "")} aria-pressed={open === s.id} onClick={() => setShown(s.id)}>
              {s.title}
            </button>
          ))}
          <button type="button" className={"ca-chip" + (open === "all" ? " is-on" : "")} aria-pressed={open === "all"} onClick={() => setShown("all")}>
            {t("All sections")}
          </button>
        </div>
      </section>
      {sections
        .filter((s) => open === "all" || s.id === open)
        .map((s) => (
          <section className="panel" key={s.id} id={s.id}>
            <h2>{s.title}</h2>
            {s.blocks.map((b: Row, i: number) => (
              <Block key={i} b={b} />
            ))}
          </section>
        ))}
      {report.source && <small className="footnote">{report.source}</small>}
    </div>
  );
}
