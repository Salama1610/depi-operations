"use client";

// The Gigs portal view: the DEPI portal's students and gigs sheets, the
// cohort's official record. Leaders upload both, several times a day; each
// upload replaces the last. Everyone who opens the view sees the cohort as the
// portal has it, linked to our students, with each student's gigs a click
// away. Coordinators see their own linked students.

import { useEffect, useMemo, useState } from "react";
import { Download, ExternalLink, RefreshCw, Link2 } from "lucide-react";
import { useLocale, useT } from "@/lib/i18n/context";
import { SearchableSelect } from "@/components/searchable-select";
import { QcThread } from "@/components/qc-thread";
import { PortalGap } from "./portal-gap";
import { PortalCoachStudents } from "./portal-coach-students";
import { GraduatesByGroup } from "./graduates-by-group";
import { SheetUploadButton } from "./sheet-upload-button";
import { readSheet, toWorkbook } from "@/lib/spreadsheet";
import { mappingProblems, portalMappingFor, nationalIdColumn, type PortalSheet } from "@/lib/domain/portal-sheets";
import { safeHref } from "@/lib/safe-href";
import { proofHref } from "@/lib/portal-proof-link";
import { GroupId } from "./group-tag";
// The Portal feed and the freshness line (31 December 2026, v2 design 6c).
import { PortalFreshness } from "./data-freshness";
import { DuplicateNotice, PortalFeed, type AppliedUpload } from "./portal-feed";
import { compareGigsFile, compareStudentsFile, mappedRows, portalTotals, sheetKindOf } from "@/lib/domain/portal-feed";

type Row = Record<string, any>;
type Draft = { sheet: PortalSheet; fileName: string; headers: string[]; rows: Row[]; mapping: Record<string, string>; nidColumn: string | null };
// An upload whose rows are all in, waiting for the person's yes: it would take
// records away from the sheet in use (25 December 2026).
// `inUse` is the sheet the reasons were worked out against: "Replace anyway"
// sends it back, so a yes never applies to a sheet the person was not shown.
// For a gigs file the students sheet in use goes with it: the file is measured against both.
type Held = { batch: string; sheet: PortalSheet; changes: Row; reasons: { code: string; text: string }[]; inUse: string | null; studentsInUse: string | null; changed?: boolean };

const CHUNK = 800;

