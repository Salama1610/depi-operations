// The Portal feed (31 December 2026, v2 design 6c): what staff need to know
// about the constant uploads of the two portal sheets, worked out from what is
// already stored and already shown. The log showed ~540 uploads in 60 days by
// 7 people, and nobody could tell how old the data was, whether the same file
// went in twice, what an upload changed, or whether the two sheets belong
// together. Pure, so tests/portal-feed.test.mjs checks it without a database.
//
// Nothing here writes. The upload itself is still the begin / chunk / commit
// flow of app/api/portal with the same inputs and the same server checks.

import { FRESH_AMBER_HOURS, timeOf } from "./data-freshness.ts";
import { guessPortalMapping, portalGigRow, portalStudentRow, type PortalSheet, type SheetChanges } from "./portal-sheets.ts";

type Row = Record<string, any>;
export type SheetStamp = { at: string | null; by?: string | null; rows?: number | null } | null | undefined;

/**
 * The time the portal data on screen is "as of": the OLDER of the two sheets,
 * because a figure that reads both is only as new as the older one. Null when
 * neither sheet was ever uploaded.
 */
export function portalAsOf(students: SheetStamp, gigs: SheetStamp) {
  const list = [
    { sheet: "students" as PortalSheet, at: timeOf(students?.at), by: students?.by || null },
    { sheet: "gigs" as PortalSheet, at: timeOf(gigs?.at), by: gigs?.by || null },
  ].filter((s) => Number.isFinite(s.at));
  if (!list.length) return null;
  const older = list.reduce((a, b) => (b.at < a.at ? b : a));
  return { at: new Date(older.at).toISOString(), by: older.by, sheet: older.sheet, both: list.length === 2 };
}

/**
 * Which sheet is older and by how many hours, when the gap is over the amber
 * limit (FRESH_AMBER_HOURS): figures that read both may not agree until the
 * older one is uploaded again. Null when both are close, or one is missing.
 */
export function sheetsApart(studentsAt: unknown, gigsAt: unknown) {
  const s = timeOf(studentsAt);
  const g = timeOf(gigsAt);
  if (!Number.isFinite(s) || !Number.isFinite(g)) return null;
  const hours = Math.abs(s - g) / 3600000;
  if (hours <= FRESH_AMBER_HOURS) return null;
  return { older: (g < s ? "gigs" : "students") as PortalSheet, newer: (g < s ? "students" : "gigs") as PortalSheet, hours: Math.round(hours), days: Math.round(hours / 24) };
}

/** A file's rows with its columns renamed to the fields they fill, as the upload sends them. */
export function mappedRows(rows: Row[], mapping: Record<string, string>) {
  const pairs = Object.entries(mapping).filter(([, f]) => f);
  return rows.map((row) => Object.fromEntries(pairs.map(([h, f]) => [f, row[h] ?? ""])));
}

/**
 * Which sheet a file is, from its headings: the gigs export has a "Student ID"
 * column beside its own "ID"; the students export does not. Null when neither
 * reading finds the required columns.
 */
export function sheetKindOf(headers: string[]): PortalSheet | null {
  const gigs = Object.values(guessPortalMapping("gigs", headers));
  if (gigs.includes("portal_gig_id") && gigs.includes("portal_student_id")) return "gigs";
  const students = Object.values(guessPortalMapping("students", headers));
  if (students.includes("portal_id")) return "students";
  return null;
}

const same = (a: unknown, b: unknown) => {
  const blank = (v: unknown) => v === null || v === undefined || String(v).trim() === "";
  if (blank(a) && blank(b)) return true;
  if (blank(a) || blank(b)) return false;
  const na = Number(a);
  const nb = Number(b);
  if (Number.isFinite(na) && Number.isFinite(nb) && typeof a !== "boolean") return na === nb;
  return String(a).trim() === String(b).trim();
};

/** The students-sheet columns compared row by row: what the screens read. */
const studentFields = ["final_status", "graduate_type", "status", "total_gigs", "approved_gigs", "rejected_gigs", "total_revenue", "round_code", "track", "provider"];

export type FileCheck = {
  sheet: PortalSheet;
  /** Rows of the file that carry an ID (the ones the upload stores). */
  rowsFile: number;
  /** Rows of the sheet in use; null when no sheet is in use. */
  rowsInUse: number | null;
  /** Records in the file and not in use, in use and not in the file, and in both with other figures. */
  added: number;
  gone: number;
  changed: number;
  /** Gigs sheet: approved and rejected gigs of the students compared, in use and in the file. */
  approved?: { inUse: number; file: number };
  rejected?: { inUse: number; file: number };
  /** The same file name as the sheet in use. A hint only: the comparison decides. */
  sameName: boolean;
  /** Nothing differs that the screens read. */
  identical: boolean;
};

/**
 * A students file against the students sheet in use, row by row on the
 * columns the screens read. `inUse` is the sheet the Portal tab already holds
 * (every row, for the people who upload), so nothing new is fetched.
 */
