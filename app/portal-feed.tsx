"use client";

// The Portal feed panel on the Gigs portal view (31 December 2026, v2 design
// 6c). The two portal sheets are uploaded about eight times on an upload day
// by several leaders, and nobody could tell how old the data was, whether
// someone had just uploaded the same file, what an upload changed, or whether
// the two sheets belong together. This panel answers those four from what is
// already stored: the sheets in use, the activity log's upload entries, and
// the answer the upload already returns. It changes nothing on the server:
// the upload is still the page's own begin / chunk / commit flow.

import { useEffect, useRef, useState } from "react";
import { FilesIcon, History, ListChecks, TriangleAlert, CircleCheck, Info, Copy } from "lucide-react";
import { useT } from "@/lib/i18n/context";
import { freshnessOf } from "@/lib/domain/data-freshness";
import { changeFeed, sheetsApart, type FeedLine, type FileCheck, type HistoryLine, type PortalTotals } from "@/lib/domain/portal-feed";
import type { PortalSheet } from "@/lib/domain/portal-sheets";
import { FreshChip, refreshPortalStamps, useAsOfText, type PortalStamps } from "./data-freshness";

type Row = Record<string, any>;

/** One applied upload, kept on the page until the person clears the list. */
export type AppliedUpload = { sheet: PortalSheet; fileName: string; done: Row; before: PortalTotals | null; after: PortalTotals | null };

const sheetName = (sheet: PortalSheet | null) => (sheet === "students" ? "Students sheet" : sheet === "gigs" ? "Gigs sheet" : "Portal sheet");

function LineIcon({ tone }: { tone: FeedLine["tone"] }) {
  if (tone === "good") return <CircleCheck size={15} aria-hidden="true" />;
  if (tone === "warn") return <TriangleAlert size={15} aria-hidden="true" />;
  return <Info size={15} aria-hidden="true" />;
}

/** "The gigs sheet is 9 hours older than the students sheet": only over the amber limit. */
export function SheetsApartNotice({ studentsAt, gigsAt }: { studentsAt: unknown; gigsAt: unknown }) {
  const t = useT();
  const apart = sheetsApart(studentsAt, gigsAt);
  if (!apart) return null;
  const text =
    apart.older === "gigs"
      ? apart.hours >= 48
        ? t("The gigs sheet is {v0} days older than the students sheet. Figures that read both may not agree until it is uploaded again.", { v0: apart.days })
        : t("The gigs sheet is {v0} hours older than the students sheet. Figures that read both may not agree until it is uploaded again.", { v0: apart.hours })
      : apart.hours >= 48
        ? t("The students sheet is {v0} days older than the gigs sheet. Figures that read both may not agree until it is uploaded again.", { v0: apart.days })
        : t("The students sheet is {v0} hours older than the gigs sheet. Figures that read both may not agree until it is uploaded again.", { v0: apart.hours });
  return (
    <div className="info-box portal-notice feed-apart" role="note">
      <TriangleAlert size={16} aria-hidden="true" /> <span>{text}</span>
    </div>
  );
}

/**
 * Before applying: the chosen file against the sheet in use. "This looks
 * identical to the last upload" when nothing the screens read differs; the
 * changes otherwise. Apply stays available either way.
 */
export function DuplicateNotice({ check }: { check: FileCheck | null }) {
  const t = useT();
  if (!check || check.rowsInUse === null) return null;
  if (check.identical)
    return (
      <div className="feed-dup is-same" role="status">
        <Copy size={16} aria-hidden="true" />
        <span>
          <strong>{t("This looks identical to the last upload ({v0} rows, no changes).", { v0: check.rowsFile })}</strong>{" "}
          {t("Nothing needs uploading. You can still apply it.")}
          {check.sheet === "gigs" && <small className="feed-dup-note">{t("Compared by each student's gig counts: a change to a gig's title alone is not seen.")}</small>}
        </span>
      </div>
    );
  return (
    <div className="feed-dup" role="status">
      <ListChecks size={16} aria-hidden="true" />
      <span>
        {check.sheet === "students"
          ? t("Against the sheet in use: {v0} new students, {v1} gone, {v2} with other figures ({v3} rows now, {v4} in use).", { v0: check.added, v1: check.gone, v2: check.changed, v3: check.rowsFile, v4: check.rowsInUse })
          : t("Against the sheet in use: {v0} rows now, {v1} in use; the gigs of {v2} students changed.", { v0: check.rowsFile, v1: check.rowsInUse, v2: check.changed })}
        {check.approved && check.approved.inUse !== check.approved.file && (
          <small className="feed-dup-note">{t("Approved on the portal: {v0} → {v1}.", { v0: check.approved.inUse, v1: check.approved.file })}</small>
        )}
        {check.sameName && <small className="feed-dup-note">{t("The file has the same name as the sheet in use.")}</small>}
      </span>
    </div>
  );
}

