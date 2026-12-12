// What each person is owed for Round 5, worked out from the system's own
// records and the rules of the post-round report of 12 December 2026.
//
//  - Sessions: 300 for each session held in an Outcome group, 500 in a Support
//    group, to the coach who held it. A coach who covered (a backup, or a coach
//    with no Outcome or Support assignment in that group) is paid at the rate
//    of the group, so the money moves with the session.
//  - Coach commission: 400 for each graduate of an Outcome group, 700 for the
//    boost graduates when their list is loaded. A graduate is a student the
//    portal labels Graduated. Left out: Management & ERP students, Support
//    groups' students, and anyone withdrawn, revoked or removed.
//  - Coordinator and supervisor commission: 75 and 40 for each graduate of a
//    Support group, with no condition on the group.
//
// Not worked out here, because the system does not hold them: salaries and
// bonuses, the Industry commission (the Industry groups are hidden), and which
// graduates were boost graduates unless the list is loaded.

export const roundPaymentRoles = ["Operations Systems / Admin"];

export const paymentRates = {
  outcomeSession: 300,
  supportSession: 500,
  coachGraduate: 400,
  boostGraduate: 700,
  coordinatorGraduate: 75,
  supervisorGraduate: 40,
} as const;

export type GroupKind = "Outcome" | "Support" | "Other";
export type PaymentGroup = { id: string; coach: string | null; coordinator: string | null; supervisor: string | null };
export type PaymentAssignment = { group_id: string; user_id: string; coach_type: string; status: string };
export type PaymentSession = { group_id: string; coach_id: string | null; month: string };
export type PaymentStudent = { id: string; group_id: string; lifecycle: string; track: string | null };

export type PersonGroupPay = {
  group_id: string;
  kind: GroupKind;
  sessions: number;
  sessions_pay: number;
  graduates: number;
  boost: number;
  commission: number;
};
export type PersonPay = {
  person_id: string;
  name: string;
  sessions: number;
  /** Sessions this person held without being the group's Outcome or Support coach. */
  covered: number;
  sessions_pay: number;
  graduates: number;
  boost: number;
  commission: number;
  total: number;
  by_month: Record<string, number>;
  groups: PersonGroupPay[];
};

const kindRate = { Outcome: paymentRates.outcomeSession, Support: paymentRates.supportSession, Other: 0 } as const;
const paid = ["Outcome Coach", "Support Coach"];

/** A group with an active Support coach is a Support group; else one with an active Outcome coach is an Outcome group. */
export function groupKinds(groups: { id: string }[], assignments: PaymentAssignment[]) {
  const kinds = new Map<string, GroupKind>();
  for (const g of groups) {
    const active = assignments.filter((a) => a.group_id === g.id && a.status === "Active");
    kinds.set(g.id, active.some((a) => a.coach_type === "Support Coach") ? "Support" : active.some((a) => a.coach_type === "Outcome Coach") ? "Outcome" : "Other");
  }
  return kinds;
}

const isErp = (track: unknown) => String(track ?? "").trim().toLowerCase() === "management & erp";
const closedOut = ["Withdrawn", "Revoked", "Removed"];

