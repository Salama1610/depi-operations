import { failure } from "@/lib/errors";
import { actor, all, permit, rateLimit } from "@/lib/server";
import { policy } from "@/lib/domain/rules";
import { graduatesByTrack, portalGigStage, portalGraduation } from "@/lib/domain/portal-figures";
import { sameSide } from "@/lib/demo";
import { reviewOfGigSql, threadKeyOf, waitsForCoach } from "@/lib/domain/portal-review";
import { reviewNotes } from "@/lib/portal-review-notes";

export const dynamic = "force-dynamic";

// A coach's read-only view of their own students' progress: how many gigs
// count toward graduation (x of 3), their total in US dollars, and each gig's
// status in our review and on the ministry portal.
//
// A coach never learns how a gig was paid for: nothing here selects the
// client account a gig was ordered or paid from, the client's name, or the
// gig's free-text title. "Own students" means the groups the person coaches,
// as the group's coach or through an active Outcome or Support assignment; a
// one-session backup coach does not get the group's progress.


async function inChunks<T>(ids: string[], read: (slice: string[]) => Promise<T[]>) {
  const slices: string[][] = [];
  for (let i = 0; i < ids.length; i += 400) slices.push(ids.slice(i, i + 400));
  return (await Promise.all(slices.map(read))).flat();
}

