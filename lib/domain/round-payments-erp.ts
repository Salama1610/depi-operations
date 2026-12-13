// What the Management & ERP coaches are paid for Round 5, and how the ERP
// students attended, from the "EUI Coaching" workbook of 13 December 2026.
// Both are kept in the database, not in the code, as two administrator-only
// settings ("payroll:erp-pay" and "payroll:erp-attendance"): the workbook holds
// people's pay, and students' contact details that are never copied here.
//
// The rule the workbook shows (checked for every person against its own list of
// cancelled and extra sessions): 1,000 for each coaching session held, paid to
// the coach who held it (a covering coach is paid for the sessions covered),
// and 2,000 for the discussion day, for whoever ran it. The page works the pay
// out from the sessions and sets the workbook's own totals beside it, so any
// difference shows.

export const erpRates = { session: 1000, discussion: 2000 } as const;

export type ErpPayData = {
  dates: string[];
  groups: { group: string; trainer: string }[];
  covers: { group: string; date: string; trainer: string; covered_by: string }[];
  people: { name: string; system_name?: string; sheet_sessions: number; sheet_discussion: number; sheet_total: number }[];
};
export type ErpAttendanceData = {
  dates: string[];
  students: { tp: string; group: string; type: "graduate" | "student"; status: string; p: string }[];
};

const text = (v: unknown) => String(v ?? "").trim().replace(/\s+/g, " ");
const key = (v: unknown) => text(v).toLowerCase();
const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);

/** A damaged or half-typed setting is skipped, never shown half-read. */
export function cleanErpPay(v: unknown): ErpPayData | null {
  const d: any = v;
  if (!d || typeof d !== "object" || !Array.isArray(d.groups) || !Array.isArray(d.people) || !Array.isArray(d.dates)) return null;
  return {
    dates: list(d.dates).map(text),
    groups: list(d.groups).map((g) => ({ group: text(g?.group), trainer: text(g?.trainer) })).filter((g) => g.group && g.trainer),
    covers: list(d.covers)
      .map((c) => ({ group: text(c?.group), date: text(c?.date), trainer: text(c?.trainer), covered_by: text(c?.covered_by) }))
      .filter((c) => c.group && c.date && c.covered_by),
    people: list(d.people)
      .map((p) => ({
        name: text(p?.name),
        system_name: p?.system_name ? text(p.system_name) : undefined,
        sheet_sessions: num(p?.sheet_sessions),
        sheet_discussion: num(p?.sheet_discussion),
        sheet_total: num(p?.sheet_total),
      }))
      .filter((p) => p.name),
  };
}

export function cleanErpAttendance(v: unknown): ErpAttendanceData | null {
  const d: any = v;
  if (!d || typeof d !== "object" || !Array.isArray(d.students) || !Array.isArray(d.dates)) return null;
  const dates = list(d.dates).map(text);
  return {
    dates,
    students: list(d.students)
      .map((s) => ({
        tp: text(s?.tp),
        group: text(s?.group),
        type: (s?.type === "student" ? "student" : "graduate") as "graduate" | "student",
        status: text(s?.status).toUpperCase(),
        p: String(s?.p ?? "").slice(0, dates.length).padEnd(dates.length, "0").replace(/[^01]/g, "0"),
      }))
      .filter((s) => s.tp && s.group),
  };
}

export type ErpSession = { group: string; date: string; held_by: string; covering: boolean };

