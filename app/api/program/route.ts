import { failure } from "@/lib/errors";
import { Refusal } from "@/lib/domain/rules";
import {
  actor,
  all,
  auditStmt,
  db,
  now,
  permit,
  rateLimit,
  scopeSql,
  stmt,
  student,
  teamCoordinators,
  uid,
  hideNationalId,
} from "@/lib/server";
import { isDemo, sameSide } from "@/lib/demo";
import { can, dataTransferRefusal, dataTransferRoles, ensure } from "@/lib/domain/rules";
import { cairoDay } from "@/lib/domain/programme-week";
import { taskPriorities } from "@/lib/domain/levels";
import { mergeKey, mergeProblem } from "@/lib/domain/session-merge";
import { toCSV, toXLSX } from "@/lib/spreadsheet";

export const dynamic = "force-dynamic";

const operations = ["Project Operations", "Operations Coordinator"];
const programLeads = ["Project Operations", "Team Supervisor"];
const onboardingChecklist = [
  "Role boundaries acknowledged",
  "Group roster reviewed",
  "Session and attendance process reviewed",
  "Evidence SLA and escalation process reviewed",
];
const screeningChecklist = [
  "Identity and registration record checked",
  "Contact details confirmed",
  "Track prerequisites reviewed",
  "Program availability confirmed",
];
const reportFields: Record<string, string> = {
  student_id: "student_id",
  name: "name",
  email: "email",
  phone: "phone",
  track: "track",
  group: "group_name",
  lifecycle: "lifecycle",
  engagement: "engagement",
  coaching: "coaching",
  milestone: "milestone",
  graduation: "graduation",
  certificate_status: "certificate_status",
  final_assessment: "final_assessment",
  post_program_outcome: "post_program_outcome",
};

function requireWritableLearner(learner: any) {
  ensure(learner.group_status !== "Archived", "Archived groups are read-only.");
  return learner;
}

function ids(value: unknown, label: string) {
  const result = Array.isArray(value)
    ? [...new Set(value.map(String).map((v) => v.trim()).filter(Boolean))]
    : [];
  ensure(result.length > 0 && result.length <= 100, `${label} requires 1–100 unique records.`);
  return result;
}

async function requireAssignedCoach(u: any, groupId: string, coachType?: string) {
  if (!can(u.roles, ["Coach"])) return;
  if (can(u.roles, ["Project Operations", "Coach Operations", "Quality Member", "Quality Lead"])) return;
  const configured: any = await stmt(
    "SELECT count(*) n FROM group_coaches WHERE group_id=? AND status='Active'",
    groupId,
  ).first();
  const assignment = await stmt(
    `SELECT id FROM group_coaches WHERE group_id=? AND user_id=? AND status='Active' AND onboarding_status='Complete'${coachType ? " AND coach_type=?" : ""}`,
    groupId,
    u.id,
    ...(coachType ? [coachType] : []),
  ).first();
  const legacy = !configured?.n && !coachType
    ? await stmt("SELECT id FROM groups WHERE id=? AND coach=?", groupId, u.id).first()
    : null;
  ensure(assignment || legacy, coachType
    ? `Only the onboarded ${coachType} assigned to this group can perform this action.`
    : "Only an onboarded coach assigned to this group can perform this action.");
}