/** Posts to the portal API; `failed` is the caller's translated fallback. */
async function call(body: Row, failed: string) {
  const r = await fetch("/api/portal", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  // A gateway error page is HTML; it must not surface as a parser message.
  const v = await r.json().catch(() => null);
  if (!r.ok || !v || v.error) {
    // The answer goes with the error: a refusal can carry figures to show.
    const refusal: Error & { answer?: Row | null } = new Error(v?.error || failed);
    refusal.answer = v;
    throw refusal;
  }
  return v;
}

/**
 * Possible duplicates in the gigs sheet, for review: one proof used on more
 * than one row, and one link entered more than once on the same day. A link
 * repeated on different days is a repeat sale, not a duplicate. Nothing is
 * removed from here.
 */
function PortalDuplicates() {
  const t = useT();
  const [data, setData] = useState<Row | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  async function load() {
    setError("");
    try {
      const r = await fetch("/api/portal?duplicates=1", { cache: "no-store" });
      const v = await r.json().catch(() => null);
      if (!r.ok || !v || v.error) throw new Error(v?.error || t("Unable to check for duplicates."));
      setData(v);
    } catch (e: any) {
      setError(e.message);
    }
  }
  const people = (list: Row[]) => list.map((s) => s.name).join(" · ");
  const cluster = (rows: Row[], empty: string) =>
    !rows.length ? (
      <p className="footnote">{t(empty)}</p>
    ) : (
      <table className="portal-gigs">
        <thead>
          <tr><th>{t("Link")}</th><th>{t("Date")}</th><th>{t("Students")}</th><th>{t("Gig IDs")}</th><th>{t("Rows")}</th></tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.link + (r.day || "")}>
              <td><a className="text-link" href={proofHref(r.link)} target="_blank" rel="noreferrer" dir="ltr">{r.link.length > 70 ? r.link.slice(0, 70) + "…" : r.link}</a></td>
              <td>{r.day || "—"}</td>
              <td><bdi>{people(r.students)}</bdi></td>
              <td dir="ltr">{(r.gig_ids || []).join(", ")}</td>
              <td>{r.count}</td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  return (
    <details
      className="portal-duplicates"
      open={open}
      onToggle={(e) => {
        const next = (e.target as HTMLDetailsElement).open;
        setOpen(next);
        if (next && !data) load();
      }}
    >
      <summary>{t("Possible duplicates in the gigs sheet")}</summary>
      {error ? (
        <small role="alert">{t(error)}</small>
      ) : !data ? (
        <small>{t("Loading…")}</small>
      ) : (
        <>
          <p className="footnote">{t("A gig is flagged when its proof is used on another row, or when its link is entered again on the same day. The same link on different days is a repeat sale and is not flagged.")}</p>
          <h3>{t("The same proof on more than one row ({v0})", { v0: data.proofs.length })}</h3>
          {cluster(data.proofs, "No proof is used twice.")}
          <h3>{t("A student entering the same link twice on one day ({v0})", { v0: data.repeats.length })}</h3>
          {!data.repeats.length ? (
            <p className="footnote">{t("No student enters the same link twice on one day.")}</p>
          ) : (
            <table className="portal-gigs">
              <thead>
                <tr><th>{t("Student")}</th><th>{t("Link")}</th><th>{t("Date")}</th><th>{t("Gig IDs")}</th><th>{t("Portal status")}</th><th>{t("Times")}</th></tr>
              </thead>
              <tbody>
                {data.repeats.slice(0, 200).map((r: Row) => (
                  <tr key={r.portal_id + r.link + r.day}>
                    <td><bdi>{r.name}</bdi></td>
                    <td><a className="text-link" href={proofHref(r.link)} target="_blank" rel="noreferrer" dir="ltr">{r.link.length > 70 ? r.link.slice(0, 70) + "…" : r.link}</a></td>
                    <td>{r.day}</td>
                    <td dir="ltr">{(r.gig_ids || []).join(", ")}</td>
                    <td>{(r.statuses || []).map((x: string) => t(x)).join(" · ")}</td>
                    <td>{r.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <h3>{t("Several students entering the same link on one day ({v0})", { v0: data.shared.length })}</h3>
          {cluster(data.shared, "No link is entered by several students on one day.")}
        </>
      )}
    </details>
  );
}

export function PortalView({ staffName }: { staffName: (id: string) => string }) {
  const t = useT();
  // Dates in the page's language, with Latin digits like the rest of the app.
  const tag = useLocale() === "ar" ? "ar-EG-u-nu-latn" : "en-GB";
  const [data, setData] = useState<Row | null>(null);
  const [error, setError] = useState("");
  // The last read of the sheets failed: the error then offers a retry (25 December 2026).
  const [loadFailed, setLoadFailed] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [progress, setProgress] = useState<{ sent: number; total: number } | null>(null);
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState({ final: "All", type: "All", link: "All", provider: "All" });
  const [open, setOpen] = useState<string | null>(null);
  const [gigs, setGigs] = useState<Record<string, Row[]>>({});
  const [gigErrors, setGigErrors] = useState<Record<string, string>>({});
  const [shown, setShown] = useState(100);
  const [held, setHeld] = useState<Held | null>(null);
  const [releaseAsked, setReleaseAsked] = useState(false);
  const [releaseChanged, setReleaseChanged] = useState(false);
  const [busy, setBusy] = useState(false);
  // The uploads applied on this visit, for "What changed"; and the gigs file
  // waiting while its students sheet goes first ("Choose both files").
  const [applied, setApplied] = useState<AppliedUpload[]>([]);
  const [queued, setQueued] = useState<File | null>(null);

  async function load(): Promise<Row | null> {
    setError("");
    setLoadFailed(false);
    try {
      const r = await fetch("/api/portal", { cache: "no-store" });
      const v = await r.json().catch(() => null);
      if (!r.ok || !v || v.error) throw new Error(v?.error || t("Unable to load the portal sheets."));
      setData(v);
      return v;
    } catch (e: any) {
      setError(e.message);
      setLoadFailed(true);
      return null;
    }
  }
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function choose(sheet: PortalSheet, file: File | undefined) {
    if (!file) return;
    setNotice("");
    setError("");
    try {
      const rows = (await readSheet(file)) as Row[];
      if (!rows.length) throw new Error(t("The sheet has no rows."));
      const headers = Object.keys(rows[0]);
      const saved: Record<string, string> | null = data?.mappings?.[sheet] || null;
      const mapping = portalMappingFor(sheet, headers, saved);
      // The column holding national IDs, found from its values: it matches a
      // portal student to ours first, before email and phone.
      const nidColumn = sheet === "students" ? nationalIdColumn(headers, rows) : null;
      setDraft({ sheet, fileName: file.name, headers, rows, mapping, nidColumn });
    } catch (e: any) {
      setError(e.message);
    }
  }

  // Both sheets at once (31 December 2026): the students sheet first, so the
  // gigs file is measured against the new students sheet, then the gigs
  // sheet opens by itself. Each goes through the same steps and checks as
  // one chosen alone; nothing is applied without its own button.
  async function chooseBoth(files: File[]) {
    setNotice("");
    setError("");
    try {
      const kinds = await Promise.all(files.map(async (f) => sheetKindOf(Object.keys(((await readSheet(f)) as Row[])[0] || {}))));
      const students = files[kinds.indexOf("students")];
      const gigs = files[kinds.indexOf("gigs")];
      if (files.length !== 2 || !students || !gigs)
        throw new Error(t("Choose two files, one students sheet and one gigs sheet. If they cannot be told apart, upload them one at a time."));
      setQueued(gigs);
      await choose("students", students);
    } catch (e: any) {
      setQueued(null);
      setError(e.message);
    }
  }

  async function upload() {
    if (!draft) return;
    const pairs = Object.entries(draft.mapping).filter(([, f]) => f);
    const nidMapped = pairs.some(([, f]) => f === "national_id");
    const mapped = draft.rows.map((row) => {
      const out: Row = Object.fromEntries(pairs.map(([h, f]) => [f, row[h] ?? ""]));
      if (!nidMapped && draft.nidColumn) out.national_id = row[draft.nidColumn] ?? "";
      // Every cell, so an email, phone or national ID in any column can find the student.
      if (draft.sheet === "students") out._cells = Object.values(row).map((v) => String(v ?? "")).filter(Boolean);
      return out;
    });
    setProgress({ sent: 0, total: mapped.length });
    setError("");
    const failed = t("The upload failed.");
    let batch = "";
    try {
      batch = (await call({ action: "begin", sheet: draft.sheet, mapping: draft.mapping, total: mapped.length, file_name: draft.fileName }, failed)).batch;
      for (let i = 0; i < mapped.length; i += CHUNK) {
        await call({ action: "chunk", batch, rows: mapped.slice(i, i + CHUNK) }, failed);
        setProgress({ sent: Math.min(i + CHUNK, mapped.length), total: mapped.length });
      }
      let done: Row;
      try {
        done = await call({ action: "commit", batch }, failed);
      } catch (e: any) {
        // The file would take records away: its rows stay staged, and the
        // person reads why before replacing the sheet or cancelling.
        if (e?.answer?.needs_confirmation) {
          setHeld({ batch, sheet: draft.sheet, changes: e.answer.changes || {}, reasons: e.answer.reasons || [], inUse: e.answer.in_use ?? null, studentsInUse: e.answer.students_in_use ?? null });
          return;
        }
        throw e;
      }
      await finish(draft.sheet, done);
    } catch (e: any) {
      setError(e.message);
      // A gigs file waiting behind a students file that failed is not applied on its own.
      setQueued(null);
      if (batch) call({ action: "cancel", batch }, failed).catch(() => {});
    } finally {
      setProgress(null);
    }
  }

  async function finish(sheet: PortalSheet, done: Row) {
    setNotice(
      (sheet === "students"
        ? t("Students sheet updated: {v0} students, {v1} linked to our records.", { v0: done.rows, v1: done.linked })
        : t("Gigs sheet updated: {v0} gigs, {v1} belong to students in the students sheet.", { v0: done.rows, v1: done.linked })) +
        (Number(done.skipped) > 0 ? " " + t("{v0} rows of the file were left out: they have no ID.", { v0: done.skipped }) : ""),
    );
    // The tab's own counters before and after, for "What changed".
    const before = portalTotals(data);
    const fileName = draft?.fileName || "";
    setDraft(null);
    setHeld(null);
    setGigs({});
    const after = await load();
    setApplied((list) => [...list, { sheet, fileName, done, before, after: after ? portalTotals(after) : null }]);
    if (queued && sheet === "students") {
      setQueued(null);
      await choose("gigs", queued);
    }
  }

  // The held upload, replaced after all or given up.
  async function settleHeld(replace: boolean) {
    if (!held) return;
    setBusy(true);
    setError("");
    try {
      if (replace) await finish(held.sheet, await call({ action: "commit", batch: held.batch, confirm: true, in_use: held.inUse, students_in_use: held.studentsInUse }, t("The upload failed.")));
      else {
        await call({ action: "cancel", batch: held.batch }, t("The upload failed.")).catch(() => {});
        setHeld(null);
        setDraft(null);
        setQueued(null);
      }
    } catch (e: any) {
      // Someone else's upload came into use while this one waited: the
      // reasons are worked out again against it, and the person is asked again.
      if (e?.answer?.needs_confirmation)
        setHeld({ ...held, changes: e.answer.changes || {}, reasons: e.answer.reasons || [], inUse: e.answer.in_use ?? null, studentsInUse: e.answer.students_in_use ?? null, changed: true });
      else setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  // An account keeper frees the account places of the graduated students.
  async function releaseGraduates() {
    setBusy(true);
    setError("");
    try {
      // The number the keeper was shown goes with the request, with the students
      // sheet it was read from and the mark of those places: the server
      // releases only if all three still hold.
      const done = await call(
        { action: "release_graduates", batch: data?.releaseBatch ?? null, count: Number(data?.releaseWaiting || 0), mark: data?.releaseMark ?? null },
        t("The accounts were not released."),
      );
      setNotice(
        done.stopped
          ? t("The release stopped part-way because another students sheet came into use: {v0} account places were released and {v1} were not. Read the new number before releasing the rest: some of those students may no longer be graduates.", { v0: done.released, v1: done.left })
          : t("{v0} account places released: they are back in the pool.", { v0: done.released }),
      );
      setReleaseAsked(false);
      setReleaseChanged(false);
      await load();
    } catch (e: any) {
      if (e?.answer?.needs_confirmation) {
        // Nothing was released. The new number is read, and the keeper is asked again.
        setReleaseChanged(true);
        if (!Number(e.answer.waiting)) {
          setReleaseAsked(false);
          setNotice(t("No account places are waiting to be released any more. Nothing was released."));
        }
        await load();
      } else setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const counts = useMemo(() => new Map<string, Row>((data?.gigCounts || []).map((g: Row) => [g.portal_student_id, g])), [data]);
  // Every row of the uploaded students sheet, and the cohort shown: without
  // the Depi Industry rows (dropped from Round 5), which have their own filter.
  const sheetRows: Row[] = data?.students || [];
  const industryRows = sheetRows.filter((s) => Number(s.industry));
  const students: Row[] = sheetRows.filter((s) => !Number(s.industry));
  const options = (key: string) => ["All", ...Array.from(new Set(students.map((s) => s[key]).filter(Boolean))).sort()];
  const rows = (filters.link === "Industry" ? industryRows : students)
    .filter((s) => !query || JSON.stringify([s.full_name, s.email, s.phone, s.round_code, s.app_name, s.portal_id, s.student_id]).toLowerCase().includes(query.toLowerCase()))
    .filter((s) => filters.final === "All" || s.final_status === filters.final)
    .filter((s) => filters.type === "All" || s.graduate_type === filters.type)
    .filter((s) => filters.provider === "All" || s.provider === filters.provider)
    .filter((s) => ["All", "Missing", "Industry"].includes(filters.link) || (filters.link === "Linked" ? !!s.student_id : !s.student_id));
  // The whole uploaded sheet as a workbook: each student's portal ID and our record.
  function downloadSheet() {
    const file = toWorkbook([
      {
        name: "Students sheet",
        rows: sheetRows.map((s) => ({
          "Portal ID": s.portal_id,
          "Full name": s.full_name,
          Email: s.email,
          Phone: s.phone,
          "Round code": s.round_code,
          Provider: s.provider,
          Track: s.track,
          "Final status": s.final_status,
          "Graduate type": s.graduate_type,
          "Approved gigs": s.approved_gigs,
          "Our student ID": s.student_id || "",
          "Our student": s.app_name || "",
          "Our group": s.group_id || "",
          Coordinator: s.coordinator_name || "",
          "In our records": s.student_id ? "Linked" : Number(s.industry) ? "Depi Industry (left out)" : "Not linked",
        })),
      },
    ]);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([file as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    a.download = `portal-students-${new Date().toISOString().slice(0, 10)}.xlsx`;
    a.click();
  }
  // Our students that no row of the uploaded students sheet links to.
  const missing: Row[] = (data?.notInSheet || []).filter(
    (s: Row) => !query || JSON.stringify([s.name, s.email, s.phone, s.group_id, s.id]).toLowerCase().includes(query.toLowerCase()),
  );
  const gigTotals = (data?.gigCounts || []).reduce(
    (n: Row, g: Row) => ({ total: n.total + Number(g.total), approved: n.approved + Number(g.approved), rejected: n.rejected + Number(g.rejected), pending: n.pending + Number(g.audit_pending) }),
    { total: 0, approved: 0, rejected: 0, pending: 0 },
  );

  async function toggle(portalId: string) {
    if (open === portalId) return setOpen(null);
    setOpen(portalId);
    if (gigs[portalId]) return;
    // Reopening a row after a failure is the retry.
    setGigErrors((current) => {
      const next = { ...current };
      delete next[portalId];
      return next;
    });
    try {
      const r = await fetch("/api/portal?student=" + encodeURIComponent(portalId), { cache: "no-store" }).catch(() => {
        throw new Error(t("Check your connection and try again."));
      });
      const v = await r.json().catch(() => null);
      if (!r.ok || !v || v.error) throw new Error(v?.error || t("Unable to load this student's gigs."));
      setGigs((current) => ({ ...current, [portalId]: v.gigs || [] }));
    } catch (e: any) {
      // The failure stays on this student's row; whichever row is open now
      // stays open, and the page-wide banner is left for the page's own errors.
      setGigErrors((current) => ({ ...current, [portalId]: e?.message || t("Unable to load this student's gigs.") }));
    }
  }
  const filtered = !!query || Object.values(filters).some((v) => v !== "All");
  function clearFilters() {
    setQuery("");
    setFilters({ final: "All", type: "All", link: "All", provider: "All" });
    setShown(100);
  }

  const reasonText = (h: Held, r: { code: string; text: string }) =>
    r.code === "rows"
      ? h.sheet === "students"
        ? t("This file has {v0} students; the sheet in use has {v1}. That is more than 5% fewer.", { v0: h.changes.rows_now, v1: h.changes.rows_before })
        : t("This file has {v0} gigs; the sheet in use has {v1}. That is more than 5% fewer.", { v0: h.changes.rows_now, v1: h.changes.rows_before })
      : r.code === "graduates"
        ? t("This file has {v0} graduates; the sheet in use has {v1}.", { v0: h.changes.graduates_now ?? 0, v1: h.changes.graduates_before ?? 0 })
        : r.code === "ungraduated"
          ? t("{v0} students who are Graduated in the sheet in use are not Graduated in this file, or are not in it.", { v0: h.changes.no_longer_graduated })
          : r.code === "missing"
            ? h.sheet === "students"
              ? t("{v0} of the {v1} students in the sheet in use are not in this file. That is more than 5%.", { v0: h.changes.missing_now, v1: h.changes.rows_before })
              : t("{v0} of the {v1} students who have gigs in the sheet in use have none in this file. That is more than 5%.", { v0: h.changes.named_missing, v1: h.changes.named_before })
            : r.code === "orphans"
              ? t("{v0} of this file's {v1} gigs name a student who is not in the students sheet, a larger share than in the sheet in use. Check that the right column is mapped to Student ID, or upload the students sheet of the same export first.", { v0: h.changes.orphans_now, v1: h.changes.rows_now })
              : r.text;
  const waiting = Number(data?.releaseWaiting || 0);
  const orphans = Number(data?.sheetCheck?.orphan_gigs || 0);
  const when = (iso?: string) => (iso ? new Date(iso).toLocaleString(tag, { timeZone: "Africa/Cairo", day: "numeric", month: "short", hour: "numeric", hour12: true, minute: "2-digit" }) : "—");
  const problems = draft ? mappingProblems(draft.sheet, draft.mapping) : [];
  // The chosen file against the sheet in use, worked out here from what the tab already holds (31 December 2026).
  const fileCheck = useMemo(() => {
    if (!draft || !data || mappingProblems(draft.sheet, draft.mapping).length) return null;
    const active = data.active?.[draft.sheet];
    const rows = mappedRows(draft.rows, draft.mapping);
    const names = { file: draft.fileName, inUse: active?.file_name || null };
    const inUse = active ? Number(active.rows_total) : null;
    return draft.sheet === "students"
      ? compareStudentsFile(rows, active ? data.students || [] : null, inUse, names)
      : compareGigsFile(rows, active ? data.gigCounts || [] : null, inUse, names);
  }, [draft, data]);

  if (!data && !error) return <div className="panel"><RefreshCw className="spin" size={18} /> {t("Loading the portal sheets…")}</div>;
  return (
    <div className="portal-view">
      <p className="portal-lede">
        {t("The DEPI portal's students and gigs sheets are the cohort's official record. Services coordinators record in this app are internal validation.")}
      </p>
      <PortalFreshness onPortal />
      <PortalFeed version={`${data?.active?.students?.batch_id || ""}|${data?.active?.gigs?.batch_id || ""}`} applied={applied} onClear={() => setApplied([])} onChooseBoth={data?.canUpload ? chooseBoth : undefined} busy={!!progress || !!held || busy || !!draft} />
      {data?.canUpload && (
        <div className="portal-uploads">
          {(["students", "gigs"] as PortalSheet[]).map((sheet) => {
            const active = data.active?.[sheet];
            return (
              <div className="portal-upload-card" key={sheet}>
                <div>
                  <strong>{sheet === "students" ? t("Students sheet") : t("Gigs sheet")}</strong>
                  <small>
                    {active
                      ? active.committed_at
                        ? t("{v0} rows · uploaded {v1} by {v2}", { v0: active.rows_total, v1: when(active.committed_at), v2: staffName(active.uploaded_by) })
                        : t("{v0} rows", { v0: active.rows_total })
                      : t("Not uploaded yet")}
                  </small>
                </div>
                {/* Each upload field is named for its sheet, so two of them are told apart (25 December 2026). */}
                <SheetUploadButton
                  sheet={sheet === "students" ? t("Students sheet") : t("Gigs sheet")}
                  hasVersion={!!active}
                  disabled={!!progress || !!held || busy}
                  onFile={(file) => choose(sheet, file)}
                />
              </div>
            );
          })}
        </div>
      )}
      {waiting > 0 && (
        <div className="info-box portal-notice">
          <span>{t("{v0} client account places are still held by students the students sheet marks Graduated.", { v0: waiting })}</span>
          {!data?.canRelease ? (
            <small>{t("An account keeper releases them.")}</small>
          ) : !releaseAsked ? (
            <button type="button" className="small-btn" disabled={busy} onClick={() => { setReleaseChanged(false); setReleaseAsked(true); }}>{t("Release their accounts…")}</button>
          ) : (
            <>
              {releaseChanged && <strong>{t("The students sheet or the account places changed since you were shown them, and nothing was released. The number is now {v0}.", { v0: waiting })}</strong>}
              <span>
                {t("Releasing {v0} account places: these students' open orders are cancelled, the credit of those orders goes back to the accounts, and the accounts go back to the pool for other students. This is not undone from here.", { v0: waiting })}
              </span>
              <button type="button" className="primary small" disabled={busy} onClick={releaseGraduates}>{t("Release {v0} account places", { v0: waiting })}</button>
              <button type="button" className="small-btn" disabled={busy} onClick={() => { setReleaseAsked(false); setReleaseChanged(false); }}>{t("Cancel")}</button>
            </>
          )}
        </div>
      )}
      {/* How far apart the two sheets are, and which is older, is in the Portal feed above (31 December 2026). */}
      {orphans > 0 && (
        <div className="info-box portal-notice">
          {t("{v0} gigs in the gigs sheet name a student who is not in the students sheet. Upload the students sheet exported at the same time.", { v0: orphans })}
        </div>
      )}
      {held && (
        <div className="panel portal-mapping">
          <div className="portal-mapping-head">
            <strong>{held.sheet === "students" ? t("Students sheet") : t("Gigs sheet")}: {draft?.fileName}</strong>
            <small>{t("Nothing has been replaced yet. Read this before the file replaces the sheet in use:")}</small>
            {held.changed && <strong>{t("The sheet in use changed while you were deciding: someone uploaded another one. Nothing was replaced. These are the reasons against the sheet in use now.")}</strong>}
          </div>
          <div className="form-error" role="alert">
            <ul style={{ margin: 0, paddingInlineStart: 18 }}>
              {held.reasons.map((r) => (
                <li key={r.code}>{reasonText(held, r)}</li>
              ))}
              {Number(held.changes.missing_now) > 0 && !(held.sheet === "students" && held.reasons.some((r) => r.code === "missing")) && (
                <li>
                  {held.sheet === "students"
                    ? t("{v0} students in the sheet in use are not in this file.", { v0: held.changes.missing_now })
                    : t("{v0} gigs in the sheet in use are not in this file.", { v0: held.changes.missing_now })}
                </li>
              )}
            </ul>
          </div>
          <div className="detail-actions">
            <button type="button" className="small-btn" disabled={busy} onClick={() => settleHeld(false)}>{t("Cancel this upload")}</button>
            <button type="button" className="primary small" disabled={busy} onClick={() => settleHeld(true)}>{t("Replace anyway")}</button>
          </div>
        </div>
      )}
      {draft && !held && (
        <div className="panel portal-mapping">
          <div className="portal-mapping-head">
            <strong>{draft.sheet === "students" ? t("Students sheet") : t("Gigs sheet")}: {draft.fileName}</strong>
            <small>
              {data?.setsMapping
                ? t("{v0} rows. Check which column fills each field; this is remembered for the next upload.", { v0: draft.rows.length })
                : t("{v0} rows. Check which column fills each field. Your choice is used for this upload only: the mapping remembered for everyone is set by Project Operations and administrators.", { v0: draft.rows.length })}
            </small>
            {draft.sheet === "students" && (
              <small className={draft.nidColumn || Object.values(draft.mapping).includes("national_id") ? "portal-nid is-ok" : "portal-nid"}>
                {draft.nidColumn || Object.values(draft.mapping).includes("national_id")
                  ? t("National IDs found in the column «{v0}»: students are matched by national ID first, then email and phone.", {
                      v0: Object.entries(draft.mapping).find(([, f]) => f === "national_id")?.[0] || draft.nidColumn,
                    })
                  : t("No column of 14-digit national IDs was found, so students are matched by email and phone only.")}
              </small>
            )}
          </div>
          <table className="portal-mapping-table">
            <thead>
              <tr><th>{t("Column in the sheet")}</th><th>{t("Example")}</th><th>{t("Field")}</th></tr>
            </thead>
            <tbody>
              {draft.headers.map((h) => (
                <tr key={h}>
                  <td>{h}</td>
                  <td><small>{String(draft.rows.find((r) => String(r[h] ?? "").trim())?.[h] ?? "—").slice(0, 60)}</small></td>
                  <td>
                    <SearchableSelect
                      className="pick-inline"
                      label={h}
                      value={draft.mapping[h] || ""}
                      onChange={(value) => {
                        const next = { ...draft.mapping };
                        for (const [k, v] of Object.entries(next)) if (v === value && k !== h) delete next[k];
                        if (value) next[h] = value;
                        else delete next[h];
                        setDraft({ ...draft, mapping: next });
                      }}
                      options={[
                        { value: "", label: t("Ignore this column") },
                        ...(data?.fields?.[draft.sheet] || []).map((f: Row) => ({ value: f.field, label: t(f.label) + (f.required ? " *" : "") })),
                      ]}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {problems.length > 0 && <div className="form-error">{t("Map these columns first: {v0}.", { v0: problems.map((p) => t(p)).join(", ") })}</div>}
          <DuplicateNotice check={fileCheck} />
          {queued && <small className="feed-queued">{t("Next: the gigs sheet «{v0}» opens here once this one is applied.", { v0: queued.name })}</small>}
          {progress && (
            <div className="portal-progress">
              <div className="student-progress-bar"><span style={{ width: `${(100 * progress.sent) / progress.total}%` }} /></div>
              <small>{t("{v0} of {v1} rows sent", { v0: progress.sent, v1: progress.total })}</small>
            </div>
          )}
          <div className="detail-actions">
            <button className="small-btn" disabled={!!progress} onClick={() => { setDraft(null); setQueued(null); }}>{t("Cancel")}</button>
            {/* A file that looks identical to the sheet in use can still be applied, from a plain button (31 December 2026). */}
            <button className={fileCheck?.identical ? "small-btn" : "primary small"} disabled={!!progress || problems.length > 0} onClick={upload}>
              {progress ? t("Uploading…") : t("Replace the {v0} with this file", { v0: draft.sheet === "students" ? t("students sheet") : t("gigs sheet") })}
            </button>
          </div>
        </div>
      )}
      {notice && <div className="info-box portal-notice">{notice}</div>}
      {error && (
        <div className="form-error" role="alert">
          {t(error)}
          {loadFailed && (
            <>
              {" "}
              <button type="button" className="small-btn" onClick={load}>{t("Try again")}</button>
            </>
          )}
        </div>
      )}

      <div className="mini-stats">
        <span>
          <strong>{sheetRows.length}</strong>
          {t("Rows in the students sheet")}
          {industryRows.length > 0 && <small>{t("{v0} of them Depi Industry, left out", { v0: industryRows.length })}</small>}
        </span>
        <span><strong>{students.length}</strong>{t("Students in the portal")}</span>
        <span><strong>{students.filter((s) => s.student_id).length}</strong>{t("Linked to our students")}</span>
        <span><strong>{data?.ourActive ?? "—"}</strong>{t("Our active students")}</span>
        <button type="button" className="mini-stat-btn" title={t("Show who is not on the portal yet")} onClick={() => { setFilters({ ...filters, link: "Missing" }); setShown(100); }}>
          <strong>{missing.length}</strong>{t("Not on the portal yet")}
        </button>
        <span>
          <strong>{students.filter((s) => s.final_status === "Graduated").length}</strong>
          {t("Graduated")}
          {industryRows.some((s) => s.final_status === "Graduated") && <small>{t("+{v0} in Depi Industry rows, left out", { v0: industryRows.filter((s) => s.final_status === "Graduated").length })}</small>}
        </span>
        <span><strong>{gigTotals.approved}/{gigTotals.total}</strong>{t("Gigs approved")}</span>
        <span><strong>{gigTotals.pending}</strong>{t("Awaiting the auditor")}</span>
      </div>
      <div className="filter-row">
        <label className="portal-filter portal-search-field">
          <small>{t("Search name, email, phone or round")}</small>
          <input className="portal-search" type="search" value={query} onChange={(e) => { setQuery(e.target.value); setShown(100); }} />
        </label>
        {[
          ["final", "Final status", "final_status"],
          ["type", "Graduate type", "graduate_type"],
          ["provider", "Provider", "provider"],
        ].map(([key, label, column]) => (
          <label className="portal-filter" key={key}>
            <small>{t(label)}</small>
            <SearchableSelect
              className="pick-inline"
              label={t(label)}
              value={(filters as Row)[key]}
              onChange={(value) => { setFilters({ ...filters, [key]: value }); setShown(100); }}
              options={options(column).map((o) => ({ value: o, label: o === "All" ? t("All") : o }))}
            />
          </label>
        ))}
        <label className="portal-filter">
          <small>{t("Our record")}</small>
          <SearchableSelect
            className="pick-inline"
            label={t("Our record")}
            value={filters.link}
            onChange={(value) => { setFilters({ ...filters, link: value }); setShown(100); }}
            options={[
              { value: "All", label: t("All") },
              { value: "Linked", label: t("Linked") },
              { value: "Unlinked", label: t("Not linked") },
              { value: "Missing", label: t("In our records, not in the sheet ({v0})", { v0: missing.length }) },
              ...(industryRows.length ? [{ value: "Industry", label: t("Depi Industry, left out ({v0})", { v0: industryRows.length }) }] : []),
            ]}
          />
        </label>
        {filtered && <button className="small-btn" onClick={clearFilters}>{t("Clear filters")}</button>}
        {sheetRows.length > 0 && (
          <button className="small-btn" onClick={downloadSheet}>
            <Download size={14} /> {t("Download the students sheet ({v0} rows)", { v0: sheetRows.length })}
          </button>
        )}
      </div>
      <div className="panel">
        <h3>
          {filters.link === "Missing"
            ? t("In our records, not in the sheet · {v0} students", { v0: missing.length })
            : t("Cohort in the portal · {v0} students", { v0: rows.length })}
        </h3>
        {filters.link === "Missing" ? (
          <>
            <p className="footnote">
              {t("The portal's students sheet lists the students registered on the ministry portal, and it grows with each export. Our active students below are not in it yet: ask them to register on the portal, or check whether the portal has them under another email and phone. Depi Industry is left out.")}
            </p>
            {(data?.portalByGroup || []).length > 0 && (
              <div className="table-wrap">
                <table className="portal-table">
                  <thead>
                    <tr>
                      <th>{t("Group")}</th><th>{t("Coordinator")}</th><th>{t("Active students")}</th><th>{t("On the portal")}</th><th>{t("Not on the portal yet")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data!.portalByGroup as Row[]).filter((g) => g.active > g.on_portal).map((g) => (
                      <tr key={g.group_id}>
                        <td>
                          <button type="button" className="text-link" title={t("Show this group's students")} onClick={() => { setQuery(g.group_id); setShown(100); }}>
                            <GroupId id={g.group_id} />
                          </button>
                        </td>
                        <td>{g.coordinator_name || "—"}</td>
                        <td><bdi dir="ltr">{g.active}</bdi></td>
                        <td><bdi dir="ltr">{g.on_portal}</bdi></td>
                        <td><strong><bdi dir="ltr">{g.active - g.on_portal}</bdi></strong></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="table-wrap">
              <table className="portal-table">
                <thead>
                  <tr>
                    <th>{t("Student")}</th><th>{t("Group")}</th><th>{t("Track")}</th><th>{t("Coordinator")}</th>
                  </tr>
                </thead>
                <tbody>
                  {missing.slice(0, shown).map((s) => (
                    <tr key={s.id}>
                      <td>
                        <strong>{s.name}</strong>
                        <small className="table-subline"><bdi dir="ltr">{s.id}{s.email ? " · " + s.email : ""}{s.phone ? " · " + s.phone : ""}</bdi></small>
                      </td>
                      <td><GroupId id={s.group_id} /></td>
                      <td>{s.track}<small className="table-subline">{s.provider}</small></td>
                      <td>{s.coordinator_name || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {missing.length > shown && (
                <button className="small-btn portal-more" onClick={() => setShown(shown + 200)}>{t("Show more ({v0} left)", { v0: missing.length - shown })}</button>
              )}
            </div>
          </>
        ) : filters.link === "Unlinked" && students.length ? (
          <>
            <p className="footnote">
              {t("Not linked: students in the portal sheet whose email and phone match none of our students. Usually a different email or phone on the portal, or someone who is not in our records.")}
            </p>
            <div className="table-wrap">
              <table className="portal-table">
                <thead>
                  <tr>
                    <th>{t("Student")}</th><th>{t("Round")}</th><th>{t("Final status")}</th><th>{t("Graduate type")}</th>
                    <th>{t("Gigs")}</th><th>{t("Revenue")}</th><th>{t("Our record")}</th><th />
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, shown).map((s) => (
                    <PortalRow key={s.portal_id} s={s} c={counts.get(s.portal_id)} open={open === s.portal_id} gigs={gigs[s.portal_id]} error={gigErrors[s.portal_id]} onToggle={() => toggle(s.portal_id)} canLink={Boolean(data?.canLink)} onLinked={load} />
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : !students.length ? (
          <p className="footnote">{data?.canUpload ? t("Upload the students sheet and the gigs sheet to see the cohort.") : t("The leaders have not uploaded the portal sheets yet.")}</p>
        ) : (
          <div className="table-wrap">
            <table className="portal-table">
              <thead>
                <tr>
                  <th>{t("Student")}</th><th>{t("Round")}</th><th>{t("Final status")}</th><th>{t("Graduate type")}</th>
                  <th>{t("Gigs")}</th><th>{t("Revenue")}</th><th>{t("Our record")}</th><th />
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, shown).map((s) => {
                  const c = counts.get(s.portal_id);
                  return (
                    <PortalRow key={s.portal_id} s={s} c={c} open={open === s.portal_id} gigs={gigs[s.portal_id]} error={gigErrors[s.portal_id]} onToggle={() => toggle(s.portal_id)} canLink={Boolean(data?.canLink)} onLinked={load} />
                  );
                })}
              </tbody>
            </table>
            {rows.length > shown && (
              <button className="small-btn portal-more" onClick={() => setShown(shown + 200)}>{t("Show more ({v0} left)", { v0: rows.length - shown })}</button>
            )}
          </div>
        )}
      </div>
      {/* The cohort table comes first, because looking a student up is what most people open this page for; the analysis panels follow, each folded until opened (25 December 2026). */}
      <section className="portal-analysis" aria-labelledby="portal-analysis-title">
        <h3 id="portal-analysis-title">{t("Analysis")}</h3>
        <PortalDuplicates />
        {/* A new gigs sheet starts it afresh. */}
        {data?.seesGraduateGroups && <GraduatesByGroup key={data?.active?.students?.batch_id || "none"} />}
        {data?.seesCoachGap && <PortalGap key={data?.active?.gigs?.batch_id || "none"} />}
        {data?.seesCoachStudents && <PortalCoachStudents key={data?.active?.students?.batch_id || "none"} />}
      </section>
      {data?.history?.length > 0 && (
        <details className="panel portal-history">
          <summary>{t("Sheets in use")}</summary>
          <table className="portal-table">
            <tbody>
              {data!.history.map((h: Row) => (
                <tr key={h.id}>
                  <td>{h.sheet === "students" ? t("Students sheet") : t("Gigs sheet")}</td>
                  <td>{t(h.status)}</td>
                  <td>{h.file_name}</td>
                  <td>{t("{v0} rows", { v0: h.rows_total })}</td>
                  <td>{staffName(h.uploaded_by)}</td>
                  <td>{when(h.committed_at || h.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </div>
  );
}

function PortalRow({
  s,
  c,
  open,
  gigs,
  error,
  onToggle,
  canLink,
  onLinked,
}: {
  s: Row;
  c?: Row;
  open: boolean;
  gigs?: Row[];
  error?: string;
  onToggle: () => void;
  canLink?: boolean;
  onLinked?: () => void;
}) {
  const t = useT();
  // Linking by hand: Project Operations and administrators type our student's national ID.
  const [linking, setLinking] = useState(false);
  const [nid, setNid] = useState("");
  const [linkError, setLinkError] = useState("");
  const [busy, setBusy] = useState(false);
  async function link(action: "link" | "unlink") {
    setBusy(true);
    setLinkError("");
    try {
      await call({ action, portal_id: s.portal_id, national_id: nid }, t("The link was not saved."));
      setLinking(false);
      setNid("");
      onLinked?.();
    } catch (e: any) {
      setLinkError(t(e.message));
    } finally {
      setBusy(false);
    }
  }
  // Dates in the page's language, with Latin digits like the rest of the app.
  const tag = useLocale() === "ar" ? "ar-EG-u-nu-latn" : "en-GB";
  const tone = (v?: string) => (/Graduat|Approved/.test(v || "") ? "green" : /Reject|Not/.test(v || "") ? "red" : /Pending|Started/.test(v || "") ? "amber" : "neutral");
  return (
    <>
      <tr className={open ? "is-open" : ""}>
        <td>
          <strong>{s.full_name}</strong>
          <small className="table-subline">{s.email || s.phone}</small>
          <small className="table-subline portal-ids">
            <bdi dir="ltr">{s.portal_id}</bdi>
            {s.student_id ? <> · <bdi dir="ltr">{s.student_id}</bdi></> : null}
          </small>
        </td>
        <td>{s.round_code}<small className="table-subline">{s.provider}</small></td>
        <td><span className={"badge " + tone(s.final_status)}>{s.final_status ? t(s.final_status) : "—"}</span></td>
        <td>{s.graduate_type || "—"}</td>
        <td>
          {c ? `${c.approved}/${c.total}` : `${s.approved_gigs ?? 0}/${s.total_gigs ?? 0}`}
          {c && Number(c.audit_pending) > 0 && <small className="table-subline">{t("{v0} awaiting the auditor", { v0: c.audit_pending })}</small>}
          {c && Number(c.qc_approved) + Number(c.qc_rejected) > 0 && (
            <small className="table-subline">{t("Our QC: {v0} approved · {v1} rejected", { v0: Number(c.qc_approved), v1: Number(c.qc_rejected) })}</small>
          )}
        </td>
        <td>{s.total_revenue != null ? "$" + Number(s.total_revenue).toLocaleString("en-US", { maximumFractionDigits: 2 }) : "—"}</td>
        <td>
          {s.student_id ? (
            <span>
              {s.app_name}
              <small className="table-subline"><GroupId id={s.group_id} /> · {s.coordinator_name}</small>
              {Number(s.linked_by_hand) === 1 && (
                <small className="table-subline">{t("Linked by hand by {v0}", { v0: s.linked_by_name || "—" })}</small>
              )}
            </span>
          ) : (
            <small>{t("Not linked")}</small>
          )}
          {canLink && !linking && (
            <span className="portal-link-actions">
              <button type="button" className={"small-btn portal-link-btn" + (s.student_id ? "" : " is-needed")} onClick={() => setLinking(true)}>
                <Link2 size={14} /> {s.student_id ? t("Change link") : t("Link by national ID")}
              </button>
              {Number(s.linked_by_hand) === 1 && (
                <button type="button" className="text-link" disabled={busy} onClick={() => link("unlink")}>
                  {t("Remove link")}
                </button>
              )}
            </span>
          )}
          {canLink && linking && (
            <span className="portal-link-form">
              <input
                dir="ltr"
                inputMode="numeric"
                maxLength={20}
                aria-label={t("14-digit national ID")}
                placeholder={t("14-digit national ID")}
                value={nid}
                onChange={(e) => setNid(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && nid.trim() && link("link")}
              />
              <button type="button" className="small-btn portal-link-btn is-needed" disabled={busy || !nid.trim()} onClick={() => link("link")}><Link2 size={14} /> {t("Link")}</button>
              <button type="button" className="small-btn" disabled={busy} onClick={() => { setLinking(false); setLinkError(""); }}>{t("Cancel")}</button>
              {linkError && <small className="form-error portal-link-error">{linkError}</small>}
            </span>
          )}
        </td>
        <td><button className="small-btn" onClick={onToggle}>{open ? t("Hide gigs") : t("Gigs")}</button></td>
      </tr>
      {open && (
        <tr className="portal-gigs-row">
          <td colSpan={8}>
            {error ? (
              <small role="alert">{t(error)}</small>
            ) : !gigs ? (
              <small>{t("Loading…")}</small>
            ) : !gigs.length ? (
              <small>{t("No gigs for this student in the gigs sheet.")}</small>
            ) : (
              <table className="portal-gigs">
                <thead>
                  <tr><th>{t("Gig")}</th><th>{t("Platform")}</th><th>{t("Price")}</th><th>{t("Status")}</th><th>{t("Auditor")}</th><th>{t("Our QC")}</th><th>{t("Comment")}</th><th /></tr>
                </thead>
                <tbody>
                  {gigs.map((g) => (
                    <tr key={g.id}>
                      <td><strong>{g.title}</strong><small className="table-subline">{g.category} · {g.created_on ? new Date(g.created_on).toLocaleDateString(tag) : ""}</small></td>
                      <td>{g.organization}</td>
                      <td>{g.price != null ? "$" + g.price : "—"}</td>
                      <td><span className={"badge " + tone(g.status)}>{g.status ? t(g.status) : "—"}</span></td>
                      <td><span className={"badge " + tone(g.auditor_status)}>{g.auditor_status ? t(g.auditor_status) : "—"}</span><small className="table-subline">{g.action_by}</small></td>
                      <td>
                        {/* Our quality team's check, done before the coach decides on the portal. */}
                        <span className={"badge " + tone(g.qc_status)}>{g.qc_status ? t(g.qc_status) : t("Not checked")}</span>
                        {(g.qc_notes || []).length ? (
                          <QcThread notes={g.qc_notes} />
                        ) : (
                          <>
                            {g.qc_comment && <small className="table-subline wrap-text">{g.qc_comment}</small>}
                            {g.qc_reviewer && <small className="table-subline">{g.qc_reviewer}</small>}
                          </>
                        )}
                      </td>
                      <td><small>{g.comment}</small></td>
                      <td>
                        {g.url && <a className="text-link" href={safeHref(g.url)} target="_blank" rel="noreferrer">{t("Gig")} <ExternalLink size={12} /></a>}
                        {g.proof_url && <a className="text-link" href={proofHref(g.proof_url)} target="_blank" rel="noreferrer"> {t("Proof")} <ExternalLink size={12} /></a>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </td>
        </tr>
      )}
    </>
  );
}
