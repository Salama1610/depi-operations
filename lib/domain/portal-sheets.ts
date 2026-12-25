// The DEPI portal's two exports: the students sheet and the gigs sheet.
//
// They are the programme's main record of the cohort's gigs, uploaded several
// times a day by the leaders. Each upload replaces the previous one of the same
// sheet. The gigs sheet's "Student ID" is the students sheet's "ID", which is
// how the two are read together, and each portal student is linked to a
// student in this application by email, then by phone. The services that
// coordinators record in the app are internal validation; these sheets are
// the cohort's official one.

import { isNationalId, normalizeDigits, normalizeHeader, normalizeNationalId, normalizePhone } from "./sheet-mapping.ts";
import { proofKey } from "./portal-review.ts";

export type PortalSheet = "students" | "gigs";

type FieldSpec = { field: string; label: string; aliases: string[]; required?: boolean };

/** The fields kept from each sheet, the headings they go by, and which are needed. */
export const portalFields: Record<PortalSheet, FieldSpec[]> = {
  students: [
    { field: "portal_id", label: "Portal student ID", aliases: ["id", "student id", "portal id", "user id"], required: true },
    { field: "email", label: "Email", aliases: ["email", "e-mail", "student email", "mail"] },
    // Used only to find our student; it is a first password, so it is never stored with the sheet.
    { field: "national_id", label: "National ID", aliases: ["national id", "national number", "nid", "national_id", "الرقم القومي", "رقم قومي", "الرقم القومى"] },
    { field: "full_name", label: "Full name", aliases: ["full name", "name", "student name"] },
    { field: "phone", label: "Phone", aliases: ["phone", "mobile", "phone number"] },
    { field: "round_code", label: "Round code", aliases: ["round code", "group code", "round"] },
    { field: "city", label: "City", aliases: ["city", "governorate"] },
    { field: "provider", label: "Provider", aliases: ["provider", "training provider"] },
    { field: "track", label: "Track", aliases: ["track"] },
    { field: "profile", label: "Profile", aliases: ["profile", "job profile"] },
    { field: "status", label: "Status", aliases: ["status"] },
    { field: "final_status", label: "Final status", aliases: ["final status"] },
    { field: "graduate_type", label: "Graduate type", aliases: ["graduate type", "graduation type"] },
    { field: "total_gigs", label: "Total gigs", aliases: ["total gigs"] },
    { field: "approved_gigs", label: "Approved gigs", aliases: ["approved gigs"] },
    { field: "rejected_gigs", label: "Rejected gigs", aliases: ["rejected gigs"] },
    { field: "total_revenue", label: "Total revenue", aliases: ["total revenue", "revenue"] },
    { field: "proof_1", label: "Proof link 1", aliases: ["proff link 1", "proof link 1"] },
    { field: "proof_2", label: "Proof link 2", aliases: ["proff link 2", "proof link 2"] },
    { field: "proof_3", label: "Proof link 3", aliases: ["proff link 3", "proof link 3"] },
    { field: "proof_extra", label: "Extra proofs", aliases: ["extra proffs", "extra proofs"] },
  ],
  gigs: [
    { field: "portal_gig_id", label: "Gig ID", aliases: ["id", "gig id"], required: true },
    { field: "portal_student_id", label: "Student ID", aliases: ["student id"], required: true },
    { field: "student_email", label: "Student email", aliases: ["student email", "email"] },
    { field: "student_name", label: "Student name", aliases: ["student name", "name"] },
    { field: "title", label: "Title", aliases: ["title", "gig title"] },
    { field: "url", label: "URL", aliases: ["url", "link", "gig url"] },
    { field: "category", label: "Category", aliases: ["category"] },
    { field: "task", label: "Task", aliases: ["task"] },
    { field: "organization", label: "Organization (platform)", aliases: ["organization", "platform"] },
    { field: "client_name", label: "Client name", aliases: ["client name", "client"] },
    { field: "price", label: "Price", aliases: ["price", "value", "amount"] },
    { field: "created_on", label: "Created on", aliases: ["created on", "created at", "created"] },
    { field: "updated_on", label: "Updated on", aliases: ["updated on", "updated at", "updated"] },
    { field: "status", label: "Status", aliases: ["status"] },
    { field: "trainer_status", label: "Trainer status (the coach)", aliases: ["trainer status", "coach status"] },
    { field: "provider_status", label: "Provider status (the portal's QC)", aliases: ["provider status"] },
    { field: "auditor_status", label: "Auditor status", aliases: ["auditor status"] },
    { field: "comment", label: "Comment", aliases: ["comment", "comments"] },
    { field: "action_by", label: "Action by", aliases: ["action by", "reviewed by"] },
    { field: "proof_url", label: "Proof screenshot", aliases: ["status proof screenshot", "proof", "proof screenshot"] },
  ],
};

