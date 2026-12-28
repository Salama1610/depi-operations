// Team activity: how the staff use the system, read from the activity log
// (28 December 2026, the owner: "you have every action done on system by staff
// or me, could you analyze it"). Administrators only.
//
// The log (audit_events) records changes, never reads: opening a screen leaves
// no row, so "who opens which tab" cannot be measured from it and this page
// does not pretend to. It shows counts only. No email, national ID, phone,
// record id, student name or the before/after text of any change leaves the
// server; staff names and role names do, as administrators see them everywhere.
//
// Pure on purpose: the route (app/api/team-activity) runs the queries and this
// file turns their narrow, already-aggregated rows into what the page draws,
// so tests/team-activity.test.mjs can check every figure without a database.
import { roleNames } from "./rules.ts";

/** Who reads the page. Widening it later is this list and nothing else (the sidebar reads it too). */
export const teamActivityRoles = ["Operations Systems / Admin"];

export const activityPeriods = ["7d", "30d", "round"] as const;
export type ActivityPeriod = (typeof activityPeriods)[number];

const DAY = 24 * 60 * 60 * 1000;

/** The period asked for; anything unknown is the last 30 days. */
export function parsePeriod(value: unknown): ActivityPeriod {
  return (activityPeriods as readonly unknown[]).includes(value) ? (value as ActivityPeriod) : "30d";
}

/** The first moment of the period, or null for the whole round (the log began with the round). */
export function periodStart(period: ActivityPeriod, now: number = Date.now()): string | null {
  if (period === "round") return null;
  return new Date(now - (period === "7d" ? 7 : 30) * DAY).toISOString();
}

/** The lower bound the queries bind: the period's start, or a date before any record for the whole round. */
export const sinceBound = (period: ActivityPeriod, now: number = Date.now()) => periodStart(period, now) || "1970-01-01T00:00:00.000Z";

/** Part of a whole as a percentage with one decimal; 0 when the whole is 0. */
export function share(part: number, whole: number): number {
  const p = Number(part) || 0;
  const w = Number(whole) || 0;
  return w > 0 ? Math.round((p / w) * 1000) / 10 : 0;
}

/** Events per distinct record with one decimal (above 1 means records were changed again); null with no records. */
export function perRecord(events: number, records: number): number | null {
  const r = Number(records) || 0;
  return r > 0 ? Math.round(((Number(events) || 0) / r) * 10) / 10 : null;
}

/** Outside 09:00–22:00 Cairo time: before nine in the morning, or from ten at night. */
export const outsideWorkingHours = (hour: number) => hour < 9 || hour >= 22;

/** The programme week runs Friday to Thursday (lib/domain/programme-week), so the weekdays are listed in that order. */
export const weekdayOrder = ["Friday", "Saturday", "Sunday", "Monday", "Tuesday", "Wednesday", "Thursday"] as const;

const cairoFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "Africa/Cairo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  hourCycle: "h23",
  weekday: "long",
});

