import { failure } from "@/lib/errors";
import { actor, all, permit, rateLimit, refuseDemo } from "@/lib/server";
import { cleanReport, reportKeyPrefix, roundReportRoles } from "@/lib/domain/round-report";

export const dynamic = "force-dynamic";

// The post-round report, for the administrators only (12 December 2026; see
// lib/domain/round-report). Read from system_configuration; the newest first.

export async function GET() {
  try {
    const u = await actor();
    refuseDemo(u);
    permit(u, roundReportRoles);
    await rateLimit("round-report:" + u.id, 30, 60);
    const rows = await all("SELECT key,value,updated_at FROM system_configuration WHERE key LIKE ? ORDER BY updated_at DESC", reportKeyPrefix + "%");
    const reports = rows
      .map((r: any) => ({ key: String(r.key), updated_at: r.updated_at, report: cleanReport(r.value) }))
      .filter((r: any) => r.report)
      .map((r: any) => ({ key: r.key, updated_at: r.updated_at, ...r.report }));
    return Response.json({ reports }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e: any) {
    return failure(e, "round-report", { refusalStatus: 403 });
  }
}
