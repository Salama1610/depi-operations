import { failure } from "@/lib/errors";
import { actor, all, permit, rateLimit, refuseDemo } from "@/lib/server";
import { overdueEdges, parsePeriod, shapeActivity, sinceBound, teamActivityRoles } from "@/lib/domain/team-activity";

export const dynamic = "force-dynamic";

// Team activity, for the administrators only (28 December 2026; see
// lib/domain/team-activity). Counts from the activity log and nothing else:
// every query below groups in SQL and none selects an email, a national ID, a
// record id or the previous/value/reason text of an event. Staff names leave
// the server; user ids are used for joining here and are not returned.
//
// Cairo time: the SQL stays in the SQLite dialect, which has no time zones in
// common with PostgreSQL, so the queries group by the database's own clock
// hour (substr of the timestamp as text) and return that group's first moment.
// Cairo and UTC differ by whole hours, so every event of one such group falls
// in one Cairo hour, and lib/domain/team-activity turns the first moment into
// the Cairo hour, day and weekday. For a person's active days the groups are
// whole days up to 20:59 and single hours after it, each of which lies inside
// one Cairo day; that keeps the list short (about one row per person per day).

// A staff account: not a demo sign-in (DEMO- ids, @example.com addresses) and not a system- placeholder.
const staff = "u.id NOT LIKE 'system-%' AND u.id NOT LIKE 'DEMO-%' AND COALESCE(u.email,'') NOT LIKE '%@example.com'";
const hourText = "substr(CAST(a.created_at AS TEXT),1,13)";
const dayText = "substr(CAST(a.created_at AS TEXT),1,10)";
const lateHour = "CASE WHEN substr(CAST(a.created_at AS TEXT),12,2)>='21' THEN substr(CAST(a.created_at AS TEXT),12,2) ELSE '' END";
const minuteText = "substr(CAST(a.created_at AS TEXT),1,16)";
const byStaff = `FROM audit_events a JOIN users u ON u.id=a.actor WHERE a.created_at>=? AND ${staff}`;

export async function GET(request: Request) {
  try {
    const u = await actor();
    refuseDemo(u);
    permit(u, teamActivityRoles);
    await rateLimit("team-activity:" + u.id, 30, 60);
    const period = parsePeriod(new URL(request.url).searchParams.get("period"));
    const now = Date.now();
    const since = sinceBound(period, now);
    const edge = overdueEdges(now);
    const [users, byActorAction, kinds, hours, days, lastSeen, rework, bursts, nonStaff, tasks, notifications] = await Promise.all([
      all(`SELECT u.id,u.name,u.roles,u.active FROM users u WHERE ${staff}`),
      all(`SELECT a.actor,a.action,count(*) AS n ${byStaff} GROUP BY a.actor,a.action`, since),
      all(`SELECT a.action,count(*) AS n,count(DISTINCT a.actor) AS people,count(DISTINCT NULLIF(a.entity_id,'')) AS records ${byStaff} GROUP BY a.action`, since),
      all(`SELECT min(a.created_at) AS first_at,count(*) AS n ${byStaff} GROUP BY ${hourText}`, since),
      all(`SELECT a.actor,min(a.created_at) AS first_at ${byStaff} GROUP BY a.actor,${dayText},${lateHour}`, since),
      all(`SELECT a.actor,max(a.created_at) AS last_at FROM audit_events a JOIN users u ON u.id=a.actor WHERE ${staff} GROUP BY a.actor`),
      // A record changed four or more times by staff in the period (attendance saved again and again).
      all(
        `SELECT x.action,count(*) AS records,max(x.n) AS worst FROM (SELECT a.action,a.entity_id,count(*) AS n ${byStaff} AND COALESCE(a.entity_id,'')<>'' GROUP BY a.action,a.entity_id HAVING count(*)>=4) x GROUP BY x.action`,
        since,
      ),
      // Ten or more events of one kind by one person within one clock minute.
      all(
        `SELECT x.action,count(*) AS bursts,sum(x.n) AS events FROM (SELECT a.actor,a.action,count(*) AS n ${byStaff} GROUP BY a.actor,a.action,${minuteText} HAVING count(*)>=10) x GROUP BY x.action`,
        since,
      ),
      // Students and automation: actors who are not staff accounts at all.
      all("SELECT count(*) AS n FROM audit_events a WHERE a.created_at>=? AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id=a.actor)", since),
      // Work waiting now, whatever the period: open tasks by how long overdue.
      all(
        `SELECT count(*) AS open_tasks,
                sum(CASE WHEN t.due>=? THEN 1 ELSE 0 END) AS not_due,
                sum(CASE WHEN t.due<? AND t.due>=? THEN 1 ELSE 0 END) AS late_week,
                sum(CASE WHEN t.due<? AND t.due>=? THEN 1 ELSE 0 END) AS late_month,
                sum(CASE WHEN t.due<? THEN 1 ELSE 0 END) AS late_long
           FROM tasks t
          WHERE t.status='Open' AND t.id NOT LIKE 'DEMO-%' AND t.owner NOT LIKE 'DEMO-%' AND COALESCE(t.student_id,'') NOT LIKE 'DEMO-%'`,
        edge.now,
        edge.now,
        edge.week,
        edge.week,
        edge.month,
        edge.month,
      ),
      all(
        `SELECT count(*) AS total,sum(CASE WHEN n.read_at IS NULL THEN 1 ELSE 0 END) AS unread FROM notifications n
          WHERE n.id NOT LIKE 'DEMO-%' AND n.recipient NOT LIKE 'DEMO-%' AND n.recipient NOT LIKE 'system-%'
            AND n.recipient NOT IN (SELECT u.id FROM users u WHERE COALESCE(u.email,'') LIKE '%@example.com')`,
      ),
    ]);
    const body = shapeActivity(
      { users, byActorAction, kinds, hours, days, lastSeen, rework, bursts, nonStaff: nonStaff[0]?.n, tasks: tasks[0] || null, notifications: notifications[0] || null },
      period,
      now,
    );
    return Response.json(body, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e: any) {
    return failure(e, "team-activity", { refusalStatus: 403 });
  }
}
