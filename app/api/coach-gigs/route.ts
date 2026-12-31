import { failure } from "@/lib/errors";
import { actor, all, permit, rateLimit } from "@/lib/server";
import { sameSide } from "@/lib/demo";
import { portalGigStage, portalWaitsForCoachSql } from "@/lib/domain/portal-figures";
import { reviewOfGigSql, threadKeyOf } from "@/lib/domain/portal-review";
import { reviewNotes } from "@/lib/portal-review-notes";
import { portalCoachSql } from "@/lib/portal-coaches";

export const dynamic = "force-dynamic";

// The coach's Gigs tab: every portal gig of the coach's students that our
// quality team has approved or rejected, for the coach to carry out on the
// ministry portal, and (17 November 2026) the ones still waiting for the coach
// on the portal that our quality team has not checked yet, to see what is
// coming. Each gig comes with its link and proof link, and the student's
// portal record (the portal's ID, name, email, phone and round) so the coach
// finds them there. Reviewers' names are not sent.

async function inChunks<T>(ids: string[], read: (slice: string[]) => Promise<T[]>) {
  const slices: string[][] = [];
  for (let i = 0; i < ids.length; i += 400) slices.push(ids.slice(i, i + 400));
  return (await Promise.all(slices.map(read))).flat();
}
const proofList = (value: unknown) => {
  try {
    const list = JSON.parse(String(value || "[]"));
    return Array.isArray(list) ? list.filter((v) => typeof v === "string" && v.trim()) : [];
  } catch {
    return [];
  }
};

export async function GET() {
  try {
    const u = await actor();
    permit(u, ["Coach"]);
    // The rate limit, the coach's students and the two sheets in use, together (12 November 2026).
    const latest = (sheet: string) =>
      all("SELECT batch_id FROM portal_uploads WHERE sheet=? AND status='Active' ORDER BY committed_at DESC LIMIT 1", sheet).then(
        (rows) => rows[0]?.batch_id as string | undefined,
      );
    const [, students, studentsBatch, gigsBatch] = await Promise.all([
      rateLimit("coach-gigs:" + u.id, 60, 60),
      // The students of the groups this coach carries out on the portal: the
      // portal's own coach for the group, from its Coaches sheet, or the group's
      // coach here when the sheet names nobody with an account (3 November 2026);
      // and the groups assigned to them in our system, whatever the sheet says
      // (17 November 2026), so a coach always sees their own groups' gigs.
      all(
        `SELECT s.id,s.name,s.group_id FROM students s JOIN groups g ON g.id=s.group_id
         WHERE s.lifecycle='Active' AND COALESCE(g.delivery_model,'Regular')<>'Industry' AND ${sameSide(u, "g.id")}
           AND (g.coach=? OR ${portalCoachSql("g")}=?)`,
        u.id,
        u.id,
      ),
      latest("students"),
      latest("gigs"),
    ]);
    const byId = new Map(students.map((s: any) => [String(s.id), s]));
    const ids = [...byId.keys()];
    const marks = (slice: string[]) => slice.map(() => "?").join(",");
    if (!studentsBatch || !gigsBatch || !ids.length) return Response.json({ gigs: [] }, { headers: { "Cache-Control": "no-store" } });

    const portalStudents = await inChunks(ids, (slice) =>
      all(
        `SELECT portal_id,student_id,full_name,email,phone,round_code,provider,final_status,proof_links FROM portal_students WHERE batch_id=? AND student_id IN (${marks(slice)})`,
        studentsBatch,
        ...slice,
      ),
    );
    const portalOf = new Map(portalStudents.map((p: any) => [String(p.portal_id), p]));
    const portalIds = [...portalOf.keys()];
    const rows = portalIds.length
      ? await inChunks(portalIds, (slice) =>
          all(
            `SELECT z.portal_gig_id,z.portal_student_id,z.title,z.url,z.proof_url,z.price,z.created_on,z.status,z.trainer_status,z.provider_status,z.auditor_status,
                    r.status qc_status,r.comment qc_comment,r.reviewed_at qc_reviewed_at,r.proof_key qc_key
             FROM portal_gigs z LEFT JOIN portal_gig_reviews r ON r.portal_gig_id=${reviewOfGigSql("z")}
             WHERE z.batch_id=? AND z.portal_student_id IN (${marks(slice)})
               AND (r.status IN ('Approved','Rejected') OR (coalesce(r.status,'Pending')='Pending' AND ${portalWaitsForCoachSql("z")}))
             ORDER BY coalesce(r.reviewed_at,z.created_on)`,
            gigsBatch,
            ...slice,
          ),
        )
      : [];
    // Every comment of our quality team on each gig, the earlier ones with the new (without the reviewers' names).
    const notes = await reviewNotes(rows.map((g: any) => threadKeyOf(g)), false);
    const gigs = rows.map((g: any) => {
      const p: any = portalOf.get(String(g.portal_student_id));
      const ours: any = byId.get(String(p?.student_id));
      return {
        id: g.portal_gig_id,
        title: g.title,
        url: g.url || null,
        proof_url: g.proof_url || null,
        price: g.price === null || g.price === undefined ? null : Number(g.price),
        date: g.created_on,
        portal_status: g.status || null,
        trainer_status: g.trainer_status || null,
        provider_status: g.provider_status || null,
        auditor_status: g.auditor_status || null,
        // Still waiting for the coach on the portal, the rule every count uses.
        waiting: portalGigStage(g) === "coach",
        // Pending: our quality team has not decided it yet (view only for the coach).
        qc_status: g.qc_status === "Approved" || g.qc_status === "Rejected" ? g.qc_status : "Pending",
        qc_comment: g.qc_comment || null,
        qc_at: g.qc_reviewed_at || null,
        qc_notes: notes.get(threadKeyOf(g)) || [],
        student: {
          id: ours?.id || p?.student_id || null,
          name: ours?.name || p?.full_name || null,
          group_id: ours?.group_id || null,
          portal_id: p?.portal_id || null,
          portal_name: p?.full_name || null,
          email: p?.email || null,
          phone: p?.phone || null,
          round_code: p?.round_code || null,
          provider: p?.provider || null,
          final_status: p?.final_status || null,
          proofs: proofList(p?.proof_links),
        },
      };
    });
    return Response.json({ gigs }, { headers: { "Cache-Control": "no-store" } });
  } catch (e: any) {
    return failure(e, "coach-gigs");
  }
}
