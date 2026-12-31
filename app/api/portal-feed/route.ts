import { failure } from "@/lib/errors";
import { actor, all, rateLimit, refuseDemo } from "@/lib/server";
import { can, ensure } from "@/lib/domain/rules";
import { portalUploadRoles } from "@/lib/domain/portal-sheets";
import { historyLine } from "@/lib/domain/portal-feed";

export const dynamic = "force-dynamic";

// How old the portal sheets in use are, and the last uploads (31 December
// 2026, v2 design 6c). Read-only: it writes nothing, and adds nothing to what
// the Portal tab already shows the same person. The line "Portal data as of"
// on every screen that reads the sheets asks it; the Portal feed panel asks
// it with ?history=1.
//
// The same rules as app/api/portal: the quality team (without a leader's
// role) is not shown when a sheet was uploaded, by whom or under what file
// name (3 November 2026), so for them the answer says only that it is not
// shown. The upload history is read from the activity log's "Portal sheet
// uploaded" entries, which already hold each upload's counts; the uploads
// table keeps only the sheets in use.

const leaders = ["Higher Board", "Operations Systems / Admin", "Quality Member", ...portalUploadRoles];
const seesUploads = (u: any) =>
  !can(u.roles, ["Quality Member", "Quality Lead"]) ||
  can(u.roles, ["Operations Systems / Admin", "Project Operations", "Coach Operations", "Higher Board", "Team Supervisor"]);
const uploads = (u: any) => can(u.roles, ["Operations Systems / Admin", ...portalUploadRoles]);
// The Gigs portal view tab is hidden from a coach (lib/domain/access.ts).
const opensPortal = (u: any) => can(u.roles, leaders.concat(["Operations Coordinator"]));
const HISTORY_DAYS = 30;
const HISTORY_ROWS = 20;

export async function GET(req: Request) {
  try {
    const u = await actor();
    refuseDemo(u);
    await rateLimit("portal-feed:" + u.id, 60, 60);
    ensure(can(u.roles, leaders.concat(["Operations Coordinator", "Coach"])), "The portal data is for the leaders, the quality team, the coordinators and the coaches.");
    if (!seesUploads(u)) return Response.json({ shown: false }, { headers: { "Cache-Control": "no-store" } });
    const wantsHistory = new URL(req.url).searchParams.get("history") === "1" && uploads(u);
    const [sheets, history] = await Promise.all([
      all(
        `SELECT p.sheet,p.committed_at,p.rows_total,w.name uploaded_by_name
         FROM portal_uploads p LEFT JOIN users w ON w.id=p.uploaded_by
         WHERE p.status='Active' ORDER BY p.committed_at DESC`,
      ),
      wantsHistory
        ? all(
            `SELECT a.created_at,a.value,w.name actor_name FROM audit_events a LEFT JOIN users w ON w.id=a.actor
             WHERE a.action='Portal sheet uploaded' AND a.created_at>=? ORDER BY a.created_at DESC LIMIT ${HISTORY_ROWS}`,
            new Date(Date.now() - HISTORY_DAYS * 86400000).toISOString(),
          )
        : Promise.resolve(null),
    ]);
    const stamp = (sheet: string) => {
      const r: any = sheets.find((x: any) => x.sheet === sheet);
      return r ? { at: r.committed_at || null, by: r.uploaded_by_name || null, rows: Number(r.rows_total) || 0 } : null;
    };
    return Response.json(
      {
        shown: true,
        canUpload: uploads(u),
        opensPortal: opensPortal(u),
        students: stamp("students"),
        gigs: stamp("gigs"),
        // Counts, sheet, rows and file name per upload: what the Portal tab shows of the sheets in use.
        history: history ? history.map((r: any) => historyLine({ created_at: r.created_at, by: r.actor_name, value: r.value })) : undefined,
        historyDays: history ? HISTORY_DAYS : undefined,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e: any) {
    return failure(e, "portal-feed");
  }
}
