import { activeStudentsBatch, graduatedAccountPlaces, graduatePlacesMark, releaseGraduatedAccounts, type GraduatePlace } from "@/lib/service-followup";
import { failure } from "@/lib/errors";
import { Refusal } from "@/lib/domain/rules";
import { actor, all, auditStmt, db, keepsAccounts, now, rateLimit, refuseDemo, scopeSql, stmt, uid } from "@/lib/server";
import { can, ensure } from "@/lib/domain/rules";
import { isNationalId, normalizeNationalId } from "@/lib/domain/sheet-mapping";
import { reviewOfGigSql, threadKeyOf, waitsForCoach } from "@/lib/domain/portal-review";
import { coachStatusOf } from "@/lib/domain/portal-figures";
import { portalGapRoles } from "@/lib/domain/portal-gap";
import { coachStudentRoles, graduateGroupRoles } from "@/lib/domain/portal-coach-students";
import { reviewNotes } from "@/lib/portal-review-notes";
import {
  claimKey,
  linkStudent,
  nameInGroup,
  mappingProblems,
  portalFields,
  portalGigRow,
  portalStudentRow,
  portalUploadRoles,
  replaceReasons,
  type PortalSheet,
  type SheetChanges,
} from "@/lib/domain/portal-sheets";

export const dynamic = "force-dynamic";

// The DEPI portal's students and gigs sheets, uploaded by the leaders several
// times a day. An upload arrives in chunks into a staging batch and replaces
// the sheet's previous upload only when every row has arrived, so a reader
// never sees half a sheet. See lib/domain/portal-sheets.ts.

// The quality team reads the whole cohort too: they check services against it.
const leaders = ["Higher Board", "Operations Systems / Admin", "Quality Member", ...portalUploadRoles];
const sheets: PortalSheet[] = ["students", "gigs"];
const chunkLimit = 1000;
const mappingName = "DEPI portal export";

const uploads = (u: any) => can(u.roles, ["Operations Systems / Admin", ...portalUploadRoles]);
// The quality team checks the gigs, not when each sheet came in: when a sheet
// was uploaded, by whom and under what file name stay with the other roles
// (3 November 2026).
const seesUploads = (u: any) =>
  !can(u.roles, ["Quality Member", "Quality Lead"]) ||
  can(u.roles, ["Operations Systems / Admin", "Project Operations", "Coach Operations", "Higher Board", "Team Supervisor"]);
const withoutUploadDetails = (row: any) => (row ? { ...row, committed_at: undefined, created_at: undefined, uploaded_by: undefined, file_name: undefined } : row);
// Linking a portal student to ours by hand, through a national ID.
const linksByHand = (u: any) => can(u.roles, ["Project Operations", "Operations Systems / Admin"]);
// The column mapping remembered for everybody's next upload is set by Project
// Operations and administrators only (25 December 2026): before, the last
// person to upload, whoever they were, rewrote it for everyone.
const setsSharedMapping = (u: any) => can(u.roles, ["Project Operations", "Operations Systems / Admin"]);
const graduated = (alias: string) => `lower(trim(coalesce(${alias}.final_status,'')))='graduated'`;

/**
 * What a staged upload would change, against the sheet it is about to replace:
 * counts only. Read while both are still in the table, before anything goes.
 */
async function sheetChanges(sheet: PortalSheet, current: string | null, staged: string, rowsNow: number, studentsInUse: string | null): Promise<SheetChanges> {
  const table = `portal_${sheet}`;
  const key = sheet === "students" ? "portal_id" : "portal_gig_id";
  const n = async (sql: string, ...args: unknown[]) => Number(((await stmt(sql, ...args).first()) as any)?.n || 0);
  const changes: SheetChanges = { first: !current, rows_before: 0, rows_now: rowsNow, missing_now: 0 };
  if (current) {
    changes.rows_before = await n(`SELECT count(*) n FROM ${table} WHERE batch_id=?`, current);
    changes.missing_now = await n(
      `SELECT count(*) n FROM ${table} o WHERE o.batch_id=? AND NOT EXISTS (SELECT 1 FROM ${table} w WHERE w.batch_id=? AND w.${key}=o.${key})`,
      current,
      staged,
    );
  }
  if (sheet === "students") {
    changes.graduates_now = await n(`SELECT count(*) n FROM portal_students w WHERE w.batch_id=? AND ${graduated("w")}`, staged);
    changes.graduates_before = current ? await n(`SELECT count(*) n FROM portal_students o WHERE o.batch_id=? AND ${graduated("o")}`, current) : 0;
    // Graduated in the sheet in use, and not Graduated in this file: a changed
    // status, or a graduate this file does not list at all.
    changes.no_longer_graduated = current
      ? await n(
          `SELECT count(*) n FROM portal_students o WHERE o.batch_id=? AND ${graduated("o")}
             AND NOT EXISTS (SELECT 1 FROM portal_students w WHERE w.batch_id=? AND w.portal_id=o.portal_id AND ${graduated("w")})`,
          current,
          staged,
        )
      : 0;
  }
  if (sheet === "gigs") {
    // The same number of rows can belong to other students, so the students
    // the gigs name are compared too, not only the gigs' own IDs.
    if (current) {
      changes.named_before = await n("SELECT count(DISTINCT o.portal_student_id) n FROM portal_gigs o WHERE o.batch_id=?", current);
      changes.named_missing = await n(
        "SELECT count(DISTINCT o.portal_student_id) n FROM portal_gigs o WHERE o.batch_id=? AND NOT EXISTS (SELECT 1 FROM portal_gigs w WHERE w.batch_id=? AND w.portal_student_id=o.portal_student_id)",
        current,
        staged,
      );
    }
    // Rows naming a student the students sheet in use does not have: nearly
    // all of them when the Student ID column was mapped to the wrong column.
    const orphans = (batch: string) =>
      n(
        "SELECT count(*) n FROM portal_gigs z WHERE z.batch_id=? AND NOT EXISTS (SELECT 1 FROM portal_students p WHERE p.batch_id=? AND p.portal_id=z.portal_student_id)",
        batch,
        studentsInUse,
      );
    changes.orphans_now = studentsInUse ? await orphans(staged) : null;
    changes.orphans_before = studentsInUse && current ? await orphans(current) : null;
  }
  return changes;
}

