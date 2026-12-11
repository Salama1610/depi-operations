import { failure } from "@/lib/errors";
import { actor, all, permit, rateLimit, refuseDemo } from "@/lib/server";
import { sameSide } from "@/lib/demo";
import { graduateGroupRoles, graduateGroupScope, graduatesByPerson } from "@/lib/domain/portal-coach-students";
import { graduatesByTrack } from "@/lib/domain/portal-figures";

export const dynamic = "force-dynamic";

// Each coordinator's and each coach's share of graduates, group by group, at
// the reader's own level (11 December 2026): Coach Operations, the
// administrators, Project Operations and the Higher Board read every
// coordinator and coach; a supervisor the groups they supervise; a coordinator
// their own groups; a coach their own groups, as one line. The same students
// and the same standing as the coaches' table (see
// lib/domain/portal-coach-students). Counts only: no student's name or
// contact is sent.

export async function GET() {
  try {
    const u = await actor();
    refuseDemo(u);
    permit(u, graduateGroupRoles);
    await rateLimit("graduate-groups:" + u.id, 30, 60);
    const scope = graduateGroupScope(u.roles);
    // Which groups the reader's level reaches.
    const reach: string[] = [];
    const args: string[] = [];
    if (!scope.everyone) {
      if (scope.coordinator) {
        reach.push("g.coordinator=?");
        args.push(u.id);
      }
      if (scope.supervisor) {
        reach.push("g.supervisor=?");
        args.push(u.id);
      }
      // A coach's own groups: as the group's coach or through an active Outcome or Support assignment, as on their Students page.
      if (scope.coach) {
        reach.push("(g.coach=? OR EXISTS (SELECT 1 FROM group_coaches gc WHERE gc.group_id=g.id AND gc.user_id=? AND gc.status='Active' AND gc.coach_type IN ('Outcome Coach','Support Coach')))");
        args.push(u.id, u.id);
      }
    }
    const batch = (
      await all("SELECT batch_id FROM portal_uploads WHERE sheet='students' AND status='Active' ORDER BY committed_at DESC LIMIT 1")
    )[0]?.batch_id as string | undefined;
    if (!batch) return Response.json({ sheet: false }, { headers: { "Cache-Control": "no-store" } });
    // Graduates whose record we have closed stay among their coach's students.
    const students = (await all(
      `SELECT s.id,s.group_id,g.coach coach_id,c.name coach_name,g.coordinator coordinator_id,k.name coordinator_name,g.track
       FROM students s JOIN groups g ON g.id=s.group_id LEFT JOIN users c ON c.id=g.coach LEFT JOIN users k ON k.id=g.coordinator
       WHERE s.lifecycle IN ('Active','Graduate Closed') AND COALESCE(g.delivery_model,'Regular')<>'Industry' AND ${sameSide(u, "g.id")}
         ${scope.everyone ? "" : "AND (" + (reach.join(" OR ") || "1=0") + ")"}`,
      ...args,
    )) as any[];
    // Only the standing of the students listed leaves the server, and only as counts.
    const portal = await all("SELECT student_id,final_status FROM portal_students WHERE batch_id=? AND student_id IS NOT NULL", batch);
    const onSheet = new Set((portal as any[]).filter((p) => /^graduated$/i.test(String(p.final_status || "").trim())).map((p) => String(p.student_id)));
    // Management & ERP students are graduates (3 December 2026), on the portal sheet or not.
    const graduating = [...portal, ...students.filter((s) => graduatesByTrack(s.track)).map((s) => ({ student_id: s.id, final_status: "Graduated" }))];
    const marked = students.map((s) => ({
      ...s,
      by_track: graduatesByTrack(s.track) && !onSheet.has(String(s.id)),
      // A coach reads one line, their own, with every group they coach.
      ...(scope.coachOnly ? { coach_id: u.id, coach_name: u.name } : {}),
    }));
    const by_person = scope.coachOnly
      ? { coordinators: [], coaches: graduatesByPerson(marked, graduating, "coach") }
      : { coordinators: graduatesByPerson(marked, graduating, "coordinator"), coaches: graduatesByPerson(marked, graduating, "coach") };
    return Response.json({ sheet: true, own: !scope.everyone, coach_only: scope.coachOnly, opens: scope.opens, by_person }, { headers: { "Cache-Control": "no-store" } });
  } catch (e: any) {
    return failure(e, "graduate-groups");
  }
}
