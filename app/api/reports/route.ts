import { failure } from "@/lib/errors";
import { actor, auditStmt, permit, rateLimit } from "@/lib/server";
import { report } from "@/lib/reports";
import { toCSV, toXLSX } from "@/lib/spreadsheet";
import { can, dataTransferRefusal, dataTransferRoles, ensure } from "@/lib/domain/rules";
import { reportReaders } from "@/lib/domain/access";
export async function GET(req: Request) {
  try {
    const u = await actor();
    // The same people the Reports tab is shown to (lib/domain/access). Until 25
    // December 2026 any signed-in member of staff could ask for the figures by
    // typing this address. The weekly automation does not come through here:
    // it calls report() itself after its own check.
    permit(u, reportReaders);
    await rateLimit("reports:" + u.id, 60, 60);
    const q = new URL(req.url).searchParams;
    const data = await report(
      u,
      q.get("from") || undefined,
      q.get("to") || undefined,
    );
    const format = q.get("format");
    if (format) {
      ensure(can(u.roles, dataTransferRoles), dataTransferRefusal);
      await auditStmt(u, "Report export", "reports", {
        from: q.get("from"),
        to: q.get("to"),
        format,
      }).run();
      const rows = q.get("dataset") === "service_links" ? data.service_links.groups : data.groups;
      const filename = q.get("dataset") === "service_links" ? "depi-service-link-report" : "depi-group-report";
      return new Response(
        format === "xlsx"
          ? (toXLSX(rows).buffer as ArrayBuffer)
          : toCSV(rows),
        {
          headers: {
            "Content-Type":
              format === "xlsx"
                ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                : "text/csv",
            "Content-Disposition": `attachment; filename="${filename}.${format === "xlsx" ? "xlsx" : "csv"}"`,
            "Cache-Control": "private,no-store",
          },
        },
      );
    }
    return Response.json(data, {
      headers: { "Cache-Control": "private,no-store" },
    });
  } catch (e: any) {
    return failure(e, "reports");
  }
}