export function calculatePayments(input: {
  groups: PaymentGroup[];
  assignments: PaymentAssignment[];
  /** Sessions held (closed as confirmed), with the coach who held each and its month. */
  sessions: PaymentSession[];
  students: PaymentStudent[];
  /** Students the portal labels Graduated. */
  graduated: Set<string>;
  /** Students paid the boost rate, when the list is loaded. */
  boost: Set<string>;
  names: Map<string, string>;
}) {
  const { groups, assignments, sessions, students, graduated, boost, names } = input;
  const kinds = groupKinds(groups, assignments);
  const groupOf = new Map(groups.map((g) => [g.id, g]));
  const people = { coaches: new Map<string, PersonPay>(), coordinators: new Map<string, PersonPay>(), supervisors: new Map<string, PersonPay>() };
  const person = (bucket: Map<string, PersonPay>, id: string): PersonPay => {
    let p = bucket.get(id);
    if (!p) {
      p = { person_id: id, name: names.get(id) || id, sessions: 0, covered: 0, sessions_pay: 0, graduates: 0, boost: 0, commission: 0, total: 0, by_month: {}, groups: [] };
      bucket.set(id, p);
    }
    return p;
  };
  const line = (p: PersonPay, group_id: string): PersonGroupPay => {
    let l = p.groups.find((x) => x.group_id === group_id);
    if (!l) {
      l = { group_id, kind: kinds.get(group_id) || "Other", sessions: 0, sessions_pay: 0, graduates: 0, boost: 0, commission: 0 };
      p.groups.push(l);
    }
    return l;
  };

  // ---- sessions ----
  const held = { total: 0, outcome: 0, support: 0, covered: 0, unpaid: 0, pay: 0, by_month: {} as Record<string, number> };
  for (const s of sessions) {
    if (!groupOf.has(s.group_id) || !s.coach_id) continue;
    held.total++;
    const own = assignments
      .filter((a) => a.group_id === s.group_id && a.user_id === s.coach_id && paid.includes(a.coach_type))
      .sort((a, b) => Number(b.status === "Active") - Number(a.status === "Active"))[0];
    const kind: GroupKind = own ? (own.coach_type === "Support Coach" ? "Support" : "Outcome") : kinds.get(s.group_id) || "Other";
    const pay = kindRate[kind];
    const p = person(people.coaches, s.coach_id);
    const l = line(p, s.group_id);
    p.sessions++;
    l.sessions++;
    if (!own) {
      p.covered++;
      held.covered++;
    }
    if (!pay) {
      held.unpaid++;
      continue;
    }
    p.sessions_pay += pay;
    l.sessions_pay += pay;
    p.by_month[s.month] = (p.by_month[s.month] || 0) + pay;
    held.pay += pay;
    held.by_month[s.month] = (held.by_month[s.month] || 0) + pay;
    if (kind === "Support") held.support++;
    else held.outcome++;
  }

  // ---- graduates ----
  const grads = { coach: 0, boost: 0, boost_listed: 0, support_groups: 0, management_erp: 0, left_out: 0, no_group_type: 0 };
  for (const s of students) {
    const g = groupOf.get(s.group_id);
    if (!g) continue;
    const isGraduate = graduated.has(s.id) || isErp(s.track);
    if (!isGraduate) continue;
    if (closedOut.includes(s.lifecycle)) {
      grads.left_out++;
      continue;
    }
    if (!["Active", "Graduate Closed"].includes(s.lifecycle)) continue;
    const kind = kinds.get(s.group_id) || "Other";
    if (kind === "Support") {
      grads.support_groups++;
      if (g.coordinator) {
        const p = person(people.coordinators, g.coordinator);
        const l = line(p, g.id);
        p.graduates++;
        l.graduates++;
        p.commission += paymentRates.coordinatorGraduate;
        l.commission += paymentRates.coordinatorGraduate;
      }
      if (g.supervisor) {
        const p = person(people.supervisors, g.supervisor);
        const l = line(p, g.id);
        p.graduates++;
        l.graduates++;
        p.commission += paymentRates.supervisorGraduate;
        l.commission += paymentRates.supervisorGraduate;
      }
      continue;
    }
    if (isErp(s.track)) {
      grads.management_erp++;
      continue;
    }
    if (kind !== "Outcome") {
      grads.no_group_type++;
      continue;
    }
    // The group's Outcome coach is paid; a group whose Outcome assignment is gone falls back to its coach.
    const outcome = assignments.find((a) => a.group_id === g.id && a.status === "Active" && a.coach_type === "Outcome Coach")?.user_id || g.coach;
    if (!outcome) {
      grads.no_group_type++;
      continue;
    }
    const isBoost = boost.has(s.id);
    const rate = isBoost ? paymentRates.boostGraduate : paymentRates.coachGraduate;
    const p = person(people.coaches, outcome);
    const l = line(p, g.id);
    p.graduates++;
    l.graduates++;
    p.commission += rate;
    l.commission += rate;
    grads.coach++;
    if (isBoost) {
      p.boost++;
      l.boost++;
      grads.boost++;
    }
  }
  grads.boost_listed = boost.size;

  const finish = (bucket: Map<string, PersonPay>) =>
    [...bucket.values()]
      .map((p) => ({ ...p, total: p.sessions_pay + p.commission, groups: p.groups.sort((a, b) => a.group_id.localeCompare(b.group_id)) }))
      .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  const coaches = finish(people.coaches);
  const coordinators = finish(people.coordinators);
  const supervisors = finish(people.supervisors);
  const sum = (list: PersonPay[], key: "sessions_pay" | "commission") => list.reduce((n, p) => n + p[key], 0);
  const totals = {
    sessions_pay: sum(coaches, "sessions_pay"),
    coach_commission: sum(coaches, "commission"),
    coordinator_commission: sum(coordinators, "commission"),
    supervisor_commission: sum(supervisors, "commission"),
    total: 0,
  };
  totals.total = totals.sessions_pay + totals.coach_commission + totals.coordinator_commission + totals.supervisor_commission;
  return { coaches, coordinators, supervisors, totals, held, graduates: grads };
}
