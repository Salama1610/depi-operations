// A student's figures from the ministry portal's sheets: the official record
// of graduation and gigs (see app/portal-view.tsx). The Overview and the
// Dashboard read them, so they change with every upload of the students or
// gigs sheet. One rule here, used by the workspace and the Dashboard alike.

/** Where a portal gig stands: approved or rejected for good, or waiting for the coach or the auditor. */
export type PortalGigStage = "approved" | "rejected" | "coach" | "auditor";

const decided = (v: unknown) => String(v ?? "").trim().toLowerCase();

type GigStatuses = { status?: unknown; trainer_status?: unknown; provider_status?: unknown; auditor_status?: unknown };

/**
 * The coach's decision on the portal: the sheet's Trainer Status. Provider
 * Status is the portal's own quality check, after the coach (7 November 2026).
 * Sheets uploaded before then had no Trainer Status, so for their rows the
 * Provider Status stands in, as the app read it until then.
 */
export function coachStatusOf(g: GigStatuses) {
  return String(g.trainer_status ?? "").trim() || String(g.provider_status ?? "").trim();
}

/** coachStatusOf as SQL on a portal_gigs alias. */
export const coachStatusSql = (z = "z") => `coalesce(nullif(trim(${z}.trainer_status),''),${z}.provider_status,'')`;

/**
 * The gig's stage from its statuses. The overall status settles it when it is
 * Approved or Rejected; otherwise the coach decides first (Pending, blank or
 * Edited after a change). "auditor" is everything after the coach: the
 * portal's own QC (Provider Status), then the auditor, neither in our hands.
 */
export function portalGigStage(g: GigStatuses): PortalGigStage {
  const status = decided(g.status);
  if (status === "approved") return "approved";
  if (status === "rejected") return "rejected";
  return decided(coachStatusOf(g)) === "approved" ? "auditor" : "coach";
}

/** Narrows a read to the gigs of the "coach" stage above, as SQL on a portal_gigs alias. */
export const portalWaitsForCoachSql = (z = "z") =>
  `lower(trim(coalesce(${z}.status,''))) NOT IN ('approved','rejected') AND lower(trim(${coachStatusSql(z)}))<>'approved'`;

export type PortalFigures = {
  /** The portal's Final Status is Graduated. */
  graduated: boolean;
  final_status: string | null;
  graduate_type: string | null;
  gigs: number;
  approved: number;
  rejected: number;
  /** Waiting for the coach's decision on the portal. */
  coach: number;
  /** Approved by the coach, waiting for the auditor. */
  auditor: number;
  /** Our quality team's verdicts on the student's gigs, whatever stage the portal has them at. */
  qc_approved: number;
  qc_rejected: number;
  /**
   * Our verdicts among the gigs still waiting for the coach only (28 November 2026):
   * the numbers to put beside "waiting for the coach". The two above count every
   * gig, most of them long decided on the portal, and read next to a handful of
   * waiting gigs they were many times larger than the number they sat under.
   */
  waiting_qc_approved: number;
  waiting_qc_rejected: number;
  /** Graduated by the track rule only: the portal sheet does not say so. */
  by_track?: boolean;
};

/**
 * Where a graduate total comes from (7 December 2026, so it can be checked
 * against the uploaded sheet): "1,721 from the sheet + 175 Management & ERP",
 * or "" when every graduate is the sheet's own.
 */
export const graduateSplit = (t: (key: string, values?: Record<string, string | number>) => string, graduated: number, byTrack: number) =>
  byTrack > 0 ? t("{v0} from the sheet + {v1} Management & ERP", { v0: graduated - byTrack, v1: byTrack }) : "";

/**
 * Tracks whose students count as graduates whatever the portal says (3 December
 * 2026, the owner: the Management & ERP track). Most of its students are not
 * on the portal sheet at all, so the rule reads our group's track.
 */
export const graduateTracks = ["Management & ERP"];
export const graduatesByTrack = (track: unknown) => graduateTracks.some((t) => t.toLowerCase() === String(track ?? "").trim().toLowerCase());