async function programData(u: any) {
  const q = scopeSql(u);
  const qg = scopeSql(u, "g", null);
  const tracksRead = all("SELECT * FROM tracks WHERE active=1 ORDER BY name");
  const groupsRead = all(
    `SELECT g.*,c.name coordinator_name,s.name supervisor_name FROM groups g
     JOIN users c ON c.id=g.coordinator JOIN users s ON s.id=g.supervisor
     WHERE ${qg.sql} ORDER BY g.start_date DESC,g.id`,
    ...qg.args,
  );
  const studentsRead = all(
    `SELECT s.*,g.name group_name,g.track,g.status group_status,g.coordinator,g.supervisor,
      (SELECT l.result FROM graduation_ledger l WHERE l.student_id=s.id ORDER BY l.calculated_at DESC LIMIT 1) graduation,
      (SELECT c.status FROM certificates c WHERE c.student_id=s.id ORDER BY c.issued_at DESC LIMIT 1) certificate_status,
      (SELECT ar.outcome FROM assessment_results ar JOIN assessments a ON a.id=ar.assessment_id WHERE ar.student_id=s.id AND a.type='Final' ORDER BY ar.assessed_at DESC LIMIT 1) final_assessment,
      (SELECT o.type||': '||o.status FROM post_program_outcomes o WHERE o.student_id=s.id ORDER BY o.created_at DESC LIMIT 1) post_program_outcome,
      (SELECT t.id FROM tasks t WHERE t.student_id=s.id AND t.status='Open' ORDER BY t.due LIMIT 1) next_task
     FROM students s JOIN groups g ON g.id=s.group_id WHERE ${q.sql} ORDER BY s.created_at DESC`,
    ...q.args,
  );
  // Applicants are real people outside any group, so never shown to a demo account.
  const applicationsRead = !isDemo(u) && can(u.roles, [
    ...operations,
    "Team Supervisor",
    "Operations Systems / Admin",
  ])
    ? all(
        can(u.roles, ["Operations Coordinator"]) &&
          !can(u.roles, ["Project Operations", "Team Supervisor", "Operations Systems / Admin"])
          ? "SELECT * FROM applications WHERE owner=? ORDER BY updated_at DESC LIMIT 1000"
          : "SELECT * FROM applications ORDER BY updated_at DESC LIMIT 1000",
        ...(can(u.roles, ["Operations Coordinator"]) &&
        !can(u.roles, ["Project Operations", "Team Supervisor", "Operations Systems / Admin"])
          ? [u.id]
          : []),
      )
    : Promise.resolve([] as any[]);
  // Read together, one trip instead of four.
  const [tracks, groups, students, applications] = await Promise.all([tracksRead, groupsRead, studentsRead, applicationsRead]);
  for (const s of students) hideNationalId(u, s);
  const screenings = applications.length
    ? await all(
        can(u.roles, ["Operations Coordinator"]) &&
          !can(u.roles, ["Project Operations", "Team Supervisor", "Operations Systems / Admin"])
          ? "SELECT s.* FROM screenings s JOIN applications a ON a.id=s.application_id WHERE a.owner=? ORDER BY s.reviewed_at DESC LIMIT 2000"
          : "SELECT * FROM screenings ORDER BY reviewed_at DESC LIMIT 2000",
        ...(can(u.roles, ["Operations Coordinator"]) &&
        !can(u.roles, ["Project Operations", "Team Supervisor", "Operations Systems / Admin"])
          ? [u.id]
          : []),
      )
    : [];
  const [
    groupCoaches,
    sessions,
    sessionReports,
    assessments,
    results,
    certificates,
    outcomes,
    withdrawals,
    closures,
  ] = await Promise.all([
    all(
      `SELECT x.*,u.name coach_name FROM group_coaches x JOIN users u ON u.id=x.user_id JOIN groups g ON g.id=x.group_id WHERE ${qg.sql} ORDER BY x.assigned_at DESC`,
      ...qg.args,
    ),
    all(
      `SELECT x.*,u.name coach_name FROM sessions x JOIN groups g ON g.id=x.group_id LEFT JOIN users u ON u.id=x.coach_id WHERE ${qg.sql} ORDER BY x.starts_at DESC LIMIT 1000`,
      ...qg.args,
    ),
    all(
      `SELECT x.* FROM session_reports x JOIN sessions z ON z.id=x.session_id JOIN groups g ON g.id=z.group_id WHERE ${qg.sql} ORDER BY x.submitted_at DESC LIMIT 1000`,
      ...qg.args,
    ),
    all(
      `SELECT x.* FROM assessments x LEFT JOIN groups g ON g.id=x.group_id WHERE x.group_id IS NULL OR ${qg.sql} ORDER BY x.due_at DESC LIMIT 1000`,
      ...qg.args,
    ),
    all(
      `SELECT x.* FROM assessment_results x JOIN students s ON s.id=x.student_id JOIN groups g ON g.id=s.group_id WHERE ${q.sql} ORDER BY x.assessed_at DESC LIMIT 3000`,
      ...q.args,
    ),
    all(
      `SELECT x.* FROM certificates x JOIN students s ON s.id=x.student_id JOIN groups g ON g.id=s.group_id WHERE ${q.sql} ORDER BY x.issued_at DESC LIMIT 2000`,
      ...q.args,
    ),
    all(
      `SELECT x.* FROM post_program_outcomes x JOIN students s ON s.id=x.student_id JOIN groups g ON g.id=s.group_id WHERE ${q.sql} ORDER BY x.follow_up_at DESC LIMIT 3000`,
      ...q.args,
    ),
    all(
      `SELECT x.* FROM withdrawal_decisions x JOIN students s ON s.id=x.student_id JOIN groups g ON g.id=s.group_id WHERE ${q.sql} ORDER BY x.decided_at DESC LIMIT 2000`,
      ...q.args,
    ),
    all(
      `SELECT x.* FROM group_closures x JOIN groups g ON g.id=x.group_id WHERE ${qg.sql} ORDER BY x.created_at DESC`,
      ...qg.args,
    ),
  ]);
  const [staff, definitions, reportRuns, retention, attachments, accountControls] = await Promise.all([
    all(
      `SELECT id,name,email,roles,active FROM users WHERE active=1 AND ${sameSide(u, "id")} ORDER BY name`,
    ),
    all("SELECT * FROM report_definitions ORDER BY updated_at DESC"),
    can(u.roles, ["Project Operations", "Operations Systems / Admin"])
      ? all("SELECT * FROM report_runs ORDER BY created_at DESC LIMIT 50")
      : Promise.resolve([]),
    can(u.roles, ["Project Operations", "Operations Systems / Admin"])
      ? all(
          "SELECT key,value FROM system_configuration WHERE key LIKE 'retention:%'",
        )
      : Promise.resolve([]),
    all(
      `SELECT a.id,a.student_id,a.name,a.mime,a.created_at FROM attachments a JOIN students s ON s.id=a.student_id JOIN groups g ON g.id=s.group_id WHERE ${q.sql} ORDER BY a.created_at DESC LIMIT 3000`,
      ...q.args,
    ),
    can(u.roles, ["Higher Board", "Project Operations", "Operations Systems / Admin"])
      ? stmt("SELECT count(*) total,count(CASE WHEN status<>'Retired' AND (secret_ref IS NULL OR trim(secret_ref)='') THEN 1 END) missing_vault,count(CASE WHEN status='Available' AND credits>0 THEN 1 END) ready FROM accounts").first()
      : Promise.resolve(null),
  ]);
  const activeGroups = groups.filter((g) => g.status === "Active");
  const missingCoachGroups = activeGroups.filter((g) => {
    const assigned = groupCoaches.filter(
      (c) =>
        c.group_id === g.id &&
        c.status === "Active" &&
        c.onboarding_status === "Complete",
    );
    // Exactly one onboarded coach, Outcome or Support; a backup does not count.
    return assigned.filter((c) => c.coach_type === "Outcome Coach" || c.coach_type === "Support Coach").length !== 1;
  });
  const roleSet = new Set(staff.flatMap((s) => JSON.parse(s.roles)));
  const requiredRoles = [
    "Project Operations",
    "Operations Coordinator",
    "Team Supervisor",
    "Coach",
    "Coach Operations",
    "Quality Member",
    "Quality Lead",
    "Higher Board",
    "Operations Systems / Admin",
  ];
  const missingRoles = requiredRoles.filter((r) => !roleSet.has(r));
  const conflictingStaff = staff.filter((member) => {
    const memberRoles: string[] = JSON.parse(member.roles);
    const quality = memberRoles.some((role) => ["Quality Member", "Quality Lead"].includes(role));
    const deliveryOrAllocation = memberRoles.some((role) => [
      "Operations Coordinator",
      "Coach",
      "Coach Operations",
      "Higher Board",
    ].includes(role));
    return quality && deliveryOrAllocation;
  });
  const ownerlessStudents = students.filter((s) =>
    s.lifecycle === "Active" && !(s.next_task || false),
  );
  const unreportedSessions = sessions.filter(
    (s) =>
      s.starts_at < now() && !sessionReports.some((r) => r.session_id === s.id),
  );
  const approvedReport = definitions.find(
    (d) => d.status === "Active" && d.approved_by && d.approved_at,
  );
  const readiness = [
    {
      key: "roles",
      label: "Independent operating roles assigned",
      status: missingRoles.length ? "Block" : "Pass",
      detail: missingRoles.length
        ? `Missing: ${missingRoles.join(", ")}`
        : "All required roles have an active staff owner.",
    },
    {
      key: "role_conflicts",
      label: "Independent approval roles separated",
      status: conflictingStaff.length ? "Block" : "Pass",
      detail: conflictingStaff.length
        ? `${conflictingStaff.length} staff record(s) combine Quality with delivery or account-allocation duties.`
        : "Quality approval remains independent from delivery and account allocation.",
    },
    {
      key: "coaches",
      label: "One onboarded coach per group",
      status: missingCoachGroups.length ? "Block" : "Pass",
      detail: missingCoachGroups.length
        ? `${missingCoachGroups.length} active groups do not have exactly one onboarded coach (Outcome or Support).`
        : "Every active group has exactly one onboarded coach.",
    },
    {
      key: "sessions",
      label: "Session delivery reconciled",
      status: unreportedSessions.length ? "Warn" : "Pass",
      detail: unreportedSessions.length
        ? `${unreportedSessions.length} past sessions need notes and reconciled attendance.`
        : "Past sessions have delivery reports.",
    },
    {
      key: "ownership",
      label: "Every active learner has a next action",
      status: ownerlessStudents.length ? "Warn" : "Pass",
      detail: ownerlessStudents.length
        ? `${ownerlessStudents.length} active learner(s) have no open owned action.`
        : "Every active learner has an open action with an owner and due date.",
    },
    {
      key: "ministry_report",
      label: "Ministry reporting handoff configured",
      status: approvedReport ? "Pass" : "Block",
      detail: approvedReport
        ? "An independently approved field mapping is active."
        : "Create and independently approve the Ministry-provided report format before launch.",
    },
    ...(accountControls
      ? [{
          key: "account_controls",
          label: "Controlled accounts use vault references",
          status: Number(accountControls.missing_vault) ? "Block" : Number(accountControls.ready) ? "Pass" : "Warn",
          detail: Number(accountControls.missing_vault)
            ? `${accountControls.missing_vault} non-retired account(s) are missing a protected credential reference.`
            : `${accountControls.ready} funded account(s) are ready for controlled allocation.`,
        }]
      : []),
    {
      key: "retention",
      label: "Retention authority recorded",
      status: retention.length ? "Pass" : "Block",
      detail: retention.length
        ? `${retention.length} approved retention rules recorded.`
        : "Approved retention periods are still required; none were invented by the system.",
    },
    {
      key: "withdrawal",
      label: "Ministry withdrawal register available",
      status: "Pass",
      detail:
        "Withdrawal is recorded as a Ministry decision and never deletes the learner record.",
    },
  ];
  return {
    user: u,
    tracks,
    applications,
    screenings,
    groups,
    students,
    groupCoaches,
    sessions,
    sessionReports,
    assessments,
    results,
    certificates,
    outcomes,
    withdrawals,
    closures,
    staff,
    attachments,
    reportDefinitions: isDemo(u) ? [] : definitions,
    reportRuns: isDemo(u) ? [] : reportRuns,
    reportFields: Object.keys(reportFields),
    readiness,
    counts: {
      applications: applications.length,
      eligible: applications.filter((a) => a.status === "Eligible").length,
      admitted: applications.filter((a) => a.status === "Admitted").length,
      activeStudents: students.filter((s) => s.lifecycle === "Active").length,
      completedSessions: sessionReports.length,
      passedAssessments: results.filter((r) => r.outcome === "Passed").length,
      certificates: certificates.length,
      outcomes: outcomes.length,
    },
  };
}