/** The Cairo calendar day (YYYY-MM-DD), hour (0–23) and weekday name of a moment. */
export function cairoParts(at: string | number | Date): { day: string; hour: number; weekday: string } {
  const parts = Object.fromEntries(cairoFormat.formatToParts(new Date(at)).map((p) => [p.type, p.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) % 24, weekday: String(parts.weekday) };
}

/** The edges of the overdue buckets of open tasks: due from `now` on is not overdue, then 1–7, 8–30 and 31+ days. */
export function overdueEdges(now: number = Date.now()) {
  return { now: new Date(now).toISOString(), week: new Date(now - 7 * DAY).toISOString(), month: new Date(now - 30 * DAY).toISOString() };
}

// ---------------------------------------------------------------------------
// From the query rows to the page
// ---------------------------------------------------------------------------

/** What the route reads. Every list is already grouped in SQL; none holds a record id or any text of a change. */
export type ActivityRaw = {
  /** Staff accounts (demo sign-ins and the system- placeholders already left out). `id` never leaves the server. */
  users: { id: string; name: string | null; roles: unknown; active: unknown }[];
  /** Events in the period by staff person and action. */
  byActorAction: { actor: string; action: string; n: unknown }[];
  /** Events in the period by action: people and distinct records. */
  kinds: { action: string; n: unknown; people: unknown; records: unknown }[];
  /** Events in the period by clock hour of the database, each with its first moment (all in one Cairo hour). */
  hours: { first_at: string; n: unknown }[];
  /** One row per person per bucket that lies inside one Cairo day, with its first moment. */
  days: { actor: string; first_at: string }[];
  /** Each staff person's last action ever. */
  lastSeen: { actor: string; last_at: string | null }[];
  /** Action kinds whose records were changed 4+ times in the period. */
  rework: { action: string; records: unknown; worst: unknown }[];
  /** Action kinds with 10+ events by one person within one clock minute. */
  bursts: { action: string; bursts: unknown; events: unknown }[];
  /** Events in the period by actors who are not staff accounts (students, automation). */
  nonStaff: unknown;
  tasks: { open_tasks?: unknown; not_due?: unknown; late_week?: unknown; late_month?: unknown; late_long?: unknown } | null;
  notifications: { total?: unknown; unread?: unknown } | null;
};

const num = (v: unknown) => Number(v) || 0;
const isActive = (v: unknown) => v === true || v === 1 || v === "1" || v === "t" || v === "true";

/** A person's roles in the order lib/domain/rules lists them, whatever order they were stored in. */
export function rolesOf(value: unknown): string[] {
  let list: unknown = value;
  if (typeof list === "string") {
    try {
      list = JSON.parse(list);
    } catch {
      list = [];
    }
  }
  const held = Array.isArray(list) ? list.map(String) : [];
  const known = roleNames.filter((r) => held.includes(r)) as string[];
  return [...known, ...held.filter((r) => !known.includes(r)).sort()];
}

export type TeamActivity = ReturnType<typeof shapeActivity>;

/** Turns the query rows into the figures, tables and bars of the page. */
export function shapeActivity(raw: ActivityRaw, period: ActivityPeriod, now: number = Date.now()) {
  const people = new Map(
    raw.users.map((u) => [String(u.id), { name: String(u.name || "").trim() || "—", roles: rolesOf(u.roles), active: isActive(u.active) }]),
  );

  // Who acted, and how much, by person.
  const byPerson = new Map<string, { actions: number; kinds: Map<string, number> }>();
  for (const row of raw.byActorAction) {
    if (!people.has(String(row.actor))) continue;
    const p = byPerson.get(row.actor) || { actions: 0, kinds: new Map<string, number>() };
    p.actions += num(row.n);
    p.kinds.set(row.action, (p.kinds.get(row.action) || 0) + num(row.n));
    byPerson.set(row.actor, p);
  }
  const actions = [...byPerson.values()].reduce((n, p) => n + p.actions, 0);

  // Days in Cairo time: each row of `days` lies inside one Cairo day.
  const daysOf = new Map<string, Set<string>>();
  for (const row of raw.days) {
    if (!row.first_at || !people.has(String(row.actor))) continue;
    const set = daysOf.get(row.actor) || new Set<string>();
    set.add(cairoParts(row.first_at).day);
    daysOf.set(row.actor, set);
  }

  const ranked = [...byPerson.entries()]
    .map(([id, p]) => {
      const who = people.get(id)!;
      const [topAction, topCount] = [...p.kinds.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0] || ["", 0];
      return {
        name: who.name,
        roles: who.roles,
        active: who.active,
        actions: p.actions,
        share: share(p.actions, actions),
        days: daysOf.get(id)?.size || 0,
        top_action: topAction,
        top_count: topCount,
      };
    })
    .sort((a, b) => b.actions - a.actions || a.name.localeCompare(b.name));
  const top5 = ranked.slice(0, 5).reduce((n, p) => n + p.actions, 0);

  // By role combination: the active accounts holding it, who of them (or of
  // anyone holding it) acted, and their actions.
  const comboKey = (roles: string[]) => roles.join(" + ");
  const combos = new Map<string, { roles: string[]; accounts: number; acted: number; actions: number }>();
  for (const [id, who] of people) {
    const key = comboKey(who.roles);
    const c = combos.get(key) || { roles: who.roles, accounts: 0, acted: 0, actions: 0 };
    if (who.active) c.accounts++;
    const did = byPerson.get(id);
    if (did) {
      c.acted++;
      c.actions += did.actions;
    }
    if (c.accounts || c.acted) combos.set(key, c);
  }
  const byRole = [...combos.values()]
    .map((c) => ({ ...c, share: share(c.actions, actions) }))
    .sort((a, b) => b.actions - a.actions || b.accounts - a.accounts || comboKey(a.roles).localeCompare(comboKey(b.roles)));

  // What is done: only the kinds staff did (the query already joins staff).
  const kinds = raw.kinds
    .map((k) => ({ action: String(k.action), events: num(k.n), people: num(k.people), records: num(k.records), per_record: perRecord(num(k.n), num(k.records)), share: share(num(k.n), actions) }))
    .filter((k) => k.events > 0)
    .sort((a, b) => b.events - a.events || a.action.localeCompare(b.action));

  // When, in Cairo time.
  const hourCounts = Array.from({ length: 24 }, () => 0);
  const weekdayCounts = new Map<string, number>(weekdayOrder.map((d) => [d, 0]));
  let first: string | null = null;
  for (const row of raw.hours) {
    if (!row.first_at) continue;
    const at = cairoParts(row.first_at);
    hourCounts[at.hour] += num(row.n);
    weekdayCounts.set(at.weekday, (weekdayCounts.get(at.weekday) || 0) + num(row.n));
    const iso = new Date(row.first_at).toISOString();
    if (!first || iso < first) first = iso;
  }
  const timed = hourCounts.reduce((n, c) => n + c, 0);
  const outside = hourCounts.reduce((n, c, h) => n + (outsideWorkingHours(h) ? c : 0), 0);
  const hours = hourCounts.map((count, hour) => ({ hour, count, outside: outsideWorkingHours(hour) }));
  const weekdays = weekdayOrder.map((day) => ({ day, count: weekdayCounts.get(day) || 0 }));

  // Active accounts that did nothing in the period, with their last action ever.
  const lastSeen = new Map(raw.lastSeen.map((r) => [String(r.actor), r.last_at ? new Date(r.last_at).toISOString() : null]));
  const idle = [...people.entries()]
    .filter(([id, who]) => who.active && !byPerson.has(id))
    .map(([id, who]) => ({ name: who.name, roles: who.roles, last_at: lastSeen.get(id) || null }))
    .sort((a, b) => (a.last_at || "").localeCompare(b.last_at || "") || a.name.localeCompare(b.name));
  const activeAccounts = [...people.values()].filter((p) => p.active).length;

  const rework = raw.rework
    .map((r) => ({ action: String(r.action), records: num(r.records), worst: num(r.worst) }))
    .filter((r) => r.records > 0)
    .sort((a, b) => b.records - a.records || b.worst - a.worst || a.action.localeCompare(b.action));
  const bursts = raw.bursts
    .map((r) => ({ action: String(r.action), bursts: num(r.bursts), events: num(r.events) }))
    .filter((r) => r.bursts > 0)
    .sort((a, b) => b.bursts - a.bursts || b.events - a.events || a.action.localeCompare(b.action));

  const t = raw.tasks || {};
  const n = raw.notifications || {};
  return {
    period,
    since: periodStart(period, now) || first,
    generated_at: new Date(now).toISOString(),
    figures: {
      actions,
      people: byPerson.size,
      idle_accounts: idle.length,
      active_accounts: activeAccounts,
      outside_actions: outside,
      outside_share: share(outside, timed),
      non_staff_actions: num(raw.nonStaff),
    },
    by_role: byRole,
    people: ranked,
    top5_share: share(top5, actions),
    kinds,
    hours,
    weekdays,
    idle,
    rework,
    bursts,
    waiting: {
      tasks: { open: num(t.open_tasks), not_overdue: num(t.not_due), late_1_7: num(t.late_week), late_8_30: num(t.late_month), late_31_plus: num(t.late_long) },
      notifications: { total: num(n.total), unread: num(n.unread), unread_share: share(num(n.unread), num(n.total)) },
    },
  };
}