export async function GET() {
  try {
    const u = await actor();
    permit(u, ["Coach"]);
    await rateLimit("coach-progress:" + u.id, 60, 60);
    const students = await all(
      `SELECT s.id,s.name,s.group_id,s.phone,g.track FROM students s JOIN groups g ON g.id=s.group_id
       WHERE s.lifecycle='Active' AND COALESCE(g.delivery_model,'Regular')<>'Industry' AND ${sameSide(u, "g.id")}
         AND (g.coach=? OR EXISTS (SELECT 1 FROM group_coaches gc WHERE gc.group_id=g.id AND gc.user_id=? AND gc.status='Active' AND gc.coach_type IN ('Outcome Coach','Support Coach')))
       ORDER BY s.group_id,s.name`,
      u.id,
      u.id,
    );
    const ids = students.map((s: any) => s.id);
    const marks = (slice: string[]) => slice.map(() => "?").join(",");

    const gigs = await inChunks(ids, (slice) =>
      all(
        `SELECT z.id,z.student_id,z.platform,z.value,z.currency,z.status gig_status,z.created_at,z.paid_on,x.usd_value,
                (SELECT e.status FROM evidence e WHERE e.gig_id=z.id ORDER BY e.created_at DESC LIMIT 1) review_status
         FROM gigs z LEFT JOIN gig_fx_applications x ON x.gig_id=z.id
         WHERE z.student_id IN (${marks(slice)}) ORDER BY z.created_at`,
        ...slice,
      ),
    );

    // The ministry portal's latest upload of each sheet, linked to our students.
    const [studentsBatch, gigsBatch] = await Promise.all(
      ["students", "gigs"].map(async (sheet) => {
        const rows = await all("SELECT batch_id FROM portal_uploads WHERE sheet=? AND status='Active' ORDER BY committed_at DESC LIMIT 1", sheet);
        return rows[0]?.batch_id as string | undefined;
      }),
    );
    const portalStudents = studentsBatch
      ? await inChunks(ids, (slice) =>
          all(
            `SELECT portal_id,student_id,final_status,total_gigs,approved_gigs,rejected_gigs FROM portal_students WHERE batch_id=? AND student_id IN (${marks(slice)})`,
            studentsBatch,
            ...slice,
          ),
        )
      : [];
    // Each student's attendance at their group's sessions, for the week filter.
    const attendance = await inChunks(ids, (slice) =>
      all(
        `SELECT a.student_id,a.status,t.starts_at,t.week FROM attendance a JOIN sessions t ON t.id=a.session_id
         WHERE t.status<>'Cancelled' AND a.student_id IN (${marks(slice)})`,
        ...slice,
      ),
    );
    const portalIds = portalStudents.map((p: any) => String(p.portal_id));
    const portalGigs = gigsBatch && portalIds.length
      ? await inChunks(portalIds, (slice) =>
          all(
            `SELECT z.portal_gig_id,z.portal_student_id,z.title,z.url,z.proof_url,z.price,z.created_on,z.status,z.trainer_status,z.provider_status,z.auditor_status,
                    r.status qc_status,r.comment qc_comment,r.reviewed_at qc_reviewed_at,r.proof_key qc_key
             FROM portal_gigs z LEFT JOIN portal_gig_reviews r ON r.portal_gig_id=${reviewOfGigSql("z")}
             WHERE z.batch_id=? AND z.portal_student_id IN (${marks(slice)}) ORDER BY z.created_on`,
            gigsBatch,
            ...slice,
          ),
        )
      : [];

    // Our quality team's comments on each gig, the earlier ones with the new (without the reviewers' names).
    const qcNotes = await reviewNotes(portalGigs.map((p: any) => threadKeyOf(p)), false);
    const portalOf = new Map(portalStudents.map((p: any) => [p.student_id, p]));
    const result = students.map((s: any) => {
      const theirs = gigs
        .filter((g: any) => g.student_id === s.id)
        .map((g: any) => {
          const usd = g.currency === "USD" ? Number(g.value) : Number(g.usd_value) || 0;
          return {
            id: g.id,
            platform: g.platform,
            usd: Math.round(usd * 100) / 100,
            date: g.paid_on || g.created_at,
            gig_status: g.gig_status,
            review_status: g.review_status || null,
          };
        });
      const portal = portalOf.get(s.id);
      // Graduation is the portal's (3 Nov 2026): its Final Status, or the gigs
      // it approved, the same rule as every other screen (lib/domain/portal-figures).
      const approvedOnPortal = portal
        ? portalGigs.filter((p: any) => String(p.portal_student_id) === String(portal.portal_id) && portalGigStage(p) === "approved")
        : [];
      return {
        id: s.id,
        name: s.name,
        group_id: s.group_id,
        phone: s.phone || null,
        attendance: attendance
          .filter((a: any) => a.student_id === s.id)
          .map((a: any) => ({ at: a.starts_at, week: a.week, present: a.status !== "Absent" })),
        // Management & ERP students are graduates (3 December 2026).
        graduation: portalGraduation({ graduated: graduatesByTrack(s.track) || /^graduated$/i.test(String(portal?.final_status || "").trim()), approved: approvedOnPortal.length }),
        by_track: graduatesByTrack(s.track) && !/^graduated$/i.test(String(portal?.final_status || "").trim()),
        counted: approvedOnPortal.length,
        total_usd: Math.round(approvedOnPortal.reduce((sum: number, g: any) => sum + (Number(g.price) || 0), 0) * 100) / 100,
        // The gig's own status follows the client-account workflow, so it stays
        // on the server: the coach sees where the gig is in our review only.
        gigs: theirs.map(({ gig_status: _workflow, ...shown }) => shown),
        portal: portal
          ? {
              final_status: portal.final_status || null,
              // The portal sheet's own summary of the student's gigs.
              total: portal.total_gigs === null || portal.total_gigs === undefined ? null : Number(portal.total_gigs),
              approved: portal.approved_gigs === null || portal.approved_gigs === undefined ? null : Number(portal.approved_gigs),
              rejected: portal.rejected_gigs === null || portal.rejected_gigs === undefined ? null : Number(portal.rejected_gigs),
              gigs: portalGigs
                .filter((p: any) => String(p.portal_student_id) === String(portal.portal_id))
                .map((p: any) => ({
                  id: p.portal_gig_id,
                  title: p.title,
                  price: p.price === null || p.price === undefined ? null : Number(p.price),
                  date: p.created_on,
                  status: p.status,
                  auditor_status: p.auditor_status,
                  trainer_status: p.trainer_status,
                  provider_status: p.provider_status,
                  url: p.url || null,
                  // Our quality team's check, for the coach to act on in the portal.
                  qc_status: p.qc_status === "Pending" && !waitsForCoach(p) ? null : p.qc_status || null,
                  qc_comment: p.qc_comment || null,
                  qc_at: p.qc_reviewed_at || null,
                  qc_notes: qcNotes.get(threadKeyOf(p)) || [],
                })),
            }
          : null,
      };
    });
    return Response.json({ students: result, needed: policy.gigCount }, { headers: { "Cache-Control": "no-store" } });
  } catch (e: any) {
    return failure(e, "coach-progress");
  }
}