/** The upload roles: supervisors, Project Operations, Coach Operations and the Quality Lead. */
export const portalUploadRoles = ["Team Supervisor", "Project Operations", "Coach Operations", "Quality Lead"];

/**
 * A proposal for the sheet: heading -> field, matching the headings exactly
 * (after normalising case, spacing and punctuation) so the gigs sheet's "ID"
 * and "Student ID" are never confused. A field is proposed once.
 */
export function guessPortalMapping(sheet: PortalSheet, headers: string[]) {
  const mapping: Record<string, string> = {};
  const used = new Set<string>();
  for (const header of headers) {
    const h = normalizeHeader(header);
    const spec = portalFields[sheet].find((f) => !used.has(f.field) && f.aliases.some((a) => normalizeHeader(a) === h));
    if (!spec) continue;
    mapping[header] = spec.field;
    used.add(spec.field);
  }
  return mapping;
}

/**
 * The mapping an upload starts from: the saved one for the columns this sheet
 * still has, then every other column recognised by its name for a field the
 * saved one does not already fill. (12 Nov 2026: the saved mapping alone was
 * used whenever one of its columns matched, so a column it lacked, such as
 * Final Status or Trainer Status, was never read, and graduates showed 0.)
 */
export function portalMappingFor(sheet: PortalSheet, headers: string[], saved?: Record<string, string> | null) {
  const known = new Set(portalFields[sheet].map((f) => f.field));
  const kept = Object.entries(saved || {}).filter(([h, f]) => headers.includes(h) && known.has(f));
  const mapping: Record<string, string> = Object.fromEntries(kept);
  const used = new Set(kept.map(([, f]) => f));
  for (const [header, field] of Object.entries(guessPortalMapping(sheet, headers.filter((h) => !(h in mapping))))) {
    if (used.has(field)) continue;
    mapping[header] = field;
    used.add(field);
  }
  return mapping;
}

/**
 * The column of a students sheet that holds national IDs, whatever its header
 * says (even the portal's own "ID"): the first whose filled cells are mostly
 * valid 14-digit Egyptian national IDs. Null when there is none.
 */
export function nationalIdColumn(headers: string[], rows: Record<string, unknown>[]) {
  for (const header of headers) {
    const filled = rows.map((r) => r[header]).filter((v) => String(v ?? "").trim());
    if (filled.length < 3) continue;
    const ids = filled.filter((v) => isNationalId(v)).length;
    if (ids / filled.length >= 0.6) return header;
  }
  return null;
}

/** What a mapping is missing before the sheet can be read. */
export function mappingProblems(sheet: PortalSheet, mapping: Record<string, string>) {
  const mapped = new Set(Object.values(mapping).filter(Boolean));
  const missing = portalFields[sheet].filter((f) => f.required && !mapped.has(f.field)).map((f) => f.label);
  if (sheet === "students" && !mapped.has("email") && !mapped.has("phone")) missing.push("Email or Phone");
  return missing;
}

/** What a new upload changes against the sheet it replaces: counts only, never names. */
export type SheetChanges = {
  /** No sheet was in use, so there is nothing to compare with. */
  first: boolean;
  rows_before: number;
  rows_now: number;
  /** Students (or gigs) the sheet in use has and this file does not, by their ID. */
  missing_now: number;
  graduates_before?: number;
  graduates_now?: number;
  /** Graduated in the sheet in use, and not Graduated (or not listed) in this file. */
  no_longer_graduated?: number;
  /** Gigs sheet: the students who have gigs in the sheet in use, and how many of them this file names on no row. */
  named_before?: number;
  named_missing?: number;
  /** Gigs sheet: rows naming a student the students sheet in use does not have; null when there is no students sheet. */
  orphans_before?: number | null;
  orphans_now?: number | null;
};

/** The share of a sheet that may go missing, or fit no student, before a person is asked. */
export const rowsDropAllowed = 0.05;

export type ReplaceReason = { code: "rows" | "missing" | "graduates" | "ungraduated" | "orphans"; text: string };

/**
 * Why a new upload needs a person's yes before it replaces the sheet in use
 * (25 December 2026). The portal's exports only grow and a graduate stays a
 * graduate, so a file with clearly fewer rows, fewer graduates, or a graduate
 * who no longer is one is most often the wrong file, a filtered export or a
 * column mapped wrongly. Counting rows is not enough: a file of the same size
 * can hold other students, and a gigs file whose Student ID column was mapped
 * to the wrong column has every row and fits nobody. So it also asks when more
 * than 5% of the students in the sheet in use are gone from the file (for the
 * gigs sheet: of the students its gigs belong to), and when more than 5% of a
 * gigs file's rows name a student the students sheet does not have and that
 * share is higher than in the gigs sheet in use. Each reason has a code that
 * does not change, which the page translates, and the same sentence in plain
 * English. An empty list means it replaces at once.
 */