/** After applying: what each upload changed, newest first. */
export function WhatChanged({ applied, onClear }: { applied: AppliedUpload[]; onClear?: () => void }) {
  const t = useT();
  if (!applied.length) return null;
  return (
    <section className="feed-changed" aria-labelledby="feed-changed-title">
      <div className="feed-head">
        <h4 id="feed-changed-title">{t("What changed")}</h4>
        {onClear && (
          <button type="button" className="text-link" onClick={onClear}>
            {t("Clear")}
          </button>
        )}
      </div>
      {[...applied].reverse().map((a, i) => (
        <div className="feed-applied" key={i}>
          <strong>
            {t(sheetName(a.sheet))}
            {a.fileName ? <small className="feed-file"> · <bdi>{a.fileName}</bdi></small> : null}
          </strong>
          <ul>
            {changeFeed(a.sheet, a.done, a.before, a.after).map((l, n) => (
              <li key={n} className={"feed-line is-" + l.tone}>
                <LineIcon tone={l.tone} />
                <span>{t(l.key, l.values)}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

/** The last uploads, read from the activity log. */
export function UploadHistory({ history, days, now }: { history: HistoryLine[] | undefined; days?: number; now: number }) {
  const t = useT();
  const asOfText = useAsOfText();
  if (!history) return null;
  return (
    <section className="feed-history" aria-labelledby="feed-history-title">
      <div className="feed-head">
        <h4 id="feed-history-title">
          <History size={15} aria-hidden="true" /> {t("Upload history")}
        </h4>
        <small>{t("The last {v0} days, newest first", { v0: days || 30 })}</small>
      </div>
      {!history.length ? (
        <p className="footnote">{t("No upload in the last {v0} days.", { v0: days || 30 })}</p>
      ) : (
        <div className="table-wrap">
          <table className="portal-table feed-table">
            <thead>
              <tr>
                <th>{t("When")}</th>
                <th>{t("Who")}</th>
                <th>{t("Sheet")}</th>
                <th>{t("Rows")}</th>
                <th>{t("Changes")}</th>
              </tr>
            </thead>
            <tbody>
              {history.map((h, i) => (
                <tr key={h.at + i}>
                  <td>
                    {asOfText(h.at, now)}
                    {/* The age beside today's times only: "12:00 yesterday" says it already. */}
                    {Number(freshnessOf(h.at, now).hours) < 12 && <small className="table-subline">{t(freshnessOf(h.at, now).key, freshnessOf(h.at, now).values)}</small>}
                  </td>
                  <td>{h.by || "—"}</td>
                  <td>
                    {t(sheetName(h.sheet))}
                    {h.file && <small className="table-subline"><bdi>{h.file}</bdi></small>}
                  </td>
                  <td><bdi dir="ltr">{h.rows ?? "—"}</bdi></td>
                  <td>
                    {h.first
                      ? t("First upload")
                      : h.added === null
                        ? <span title={t("Uploads before 25 December 2026 did not record what they changed.")}>—</span>
                        : !h.added && !h.gone
                          ? t("No rows added or gone")
                          : h.added && h.gone
                            ? t("+{v0} new · −{v1} gone", { v0: h.added, v1: h.gone })
                            : h.added
                              ? t("+{v0} new", { v0: h.added })
                              : t("−{v0} gone", { v0: h.gone ?? 0 })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** Each sheet in use: when, by whom, how fresh. */
function SheetRow({ sheet, stamp, now }: { sheet: PortalSheet; stamp: PortalStamps["students"]; now: number }) {
  const t = useT();
  const asOfText = useAsOfText();
  const f = freshnessOf(stamp?.at, now);
  return (
    <div className={"feed-sheet is-" + f.state}>
      <span className="feed-sheet-name">
        <FilesIcon size={15} aria-hidden="true" /> {t(sheetName(sheet))}
      </span>
      <span>
        {stamp?.at
          ? stamp.by
            ? t("{v0} · {v1} by {v2}", { v0: asOfText(stamp.at, now), v1: t(f.key, f.values), v2: stamp.by })
            : t("{v0} · {v1}", { v0: asOfText(stamp.at, now), v1: t(f.key, f.values) })
          : t("Not uploaded yet")}
        {stamp?.rows ? <small className="feed-rows">{t("{v0} rows", { v0: stamp.rows })}</small> : null}
      </span>
      <FreshChip at={stamp?.at} now={now} />
    </div>
  );
}

/**
 * The panel as drawn from its data (what /api/portal-feed?history=1 answered
 * and the uploads applied on this page), so a test can draw it without a server.
 */
export function PortalFeedView({
  info,
  now,
  applied = [],
  onClear,
  onChooseBoth,
  busy = false,
}: {
  info: PortalStamps | null;
  now: number;
  applied?: AppliedUpload[];
  onClear?: () => void;
  /** Both files at once: the page applies the students sheet, then the gigs sheet. */
  onChooseBoth?: (files: File[]) => void;
  busy?: boolean;
}) {
  const t = useT();
  if (!info || !info.shown) return null;
  return (
    <section className="panel portal-feed" aria-labelledby="portal-feed-title">
      <div className="feed-head">
        <h3 id="portal-feed-title">{t("Portal feed")}</h3>
        {onChooseBoth && info.canUpload && (
          <label className={"small-btn portal-file" + (busy ? " is-disabled" : "")}>
            <FilesIcon size={15} aria-hidden="true" /> {t("Choose both files")}
            <input
              type="file"
              className="sr-only"
              accept=".xlsx,.csv"
              multiple
              aria-label={t("Choose the students sheet and the gigs sheet together")}
              disabled={busy}
              onChange={(e) => {
                const files = Array.from(e.target.files || []);
                e.target.value = "";
                if (files.length) onChooseBoth(files);
              }}
            />
          </label>
        )}
      </div>
      <p className="footnote">{t("The two sheets from the ministry portal: how old each one is, what the last uploads changed, and who uploaded them.")}</p>
      <div className="feed-sheets">
        <SheetRow sheet="students" stamp={info.students} now={now} />
        <SheetRow sheet="gigs" stamp={info.gigs} now={now} />
      </div>
      <SheetsApartNotice studentsAt={info.students?.at} gigsAt={info.gigs?.at} />
      <WhatChanged applied={applied} onClear={onClear} />
      <UploadHistory history={info.history} days={info.historyDays} now={now} />
    </section>
  );
}

/** The panel, reading the history itself; read again when `version` changes (after each upload). */
export function PortalFeed({ version, applied, onClear, onChooseBoth, busy }: { version: string; applied: AppliedUpload[]; onClear: () => void; onChooseBoth?: (files: File[]) => void; busy?: boolean }) {
  const [info, setInfo] = useState<PortalStamps | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const first = useRef(true);
  useEffect(() => {
    let live = true;
    fetch("/api/portal-feed?history=1", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((v) => {
        if (!live) return;
        setInfo(v && !v.error ? v : null);
        setNow(Date.now());
      })
      .catch(() => {});
    // The other lines on the page (and other tabs) read the new times too.
    if (!first.current) refreshPortalStamps();
    first.current = false;
    const tick = window.setInterval(() => setNow(Date.now()), 60000);
    return () => {
      live = false;
      window.clearInterval(tick);
    };
  }, [version]);
  return <PortalFeedView info={info} now={now} applied={applied} onClear={onClear} onChooseBoth={onChooseBoth} busy={busy} />;
}