export async function GET(req: Request) {
  try {
    const u = await actor();
    // Program flow is for the leaders and the administrators; its individual
    // actions keep their own permits, so a supervisor can still change a
    // group's coordinator from the group card.
    permit(u, ["Project Operations", "Coach Operations"]);
    await rateLimit(`program:${u.id}`, 90, 60);
    const data = await programData(u);
    const q = new URL(req.url).searchParams;
    if (["csv", "xlsx"].includes(q.get("format") || "")) {
      ensure(can(u.roles, dataTransferRoles), dataTransferRefusal);
      const dataset = q.get("dataset") || "lifecycle";
      const datasets: Record<string, any[]> = {
        lifecycle: data.students,
        applications: data.applications,
        screenings: data.screenings,
        coach_assignments: data.groupCoaches,
        session_reports: data.sessionReports,
        assessments: data.assessments,
        assessment_results: data.results,
        certificates: data.certificates,
        outcomes: data.outcomes,
        withdrawals: data.withdrawals,
        closures: data.closures,
      };
      ensure(dataset in datasets, "Choose a supported program dataset.");
      if (["applications", "screenings", "closures"].includes(dataset))
        permit(u, ["Project Operations", "Operations Systems / Admin", "Team Supervisor"]);
      const rows = datasets[dataset];
      const format = q.get("format") === "xlsx" ? "xlsx" : "csv";
      await db().batch([
        stmt(
          "INSERT INTO export_jobs VALUES(?,?,?,?,?,?,?)",
          uid("EXPORT"),
          u.id,
          `program:${dataset}`,
          format,
          JSON.stringify({ scope: "current authorized groups" }),
          rows.length,
          now(),
        ),
        auditStmt(u, "Program dataset exported", dataset, { format, count: rows.length }),
      ]);
      const xlsx = format === "xlsx";
      return new Response(xlsx ? (toXLSX(rows).buffer as ArrayBuffer) : toCSV(rows), {
        headers: {
          "Content-Type": xlsx
            ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            : "text/csv;charset=utf-8",
          "Content-Disposition": `attachment; filename="depi-program-${dataset}.${format}"`,
          "Cache-Control": "private,no-store",
        },
      });
    }
    if (["ministry_csv", "ministry_xlsx"].includes(q.get("format") || "")) {
      permit(u, ["Project Operations", "Operations Systems / Admin"]);
      const definition = data.reportDefinitions.find(
        (d: any) => d.id === q.get("definition"),
      );
      ensure(
        definition && definition.status === "Active" && definition.approved_by && definition.approved_at,
        "Choose an independently approved active Ministry report definition.",
      );
      const columns: string[] = JSON.parse(definition.columns);
      const rows = data.students.map((s: any) =>
        Object.fromEntries(columns.map((c) => [c, s[reportFields[c]] ?? ""])),
      );
      await db().batch([
        stmt(
          "INSERT INTO report_runs VALUES(?,?,?,?,?,?)",
          uid("RPT"),
          definition.id,
          u.id,
          JSON.stringify({ scope: "current authorized groups" }),
          rows.length,
          now(),
        ),
        auditStmt(u, "Ministry report exported", definition.id, {
          columns,
          count: rows.length,
        }),
      ]);
      const xlsx = q.get("format") === "ministry_xlsx";
      return new Response(xlsx ? (toXLSX(rows).buffer as ArrayBuffer) : toCSV(rows), {
        headers: {
          "Content-Type": xlsx
            ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            : "text/csv;charset=utf-8",
          "Content-Disposition": `attachment; filename="depi-ministry-handoff.${xlsx ? "xlsx" : "csv"}"`,
          "Cache-Control": "private,no-store",
        },
      });
    }
    return Response.json(data, {
      headers: { "Cache-Control": "private,no-store" },
    });
  } catch (e: any) {
    return failure(e, "program");
  }
}