export function replaceReasons(sheet: PortalSheet, c: SheetChanges) {
  const reasons: ReplaceReason[] = [];
  const tooMany = (part: number, whole: number) => whole > 0 && part > whole * rowsDropAllowed;
  if (!c.first) {
    const what = sheet === "students" ? "students" : "gigs";
    if (c.rows_before > 0 && c.rows_now < c.rows_before * (1 - rowsDropAllowed))
      reasons.push({ code: "rows", text: `This file has ${c.rows_now} ${what}; the sheet in use has ${c.rows_before}. That is more than 5% fewer.` });
    if (sheet === "students" && tooMany(c.missing_now, c.rows_before))
      reasons.push({ code: "missing", text: `${c.missing_now} of the ${c.rows_before} students in the sheet in use are not in this file. That is more than 5%.` });
    if (sheet === "gigs" && tooMany(Number(c.named_missing || 0), Number(c.named_before || 0)))
      reasons.push({
        code: "missing",
        text: `${c.named_missing} of the ${c.named_before} students who have gigs in the sheet in use have none in this file. That is more than 5%.`,
      });
    if (sheet === "students") {
      if (Number(c.graduates_now || 0) < Number(c.graduates_before || 0))
        reasons.push({ code: "graduates", text: `This file has ${c.graduates_now || 0} graduates; the sheet in use has ${c.graduates_before}.` });
      if (Number(c.no_longer_graduated || 0) > 0)
        reasons.push({
          code: "ungraduated",
          text: `${c.no_longer_graduated} students who are Graduated in the sheet in use are not Graduated in this file, or are not in it.`,
        });
    }
  }
  // Asked of a first gigs sheet too: it is measured against the students sheet.
  if (sheet === "gigs" && c.orphans_now != null && c.rows_now > 0) {
    const share = c.orphans_now / c.rows_now;
    const shareBefore = c.rows_before > 0 ? Number(c.orphans_before || 0) / c.rows_before : 0;
    if (share > rowsDropAllowed && share > shareBefore)
      reasons.push({
        code: "orphans",
        text: `${c.orphans_now} of this file's ${c.rows_now} gigs name a student who is not in the students sheet, a larger share than in the sheet in use. Check that the right column is mapped to Student ID, or upload the students sheet of the same export first.`,
      });
  }
  return reasons;
}

const text = (v: unknown, max = 500) => {
  const s = String(v ?? "").trim();
  return s ? s.slice(0, max) : null;
};
const number = (v: unknown) => {
  const s = normalizeDigits(String(v ?? "")).replace(/[^0-9.\-]/g, "");
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};
/** A date from a sheet: an ISO or written date, or Excel's day number. */
export function sheetDate(v: unknown) {
  const s = String(v ?? "").trim();
  if (!s) return null;
  if (/^\d{4,6}(\.\d+)?$/.test(s)) {
    const serial = Number(s);
    if (serial > 20000 && serial < 80000) return new Date(Math.round((serial - 25569) * 86400000)).toISOString();
  }
  // A written day/month/year, as Egypt writes it, with an optional time: the
  // browser's own reading takes 03/11/2026 for 11 March and refuses 13/11/2026
  // (12 November 2026). Read as Cairo time.
  const dmy = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?)?$/i);
  if (dmy) {
    const [, d, m, y, hh = "0", mm = "0", ss = "0", ampm] = dmy;
    let hour = Number(hh) % 24;
    if (ampm) hour = (Number(hh) % 12) + (/pm/i.test(ampm) ? 12 : 0);
    const day = Number(d), month = Number(m);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    // Cairo's offset on that day (two hours, three in summer time).
    const guess = Date.UTC(Number(y), month - 1, day, hour, Number(mm), Number(ss));
    const cairo = new Date(new Date(guess).toLocaleString("en-US", { timeZone: "Africa/Cairo" })).getTime();
    const utc = new Date(new Date(guess).toLocaleString("en-US", { timeZone: "UTC" })).getTime();
    return new Date(guess - (cairo - utc)).toISOString();
  }
  const parsed = Date.parse(s);
  return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
}