export function compareStudentsFile(fileRows: Row[], inUse: Row[] | null, rowsInUse: number | null, names?: { file?: string | null; inUse?: string | null }): FileCheck {
  const file = new Map<string, Row>();
  for (const raw of fileRows) {
    const r = portalStudentRow(raw);
    if (r.portal_id) file.set(String(r.portal_id), r);
  }
  const sameName = Boolean(names?.file && names?.inUse && names.file.trim().toLowerCase() === names.inUse.trim().toLowerCase());
  if (!inUse || rowsInUse === null) return { sheet: "students", rowsFile: file.size, rowsInUse: null, added: file.size, gone: 0, changed: 0, sameName, identical: false };
  const current = new Map(inUse.map((r) => [String(r.portal_id), r]));
  let added = 0;
  let changed = 0;
  for (const [id, r] of file) {
    const was = current.get(id);
    if (!was) added++;
    else if (studentFields.some((f) => !same(r[f as keyof typeof r], was[f]))) changed++;
  }
  let gone = 0;
  for (const id of current.keys()) if (!file.has(id)) gone++;
  const identical = !added && !gone && !changed && file.size === rowsInUse;
  return { sheet: "students", rowsFile: file.size, rowsInUse, added, gone, changed, sameName, identical };
}

/**
 * A gigs file against the gigs sheet in use. The Portal tab holds the gigs in
 * use only as counts per student (total, approved, rejected, awaiting the
 * auditor), so the file is counted the same way and compared student by
 * student: `changed` is students whose counts moved, `added` and `gone` the
 * difference in rows. "Looks identical" is therefore a strong hint, not a
 * proof: a gig whose title alone changed is not seen.
 */
export function compareGigsFile(fileRows: Row[], gigCounts: Row[] | null, rowsInUse: number | null, names?: { file?: string | null; inUse?: string | null }): FileCheck {
  const per = new Map<string, { total: number; approved: number; rejected: number; pending: number }>();
  let rowsFile = 0;
  for (const raw of fileRows) {
    const r = portalGigRow(raw);
    if (!r.portal_gig_id || !r.portal_student_id) continue;
    rowsFile++;
    const c = per.get(r.portal_student_id) || { total: 0, approved: 0, rejected: 0, pending: 0 };
    c.total++;
    if (r.status === "Approved") c.approved++;
    if (r.status === "Rejected") c.rejected++;
    if (r.auditor_status === "Pending") c.pending++;
    per.set(r.portal_student_id, c);
  }
  const sameName = Boolean(names?.file && names?.inUse && names.file.trim().toLowerCase() === names.inUse.trim().toLowerCase());
  if (!gigCounts || rowsInUse === null) return { sheet: "gigs", rowsFile, rowsInUse: null, added: rowsFile, gone: 0, changed: 0, sameName, identical: false };
  let changed = 0;
  const approved = { inUse: 0, file: 0 };
  const rejected = { inUse: 0, file: 0 };
  for (const g of gigCounts) {
    const c = per.get(String(g.portal_student_id)) || { total: 0, approved: 0, rejected: 0, pending: 0 };
    approved.inUse += Number(g.approved) || 0;
    rejected.inUse += Number(g.rejected) || 0;
    approved.file += c.approved;
    rejected.file += c.rejected;
    if (c.total !== Number(g.total) || c.approved !== Number(g.approved) || c.rejected !== Number(g.rejected) || c.pending !== Number(g.audit_pending)) changed++;
  }
  const added = Math.max(0, rowsFile - rowsInUse);
  const gone = Math.max(0, rowsInUse - rowsFile);
  const identical = rowsFile === rowsInUse && !changed;
  return { sheet: "gigs", rowsFile, rowsInUse, added, gone, changed, approved, rejected, sameName, identical };
}

/** The figures of the Portal tab before and after an upload: the ones its own counters already show. */
export type PortalTotals = { students: number; linked: number; graduated: number; gigs: number; approved: number; rejected: number; pending: number };

export function portalTotals(data: Row | null | undefined): PortalTotals {
  const students: Row[] = (data?.students || []).filter((s: Row) => !Number(s.industry));
  const gigs = (data?.gigCounts || []) as Row[];
  const sum = (k: string) => gigs.reduce((n, g) => n + (Number(g[k]) || 0), 0);
  return {
    students: students.length,
    linked: students.filter((s) => s.student_id).length,
    graduated: students.filter((s) => s.final_status === "Graduated").length,
    gigs: sum("total"),
    approved: sum("approved"),
    rejected: sum("rejected"),
    pending: sum("audit_pending"),
  };
}

/** One line of the "What changed" feed: an interface key, its values, and how it reads. */
export type FeedLine = { key: string; values: Record<string, number>; tone: "good" | "warn" | "info" };