/** The rows a person may read: the whole cohort for leaders, their own linked students otherwise. */
async function scopedStudentIds(u: any) {
  if (can(u.roles, leaders)) return null;
  const q = scopeSql(u);
  const rows = await all(`SELECT s.id FROM students s JOIN groups g ON g.id=s.group_id WHERE ${q.sql}`, ...q.args);
  return new Set(rows.map((r: any) => r.id));
}

async function activeBatch(sheet: PortalSheet) {
  return (await stmt(
    "SELECT * FROM portal_uploads WHERE sheet=? AND status='Active' ORDER BY committed_at DESC LIMIT 1",
    sheet,
  ).first()) as any;
}

export async function GET(req: Request) {
  try {
    const u = await actor();
    refuseDemo(u);
    await rateLimit("portal:" + u.id, 60, 60);
    const scope = await scopedStudentIds(u);
    ensure(scope === null || can(u.roles, ["Operations Coordinator", "Coach"]), "The portal view is for the leaders, the quality team and the coordinators.");
    const url = new URL(req.url);
    const [students, gigs] = await Promise.all([activeBatch("students"), activeBatch("gigs")]);
    // One student's gigs, on request.
    const portalId = url.searchParams.get("student");
    if (portalId) {
      const owner: any = students
        ? await stmt("SELECT student_id FROM portal_students WHERE batch_id=? AND portal_id=?", students.batch_id, portalId).first()
        : null;
      ensure(scope === null || (owner?.student_id && scope.has(owner.student_id)), "This student is outside your scope.");
      const rows = gigs
        ? await all(
            // With our quality team's verdict, read by the coordinator before the coach decides.
            `SELECT z.*,r.status qc_status,r.comment qc_comment,r.reviewed_at qc_reviewed_at,q.name qc_reviewer,r.proof_key qc_key
             FROM portal_gigs z LEFT JOIN portal_gig_reviews r ON r.portal_gig_id=${reviewOfGigSql("z")} LEFT JOIN users q ON q.id=r.reviewed_by
             WHERE z.batch_id=? AND z.portal_student_id=? ORDER BY z.created_on DESC`,
            gigs.batch_id,
            portalId,
          )
        : [];
      // Every comment of our quality team on each gig, the earlier ones with the new.
      const notes = await reviewNotes(rows.map((r: any) => threadKeyOf(r)));
      for (const r of rows as any[]) {
        r.qc_notes = notes.get(threadKeyOf(r)) || [];
        delete r.qc_key;
        // The portal moved past it before our verdict: not waiting with our QC. When the
        // coach approved it, it reads "Coach took action before QC" (3 December 2026).
        if (r.qc_status === "Pending" && !waitsForCoach(r))
          r.qc_status = String(coachStatusOf(r) || "").trim().toLowerCase() === "approved" ? "Coach took action before QC" : null;
      }
      return Response.json({ gigs: rows });
    }
    // Possible duplicates in the gigs sheet. A student may sell the same
    // service many times, and many gigs share a general site address, so a
    // repeated link alone is not a duplicate. Flagged: one proof used on more
    // than one row, and one link entered more than once on the same day, by
    // one student or by several. Shown for review; nothing is removed.
    if (url.searchParams.get("duplicates")) {
      if (!gigs) return Response.json({ shared: [], proofs: [], repeats: [] });
      const names = students
        ? new Map(
            (await all("SELECT portal_id,full_name,student_id FROM portal_students WHERE batch_id=?", students.batch_id)).map((r: any) => [String(r.portal_id), r]),
          )
        : new Map<string, any>();
      const inScope = (portalId: string) => scope === null || (names.get(String(portalId))?.student_id && scope.has(names.get(String(portalId)).student_id));
      const who = (portalId: string) => ({ portal_id: portalId, name: names.get(String(portalId))?.full_name || portalId, student_id: names.get(String(portalId))?.student_id || null });
      const day = "substr(CAST(created_on AS TEXT),1,10)";
      const ids = (v: unknown) => String(v || "").split(",").filter(Boolean);
      const group = (r: any) => ({
        link: r.link,
        day: r.gig_day || null,
        count: Number(r.n),
        gig_ids: ids(r.ids),
        students: [...new Set(String(r.people).split(","))].map(who),
      });
      const visible = (r: any) => r.students.some((x: any) => inScope(x.portal_id));
      // One proof on more than one row, whoever entered it. Rows are matched
      // whatever the case of their links, but each is shown as the sheet has it:
      // the portal's files open only with their own capitals (13 November 2026).
      const proofs = (
        await all(
          `SELECT lower(trim(proof_url)) k, min(trim(proof_url)) link, group_concat(portal_student_id) people, group_concat(portal_gig_id) ids, count(*) n
           FROM portal_gigs WHERE batch_id=? AND coalesce(trim(proof_url),'')<>''
           GROUP BY 1 HAVING count(*)>1 ORDER BY 5 DESC LIMIT 300`,
          gigs.batch_id,
        )
      ).map(group).filter(visible);
      // One link on the same day for several students.
      const shared = (
        await all(
          `SELECT lower(trim(url)) k, min(trim(url)) link, ${day} AS gig_day, group_concat(portal_student_id) people, group_concat(portal_gig_id) ids, count(*) n
           FROM portal_gigs WHERE batch_id=? AND coalesce(trim(url),'')<>''
           GROUP BY 1,3 HAVING count(DISTINCT portal_student_id)>1 ORDER BY 6 DESC LIMIT 300`,
          gigs.batch_id,
        )
      ).map(group).filter(visible);
      // One student entering the same link more than once on the same day.
      const repeats = (
        await all(
          `SELECT portal_student_id, lower(trim(url)) k, min(trim(url)) link, ${day} AS gig_day, group_concat(portal_gig_id) ids,
                  group_concat(status) statuses, count(*) n
           FROM portal_gigs WHERE batch_id=? AND coalesce(trim(url),'')<>''
           GROUP BY 1,2,4 HAVING count(*)>1 ORDER BY 7 DESC LIMIT 500`,
          gigs.batch_id,
        )
      )
        .filter((r: any) => inScope(r.portal_student_id))
        .map((r: any) => ({
          ...who(r.portal_student_id),
          link: r.link,
          day: r.gig_day,
          count: Number(r.n),
          gig_ids: ids(r.ids),
          statuses: ids(r.statuses),
        }));
      return Response.json({ shared, proofs, repeats });
    }
    // Every row of the students sheet. A Depi Industry row (dropped from Round 5)
    // is flagged: counted in the total uploaded, kept out of the cohort shown.
    // The five reads below are independent: they start together and travel
    // in one trip (12 November 2026).
    const studentRowsRead: Promise<any[]> = students
      ? all(
          `SELECT p.portal_id,p.email,p.full_name,p.phone,p.round_code,p.provider,p.track,p.profile,p.status,p.final_status,
                  p.graduate_type,p.total_gigs,p.approved_gigs,p.rejected_gigs,p.total_revenue,p.student_id,
                  s.name app_name,s.group_id,g.coordinator,c.name coordinator_name,
                  CASE WHEN pl.student_id=p.student_id THEN 1 ELSE 0 END linked_by_hand,lu.name linked_by_name,
                  CASE WHEN EXISTS (SELECT 1 FROM groups ig WHERE ig.id=p.round_code AND COALESCE(ig.delivery_model,'Regular')='Industry') THEN 1 ELSE 0 END industry
           FROM portal_students p
           LEFT JOIN students s ON s.id=p.student_id
           LEFT JOIN portal_links pl ON pl.portal_id=p.portal_id
           LEFT JOIN users lu ON lu.id=pl.linked_by
           LEFT JOIN groups g ON g.id=s.group_id
           LEFT JOIN users c ON c.id=g.coordinator
           WHERE p.batch_id=?`,
          students.batch_id,
        )
      : Promise.resolve([]);
    // The gigs sheet, counted per student, so the list carries what the portal says.
    const gigCountsRead: Promise<any[]> = gigs
      ? all(
          `SELECT portal_student_id,count(*) total,
                  sum(CASE WHEN status='Approved' THEN 1 ELSE 0 END) approved,
                  sum(CASE WHEN status='Rejected' THEN 1 ELSE 0 END) rejected,
                  sum(CASE WHEN auditor_status='Pending' THEN 1 ELSE 0 END) audit_pending,
                  sum(CASE WHEN status='Approved' THEN price ELSE 0 END) approved_value,
                  sum(CASE WHEN EXISTS (SELECT 1 FROM portal_gig_reviews r WHERE r.portal_gig_id=${reviewOfGigSql("z")} AND r.status='Approved') THEN 1 ELSE 0 END) qc_approved,
                  sum(CASE WHEN EXISTS (SELECT 1 FROM portal_gig_reviews r WHERE r.portal_gig_id=${reviewOfGigSql("z")} AND r.status='Rejected') THEN 1 ELSE 0 END) qc_rejected
           FROM portal_gigs z WHERE batch_id=? GROUP BY portal_student_id`,
          gigs.batch_id,
        )
      : Promise.resolve([]);
    // Our active students, and whether the students sheet has them. The sheet
    // lists the students registered on the ministry portal, and it grows with
    // each export (105 on 11 Oct, 1,968 on 3 Nov 2026); our students it does
    // not have are not registered there yet, or are there under another email
    // and phone. Counted by group, so each coordinator sees who to chase.
    const ourActiveRead: Promise<any[]> = students
      ? all(
            `SELECT s.id,s.name,s.email,s.phone,s.group_id,g.track,g.provider,c.name coordinator_name,
                    CASE WHEN EXISTS (SELECT 1 FROM portal_students p WHERE p.batch_id=? AND p.student_id=s.id) THEN 1 ELSE 0 END on_portal
             FROM students s JOIN groups g ON g.id=s.group_id LEFT JOIN users c ON c.id=g.coordinator
             WHERE s.lifecycle='Active' AND COALESCE(g.delivery_model,'Regular')<>'Industry' AND g.id NOT LIKE 'DEMO-%'
             ORDER BY s.group_id,s.name`,
            students.batch_id,
          ).then((rows) => rows.filter((r: any) => scope === null || scope.has(r.id)))
      : Promise.resolve([]);
    // The sheets in use now; each upload before them is a line in the activity history.
    const historyRead = all("SELECT id,sheet,status,file_name,rows_total,rows_linked,uploaded_by,created_at,committed_at FROM portal_uploads WHERE status='Active' ORDER BY sheet");
    const mappingsRead = Promise.all(
      sheets.map(async (sheet) => {
        const saved: any = await stmt("SELECT mapping FROM import_mappings WHERE module=? AND name=?", "portal_" + sheet, mappingName).first();
        return [sheet, saved ? JSON.parse(saved.mapping) : null];
      }),
    );
    // Gigs whose student the students sheet in use does not have: the two
    // sheets are exported apart, so one can be ahead of the other (25 December 2026).
    const orphanGigsRead: Promise<number | null> =
      scope === null && students && gigs
        ? stmt(
            "SELECT count(*) n FROM portal_gigs z WHERE z.batch_id=? AND NOT EXISTS (SELECT 1 FROM portal_students p WHERE p.batch_id=? AND p.portal_id=z.portal_student_id)",
            gigs.batch_id,
            students.batch_id,
          )
            .first()
            .then((r: any) => Number(r?.n || 0))
        : Promise.resolve(null);
    // The account places graduated students still hold, for the people who
    // upload the sheet or keep the accounts: releasing them is a keeper's decision.
    const releasePlacesRead: Promise<GraduatePlace[] | null> = uploads(u) || keepsAccounts(u) ? graduatedAccountPlaces() : Promise.resolve(null);
    const [studentRows, gigCounts, ourActive, history, mappingPairs, orphanGigs, releasePlaces] = await Promise.all([
      studentRowsRead,
      gigCountsRead,
      ourActiveRead,
      historyRead,
      mappingsRead,
      orphanGigsRead,
      releasePlacesRead,
    ]);
    const releaseWaiting = releasePlaces ? releasePlaces.length : null;
    const apartHours =
      seesUploads(u) && students?.committed_at && gigs?.committed_at
        ? Math.round((Math.abs(Date.parse(students.committed_at) - Date.parse(gigs.committed_at)) / 3600000) * 10) / 10
        : null;
    const mappings = Object.fromEntries(mappingPairs);
    const notInSheet = ourActive.filter((r) => !Number(r.on_portal)).map(({ on_portal: _onPortal, ...r }) => r);
    const groupsGap = new Map<string, { group_id: string; coordinator_name: string | null; active: number; on_portal: number }>();
    for (const r of ourActive) {
      const g = groupsGap.get(r.group_id) || { group_id: r.group_id, coordinator_name: r.coordinator_name || null, active: 0, on_portal: 0 };
      g.active++;
      if (Number(r.on_portal)) g.on_portal++;
      groupsGap.set(r.group_id, g);
    }
    const portalByGroup = [...groupsGap.values()].sort((a, b) => b.active - b.on_portal - (a.active - a.on_portal) || a.group_id.localeCompare(b.group_id));
    return Response.json({
      canUpload: uploads(u),
      canLink: linksByHand(u),
      canRelease: keepsAccounts(u),
      setsMapping: setsSharedMapping(u),
      releaseWaiting,
      // The students sheet that count was read from: a release sends both
      // back, and is refused when either no longer holds.
      releaseBatch: releaseWaiting === null ? null : students?.batch_id || null,
      // And, for the keepers, a mark of which places those are (no ids of
      // people): the same number can be other places by the time they click.
      releaseMark: releasePlaces && keepsAccounts(u) ? await graduatePlacesMark(releasePlaces) : null,
      // When each sheet in use was uploaded and how far apart (for the roles
      // that see upload details), and the gigs with no student.
      sheetCheck: {
        students_at: seesUploads(u) ? students?.committed_at || null : null,
        gigs_at: seesUploads(u) ? gigs?.committed_at || null : null,
        apart_hours: Number.isFinite(apartHours as number) ? apartHours : null,
        orphan_gigs: orphanGigs,
      },
      seesCoachGap: can(u.roles, portalGapRoles),
      seesCoachStudents: can(u.roles, coachStudentRoles),
      seesGraduateGroups: can(u.roles, graduateGroupRoles),
      fields: portalFields,
      mappings,
      active: seesUploads(u) ? { students, gigs } : { students: withoutUploadDetails(students), gigs: withoutUploadDetails(gigs) },
      history: seesUploads(u) ? history : [],
      students: scope === null ? studentRows : studentRows.filter((r: any) => r.student_id && scope.has(r.student_id)),
      notInSheet,
      ourActive: ourActive.length,
      portalByGroup,
      // The gigs of the students listed: in scope, and not of a Depi Industry group.
      gigCounts: gigCounts.filter((g: any) =>
        studentRows.some((r: any) => r.portal_id === g.portal_student_id && !Number(r.industry) && (scope === null || (r.student_id && scope.has(r.student_id)))),
      ),
    });
  } catch (e: any) {
    return failure(e, "portal");
  }
}