/** One students-sheet row, mapped and cleaned. */
export function portalStudentRow(row: Record<string, unknown>) {
  const proofs = [row.proof_1, row.proof_2, row.proof_3, row.proof_extra].map((v) => text(v, 1000)).filter(Boolean);
  return {
    portal_id: text(row.portal_id, 80),
    email: text(row.email, 200)?.toLowerCase() || null,
    full_name: text(row.full_name, 200),
    phone: text(row.phone) ? normalizePhone(row.phone) : null,
    round_code: text(row.round_code, 80),
    city: text(row.city, 80),
    provider: text(row.provider, 80),
    track: text(row.track, 120),
    profile: text(row.profile, 200),
    status: text(row.status, 60),
    final_status: text(row.final_status, 60),
    graduate_type: text(row.graduate_type, 80),
    total_gigs: number(row.total_gigs),
    approved_gigs: number(row.approved_gigs),
    rejected_gigs: number(row.rejected_gigs),
    total_revenue: number(row.total_revenue),
    proof_links: JSON.stringify(proofs),
  };
}

/** One gigs-sheet row, mapped and cleaned. */
export function portalGigRow(row: Record<string, unknown>) {
  return {
    portal_gig_id: text(row.portal_gig_id, 80),
    portal_student_id: text(row.portal_student_id, 80),
    student_email: text(row.student_email, 200)?.toLowerCase() || null,
    student_name: text(row.student_name, 200),
    title: text(row.title, 300),
    url: text(row.url, 1000),
    category: text(row.category, 80),
    task: text(row.task, 300),
    organization: text(row.organization, 120),
    client_name: text(row.client_name, 200),
    price: number(row.price),
    created_on: sheetDate(row.created_on),
    updated_on: sheetDate(row.updated_on),
    status: text(row.status, 60),
    trainer_status: text(row.trainer_status, 60),
    provider_status: text(row.provider_status, 60),
    auditor_status: text(row.auditor_status, 60),
    comment: text(row.comment, 1000),
    action_by: text(row.action_by, 200),
    proof_url: text(row.proof_url, 1000),
    // The key of the gig's quality review (lib/domain/portal-review).
    proof_key: proofKey({ proof_url: text(row.proof_url, 1000), portal_gig_id: text(row.portal_gig_id, 120) }),
  };
}

/** A name reduced for comparison: lower case, no tashkeel or tatweel, one spelling of alef, taa marbuta and yaa. */
export function nameKey(value: unknown) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** The key for a student's name within their group; the same name twice in a group is not used. */
export const nameInGroup = (group: unknown, name: unknown) => `${String(group ?? "").trim().toUpperCase()}|${nameKey(name)}`;

/**
 * The application student a portal row belongs to, from the surest sign to the
 * weakest: the same national ID, email or mobile in the mapped columns; then a
 * national ID, email or mobile found in any other cell of the row (`cells`);
 * last, the same name as exactly one of our students in the group the row's
 * round code names (`byNameInGroup`, where an ambiguous name maps to "").
 */
export function linkStudent(
  row: { email?: string | null; phone?: string | null; national_id?: unknown; full_name?: string | null; round_code?: string | null },
  byEmail: Map<string, string>,
  byPhone: Map<string, string>,
  byNationalId: Map<string, string> = new Map(),
  more: { cells?: unknown[]; byNameInGroup?: Map<string, string> } = {},
) {
  // A value two of our students share maps to "" (see ownersOf): it names
  // nobody, so the row is left for someone to link by hand (12 November 2026).
  const nid = normalizeNationalId(row.national_id);
  if (isNationalId(nid) && byNationalId.get(nid)) return byNationalId.get(nid)!;
  const direct = linkByContact(row, byEmail, byPhone);
  if (direct) return direct;
  // Any other cell of the row: a national ID or an email wherever it is. Not a
  // phone: a number in a free-text column is too often someone else's.
  for (const cell of more.cells || []) {
    const text = normalizeDigits(cell);
    for (const n of text.match(/\d{14}/g) || []) if (byNationalId.get(n)) return byNationalId.get(n)!;
    for (const e of text.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) || []) if (byEmail.get(e.toLowerCase())) return byEmail.get(e.toLowerCase())!;
  }
  if (more.byNameInGroup && row.full_name && row.round_code) {
    const id = more.byNameInGroup.get(nameInGroup(row.round_code, row.full_name));
    if (id) return id;
  }
  return null;
}

function linkByContact(row: { email?: string | null; phone?: string | null }, byEmail: Map<string, string>, byPhone: Map<string, string>) {
  if (row.email && byEmail.get(row.email)) return byEmail.get(row.email)!;
  for (const phone of String(row.phone || "").split(" / "))
    if (phone && byPhone.get(phone)) return byPhone.get(phone)!;
  return null;
}

/**
 * Adds a student under a key, or marks the key as shared by two students
 * (an empty owner), so a value like a family phone links nobody.
 */
export function claimKey(map: Map<string, string>, key: string, studentId: string) {
  if (!key) return;
  const held = map.get(key);
  map.set(key, held === undefined || held === studentId ? studentId : "");
}
