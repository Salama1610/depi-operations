"use client";

// The post-round report, for the administrators only (12 December 2026; see
// app/api/round-report and lib/domain/round-report). The words of the report
// are its own, in English; only the page around them is translated.
//
// 28 December 2026 (the owner: "this looks bad"): the page had no inner
// padding, twelve section buttons wrapped onto three rows, and "Met" and
// "Missed" read like any other word. Now a header, a contents rail beside one
// reading column (a strip on a phone), and a coloured chip for a Status cell.
// The chip only adds colour to words that are still there.

import { useEffect, useState } from "react";
import { ArrowUpRight, Lock, Printer } from "lucide-react";
import { useT } from "@/lib/i18n/context";
import { FollowupState, openModule } from "./followup-ui";
import { failureText } from "@/lib/domain/followup-lists";
import { reportStatusTone } from "@/lib/domain/round-report";

type Row = Record<string, any>;

// A column of figures reads better against its edge: the headings below name those columns.
const figureHeads = /^(#|total|paid|students|graduates|rate|share|count|open|total \(egp\)|share of 2,800)$/i;

// A Status column gets a chip; any other cell is its own words.
function Cell({ head, text }: { head: string; text: string }) {
  if (text && /^status$/i.test(head.trim())) return <span className={"report-status is-" + reportStatusTone(text)}>{text}</span>;
  return <>{text}</>;
}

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
                <td key={i} className={[figureHeads.test(b.head[i]) ? "num" : "", c.length <= 18 ? "short" : ""].filter(Boolean).join(" ") || undefined}>
                  <Cell head={b.head[i]} text={c} />
                </td>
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

  function load() {
    setError("");
    fetch("/api/round-report", { cache: "no-store" })
      .then(async (r) => {
        const v = await r.json().catch(() => null);
        if (!r.ok || !v || v.error) throw new Error(v?.error || "Unable to load the report.");
        setData(v);
      })
      .catch((e) => setError(failureText(e)));
  }
  useEffect(() => {
    load();
  }, []);

  // The browser's own print, with the console around the report hidden for
  // the printout (globals.css, body.print-report). It prints the sections on
  // screen: "All sections" first for the whole report (25 December 2026).
  function print() {
    document.body.classList.add("print-report");
    const done = () => {
      document.body.classList.remove("print-report");
      window.removeEventListener("afterprint", done);
    };
    window.addEventListener("afterprint", done);
    window.print();
  }

  if (error) return <div className="panel"><FollowupState kind="error" title={t("The report could not be loaded.")} text={t(error)} onRetry={load} /></div>;
  if (!data) return <div className="panel"><FollowupState kind="loading" title={t("Loading the report…")} /></div>;
  const reports: Row[] = data.reports || [];
  if (!reports.length) return <div className="panel"><p className="footnote">{t("No report has been added yet.")}</p></div>;
  const report = reports[Math.min(which, reports.length - 1)];
  const sections: Row[] = report.sections;
  // One section at a time, or all of them in a row.
  const open = shown === "all" ? "all" : sections.some((s) => s.id === shown) ? shown : sections[0].id;

  // The page around the report follows the reader's language and direction;
  // the report's own words are English, so only they are set left to right
  // (25 December 2026; the whole view used to be, the Arabic parts included).
  return (
    <div className="report-view">
      <section className="panel report-head">
        <div className="report-head-row">
          <div className="report-head-text">
            <h2 dir="ltr">{report.title}</h2>
            {report.subtitle && <p className="report-subtitle" dir="ltr">{report.subtitle}</p>}
          </div>
          <div className="report-actions">
            <button type="button" className="small-btn" onClick={print}>
              <Printer size={14} aria-hidden="true" /> {t("Print")}
            </button>
            <a className="small-btn" href="/round-payments" onClick={(e) => openModule("round-payments", e)}>
              {t("Open Round payments")} <ArrowUpRight size={14} aria-hidden="true" className="flip-rtl" />
            </a>
          </div>
        </div>
        <span className="report-lock">
          <Lock size={13} aria-hidden="true" /> {t("Only the administrators can see this report.")}
        </span>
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
      </section>
      <div className="report-layout">
        <nav className="report-nav" aria-label={t("Sections")}>
          {sections.map((s) => (
            <button key={s.id} type="button" className={open === s.id ? "is-on" : undefined} aria-pressed={open === s.id} onClick={() => setShown(s.id)}>
              <bdi>{s.title}</bdi>
            </button>
          ))}
          <button type="button" className={"report-nav-all" + (open === "all" ? " is-on" : "")} aria-pressed={open === "all"} onClick={() => setShown("all")}>
            {t("All sections")}
          </button>
          <small className="footnote report-print-hint">{t("Print prints the sections shown. Choose All sections first for the whole report.")}</small>
        </nav>
        <div className="report-main">
          {sections
            .filter((s) => open === "all" || s.id === open)
            .map((s) => (
              <section className="panel report-body" key={s.id} id={s.id} dir="ltr">
                <h2>{s.title}</h2>
                {s.blocks.map((b: Row, i: number) => (
                  <Block key={i} b={b} />
                ))}
              </section>
            ))}
          {report.source && <small className="footnote report-source" dir="ltr">{report.source}</small>}
        </div>
      </div>
    </div>
  );
}