export async function POST(req: Request) {
  try {
    const u = await actor();
    refuseDemo(u);
    const uploadRefusal = "The portal sheets are uploaded by supervisors, Project Operations, Coach Operations, the Quality Lead and administrators.";
    ensure(uploads(u) || keepsAccounts(u), uploadRefusal);
    await rateLimit("portal-upload:" + u.id, 120, 60);
    const x = await req.json();
    const t = now();

    // An account keeper frees the places of the students the sheet in use
    // marks Graduated: their open orders are cancelled with the credit
    // returned, and the accounts go back to the pool. Until 25 December 2026
    // every students-sheet upload did this by itself, with nothing shown first,
    // for whoever uploaded. Each place is saved and audited in
    // releaseGraduatedAccounts; demo sign-ins were refused above.
    if (x.action === "release_graduates") {
      ensure(keepsAccounts(u), "Only the people who keep the accounts release the accounts of graduated students.");
      // The keeper agreed to a number of places, read from one students
      // sheet, and to those very places (their mark). If another sheet is in
      // use by now, or the places are no longer those, nothing is released:
      // the page shows the new number and asks again.
      const [places, batch] = await Promise.all([graduatedAccountPlaces(), activeStudentsBatch()]);
      const mark = await graduatePlacesMark(places);
      const agreed = Number.isInteger(x.count) && x.count === places.length && (x.batch ?? null) === batch && typeof x.mark === "string" && x.mark === mark;
      if (!agreed)
        return Response.json(
          {
            error: "The students sheet or the account places changed since you were shown them. Nothing was released. Read the number again, then release.",
            needs_confirmation: true,
            waiting: places.length,
            batch,
            mark,
          },
          { status: 409 },
        );
      const done = await releaseGraduatedAccounts(u, { places, batch });
      // Stopped part-way: another students sheet came into use, and the
      // places not yet freed are left for the keeper to look at again.
      return Response.json({ ok: true, released: done.released, stopped: done.stopped, left: done.left, waiting: (await graduatedAccountPlaces()).length });
    }
    ensure(uploads(u), uploadRefusal);

    // 0. Project Operations or an administrator links a portal student to ours
    // by our student's national ID; the link holds for every later upload.
    if (x.action === "link" || x.action === "unlink") {
      ensure(linksByHand(u), "Only Project Operations and administrators link portal students by hand.");
      const active = await activeBatch("students");
      ensure(active, "Upload the students sheet first.");
      const portalId = String(x.portal_id || "").trim();
      const row: any = await stmt("SELECT portal_id,email,student_id FROM portal_students WHERE batch_id=? AND portal_id=?", active.batch_id, portalId).first();
      ensure(row, "This portal student is not in the current students sheet.");
      if (x.action === "unlink") {
        const saved: any = await stmt("SELECT * FROM portal_links WHERE portal_id=?", portalId).first();
        ensure(saved, "This student was not linked by hand.");
        await db().batch([
          stmt("DELETE FROM portal_links WHERE portal_id=?", portalId),
          stmt("UPDATE portal_students SET student_id=NULL WHERE batch_id=? AND portal_id=? AND student_id=?", active.batch_id, portalId, saved.student_id),
          auditStmt(u, "Portal student unlinked", portalId, { student_id: saved.student_id }, null, uid("REQ")),
        ]);
        return Response.json({ ok: true });
      }
      const nid = normalizeNationalId(x.national_id);
      ensure(isNationalId(nid), "Enter the student's 14-digit national ID.");
      const ours: any = await stmt(
        "SELECT id,name,group_id FROM students WHERE trim(national_id)=? AND id NOT LIKE 'DEMO-%'",
        nid,
      ).first();
      ensure(ours, "No student of ours has this national ID.");
      await db().batch([
        stmt(
          `INSERT INTO portal_links(portal_id,email,student_id,linked_by,linked_at) VALUES(?,?,?,?,?)
           ON CONFLICT(portal_id) DO UPDATE SET email=excluded.email,student_id=excluded.student_id,linked_by=excluded.linked_by,linked_at=excluded.linked_at`,
          portalId, row.email || null, ours.id, u.id, t,
        ),
        stmt("UPDATE portal_students SET student_id=? WHERE batch_id=? AND portal_id=?", ours.id, active.batch_id, portalId),
        // Only our student is recorded, never the national ID that was typed.
        auditStmt(u, "Portal student linked by hand", portalId, { student_id: ours.id, previous_student_id: row.student_id || null }, null, uid("REQ")),
      ]);
      return Response.json({ ok: true, student: ours });
    }

    // 1. A new upload: the sheet, its column mapping and how many rows will come.
    if (x.action === "begin") {
      const sheet = x.sheet as PortalSheet;
      ensure(sheets.includes(sheet), "Choose the students sheet or the gigs sheet.");
      const mapping = (x.mapping || {}) as Record<string, string>;
      const known = new Set(portalFields[sheet].map((f) => f.field));
      ensure(Object.values(mapping).every((f) => !f || known.has(f)), "The mapping names a field this sheet does not have.");
      const missing = mappingProblems(sheet, mapping);
      ensure(!missing.length, `Map these columns first: ${missing.join(", ")}.`);
      const total = Number(x.total);
      ensure(Number.isInteger(total) && total > 0 && total <= 50000, "The sheet must have between 1 and 50,000 rows.");
      const batch = uid("PBATCH");
      const remembered = setsSharedMapping(u);
      const saved: any = remembered ? await stmt("SELECT id FROM import_mappings WHERE module=? AND name=?", "portal_" + sheet, mappingName).first() : null;
      const clean = Object.fromEntries(Object.entries(mapping).filter(([, f]) => f));
      await db().batch([
        // An upload that never finished is cleared, its rows and its entry.
        stmt(`DELETE FROM portal_${sheet} WHERE batch_id IN (SELECT batch_id FROM portal_uploads WHERE sheet=? AND status='Staging' AND created_at<?)`, sheet, new Date(Date.now() - 3600000).toISOString()),
        stmt("DELETE FROM portal_uploads WHERE sheet=? AND status='Staging' AND created_at<?", sheet, new Date(Date.now() - 3600000).toISOString()),
        stmt(
          "INSERT INTO portal_uploads(id,sheet,batch_id,status,file_name,rows_total,rows_linked,mapping,uploaded_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
          uid("PUP"),
          sheet,
          batch,
          "Staging",
          String(x.file_name || "").slice(0, 200) || null,
          total,
          0,
          JSON.stringify(clean),
          u.id,
          t,
        ),
        // The mapping is remembered, so the next upload of the same export maps
        // itself. The upload's own row above always keeps the mapping it used;
        // the shared default changes only for Project Operations and administrators.
        ...(!remembered
          ? []
          : [
              saved
                ? stmt("UPDATE import_mappings SET mapping=?,updated_at=? WHERE id=?", JSON.stringify(clean), t, saved.id)
                : stmt(
                    "INSERT INTO import_mappings(id,module,name,key_field,mapping,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)",
                    uid("IMAP"),
                    "portal_" + sheet,
                    mappingName,
                    sheet === "students" ? "portal_id" : "portal_gig_id",
                    JSON.stringify(clean),
                    u.id,
                    t,
                    t,
                  ),
            ]),
      ]);
      return Response.json({ batch, mapping_remembered: remembered });
    }

    const upload: any = await stmt("SELECT * FROM portal_uploads WHERE batch_id=?", x.batch).first();
    ensure(upload && upload.status === "Staging", "This upload has finished or was replaced. Start it again.");
    ensure(upload.uploaded_by === u.id, "Only the person who started an upload can add to it.");
    const sheet = upload.sheet as PortalSheet;

    // 2. A chunk of mapped rows, cleaned and linked to our students.
    if (x.action === "chunk") {
      const rows = Array.isArray(x.rows) ? x.rows : [];
      ensure(rows.length > 0 && rows.length <= chunkLimit, `Send between 1 and ${chunkLimit} rows at a time.`);
      const jobs: any[] = [];
      if (sheet === "students") {
        const people = await all("SELECT id,email,phone,national_id,name,group_id FROM students");
        // Links made by hand win over every other rule: by the portal's ID, then its email.
        const handLinks = await all("SELECT portal_id,email,student_id FROM portal_links");
        const byHand = new Map<string, string>(handLinks.map((l: any) => [String(l.portal_id), l.student_id]));
        const byHandEmail = new Map<string, string>(handLinks.filter((l: any) => l.email).map((l: any) => [String(l.email).toLowerCase(), l.student_id]));
        // Our students' names within their group; a name twice in one group is not used.
        const byNameInGroup = new Map<string, string>();
        for (const p of people) {
          const key = nameInGroup(p.group_id, p.name);
          byNameInGroup.set(key, byNameInGroup.has(key) ? "" : p.id);
        }
        const byEmail = new Map<string, string>();
        const byPhone = new Map<string, string>();
        const byNationalId = new Map<string, string>();
        for (const p of people) {
          const nid = normalizeNationalId(p.national_id);
          // A value two students share (a family phone) links neither of them.
          if (isNationalId(nid)) claimKey(byNationalId, nid, p.id);
          if (p.email) claimKey(byEmail, String(p.email).trim().toLowerCase(), p.id);
          for (const phone of String(p.phone || "").split(" / ")) if (phone) claimKey(byPhone, phone.trim(), p.id);
        }
        // The national ID only finds the student; the stored row does not keep it.
        const clean = rows
          .map((raw: any) => ({ row: portalStudentRow(raw), nationalId: raw?.national_id, cells: Array.isArray(raw?._cells) ? raw._cells.slice(0, 60) : [] }))
          .filter((r: any) => r.row.portal_id);
        const columns = ["id", "batch_id", "student_id", ...Object.keys(portalStudentRow({}))];
        for (let i = 0; i < clean.length; i += 200) {
          const part = clean.slice(i, i + 200);
          jobs.push(
            stmt(
              `INSERT INTO portal_students(${columns.join(",")}) VALUES ${part.map(() => `(${columns.map(() => "?").join(",")})`).join(",")}`,
              ...part.flatMap((r: any) => [
                uid("PST"),
                upload.batch_id,
                byHand.get(String(r.row.portal_id)) ||
                  (r.row.email ? byHandEmail.get(String(r.row.email).toLowerCase()) : undefined) ||
                  linkStudent({ ...r.row, national_id: r.nationalId }, byEmail, byPhone, byNationalId, { cells: r.cells, byNameInGroup }),
                ...Object.values(r.row),
              ]),
            ),
          );
        }
      } else {
        const clean = rows.map(portalGigRow).filter((r: any) => r.portal_gig_id && r.portal_student_id);
        const columns = ["id", "batch_id", ...Object.keys(portalGigRow({}))];
        for (let i = 0; i < clean.length; i += 200) {
          const part = clean.slice(i, i + 200);
          jobs.push(
            stmt(
              `INSERT INTO portal_gigs(${columns.join(",")}) VALUES ${part.map(() => `(${columns.map(() => "?").join(",")})`).join(",")}`,
              ...part.flatMap((r: any) => [uid("PGG"), upload.batch_id, ...Object.values(r)]),
            ),
          );
        }
      }
      if (jobs.length) await db().batch(jobs);
      return Response.json({ ok: true, received: jobs.length ? rows.length : 0 });
    }

    // 3. Every row is in: this upload becomes the sheet's current one. The one
    // it replaces goes, its rows and its entry, along with any upload left
    // unfinished or cancelled; the activity history keeps a line for each.
    if (x.action === "commit") {
      const table = `portal_${sheet}`;
      const count: any = await stmt(`SELECT count(*) n FROM ${table} WHERE batch_id=?`, upload.batch_id).first();
      ensure(Number(count.n) > 0, "No rows arrived for this upload.");
      const linked: any =
        sheet === "students"
          ? await stmt("SELECT count(*) n FROM portal_students WHERE batch_id=? AND student_id IS NOT NULL", upload.batch_id).first()
          : await stmt(
              `SELECT count(*) n FROM portal_gigs x WHERE x.batch_id=? AND EXISTS (
                 SELECT 1 FROM portal_students p JOIN portal_uploads a ON a.batch_id=p.batch_id
                 WHERE a.sheet='students' AND a.status='Active' AND p.portal_id=x.portal_student_id)`,
              upload.batch_id,
            ).first();
      // Compared with the sheet in use while it is still here. A file that
      // would take records away, or that does not fit the students sheet, is
      // not applied until the person says so: the staged rows stay, and
      // nothing is replaced (25 December 2026).
      const inUse = await activeBatch(sheet);
      const inUseId: string | null = inUse?.batch_id || null;
      const studentsInUse: string | null = sheet === "gigs" ? (await activeBatch("students"))?.batch_id || null : null;
      const changes = await sheetChanges(sheet, inUseId, upload.batch_id, Number(count.n), studentsInUse);
      const reasons = replaceReasons(sheet, changes);
      // A yes holds for the sheet it was given about. The refusal names the
      // sheet in use, and "Replace anyway" sends that name back: if someone
      // else's upload came into use meanwhile, the reasons the person read are
      // about a sheet that is gone, so they are shown the new ones and asked
      // again, and nothing is replaced. A gigs file is also measured against
      // the students sheet, so its yes names that one too.
      const saidYes =
        x.confirm === true &&
        "in_use" in x &&
        (x.in_use ?? null) === inUseId &&
        (sheet !== "gigs" || ("students_in_use" in x && (x.students_in_use ?? null) === studentsInUse));
      if (reasons.length && !saidYes)
        return Response.json(
          {
            error:
              x.confirm === true
                ? "The sheet in use changed while you were deciding. Nothing was replaced. Read the reasons again, then replace it or cancel."
                : "This file needs a check before it replaces the sheet in use. Read the reasons, then replace it or cancel.",
            needs_confirmation: true,
            sheet,
            in_use: inUseId,
            students_in_use: sheet === "gigs" ? studentsInUse : undefined,
            changed: x.confirm === true,
            changes,
            reasons,
          },
          { status: 409 },
        );
      // Rows the file had that were not stored: they had no ID. `begin` wrote
      // the announced total on the upload's row.
      const skipped = Math.max(0, Number(upload.rows_total || 0) - Number(count.n));
      const previous = await all("SELECT batch_id FROM portal_uploads WHERE sheet=? AND status='Active'", sheet);
      await db().batch([
        ...previous.map((p: any) => stmt(`DELETE FROM ${table} WHERE batch_id=?`, p.batch_id)),
        stmt("DELETE FROM portal_uploads WHERE sheet=? AND status IN ('Active','Replaced','Abandoned') AND batch_id<>?", sheet, upload.batch_id),
        stmt(
          "UPDATE portal_uploads SET status='Active',rows_total=?,rows_linked=?,committed_at=? WHERE batch_id=?",
          Number(count.n),
          Number(linked.n),
          t,
          upload.batch_id,
        ),
        // What this upload changed, in counts and never names, and which
        // warnings the person accepted.
        auditStmt(u, "Portal sheet uploaded", upload.batch_id, {
          sheet,
          rows: Number(count.n),
          linked: Number(linked.n),
          file: upload.file_name,
          skipped,
          changes,
          confirmed: reasons.length ? reasons.map((r) => r.code) : undefined,
        }),
      ]);
      // A student the new sheet shows as graduated no longer needs client
      // accounts (13 November 2026). The upload only counts the places they
      // still hold; an account keeper releases them with `release_graduates`
      // (25 December 2026). The upload has succeeded whatever happens here.
      let releaseWaiting = 0;
      if (sheet === "students") {
        try {
          releaseWaiting = (await graduatedAccountPlaces()).length;
        } catch (e: any) {
          console.error(JSON.stringify({ level: "error", route: "portal", step: "count graduated account places", message: String(e?.message ?? e).slice(0, 500) }));
        }
      }
      return Response.json({ ok: true, rows: Number(count.n), linked: Number(linked.n), skipped, changes, release_waiting: releaseWaiting });
    }

    // An upload given up on: its staged rows and its entry go.
    if (x.action === "cancel") {
      await db().batch([
        stmt(`DELETE FROM portal_${sheet} WHERE batch_id=?`, upload.batch_id),
        stmt("DELETE FROM portal_uploads WHERE batch_id=?", upload.batch_id),
      ]);
      return Response.json({ ok: true });
    }
    throw new Refusal("Choose a portal upload action.");
  } catch (e: any) {
    return failure(e, "portal");
  }
}
