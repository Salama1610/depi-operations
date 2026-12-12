import { failure } from "@/lib/errors";
import { actor, all, permit, rateLimit, refuseDemo } from "@/lib/server";
import { calculatePayments, paymentRates, roundPaymentRoles } from "@/lib/domain/round-payments";
import { graduatesByTrack } from "@/lib/domain/portal-figures";

export const dynamic = "force-dynamic";

// What each coach, coordinator and supervisor is owed for Round 5, worked out
// from the system's records (see lib/domain/round-payments), for the
// administrators only. Counts and amounts; no student is named. Two optional
// settings, kept in the database and not in the code, add to it: the boost
// graduates ("payroll:boost", a list of student ids) and the report's own
// estimates to set beside the results ("payroll:estimates").

const setting = async (key: string) => {
  const row: any = (await all("SELECT value FROM system_configuration WHERE key=?", key))[0];
  if (!row) return null;
  try {
    return typeof row.value === "string" ? JSON.parse(row.value) : row.value;
  } catch {
    return null;
  }
};

export async function GET() {
  try {
    const u = await actor();
    refuseDemo(u);
    permit(u, roundPaymentRoles);
    await rateLimit("round-payments:" + u.id, 20, 60);
    const batch = (await all("SELECT batch_id FROM portal_uploads WHERE sheet='students' AND status='Active' ORDER BY committed_at DESC LIMIT 1"))[0]?.batch_id as string | undefined;
    const regular = "COALESCE(g.delivery_model,'Regular')<>'Industry' AND g.id NOT LIKE 'DEMO-%'";
    const [groups, assignments, sessions, students, graduated, users, boost, estimates, open] = await Promise.all([
      all(`SELECT g.id,g.coach,g.coordinator,g.supervisor FROM groups g WHERE ${regular}`),
      all(`SELECT c.group_id,c.user_id,c.coach_type,c.status FROM group_coaches c JOIN groups g ON g.id=c.group_id WHERE c.coach_type IN ('Outcome Coach','Support Coach') AND ${regular}`),
      all(`SELECT s.group_id,s.coach_id,s.session_day FROM sessions s JOIN groups g ON g.id=s.group_id WHERE s.status='Confirmed' AND ${regular}`),
      all(`SELECT s.id,s.group_id,s.lifecycle,g.track FROM students s JOIN groups g ON g.id=s.group_id WHERE ${regular}`),
      batch
        ? all("SELECT student_id FROM portal_students WHERE batch_id=? AND student_id IS NOT NULL AND LOWER(TRIM(final_status))='graduated'", batch)
        : Promise.resolve([]),
      all("SELECT id,name FROM users"),
      setting("payroll:boost"),
      setting("payroll:estimates"),
      all(`SELECT COUNT(*) n FROM sessions s JOIN groups g ON g.id=s.group_id WHERE s.status<>'Confirmed' AND s.status<>'Cancelled' AND ${regular}`),
    ]);
    const result = calculatePayments({
      groups: groups as any[],
      assignments: assignments as any[],
      sessions: (sessions as any[]).map((s) => ({ group_id: s.group_id, coach_id: s.coach_id, month: String(s.session_day).slice(0, 7) })),
      students: (students as any[]).map((s) => ({ id: s.id, group_id: s.group_id, lifecycle: s.lifecycle, track: graduatesByTrack(s.track) ? "Management & ERP" : s.track })),
      graduated: new Set((graduated as any[]).map((r) => String(r.student_id))),
      boost: new Set(Array.isArray(boost) ? boost.map(String) : []),
      names: new Map((users as any[]).map((r) => [String(r.id), String(r.name || r.id)])),
    });
    return Response.json(
      { sheet: Boolean(batch), rates: paymentRates, open_sessions: Number((open as any[])[0]?.n || 0), estimates: estimates && typeof estimates === "object" ? estimates : null, ...result },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (e: any) {
    return failure(e, "round-payments", { refusalStatus: 403 });
  }
}