/** Records new and gone in an upload, from the counts the server returns (SheetChanges). */
export function addedAndGone(c: Partial<SheetChanges> | null | undefined) {
  if (!c) return { added: null as number | null, gone: null as number | null };
  const before = Number(c.rows_before) || 0;
  const now = Number(c.rows_now) || 0;
  const gone = c.first ? 0 : Number(c.missing_now) || 0;
  return { added: Math.max(0, now - (before - gone)), gone };
}

/**
 * What an applied upload changed, from the answer the commit already returns
 * (rows, linked, skipped, changes, release_waiting) and the Portal tab's own
 * counters read before and after. Counts only, never names.
 */
export function changeFeed(sheet: PortalSheet, done: Row, before: PortalTotals | null, after: PortalTotals | null): FeedLine[] {
  const c = (done?.changes || {}) as Partial<SheetChanges>;
  const lines: FeedLine[] = [];
  const push = (key: string, values: Record<string, number> = {}, tone: FeedLine["tone"] = "info") => lines.push({ key, values, tone });
  const { added, gone } = addedAndGone(c);
  const moved = (k: keyof PortalTotals) => before && after && before[k] !== after[k];
  if (sheet === "students") {
    if (c.first) push("First students sheet: {v0} students.", { v0: Number(c.rows_now ?? done.rows) || 0 });
    else push("{v0} students in the sheet ({v1} before).", { v0: Number(c.rows_now ?? done.rows) || 0, v1: Number(c.rows_before) || 0 });
    if (!c.first && added) push("{v0} new students in the sheet.", { v0: added }, "good");
    if (gone) push("{v0} students left the sheet.", { v0: gone }, "warn");
    const gb = Number(c.graduates_before) || 0;
    const gn = Number(c.graduates_now) || 0;
    if (gn !== gb) push("Graduates: {v0} → {v1}.", { v0: gb, v1: gn }, gn > gb ? "good" : "warn");
    if (Number(c.no_longer_graduated) > 0) push("{v0} students are no longer marked Graduated.", { v0: Number(c.no_longer_graduated) }, "warn");
    if (moved("linked")) push("Linked to our students: {v0} → {v1}.", { v0: before!.linked, v1: after!.linked });
    if (Number(done?.release_waiting) > 0) push("{v0} account places of graduates wait for an account keeper.", { v0: Number(done.release_waiting) }, "warn");
  } else {
    if (c.first) push("First gigs sheet: {v0} gigs.", { v0: Number(c.rows_now ?? done.rows) || 0 });
    else push("{v0} gigs in the sheet ({v1} before).", { v0: Number(c.rows_now ?? done.rows) || 0, v1: Number(c.rows_before) || 0 });
    if (!c.first && added) push("{v0} new gigs.", { v0: added }, "good");
    if (gone) push("{v0} gigs left the sheet.", { v0: gone }, "warn");
    if (moved("approved")) push("Approved on the portal: {v0} → {v1}.", { v0: before!.approved, v1: after!.approved }, after!.approved > before!.approved ? "good" : "warn");
    if (moved("rejected")) push("Rejected on the portal: {v0} → {v1}.", { v0: before!.rejected, v1: after!.rejected }, "warn");
    if (moved("pending")) push("Awaiting the auditor: {v0} → {v1}.", { v0: before!.pending, v1: after!.pending });
    if (Number(c.named_missing) > 0) push("{v0} students who had gigs have none in this file.", { v0: Number(c.named_missing) }, "warn");
    if (Number(c.orphans_now) > 0) push("{v0} gigs name a student who is not in the students sheet.", { v0: Number(c.orphans_now) }, "warn");
  }
  if (Number(done?.skipped) > 0) push("{v0} rows of the file were left out: they have no ID.", { v0: Number(done.skipped) }, "warn");
  // Only the count line: the file matched the sheet in use.
  if (lines.length === 1 && !c.first && !added && !gone) push("Nothing else changed: the file matched the sheet in use.");
  return lines;
}

/** One row of the upload history, read from the activity log's "Portal sheet uploaded" entry. */
export type HistoryLine = { at: string; by: string | null; sheet: PortalSheet | null; rows: number | null; added: number | null; gone: number | null; first: boolean; file: string | null };

export function historyLine(row: { created_at?: unknown; by?: string | null; value?: unknown }): HistoryLine {
  let v: Row = {};
  try {
    v = typeof row.value === "string" ? JSON.parse(row.value) : (row.value as Row) || {};
  } catch {
    v = {};
  }
  const sheet = v.sheet === "students" || v.sheet === "gigs" ? (v.sheet as PortalSheet) : null;
  // Entries written before 25 December 2026 carry no comparison: their change is unknown, not zero.
  const { added, gone } = addedAndGone(v.changes);
  const at = timeOf(row.created_at);
  return {
    at: Number.isFinite(at) ? new Date(at).toISOString() : String(row.created_at ?? ""),
    by: row.by || null,
    sheet,
    rows: Number.isFinite(Number(v.rows)) ? Number(v.rows) : null,
    added,
    gone,
    first: Boolean(v.changes?.first),
    file: typeof v.file === "string" ? v.file : null,
  };
}