export async function POST(req: Request) {
  try {
    const origin = req.headers.get("origin");
    ensure(
      !origin || origin === new URL(req.url).origin,
      "Cross-site requests are not allowed.",
    );
    const x = await req.json();
    const u = await actor();
    await rateLimit(`program-write:${u.id}`, 120, 60);
    // In the demo, a supervisor can still hand demo groups to the demo coordinator.
    if (isDemo(u))
      ensure(
        x.action === "bulk_group_owner" &&
          Array.isArray(x.group_ids) &&
          x.group_ids.every((g: any) => String(g).startsWith("DEMO-")) &&
          String(x.owner || "").startsWith("DEMO-"),
        "This is not available in the demo. Demo accounts work on the demo groups only.",
      );
    const requestId = x.request_id || uid("REQ");
    const prior: any = await stmt(
      "SELECT actor FROM audit_events WHERE request_id=?",
      requestId,
    ).first();
    if (prior) {
      ensure(
        prior.actor === u.id,
        "Request key belongs to a different staff action.",
      );
      return Response.json({ ok: true, replayed: true });
    }
    const id = x.id || uid();
    const t = now();
    const jobs: any[] = [];
    let entity = id;
    let previous: any = null;
    switch (x.action) {
      case "track": {
        permit(u, ["Project Operations", "Operations Systems / Admin"]);
        ensure(x.name?.trim() && x.provider?.trim(), "Track name and provider are required.");
        ensure(Number.isInteger(Number(x.capacity)) && Number(x.capacity) > 0 && Number(x.capacity) <= 100000, "Track capacity must be a positive whole number.");
        ensure(x.reason?.trim(), "Record the approved track setup reason.");
        const existing: any = await stmt("SELECT * FROM tracks WHERE name=?", x.name.trim()).first();
        if (existing) {
          jobs.push(stmt("UPDATE tracks SET provider=?,capacity=?,active=1 WHERE id=?", x.provider.trim(), Number(x.capacity), existing.id));
          entity = existing.id;
          previous = existing;
        } else {
          jobs.push(stmt(
            "INSERT INTO tracks(id,name,provider,capacity,active,created_at) VALUES(?,?,?,?,1,?)",
            id, x.name.trim(), x.provider.trim(), Number(x.capacity), t,
          ));
        }
        break;
      }
      case "application": {
        permit(u, [...operations, "Operations Systems / Admin"]);
        ensure(
          x.name?.trim() && x.preferred_track?.trim() && x.source?.trim(),
          "Name, preferred track and registration source are required.",
        );
        ensure(
          x.email?.trim() || x.phone?.trim(),
          "Record at least one applicant contact method.",
        );
        ensure(
          !x.email || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x.email),
          "Enter a valid applicant email.",
        );
        const applicationOwner: any = await stmt("SELECT * FROM users WHERE id=? AND active=1", x.owner || u.id).first();
        ensure(
          applicationOwner && can(JSON.parse(applicationOwner.roles), operations),
          "Choose an active Project Operations or Operations Coordinator owner.",
        );
        ensure(
          await stmt("SELECT id FROM tracks WHERE name=? AND active=1", x.preferred_track.trim()).first(),
          "Choose an active approved technical track.",
        );
        jobs.push(
          stmt(
            "INSERT INTO applications(id,external_ref,name,email,phone,preferred_track,status,source,consent_ref,owner,submitted_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
            id,
            x.external_ref?.trim() || null,
            x.name.trim(),
            x.email?.trim() || null,
            x.phone?.trim() || null,
            x.preferred_track.trim(),
            "Submitted",
            x.source.trim(),
            x.consent_ref?.trim() || null,
            x.owner || u.id,
            x.submitted_at && !Number.isNaN(Date.parse(x.submitted_at))
              ? new Date(x.submitted_at).toISOString()
              : t,
            t,
          ),
        );
        break;
      }
      case "screen_application": {
        permit(u, programLeads);
        const app: any = await stmt(
          "SELECT * FROM applications WHERE id=?",
          x.application_id,
        ).first();
        ensure(
          app && ["Submitted", "Screening", "Waitlisted"].includes(app.status),
          "Application is not awaiting screening.",
        );
        ensure(
          ["Eligible", "Ineligible", "Waitlisted"].includes(x.decision),
          "Choose an eligibility decision.",
        );
        const criteria: string[] = Array.isArray(x.criteria)
          ? [...new Set<string>(x.criteria.filter((item: unknown): item is string => typeof item === "string"))]
          : [];
        ensure(
          screeningChecklist.every((item) => criteria.includes(item)) &&
            criteria.every((item) => screeningChecklist.includes(item)) &&
            x.reason?.trim(),
          "Complete all four eligibility checks and record a decision reason.",
        );
        previous = app;
        entity = app.id;
        jobs.push(
          stmt(
            "INSERT INTO screenings VALUES(?,?,?,?,?,?,?)",
            id,
            app.id,
            x.decision,
            JSON.stringify(criteria),
            x.reason.trim(),
            u.id,
            t,
          ),
          stmt(
            "UPDATE applications SET status=?,updated_at=? WHERE id=?",
            x.decision,
            t,
            app.id,
          ),
        );
        break;
      }
      case "admit_application": {
        permit(u, ["Project Operations"]);
        const app: any = await stmt(
          "SELECT * FROM applications WHERE id=?",
          x.application_id,
        ).first();
        ensure(
          app?.status === "Eligible",
          "Only an eligible application can be admitted.",
        );
        const group: any = await stmt(
          "SELECT * FROM groups WHERE id=? AND status='Active'",
          x.group_id,
        ).first();
        ensure(group, "Choose an active destination group.");
        ensure(
          group.track === app.preferred_track,
          "The destination group must match the screened track.",
        );
        const track: any = await stmt("SELECT capacity FROM tracks WHERE name=? AND active=1", app.preferred_track).first();
        ensure(track, "The admitted track is no longer active.");
        const admitted: any = await stmt(
          "SELECT count(*) n FROM students s JOIN groups g ON g.id=s.group_id WHERE g.track=? AND s.lifecycle NOT IN ('Transferred','Withdrawn','Removed')",
          app.preferred_track,
        ).first();
        ensure(track.capacity == null || Number(admitted.n) < Number(track.capacity), "The approved track capacity has been reached.");
        ensure(
          /^S[\w-]{1,60}$/.test(x.student_id || ""),
          "Enter a valid unique student ID beginning with S.",
        );
        entity = x.student_id;
        jobs.push(
          stmt(
            "INSERT INTO students(id,name,group_id,email,phone,created_at) VALUES(?,?,?,?,?,?)",
            x.student_id,
            app.name,
            group.id,
            app.email || "",
            app.phone || "",
            t,
          ),
          stmt(
            "INSERT INTO admissions VALUES(?,?,?,?,?,?)",
            id,
            app.id,
            x.student_id,
            group.id,
            u.id,
            t,
          ),
          stmt(
            "UPDATE applications SET status='Admitted',updated_at=? WHERE id=?",
            t,
            app.id,
          ),
          stmt(
            "INSERT INTO tasks VALUES(?,?,?,?,?,?,?,?,?,?)",
            uid("TSK"),
            x.student_id,
            "Complete learner onboarding contact",
            group.coordinator,
            new Date(Date.now() + 86400000).toISOString(),
            "Onboarding",
            "High",
            "Open",
            `admission-${app.id}`,
            t,
          ),
        );
        break;
      }
      case "assign_coach": {
        // Matching a group with its coach or backup (Support) coach is Coach
        // Operations' work.
        permit(u, ["Coach Operations"]);
        const group: any = await stmt(
          "SELECT * FROM groups WHERE id=? AND status='Active'",
          x.group_id,
        ).first();
        ensure(group, "Choose an active group.");
        const coach: any = await stmt(
          "SELECT * FROM users WHERE id=? AND active=1",
          x.user_id,
        ).first();
        ensure(
          coach && JSON.parse(coach.roles).includes("Coach"),
          "Choose an active staff member with the Coach role.",
        );
        ensure(
          ["Outcome Coach", "Support Coach"].includes(x.coach_type),
          "Choose the coach function.",
        );
        const checklist: string[] = Array.isArray(x.checklist)
          ? [...new Set<string>(x.checklist.filter((item: unknown): item is string => typeof item === "string"))]
          : [];
        ensure(
          checklist.every((item) => onboardingChecklist.includes(item)),
          "The onboarding checklist contains an unsupported item.",
        );
        const complete = onboardingChecklist.every((item) => checklist.includes(item));
        jobs.push(
          stmt(
            "INSERT INTO group_coaches(id,group_id,user_id,coach_type,status,onboarding_status,checklist,assigned_by,assigned_at,onboarded_at) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(group_id,user_id,coach_type) DO UPDATE SET status='Active',onboarding_status=excluded.onboarding_status,checklist=excluded.checklist,assigned_by=excluded.assigned_by,onboarded_at=excluded.onboarded_at",
            id,
            group.id,
            coach.id,
            x.coach_type,
            "Active",
            complete ? "Complete" : "Pending",
            JSON.stringify(checklist),
            u.id,
            t,
            complete ? t : null,
          ),
        );
        entity = group.id;
        break;
      }
      case "complete_session": {
        permit(u, ["Coach", "Coach Operations", "Project Operations"]);
        const session: any = await stmt(
          "SELECT * FROM sessions WHERE id=?",
          x.session_id,
        ).first();
        ensure(
          session && session.starts_at <= t && session.status === "Confirmed",
          "Only a started, coach-confirmed session can be completed.",
        );
        const group: any = await stmt(
          "SELECT * FROM groups WHERE id=?",
          session.group_id,
        ).first();
        ensure(
          group?.status === "Active",
          "Archived or closed groups are read-only.",
        );
        await requireAssignedCoach(u, group.id);
        if (
          can(u.roles, ["Coach"]) &&
          !can(u.roles, ["Project Operations", "Coach Operations"])
        )
          ensure(
            !session.coach_id || session.coach_id === u.id,
            "Only the coach assigned to this session can complete it.",
          );
        const active: any = await stmt(
          "SELECT count(*) n FROM students WHERE group_id=? AND lifecycle='Active'",
          group.id,
        ).first();
        const marked: any = await stmt(
          "SELECT count(*) n FROM attendance a JOIN students s ON s.id=a.student_id WHERE a.session_id=? AND s.group_id=? AND s.lifecycle='Active'",
          session.id,
          group.id,
        ).first();
        ensure(
          active.n === marked.n,
          `Reconcile attendance for all ${active.n} active students first.`,
        );
        ensure(
          x.notes?.trim().length >= 20,
          "Session notes must document delivery, engagement and follow-up (at least 20 characters).",
        );
        jobs.push(
          stmt(
            "INSERT INTO session_reports VALUES(?,?,?,?,?) ON CONFLICT(session_id) DO UPDATE SET facilitator=excluded.facilitator,notes=excluded.notes,attendance_reconciled=1,submitted_at=excluded.submitted_at",
            session.id,
            u.id,
            x.notes.trim(),
            1,
            t,
          ),
          stmt(
            "UPDATE sessions SET status='Completed',updated_at=? WHERE id=?",
            t,
            session.id,
          ),
        );
        entity = session.id;
        break;
      }
      case "assessment": {
        permit(u, ["Coach Operations", "Project Operations"]);
        ensure(
          x.title?.trim() &&
            ["Technical", "Coaching", "Final"].includes(x.type),
          "Assessment title and type are required.",
        );
        ensure(
          Number(x.max_score) > 0 &&
            Number(x.pass_score) >= 0 &&
            Number(x.pass_score) <= Number(x.max_score),
          "Pass score must be between zero and the maximum score.",
        );
        ensure(
          x.group_id &&
            (await stmt(
              "SELECT id FROM groups WHERE id=? AND status='Active'",
              x.group_id,
            ).first()),
          "Choose an active group.",
        );
        ensure(
          x.due_at && !Number.isNaN(Date.parse(x.due_at)),
          "Record a valid assessment due date.",
        );
        jobs.push(
          stmt(
            "INSERT INTO assessments VALUES(?,?,?,?,?,?,?,?,?,?)",
            id,
            x.group_id,
            x.title.trim(),
            x.type,
            Number(x.max_score),
            Number(x.pass_score),
            new Date(x.due_at).toISOString(),
            "Open",
            u.id,
            t,
          ),
        );
        break;
      }
      case "assessment_result": {
        permit(u, [
          "Coach",
          "Coach Operations",
          "Project Operations",
          "Quality Member",
        ]);
        const assessment: any = await stmt(
          "SELECT * FROM assessments WHERE id=? AND status='Open'",
          x.assessment_id,
        ).first();
        ensure(assessment, "Choose an open assessment.");
        const learner = requireWritableLearner(await student(u, x.student_id));
        await requireAssignedCoach(u, learner.group_id);
        ensure(
          learner.group_id === assessment.group_id,
          "The learner is outside this assessment group.",
        );
        const score = Number(x.score);
        ensure(
          Number.isFinite(score) && score >= 0 && score <= assessment.max_score,
          "Score is outside the assessment range.",
        );
        if (x.evidence_id)
          ensure(
            await stmt(
              "SELECT id FROM attachments WHERE id=? AND student_id=?",
              x.evidence_id,
              learner.id,
            ).first(),
            "Assessment evidence must belong to the learner.",
          );
        const outcome =
          score >= assessment.pass_score ? "Passed" : "Needs reassessment";
        jobs.push(
          stmt(
            "INSERT INTO assessment_results(id,assessment_id,student_id,score,outcome,evidence_id,notes,assessed_by,assessed_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(assessment_id,student_id) DO UPDATE SET score=excluded.score,outcome=excluded.outcome,evidence_id=excluded.evidence_id,notes=excluded.notes,assessed_by=excluded.assessed_by,assessed_at=excluded.assessed_at",
            id,
            assessment.id,
            learner.id,
            score,
            outcome,
            x.evidence_id || null,
            x.notes?.trim() || "Recorded assessment result",
            u.id,
            t,
          ),
        );
        entity = learner.id;
        break;
      }
      case "issue_certificate": {
        permit(u, ["Project Operations", "Quality Lead"]);
        const learner = requireWritableLearner(await student(u, x.student_id));
        ensure(
          learner.lifecycle === "Graduate Closed",
          "Issue a certificate only after graduate closure.",
        );
        const graduation: any = await stmt(
          "SELECT result FROM graduation_ledger WHERE student_id=? ORDER BY calculated_at DESC LIMIT 1",
          learner.id,
        ).first();
        ensure(
          graduation &&
            ["Graduated", "$300 Graduate"].includes(graduation.result),
          "A computed qualifying graduation result is required.",
        );
        const finals: any = await stmt(
          "SELECT count(*) n FROM assessments WHERE group_id=? AND type='Final'",
          learner.group_id,
        ).first();
        if (finals.n)
          ensure(
            await stmt(
              "SELECT x.id FROM assessment_results x JOIN assessments a ON a.id=x.assessment_id WHERE x.student_id=? AND a.group_id=? AND a.type='Final' AND x.outcome='Passed'",
              learner.id,
              learner.group_id,
            ).first(),
            "The final assessment must be passed before certificate issue.",
          );
        ensure(
          ["Completion", "Achievement", "$300 Graduate"].includes(x.type),
          "Choose a certificate type.",
        );
        if (x.type === "$300 Graduate")
          ensure(
            graduation.result === "$300 Graduate",
            "This learner does not qualify for the $300 certificate.",
          );
        ensure(
          x.external_ref?.trim(),
          "Record the external certificate reference.",
        );
        jobs.push(
          stmt(
            "INSERT INTO certificates VALUES(?,?,?,?,?,?,?,?)",
            id,
            learner.id,
            x.type,
            "Issued",
            x.external_ref.trim(),
            u.id,
            t,
            t,
          ),
        );
        entity = learner.id;
        break;
      }
      case "post_program_outcome": {
        permit(u, [...operations, "Coach"]);
        const learner = requireWritableLearner(await student(u, x.student_id));
        await requireAssignedCoach(u, learner.group_id, "Outcome Coach");
        ensure(
          [
            "Graduate Closed",
            "Non-Graduate Closed",
            "Withdrawn",
            "Removed",
          ].includes(learner.lifecycle),
          "Post-program outcomes start after learner closure or withdrawal.",
        );
        ensure(
          [
            "Employment",
            "Freelancing",
            "Internship",
            "Business",
            "Other",
          ].includes(x.type) && x.title?.trim(),
          "Outcome type and title are required.",
        );
        ensure(
          ["Reported", "Verified", "Follow-up due", "Closed"].includes(
            x.status,
          ),
          "Choose a valid outcome status.",
        );
        if (x.status === "Verified")
          ensure(
            x.proof_id &&
              (await stmt(
                "SELECT id FROM attachments WHERE id=? AND student_id=?",
                x.proof_id,
                learner.id,
              ).first()),
            "Verified outcomes require proof linked to the learner.",
          );
        ensure(
          x.follow_up_at && !Number.isNaN(Date.parse(x.follow_up_at)),
          "Record the next outcome follow-up date.",
        );
        ensure(
          await stmt("SELECT id FROM users WHERE id=? AND active=1", x.owner || u.id).first(),
          "Choose an active outcome owner.",
        );
        jobs.push(
          stmt(
            "INSERT INTO post_program_outcomes VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
            id,
            learner.id,
            x.type,
            x.organization?.trim() || null,
            x.title.trim(),
            x.value ? Number(x.value) : null,
            x.currency?.trim() || null,
            x.status,
            x.proof_id || null,
            new Date(x.follow_up_at).toISOString(),
            x.owner || u.id,
            t,
          ),
        );
        entity = learner.id;
        break;
      }
      case "withdrawal_decision": {
        permit(u, ["Project Operations"]);
        const learner = requireWritableLearner(await student(u, x.student_id));
        ensure(
          ["Approved", "Declined"].includes(x.decision),
          "Record the Ministry decision.",
        );
        ensure(
          x.ministry_reference?.trim() &&
            x.reason?.trim() &&
            x.decided_at &&
            !Number.isNaN(Date.parse(x.decided_at)),
          "Ministry reference, decision date and reason are required.",
        );
        previous = learner;
        jobs.push(
          stmt(
            "INSERT INTO withdrawal_decisions VALUES(?,?,?,?,?,?,?,?)",
            id,
            learner.id,
            x.ministry_reference.trim(),
            x.decision,
            x.reason.trim(),
            new Date(x.decided_at).toISOString(),
            u.id,
            t,
          ),
        );
        if (x.decision === "Approved")
          jobs.push(
            stmt(
              "UPDATE students SET lifecycle='Withdrawn' WHERE id=?",
              learner.id,
            ),
            stmt(
              "INSERT INTO student_status_events VALUES(?,?,?,?,?,?,?,?)",
              uid("STATUS"),
              learner.id,
              "Lifecycle",
              learner.lifecycle,
              "Withdrawn",
              u.id,
              `Ministry decision ${x.ministry_reference}: ${x.reason}`,
              t,
            ),
          );
        entity = learner.id;
        break;
      }
      case "group_close": {
        permit(u, ["Project Operations"]);
        const group: any = await stmt(
          "SELECT * FROM groups WHERE id=?",
          x.group_id,
        ).first();
        ensure(
          group?.status === "Active" && x.reason?.trim(),
          "Choose an active group and record the closure reason.",
        );
        const snapshot = await groupClosureSnapshot(group.id);
        ensure(
          snapshot.active_students === 0,
          "Close or transfer every active or paused learner first.",
        );
        ensure(
          snapshot.open_tasks === 0 && snapshot.open_cases === 0,
          "Resolve all open actions and cases before group closure.",
        );
        ensure(
          snapshot.active_gigs === 0 && snapshot.pending_evidence === 0,
          "Resolve active gigs and evidence reviews before group closure.",
        );
        jobs.push(
          stmt("UPDATE groups SET status='Closed' WHERE id=?", group.id),
          stmt(
            "INSERT INTO group_closures VALUES(?,?,?,?,?,?,?)",
            id,
            group.id,
            "Closed",
            JSON.stringify(snapshot),
            x.reason.trim(),
            u.id,
            t,
          ),
        );
        entity = group.id;
        previous = group;
        break;
      }
      case "group_archive": {
        permit(u, ["Project Operations"]);
        const group: any = await stmt(
          "SELECT * FROM groups WHERE id=?",
          x.group_id,
        ).first();
        ensure(
          group?.status === "Closed" && x.reason?.trim(),
          "Only a reconciled closed group can be archived.",
        );
        ensure(
          await stmt(
            "SELECT id FROM group_closures WHERE group_id=? AND action='Closed'",
            group.id,
          ).first(),
          "The closure reconciliation snapshot is missing.",
        );
        const snapshot = await groupClosureSnapshot(group.id);
        jobs.push(
          stmt("UPDATE groups SET status='Archived' WHERE id=?", group.id),
          stmt(
            "INSERT INTO group_closures VALUES(?,?,?,?,?,?,?)",
            id,
            group.id,
            "Archived",
            JSON.stringify(snapshot),
            x.reason.trim(),
            u.id,
            t,
          ),
        );
        entity = group.id;
        previous = group;
        break;
      }
      case "bulk_group_owner": {
        const groupIds = ids(x.group_ids, "Bulk ownership");
        ensure(
          ["Coordinator", "Supervisor", "Coach"].includes(x.owner_type),
          "Choose coordinator, supervisor or coach ownership.",
        );
        // Who may hand a group to whom: Project Operations the supervisors and
        // coordinators, a supervisor the coordinators of their own groups, and
        // Coach Operations alone the coaches.
        if (x.owner_type === "Supervisor") permit(u, ["Project Operations"]);
        else if (x.owner_type === "Coach") permit(u, ["Coach Operations"]);
        else permit(u, ["Project Operations", "Team Supervisor"]);
        const requiredRole =
          x.owner_type === "Coordinator"
            ? "Operations Coordinator"
            : x.owner_type === "Coach"
              ? "Coach"
              : "Team Supervisor";
        // Coach Operations can also take the coach off a group: from the chosen
        // day its sessions have no coach until someone is named.
        const removing = x.owner_type === "Coach" && x.remove === true;
        const owner: any = removing
          ? { id: "system-unassigned-coach", name: "Unassigned coach" }
          : await stmt("SELECT * FROM users WHERE id=? AND active=1", x.owner).first();
        if (removing)
          jobs.push(stmt(
            "INSERT OR IGNORE INTO users(id,email,name,roles,scopes,active) VALUES(?,?,?,?,?,?)",
            "system-unassigned-coach", "unassigned+coach@invalid.local", "Unassigned coach", JSON.stringify(["Coach"]), "[]", 0,
          ));
        else ensure(owner && JSON.parse(owner.roles).includes(requiredRole), `Choose an active ${requiredRole}.`);
        ensure(x.reason?.trim(), "Record the bulk ownership reason.");
        // A supervisor hands groups only within their own team.
        if (x.owner_type === "Coordinator") {
          const team = await teamCoordinators(u);
          ensure(!team || team.includes(owner.id), "Choose a coordinator from your own team.");
        }
        const marks = groupIds.map(() => "?").join(",");
        const global =
          x.owner_type === "Coordinator"
            ? can(u.roles, ["Project Operations", "Operations Systems / Admin"])
            : can(u.roles, ["Project Operations", "Coach Operations", "Operations Systems / Admin"]);
        const scoped = global
          ? await all(`SELECT id,status,coordinator FROM groups WHERE id IN (${marks})`, ...groupIds)
          : await all(`SELECT id,status,coordinator FROM groups WHERE id IN (${marks}) AND supervisor=?`, ...groupIds, u.id);
        ensure(scoped.length === groupIds.length, "One or more groups are missing, archived, or outside your scope.");
        ensure(scoped.every((g) => g.status !== "Archived"), "Archived groups are read-only.");
        const column =
          x.owner_type === "Coordinator" ? "coordinator" : x.owner_type === "Coach" ? "coach" : "supervisor";
        // The new coordinator takes over what the old one held for these
        // groups' students: open tasks (contact, recovery, service
        // corrections), the client accounts linked to them, and open cases.
        // Work owned by others (supervisors, quality) stays with them
        // (2 November 2026: these stayed with the old coordinator).
        if (x.owner_type === "Coordinator")
          for (const group of scoped as any[]) {
            if (!group.coordinator || group.coordinator === owner.id) continue;
            const inGroup = "SELECT id FROM students WHERE group_id=?";
            jobs.push(
              stmt(`UPDATE tasks SET owner=? WHERE status='Open' AND owner=? AND student_id IN (${inGroup})`, owner.id, group.coordinator, group.id),
              stmt(`UPDATE accounts SET coordinator_id=? WHERE coordinator_id=? AND student_id IN (${inGroup})`, owner.id, group.coordinator, group.id),
              stmt(`UPDATE accounts SET coordinator_2_id=? WHERE coordinator_2_id=? AND student_id IN (${inGroup})`, owner.id, group.coordinator, group.id),
              stmt(`UPDATE cases SET owner=? WHERE owner=? AND status NOT IN ('Closed','Resolved') AND student_id IN (${inGroup})`, owner.id, group.coordinator, group.id),
            );
          }
        jobs.push(stmt(
          `UPDATE groups SET ${column}=? WHERE id IN (${marks})`,
          owner.id,
          ...groupIds,
        ));
        // The new coach or coordinator takes the sessions still to come. Held
        // sessions keep who held them, because that is what people are paid by.
        if (x.owner_type === "Coordinator")
          jobs.push(stmt(
            `UPDATE sessions SET coordinator_id=?,coordinator_confirmed_at=NULL,coordinator_unavailable=NULL,updated_at=? WHERE group_id IN (${marks}) AND starts_at>? AND status IN ('Scheduled','Confirmed')`,
            owner.id,
            t,
            ...groupIds,
            t,
          ));
        if (x.owner_type === "Coach") {
          // The change runs from a chosen day (today if none): every session
          // from that day to the end moves to the new coach, including one
          // that had been given to a backup. Everything before it, held or
          // not, keeps its coach; a session that only followed the group's
          // coach gets that coach written on it first, so the history (and
          // pay) still shows who held it.
          const from = String(x.from || "").trim() || cairoDay(t);
          ensure(/^\d{4}-\d{2}-\d{2}$/.test(from), "Choose the day the new coach starts.");
          ensure(from >= cairoDay(t), "The new coach can start today or later; past sessions keep their coach.");
          const previous = await all(`SELECT id,coach FROM groups WHERE id IN (${marks})`, ...groupIds);
          if (removing) ensure(previous.some((g: any) => g.coach && g.coach !== "system-unassigned-coach"), "This group has no coach to remove.");
          for (const g of previous)
            if (g.coach && g.coach !== "system-unassigned-coach")
              jobs.push(stmt(
                "UPDATE sessions SET coach_id=? WHERE group_id=? AND coach_id IS NULL AND NOT (session_day>=? AND starts_at>? AND status IN ('Scheduled','Confirmed'))",
                g.coach,
                g.id,
                from,
                t,
              ));
          const upcoming = await all(
            `SELECT id,group_id,session_day,coach_id,starts_at FROM sessions WHERE group_id IN (${marks}) AND session_day>=? AND starts_at>? AND status IN ('Scheduled','Confirmed')`,
            ...groupIds,
            from,
            t,
          );
          const moving = new Set(upcoming.map((s: any) => s.id));
          // A merge (17 November 2026): the coach is on this group and another one
          // at once. Without it a coach has one session a day.
          const merging = x.merge === true && !removing;
          const inMerge = new Map<string, string>(); // session id → its day
          for (const s of removing ? [] : upcoming) {
            const already: any[] = await all(
              "SELECT id,group_id,starts_at FROM sessions WHERE coach_id=? AND session_day=? AND status<>'Cancelled' AND id<>?",
              owner.id,
              s.session_day,
              s.id,
            );
            const outside = already.filter((c) => !moving.has(c.id));
            const together = upcoming.filter((o: any) => o.id !== s.id && o.session_day === s.session_day && o.group_id !== s.group_id);
            if (!outside.length && !together.length) continue;
            const peer = outside[0] || together[0];
            ensure(merging, `${owner.name} already has a session on ${s.session_day} (${peer.group_id}). Tick Merge to put them on both groups.`);
            const problem = mergeProblem(s, [...outside, ...together]);
            ensure(!problem, problem || "");
            inMerge.set(s.id, s.session_day);
            for (const o of [...outside, ...together]) inMerge.set(o.id, s.session_day);
          }
          // Stale keys off the sessions that no longer merge, then the merged ones keyed, then the coach.
          const unmerged = [...moving].filter((id) => !inMerge.has(id));
          if (unmerged.length)
            jobs.push(stmt(`UPDATE sessions SET merge_key=NULL WHERE id IN (${unmerged.map(() => "?").join(",")}) AND merge_key IS NOT NULL`, ...unmerged));
          const byDay = new Map<string, string[]>();
          for (const [sid, day] of inMerge) byDay.set(day, [...(byDay.get(day) || []), sid]);
          for (const [day, ids] of byDay)
            jobs.push(stmt(`UPDATE sessions SET merge_key=? WHERE id IN (${ids.map(() => "?").join(",")})`, mergeKey(owner.id, day), ...ids));
          jobs.push(stmt(
            `UPDATE sessions SET coach_id=?,coach_confirmed_at=NULL,coach_unavailable=NULL,status='Scheduled',confirmed_at=NULL,updated_at=? WHERE group_id IN (${marks}) AND session_day>=? AND starts_at>? AND status IN ('Scheduled','Confirmed')`,
            removing ? null : owner.id,
            t,
            ...groupIds,
            from,
            t,
          ));
          x.from = from;
          x.sessions_moved = upcoming.length;
          // The coach who leaves stops seeing the group's students, unless they
          // still have a session of it before the chosen day.
          for (const g of previous) {
            if (!g.coach || g.coach === "system-unassigned-coach" || g.coach === owner.id) continue;
            const stillHolds: any = await stmt(
              "SELECT id FROM sessions WHERE group_id=? AND coalesce(coach_id,?)=? AND starts_at>? AND session_day<? AND status IN ('Scheduled','Confirmed')",
              g.id, g.coach, g.coach, t, from,
            ).first();
            if (!stillHolds)
              jobs.push(stmt("UPDATE group_coaches SET status='Removed' WHERE group_id=? AND user_id=? AND coach_type<>'Backup Coach'", g.id, g.coach));
          }
        }
        // Naming the coach of a group is not the same as putting them to work:
        // a session and the first evidence review both need an onboarded
        // functional assignment, so the row is created here and the onboarding
        // checklist is still completed through the coach assignment screen.
        if (x.owner_type === "Coach" && !removing)
          for (const groupId of groupIds)
            jobs.push(stmt(
              `INSERT INTO group_coaches(id,group_id,user_id,coach_type,status,onboarding_status,checklist,assigned_by,assigned_at,onboarded_at)
               VALUES(?,?,?,?,?,?,?,?,?,NULL)
               ON CONFLICT(group_id,user_id,coach_type) DO UPDATE SET status='Active',assigned_by=excluded.assigned_by`,
              uid("GC"),
              groupId,
              owner.id,
              "Outcome Coach",
              "Active",
              "Pending",
              "[]",
              u.id,
              t,
            ));
        entity = groupIds.join(",");
        break;
      }
      case "bulk_classification": {
        permit(u, ["Project Operations", "Team Supervisor"]);
        const studentIds = ids(x.student_ids, "Bulk classification");
        ensure(["Active", "At Risk", "Critical"].includes(x.status), "Choose a safe engagement classification.");
        ensure(x.reason?.trim(), "Record the classification reason.");
        const learners = [];
        for (const studentId of studentIds) learners.push(requireWritableLearner(await student(u, studentId)));
        for (const learner of learners) {
          jobs.push(
            stmt("UPDATE students SET engagement=? WHERE id=?", x.status, learner.id),
            stmt(
              "INSERT INTO student_status_events VALUES(?,?,?,?,?,?,?,?)",
              uid("STATUS"), learner.id, "Engagement", learner.engagement, x.status, u.id, x.reason.trim(), t,
            ),
          );
          if (x.status === "Critical") jobs.push(stmt(
            "INSERT OR IGNORE INTO cases(id,student_id,title,type,severity,status,owner,due,source,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
            uid("CASE"), learner.id, "Supervisor intervention", "Student", "S2 High", "Open", learner.supervisor,
            new Date(Date.now() + 86400000).toISOString(), `critical-${learner.id}`, t,
          ));
        }
        entity = studentIds.join(",");
        break;
      }
      case "bulk_tasks": {
        permit(u, [...operations, "Team Supervisor", "Coach"]);
        const studentIds = ids(x.student_ids, "Bulk task creation");
        ensure(x.title?.trim() && x.owner && x.due && !Number.isNaN(Date.parse(x.due)), "Task title, owner and due date are required.");
        ensure(x.reason?.trim(), "Record why this bulk action is required.");
        ensure(await stmt("SELECT id FROM users WHERE id=? AND active=1", x.owner).first(), "Choose an active task owner.");
        // One priority list for every task (25 December 2026): Normal, High or
        // Urgent. This form offered "Critical" until then, so a request that
        // still carries it is taken as Urgent, the word the original app's
        // task form writes too. Tasks already stored as Critical are left as
        // they are and read as urgent (lib/domain/levels.ts).
        const priority = x.priority === "Critical" ? "Urgent" : x.priority || "Normal";
        ensure(taskPriorities.includes(priority), "Choose a priority: Normal, High or Urgent.");
        for (const studentId of studentIds) {
          requireWritableLearner(await student(u, studentId));
          jobs.push(stmt(
            "INSERT INTO tasks VALUES(?,?,?,?,?,?,?,?,?,?)",
            uid("TSK"), studentId, x.title.trim(), x.owner, new Date(x.due).toISOString(),
            x.category || "Follow-up", priority, "Open", null, t,
          ));
        }
        entity = studentIds.join(",");
        break;
      }
      case "report_definition": {
        permit(u, ["Project Operations", "Operations Systems / Admin"]);
        const columns: string[] = Array.isArray(x.columns)
          ? [
              ...new Set<string>(
                x.columns.filter((c: unknown) => typeof c === "string"),
              ),
            ]
          : [];
        ensure(
          x.name?.trim() &&
            columns.length &&
            columns.every((c) => c in reportFields),
          "Report name and supported Ministry columns are required.",
        );
        ensure(
          x.reason?.trim(),
          "Record the reporting-format authority or change reason.",
        );
        const existing: any = await stmt("SELECT * FROM report_definitions WHERE name=?", x.name.trim()).first();
        if (existing) {
          ensure(existing.status === "Draft", "Approved report formats are immutable; create a new named version.");
          jobs.push(stmt(
            "UPDATE report_definitions SET columns=?,updated_at=? WHERE id=?",
            JSON.stringify(columns), t, existing.id,
          ));
          entity = existing.id;
          previous = existing;
        } else {
          jobs.push(stmt(
            "INSERT INTO report_definitions(id,name,status,columns,created_by,created_at,approved_by,approved_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)",
            id, x.name.trim(), "Draft", JSON.stringify(columns), u.id, t, null, null, t,
          ));
          entity = id;
        }
        break;
      }
      case "approve_report_definition": {
        permit(u, ["Project Operations", "Operations Systems / Admin"]);
        const definition: any = await stmt("SELECT * FROM report_definitions WHERE id=?", x.id).first();
        ensure(definition?.status === "Draft", "Choose a draft report format awaiting approval.");
        ensure(definition.created_by !== u.id, "The report-format author cannot approve their own definition.");
        ensure(x.reason?.trim(), "Record the approval authority and reason.");
        jobs.push(
          stmt("UPDATE report_definitions SET status='Superseded',updated_at=? WHERE status='Active'", t),
          stmt("UPDATE report_definitions SET status='Active',approved_by=?,approved_at=?,updated_at=? WHERE id=?", u.id, t, t, definition.id),
        );
        entity = definition.id;
        previous = definition;
        break;
      }
      default:
        throw new Refusal("This program-flow operation is not supported.");
    }
    jobs.push(
      auditStmt(u, x.action, entity, x, previous, requestId, x.reason || null),
    );
    await db().batch(jobs);
    return Response.json({ ok: true });
  } catch (e: any) {
    const message = /UNIQUE constraint/.test(e.message)
      ? "A duplicate lifecycle record was blocked. Refresh and review the existing record."
      : /FOREIGN KEY/.test(e.message)
        ? "A linked learner, group, staff member or evidence record does not exist."
        : e.message;
    return Response.json({ error: message }, { status: 400 });
  }
}

async function groupClosureSnapshot(groupId: string) {
  const row: any = await stmt(
    `SELECT
      (SELECT count(*) FROM students WHERE group_id=? AND lifecycle IN ('Active','Paused')) active_students,
      (SELECT count(*) FROM tasks t JOIN students s ON s.id=t.student_id WHERE s.group_id=? AND t.status='Open') open_tasks,
      (SELECT count(*) FROM cases c JOIN students s ON s.id=c.student_id WHERE s.group_id=? AND c.status<>'Closed') open_cases,
      (SELECT count(*) FROM gigs z JOIN students s ON s.id=z.student_id WHERE s.group_id=? AND z.status NOT IN ('Paid','Cancelled','Failed')) active_gigs,
      (SELECT count(*) FROM evidence e JOIN students s ON s.id=e.student_id WHERE s.group_id=? AND e.status NOT IN ('Accepted','Closed L3')) pending_evidence,
      (SELECT count(*) FROM students WHERE group_id=?) students,
      (SELECT count(*) FROM certificates c JOIN students s ON s.id=c.student_id WHERE s.group_id=?) certificates`,
    groupId,
    groupId,
    groupId,
    groupId,
    groupId,
    groupId,
    groupId,
  ).first();
  return { ...row, captured_at: now() };
}