export function erpPay(data: ErpPayData, opts: { userNames: Set<string>; systemCoach?: Map<string, string> }) {
  const sessions: ErpSession[] = [];
  for (const g of data.groups) {
    for (const date of data.dates) {
      const cover = data.covers.find((c) => c.group === g.group && c.date === date);
      sessions.push({ group: g.group, date, held_by: cover ? cover.covered_by : g.trainer, covering: Boolean(cover) });
    }
  }
  const names = new Map<string, string>();
  for (const p of data.people) names.set(key(p.name), p.name);
  for (const s of sessions) if (!names.has(key(s.held_by))) names.set(key(s.held_by), s.held_by);

  const people = [...names.entries()].map(([k, name]) => {
    const sheet = data.people.find((p) => key(p.name) === k);
    const mine = sessions.filter((s) => key(s.held_by) === k);
    const covered = mine.filter((s) => s.covering).length;
    const sessionsPay = mine.length * erpRates.session;
    const discussionPay = sheet?.sheet_discussion || 0;
    const total = sessionsPay + discussionPay;
    return {
      name,
      in_system: opts.userNames.has(key(sheet?.system_name || name)),
      sessions: mine.length,
      own: mine.length - covered,
      covered,
      sessions_pay: sessionsPay,
      discussion_pay: discussionPay,
      total,
      sheet_total: sheet ? sheet.sheet_total : null,
      matches: sheet ? sheet.sheet_total === total : false,
      held: mine.map((s) => ({ group: s.group, date: s.date, covering: s.covering })),
    };
  });
  people.sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));

  const groups = data.groups.map((g) => {
    const mine = sessions.filter((s) => s.group === g.group);
    const covered = mine.filter((s) => s.covering).length;
    return {
      group: g.group,
      trainer: g.trainer,
      system_coach: opts.systemCoach?.get(g.group) ?? null,
      sessions: mine.length,
      own: mine.length - covered,
      covered,
    };
  });
  const sum = (f: (p: (typeof people)[number]) => number) => people.reduce((n, p) => n + f(p), 0);
  return {
    rates: { ...erpRates },
    dates: data.dates,
    people,
    groups,
    totals: {
      people: people.length,
      sessions: sessions.length,
      covered: sessions.filter((s) => s.covering).length,
      sessions_pay: sum((p) => p.sessions_pay),
      discussion_pay: sum((p) => p.discussion_pay),
      total: sum((p) => p.total),
      sheet_total: data.people.reduce((n, p) => n + p.sheet_total, 0),
      not_in_system: people.filter((p) => !p.in_system).length,
    },
    mismatches: people.filter((p) => !p.matches).map((p) => p.name),
  };
}

export type ErpSystemStudent = { id: string; name: string; group_id: string; lifecycle: string };

export function erpAttendance(
  data: ErpAttendanceData,
  system: { students: Map<string, ErpSystemStudent>; coach: Map<string, string>; trainer?: Map<string, string> },
) {
  const n = data.dates.length;
  const students = data.students.map((s) => {
    const mine = system.students.get(s.tp);
    const present: number[] = [...s.p].map((c) => (c === "1" ? 1 : 0));
    return {
      tp: s.tp,
      id: mine?.id ?? null,
      name: mine?.name ?? null,
      group: s.group,
      system_group: mine?.group_id ?? null,
      type: s.type,
      status: s.status,
      system_status: mine?.lifecycle ?? null,
      present,
      count: present.reduce((a, b) => a + b, 0),
    };
  });

  const groups = [...new Set(students.map((s) => s.group))].sort().map((group) => {
    const rows = students.filter((s) => s.group === group);
    const present = Array.from({ length: n }, (_, i) => rows.reduce((a, s) => a + s.present[i], 0));
    const total = present.reduce((a, b) => a + b, 0);
    return {
      group,
      trainer: system.trainer?.get(group) ?? null,
      system_coach: system.coach.get(group) ?? null,
      students: rows.length,
      active: rows.filter((s) => s.status === "ACTIVE").length,
      present,
      present_total: total,
      possible: rows.length * n,
      rate: rows.length ? Math.round((1000 * total) / (rows.length * n)) / 10 : 0,
    };
  });

  const total = students.reduce((a, s) => a + s.count, 0);
  const possible = students.length * n;
  const closed = (l: string | null) => l === "Withdrawn" || l === "Revoked" || l === "Removed";
  const closedActive = students.filter((s) => closed(s.system_status) && s.status === "ACTIVE");
  const differences = {
    group_moved: students
      .filter((s) => s.system_group && s.system_group !== s.group)
      .map((s) => ({ id: s.id, name: s.name, sheet_group: s.group, system_group: s.system_group })),
    closed_but_active: closedActive.length,
    closed_but_active_attended: closedActive.filter((s) => s.count > 0).length,
    active_but_inactive_at_eui: students.filter((s) => s.system_status === "Active" && s.status !== "ACTIVE").length,
    coach_differs: groups
      .filter((g) => g.trainer && g.system_coach && g.trainer.toLowerCase() !== g.system_coach.toLowerCase())
      .map((g) => ({ group: g.group, system_coach: g.system_coach, eui_trainer: g.trainer })),
    not_in_system: students.filter((s) => !s.id).length,
  };
  return {
    dates: data.dates,
    groups,
    students,
    summary: {
      students: students.length,
      graduates: students.filter((s) => s.type === "graduate").length,
      present: total,
      possible,
      rate: possible ? Math.round((1000 * total) / possible) / 10 : 0,
      by_session: Array.from({ length: n }, (_, i) => students.reduce((a, s) => a + s.present[i], 0)),
      none: students.filter((s) => s.count === 0).length,
      once: students.filter((s) => s.count === 1).length,
      all: students.filter((s) => s.count === n).length,
    },
    differences,
  };
}
