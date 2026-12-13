import { failure } from "@/lib/errors";
import { actor, all, permit, rateLimit, refuseDemo } from "@/lib/server";
import { calculatePayments, paymentRates, roundPaymentRoles } from "@/lib/domain/round-payments";
import { graduatesByTrack } from "@/lib/domain/portal-figures";
import { cleanErpAttendance, cleanErpPay, erpAttendance, erpPay } from "@/lib/domain/round-payments-erp";

export const dynamic = "force-dynamic";

// What each coach, coordinator and supervisor is owed for Round 5, worked out
// from the system's records (see lib/domain/round-payments), for the
// administrators only. Counts and amounts, and the ERP attendance names the
// students it is about. Optional settings, kept in the database and not in the
// code, add to it: the boost graduates ("payroll:boost", a list of student ids),
// the report's own estimates to set beside the results ("payroll:estimates"), and
// the Management & ERP coaches' pay and students' attendance from the EUI
// Coaching workbook ("payroll:erp-pay", "payroll:erp-attendance"), which are
// shown apart from the other totals.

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
    const [groups, assignments, sessions, students, graduated, users, boost, estimates, open, erpPayRaw, erpAttRaw] = await Promise.all([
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
      setting("payroll:erp-pay"),
      setting("payroll:erp-attendance"),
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
    // Management & ERP: the coaches' pay and the students' attendance, when loaded.
    const erpPayData = cleanErpPay(erpPayRaw);
    const erpAttData = cleanErpAttendance(erpAttRaw);
    let erp: { pay: unknown; attendance: unknown } | null = null;
    if (erpPayData || erpAttData) {
      const norm = (v: unknown) => String(v ?? "").trim().replace(/\s+/g, " ").toLowerCase();
      const userNames = new Set((users as any[]).map((r) => norm(r.name)));
      const userName = new Map((users as any[]).map((r) => [String(r.id), String(r.name || r.id)]));
      const [erpGroups, erpStudents] = await Promise.all([
        all("SELECT id,coach FROM groups WHERE id NOT LIKE 'DEMO-%'"),
        erpAttData
          ? all("SELECT s.id,s.name,s.tp_id,s.group_id,s.lifecycle FROM students s JOIN groups g ON g.id=s.group_id WHERE s.tp_id IS NOT NULL AND g.id NOT LIKE 'DEMO-%'")
          : Promise.resolve([]),
      ]);
      const systemCoach = new Map((erpGroups as any[]).map((g) => [String(g.id), userName.get(String(g.coach)) || ""]));
      erp = {
        pay: erpPayData ? erpPay(erpPayData, { userNames, systemCoach }) : null,
        attendance: erpAttData
          ? erpAttendance(erpAttData, {
              students: new Map((erpStudents as any[]).map((s) => [String(s.tp_id).trim(), { id: String(s.id), name: String(s.name), group_id: String(s.group_id), lifecycle: String(s.lifecycle) }])),
              coach: systemCoach,
              trainer: new Map((erpPayData?.groups || []).map((g) => [g.group, g.trainer])),
            })
          : null,
      };
    }
    return Response.json(
      { sheet: Boolean(batch), rates: paymentRates, open_sessions: Number((open as any[])[0]?.n || 0), estimates: estimates && typeof estimates === "object" ? estimates : null, erp, ...result },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (e: any) {
    return failure(e, "round-payments", { refusalStatus: 403 });
  }
}