/** Marks each student of a graduate track as graduated, adding figures for one the portal sheet does not have. */
export function withTrackGraduates(figures: Map<string, PortalFigures>, students: { id?: unknown; track?: unknown }[]) {
  for (const s of students) {
    if (!s.id || !graduatesByTrack(s.track)) continue;
    const id = String(s.id);
    const seen = figures.get(id);
    figures.set(id, {
      gigs: 0, approved: 0, rejected: 0, coach: 0, auditor: 0, qc_approved: 0, qc_rejected: 0, waiting_qc_approved: 0, waiting_qc_rejected: 0,
      final_status: null,
      ...seen,
      graduated: true,
      by_track: !seen?.graduated || seen.by_track === true,
      graduate_type: seen?.graduate_type || "Management & ERP track",
    });
  }
  return figures;
}

/** How far a final status has come, to pick one when a student has two portal records. */
const progress = (finalStatus: unknown) => ({ graduated: 2, started: 1 })[decided(finalStatus) as "graduated" | "started"] ?? 0;

/**
 * Each linked student's portal figures, from the students sheet's rows (their
 * final status) and the gigs sheet's rows (with our QC verdict as `qc`).
 * Keyed by our student ID; a student with no portal record has no entry.
 */
export function portalFiguresByStudent(
  students: { student_id?: unknown; final_status?: unknown; graduate_type?: unknown }[],
  gigs: { student_id?: unknown; status?: unknown; trainer_status?: unknown; provider_status?: unknown; auditor_status?: unknown; qc?: unknown }[],
) {
  const out = new Map<string, PortalFigures>();
  for (const p of students) {
    const id = String(p.student_id ?? "");
    if (!id) continue;
    const seen = out.get(id);
    if (seen && progress(seen.final_status) >= progress(p.final_status)) continue;
    out.set(id, {
      graduated: decided(p.final_status) === "graduated",
      final_status: p.final_status == null ? null : String(p.final_status),
      graduate_type: p.graduate_type == null ? null : String(p.graduate_type),
      gigs: seen?.gigs ?? 0,
      approved: seen?.approved ?? 0,
      rejected: seen?.rejected ?? 0,
      coach: seen?.coach ?? 0,
      auditor: seen?.auditor ?? 0,
      qc_approved: seen?.qc_approved ?? 0,
      qc_rejected: seen?.qc_rejected ?? 0,
      waiting_qc_approved: seen?.waiting_qc_approved ?? 0,
      waiting_qc_rejected: seen?.waiting_qc_rejected ?? 0,
    });
  }
  for (const g of gigs) {
    const figures = out.get(String(g.student_id ?? ""));
    if (!figures) continue;
    figures.gigs++;
    const stage = portalGigStage(g);
    figures[stage]++;
    if (g.qc === "Approved") figures.qc_approved++;
    if (g.qc === "Rejected") figures.qc_rejected++;
    if (stage === "coach" && g.qc === "Approved") figures.waiting_qc_approved++;
    if (stage === "coach" && g.qc === "Rejected") figures.waiting_qc_rejected++;
  }
  return out;
}

/**
 * A student's graduation as every screen shows it (3 Nov 2026: from the
 * portal sheets, not our own evidence): "Graduated" when the portal's Final
 * Status says so, otherwise how many gigs the portal approved, out of three.
 */
export function portalGraduation(f?: { graduated?: boolean; approved?: number } | null) {
  if (f?.graduated) return "Graduated";
  return `${Math.min(Number(f?.approved) || 0, 3)}/3`;
}

/** The figures of a set of students added up, for a tile or a row of a table. */
export function sumPortalFigures(list: (PortalFigures | null | undefined)[]) {
  const total = { students: 0, graduated: 0, by_track: 0, gigs: 0, approved: 0, rejected: 0, coach: 0, auditor: 0, qc_approved: 0, qc_rejected: 0, waiting_qc_approved: 0, waiting_qc_rejected: 0 };
  for (const f of list) {
    if (!f) continue;
    total.students++;
    if (f.graduated) total.graduated++;
    if (f.by_track) total.by_track++;
    total.gigs += f.gigs;
    total.approved += f.approved;
    total.rejected += f.rejected;
    total.coach += f.coach;
    total.auditor += f.auditor;
    total.qc_approved += f.qc_approved;
    total.qc_rejected += f.qc_rejected;
    total.waiting_qc_approved += f.waiting_qc_approved;
    total.waiting_qc_rejected += f.waiting_qc_rejected;
  }
  return total;
}
