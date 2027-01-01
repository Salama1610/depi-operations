// Staff evaluation at the end of the round (31 December 2026): who rates whom,
// the questions, and how one score out of 5 is worked out. Pure on purpose, so
// the server, the screen and the tests read the same rules.
//
// The brief this follows (the Project Manager's, 31 December 2026), in short:
//  - Each person gets ONE score out of 5. Raters answer six questions for
//    everyone and four or five for their kind of work, each 1 (poor) to 5
//    (excellent), with a comment under each; a 1 or a 2 cannot be sent without a
//    comment that gives an example.
//  - Weights: system numbers 50%, the manager 25%, the people who worked with
//    them 15%, the team 10%. Quality members: system numbers 50%, the Quality
//    Lead 40%, the team 10%. A group of raters with fewer than 3 answers gives
//    its weight to the manager.
//  - Each system number becomes a score by its distance from the target in
//    points: 10 or more above = 5; at the target up to 10 above = 4; up to 10
//    below = 3; 10 to 20 below = 2; more than 20 below = 1. Ratings, days and
//    numbers where lower is better get bands the manager sets before scoring.
//  - A person with no system numbers is not scored as zero: the Quality Lead
//    decides.
//  - 4.5 to 5 Excellent; 3.5 to 4.4 Good; 2.5 to 3.4 Needs improvement; below
//    2.5 Below standard.
//
// Where the brief is silent or cannot be followed as written, the choice made
// here is named in a comment beside it and listed in the hand-over note, so the
// owner of the process can say if it is not what they meant.

import { can } from "./rules.ts";

export type EvalClass = "coach" | "coordinator" | "supervisor" | "quality" | "lead";
export type Relation = "manager" | "worked_with" | "team";
export type CoachKind = "Outcome" | "Support" | "Management & ERP";

export const relations: Relation[] = ["manager", "worked_with", "team"];
export const relationLabel: Record<Relation, string> = { manager: "Manager", worked_with: "Worked with them", team: "Team" };
export const classLabel: Record<EvalClass, string> = { coach: "Coach", coordinator: "Coordinator", supervisor: "Supervisor", quality: "Quality member", lead: "Lead" };

/** The Quality Lead runs the process (the brief); administrators can do all that the Quality Lead can. */
export const evaluationManagers = ["Quality Lead", "Operations Systems / Admin"];
/** The roles whose holders are evaluated as leads. */
export const leadRoles = ["Project Operations", "Coach Operations", "Quality Lead", "Operations Systems / Admin"];

// --------------------------------------------------------------------------
// Questions
// --------------------------------------------------------------------------

export type Question = { key: string; group: "everyone" | EvalClass; text: string; /** Shown only to the supervisor of a service group. */ serviceOnly?: boolean };

export const questions: Question[] = [
  { key: "everyone.reliable", group: "everyone", text: "Reliable: delivers what was agreed, on time." },
  { key: "everyone.communicates", group: "everyone", text: "Communicates clearly and answers quickly." },
  { key: "everyone.owns", group: "everyone", text: "Owns problems and follows them through." },
  { key: "everyone.team", group: "everyone", text: "Works well with the team." },
  { key: "everyone.quality", group: "everyone", text: "Quality of their work." },
  { key: "everyone.pressure", group: "everyone", text: "Handles pressure and change during the round." },
  { key: "coach.sessions", group: "coach", text: "Prepares and delivers sessions well." },
  { key: "coach.gigs", group: "coach", text: "Helps students reach real gigs and the portal's rules." },
  { key: "coach.risk", group: "coach", text: "Works with the coordinator on students at risk." },
  { key: "coach.rules", group: "coach", text: "Follows the round's rules (portal, Quality, schedule)." },
  { key: "coach.cover", group: "coach", text: "Available to cover when asked." },
  { key: "coordinator.followup", group: "coordinator", text: "Follows up every student on time." },
  { key: "coordinator.data", group: "coordinator", text: "Keeps the system's data accurate and current." },
  { key: "coordinator.supports", group: "coordinator", text: "Supports the coach before and during sessions." },
  { key: "coordinator.raises", group: "coordinator", text: "Raises problems early." },
  { key: "coordinator.services", group: "coordinator", text: "Handles client accounts and services correctly.", serviceOnly: true },
  { key: "supervisor.guides", group: "supervisor", text: "Guides and develops their coordinators." },
  { key: "supervisor.blockers", group: "supervisor", text: "Removes blockers quickly." },
  { key: "supervisor.reports", group: "supervisor", text: "Reports accurately and on time." },
  { key: "supervisor.fair", group: "supervisor", text: "Treats the team fairly." },
  { key: "quality.fast", group: "quality", text: "Reviews quickly." },
  { key: "quality.reasons", group: "quality", text: "Gives clear reasons for rejections." },
  { key: "quality.consistent", group: "quality", text: "Decides consistently." },
  { key: "quality.answers", group: "quality", text: "Answers questions from coaches and coordinators." },
  { key: "lead.plans", group: "lead", text: "Plans and organises their area." },
  { key: "lead.decisions", group: "lead", text: "Makes decisions on time." },
  { key: "lead.supports", group: "lead", text: "Supports their team." },
  { key: "lead.across", group: "lead", text: "Works across teams." },
];

export const ratingWords: Record<number, string> = { 1: "Poor", 2: "Below expectations", 3: "Acceptable", 4: "Good", 5: "Excellent" };
/** A rating of 1 or 2 needs a comment with an example; this is the shortest comment accepted as one. */
export const minExampleLength = 10;
export const maxCommentLength = 1000;
export const maxOverallLength = 2000;

/**
 * The questions one rater answers about one person: the six for everyone, then
 * those of the person's kind of work. The coordinators' fifth question, on
 * client accounts and services, goes only to the supervisor of a service group
 * (the brief: it must never appear to coaches), so a rater who is not one never
 * receives it, whatever else they are.
 */
export function questionsFor(cls: EvalClass, opts: { serviceSupervisor?: boolean } = {}): Question[] {
  return questions.filter((q) => (q.group === "everyone" || q.group === cls) && (!q.serviceOnly || opts.serviceSupervisor === true));
}

export type Answer = { rating: number | null; comment: string };

/**
 * What is wrong with a set of answers, or null. A draft may be half done; a
 * send needs every question answered and a comment with an example under any
 * 1 or 2. Answers to a question the rater was not shown are always refused.
 */
export function checkAnswers(shown: Question[], answers: Record<string, Answer>, send: boolean): string | null {
  const allowed = new Set(shown.map((q) => q.key));
  for (const [key, a] of Object.entries(answers)) {
    if (!allowed.has(key)) return "That question is not part of this evaluation.";
    if (a.rating !== null && !(Number.isInteger(a.rating) && a.rating >= 1 && a.rating <= 5)) return "Rate each question from 1 to 5.";
    if (String(a.comment ?? "").length > maxCommentLength) return "Keep each comment under 1,000 characters.";
  }
  if (!send) return null;
  for (const q of shown) {
    const a = answers[q.key];
    if (!a || a.rating === null) return "Answer every question before sending.";
    if (a.rating <= 2 && String(a.comment ?? "").trim().length < minExampleLength) return "A rating of 1 or 2 needs a comment that gives an example.";
  }
  return null;
}

/** One rater's score for one person: the mean of their ratings. */
export const raterMean = (ratings: number[]) => (ratings.length ? ratings.reduce((a, b) => a + b, 0) / ratings.length : null);

// --------------------------------------------------------------------------
// Who rates whom
// --------------------------------------------------------------------------

export type PlanUser = { id: string; name?: string | null; roles: string[]; team?: string | null; active?: number | boolean | null };
export type PlanGroup = { id: string; track?: string | null; coach?: string | null; coordinator?: string | null; supervisor?: string | null; delivery_model?: string | null };
export type PlanAssignment = { group_id: string; user_id: string; coach_type: string; status?: string | null };
export type PlanOptions = {
  /** The Project Manager(s), who rate the leads. Not a role in the system, so the process owner names them. */
  projectManagers?: string[];
  /** What "coaches in the same track" means: the groups' programme track (default) or the coach's kind (Outcome, Support, Management & ERP). */
  coachTeam?: "track" | "kind";
  /**
   * Who manages the supervisors, named by the process owner (1 January 2027: "supervisors are only for Project Operations,
   * Taha"). Named, they are the supervisors' manager and the supervisors rate them; nobody else counts, whatever role they
   * hold. Left empty, it is the Project Operations accounts that are not administrators.
   */
  supervisorManagers?: string[];
};
export type Ratee = { id: string; class: EvalClass; kind: CoachKind | null; groups: string[]; team: string | null };
export type Pairing = { ratee_id: string; rater_id: string; relation: Relation };
export type Plan = { ratees: Ratee[]; pairs: Pairing[]; skipped: { id: string; why: string }[]; notes: string[] };

/** Backup coaches are not part of the evaluation (the brief), so only these assignment types count. */
const coachKinds: Record<string, CoachKind> = { "Outcome Coach": "Outcome", "Support Coach": "Support", "Provider Coach": "Management & ERP" };
const priority: Record<Relation, number> = { manager: 3, worked_with: 2, team: 1 };

const real = (id: unknown) => {
  const s = String(id ?? "");
  return s !== "" && !s.startsWith("DEMO-") && !s.startsWith("system-");
};
const isActive = (u: PlanUser) => u.active === undefined || u.active === null || u.active === true || Number(u.active) === 1;

/**
 * The lists, from the group assignments: who is evaluated and who rates them.
 *
 *  - Coaches: Coach Operations (manager); the coordinators of their groups
 *    (worked with them); the other coaches of the same track (team). Backup
 *    coaches are left out; coaches replaced during the round stay in, because
 *    the lists read every assignment, whatever its status.
 *  - Coordinators: their supervisor; the coaches of their groups; the
 *    coordinators of the same team (the Team field; those who share a supervisor
 *    where none is set).
 *  - Supervisors: Project Operations (an account that is an administrator does
 *    not count as Project Operations here, even if it also holds that role: the
 *    supervisors are under Project Operations, not under the administrator); the
 *    coaches of their groups (worked with them); their coordinators (team).
 *  - Quality members: the Quality Lead (manager) and the other Quality members
 *    (team), only the Quality team.
 *  - Leads: the Project Manager (manager); the other leads (worked with them);
 *    their own team (Coach Operations: the coaches; Project Operations: the
 *    supervisors; the Quality Lead: the Quality members).
 * Nobody rates themselves, and a person who qualifies twice is kept once, at the
 * relation that weighs most.
 */
export function planEvaluation(users: PlanUser[], groups: PlanGroup[], assignments: PlanAssignment[], options: PlanOptions = {}): Plan {
  const byId = new Map(users.filter((u) => real(u.id)).map((u) => [String(u.id), u]));
  const live = (id: unknown) => {
    const u = byId.get(String(id ?? ""));
    return u && isActive(u) ? u : null;
  };
  const regular = groups.filter((g) => real(g.id) && g.delivery_model !== "Industry");
  const group = new Map(regular.map((g) => [String(g.id), g]));
  const notes: string[] = [];

  // Every coach of every group, with the kind of coaching they gave there.
  const coachGroups = new Map<string, Map<string, CoachKind>>();
  const groupCoaches = new Map<string, Set<string>>();
  const addCoach = (coach: string, groupId: string, kind: CoachKind) => {
    if (!coachGroups.has(coach)) coachGroups.set(coach, new Map());
    coachGroups.get(coach)!.set(groupId, kind);
    if (!groupCoaches.has(groupId)) groupCoaches.set(groupId, new Set());
    groupCoaches.get(groupId)!.add(coach);
  };
  for (const a of assignments) {
    const kind = coachKinds[String(a.coach_type)];
    if (kind && group.has(String(a.group_id)) && real(a.user_id)) addCoach(String(a.user_id), String(a.group_id), kind);
  }
  // A group's own coach counts even when no assignment names them.
  for (const g of regular) {
    const coach = String(g.coach ?? "");
    if (!real(coach) || coachGroups.get(coach)?.has(String(g.id))) continue;
    const support = assignments.some((a) => a.group_id === g.id && a.coach_type === "Support Coach" && a.status === "Active");
    addCoach(coach, String(g.id), g.track === "Management & ERP" ? "Management & ERP" : support ? "Support" : "Outcome");
  }

  const coordinated = new Map<string, string[]>();
  const supervised = new Map<string, string[]>();
  for (const g of regular) {
    if (real(g.coordinator)) coordinated.set(String(g.coordinator), [...(coordinated.get(String(g.coordinator)) ?? []), String(g.id)]);
    if (real(g.supervisor)) supervised.set(String(g.supervisor), [...(supervised.get(String(g.supervisor)) ?? []), String(g.id)]);
  }

  const mostCommon = <T extends string>(items: T[], order: T[]): T => {
    const n = new Map<T, number>();
    for (const i of items) n.set(i, (n.get(i) ?? 0) + 1);
    return [...n.entries()].sort((a, b) => b[1] - a[1] || order.indexOf(a[0]) - order.indexOf(b[0]) || String(a[0]).localeCompare(String(b[0])))[0]?.[0] as T;
  };

  const ratees: Ratee[] = [];
  const skipped: { id: string; why: string }[] = [];
  const coachRatee = (u: PlanUser, own: string[]): Ratee => {
    const kind = mostCommon([...coachGroups.get(u.id)!.values()], ["Outcome", "Support", "Management & ERP"]);
    const track = options.coachTeam === "kind" ? kind : mostCommon(own.map((g) => String(group.get(g)?.track ?? "")), []);
    return { id: u.id, class: "coach", kind, groups: own, team: track };
  };
  for (const u of [...byId.values()].sort((a, b) => String(a.id).localeCompare(String(b.id)))) {
    const held = u.roles ?? [];
    const own = [...(coachGroups.get(u.id)?.keys() ?? [])].sort();
    // A coach who was replaced during the round and whose account has since been closed is still evaluated (the
    // brief: include coaches who were replaced); they cannot rate anyone, and nobody else with a closed account is in the lists.
    if (!isActive(u)) {
      if (own.length) ratees.push(coachRatee(u, own));
      continue;
    }
    if (leadRoles.some((r) => held.includes(r))) ratees.push({ id: u.id, class: "lead", kind: null, groups: [], team: null });
    else if (held.includes("Team Supervisor")) {
      if (supervised.has(u.id)) ratees.push({ id: u.id, class: "supervisor", kind: null, groups: supervised.get(u.id)!.slice().sort(), team: null });
      else skipped.push({ id: u.id, why: "A supervisor with no group." });
    } else if (held.includes("Quality Member")) ratees.push({ id: u.id, class: "quality", kind: null, groups: [], team: null });
    else if (coordinated.has(u.id)) ratees.push({ id: u.id, class: "coordinator", kind: null, groups: coordinated.get(u.id)!.slice().sort(), team: null });
    else if (own.length) ratees.push(coachRatee(u, own));
    else if (held.includes("Coach")) skipped.push({ id: u.id, why: "A coach with no group of their own (a backup only, or none)." });
    else if (held.includes("Operations Coordinator")) skipped.push({ id: u.id, why: "A coordinator with no group." });
  }

  const holders = (role: string) => [...byId.values()].filter((u) => isActive(u) && (u.roles ?? []).includes(role)).map((u) => u.id);
  // The supervisors are under Project Operations, not under the administrator (the owner, 1 January 2027: "supervisors are only
  // for Project Operations, Taha, they are under him not under me"): an administrator's account is not Project Operations here,
  // even when it also holds that role.
  const isAdminAccount = (u?: PlanUser) => (u?.roles ?? []).some((role) => evaluationAdminRoles.includes(role));
  const projectOperations = () => [...byId.values()].filter((u) => isActive(u) && (u.roles ?? []).includes("Project Operations") && !isAdminAccount(u)).map((u) => u.id);
  // Named, the supervisors' managers are exactly the people named; otherwise the Project Operations accounts above.
  const named = (options.supervisorManagers ?? []).map(String).filter((id) => live(id));
  const supervisorManagers = () => (named.length ? named : projectOperations());
  const managesSupervisors = (id: string) => (named.length ? named.includes(id) : projectOperations().includes(id));
  const classOf = (c: EvalClass) => ratees.filter((r) => r.class === c);
  const pairs = new Map<string, Pairing>();
  const pair = (ratee: Ratee, rater: unknown, relation: Relation) => {
    const id = String(rater ?? "");
    if (!id || id === ratee.id || !live(id)) return;
    const key = ratee.id + "\u0000" + id;
    const seen = pairs.get(key);
    if (!seen || priority[relation] > priority[seen.relation]) pairs.set(key, { ratee_id: ratee.id, rater_id: id, relation });
  };
  const coachesOf = (groupIds: string[]) => groupIds.flatMap((g) => [...(groupCoaches.get(g) ?? [])]);

  const teamOf = (id: string) => String(byId.get(id)?.team ?? "").trim();
  const supervisorsOf = (r: Ratee) => new Set(r.groups.map((g) => String(group.get(g)?.supervisor ?? "")).filter(Boolean));
  for (const r of ratees) {
    if (r.class === "coach") {
      holders("Coach Operations").forEach((id) => pair(r, id, "manager"));
      r.groups.forEach((g) => pair(r, group.get(g)?.coordinator, "worked_with"));
      classOf("coach").filter((c) => c.team === r.team).forEach((c) => pair(r, c.id, "team"));
    } else if (r.class === "coordinator") {
      supervisorsOf(r).forEach((id) => pair(r, id, "manager"));
      coachesOf(r.groups).forEach((id) => pair(r, id, "worked_with"));
      const mine = supervisorsOf(r);
      const team = teamOf(r.id);
      // "Coordinators in the same team": those with the same Team field (Service Team, Target Team). A coordinator with
      // no team set is placed with the coordinators who share a supervisor with them.
      classOf("coordinator")
        .filter((c) => (team ? teamOf(c.id) === team : [...supervisorsOf(c)].some((s) => mine.has(s))))
        .forEach((c) => pair(r, c.id, "team"));
    } else if (r.class === "supervisor") {
      supervisorManagers().forEach((id) => pair(r, id, "manager"));
      coachesOf(r.groups).forEach((id) => pair(r, id, "worked_with"));
      r.groups.forEach((g) => pair(r, group.get(g)?.coordinator, "team"));
    } else if (r.class === "quality") {
      holders("Quality Lead").forEach((id) => pair(r, id, "manager"));
      holders("Quality Member").forEach((id) => pair(r, id, "team"));
    } else {
      (options.projectManagers ?? []).forEach((id) => pair(r, id, "manager"));
      classOf("lead").forEach((l) => pair(r, l.id, "worked_with"));
      const held = byId.get(r.id)?.roles ?? [];
      if (held.includes("Coach Operations")) classOf("coach").forEach((c) => pair(r, c.id, "team"));
      if (managesSupervisors(r.id)) classOf("supervisor").forEach((c) => pair(r, c.id, "team"));
      if (held.includes("Quality Lead")) holders("Quality Member").forEach((id) => pair(r, id, "team"));
    }
  }
  if (classOf("lead").length && !(options.projectManagers ?? []).some((id) => live(id))) notes.push("No Project Manager is named, so the leads have no manager to rate them.");
  if (!holders("Coach Operations").length) notes.push("Nobody holds Coach Operations, so the coaches have no manager to rate them.");
  return { ratees, pairs: [...pairs.values()], skipped, notes };
}

// --------------------------------------------------------------------------
// Weights
// --------------------------------------------------------------------------

export type Weights = { system: number; manager: number; worked_with: number; team: number };
export const standardWeights: Weights = { system: 50, manager: 25, worked_with: 15, team: 10 };
export const qualityWeights: Weights = { system: 50, manager: 40, worked_with: 0, team: 10 };
/** A group of raters with fewer answers than this gives its weight to the manager. */
export const minAnswers = 3;

export const weightsFor = (cls: EvalClass): Weights => (cls === "quality" ? qualityWeights : standardWeights);

/** The weights after a thin group's share has moved to the manager. */
export function effectiveWeights(cls: EvalClass, counts: Record<Relation, number>): Weights {
  const w = { ...weightsFor(cls) };
  for (const g of ["worked_with", "team"] as const) {
    if (w[g] > 0 && counts[g] < minAnswers) {
      w.manager += w[g];
      w[g] = 0;
    }
  }
  return w;
}

// --------------------------------------------------------------------------
// System numbers and their scores
// --------------------------------------------------------------------------

export type MetricUnit = "percent" | "rating" | "days" | "count";
export type Metric = {
  key: string;
  label: string;
  class: EvalClass;
  /** Only coaches of these kinds have it. */
  kinds?: CoachKind[];
  unit: MetricUnit;
  direction: "higher" | "lower";
  target: number;
  /** A target of 100% can never be beaten by 10 points; see bandsFromTarget. */
  ceiling?: boolean;
  /** Ratings, days and numbers where lower is better: the manager sets the bands before it is scored (the brief). */
  needsBands?: boolean;
  /** The system cannot work it out (no definition, or no record of it): it is entered by hand. */
  manual?: boolean;
  /** Who sets its bands: its manager. */
  setBy: string;
  /** Bands to start from when the manager sets them; they are never used until saved. */
  suggested?: [number, number, number, number];
};

export const metrics: Metric[] = [
  { key: "graduation_outcome", label: "Graduation rate of their groups", class: "coach", kinds: ["Outcome"], unit: "percent", direction: "higher", target: 70, setBy: "Coach Operations" },
  { key: "graduation_support", label: "Graduation rate of their groups", class: "coach", kinds: ["Support"], unit: "percent", direction: "higher", target: 70, setBy: "Coach Operations" },
  { key: "sessions_held", label: "Sessions held against scheduled", class: "coach", kinds: ["Outcome", "Management & ERP"], unit: "percent", direction: "higher", target: 100, ceiling: true, setBy: "Coach Operations" },
  { key: "gigs_rejected", label: "Gigs they approved that Quality rejected", class: "coach", kinds: ["Outcome"], unit: "percent", direction: "lower", target: 0, needsBands: true, setBy: "Coach Operations", suggested: [5, 10, 20, 30] },
  { key: "attendance", label: "Attendance in their sessions", class: "coach", unit: "percent", direction: "higher", target: 70, setBy: "Coach Operations" },
  { key: "session_rating", label: "Average session rating from students", class: "coach", unit: "rating", direction: "higher", target: 4.5, needsBands: true, setBy: "Coach Operations", suggested: [4.5, 4, 3.5, 3] },
  { key: "graduation_coordinator", label: "Graduation across the whole caseload", class: "coordinator", unit: "percent", direction: "higher", target: 75, setBy: "Project Operations" },
  { key: "data_accuracy", label: "Weekly data accuracy", class: "coordinator", unit: "percent", direction: "higher", target: 95, manual: true, setBy: "Project Operations" },
  { key: "attendance_same_day", label: "Attendance logged the same day", class: "coordinator", unit: "percent", direction: "higher", target: 100, ceiling: true, setBy: "Project Operations" },
  { key: "overdue_tasks", label: "Overdue tasks", class: "coordinator", unit: "count", direction: "lower", target: 0, needsBands: true, setBy: "Project Operations", suggested: [0, 5, 10, 20] },
  { key: "graduation_team", label: "Team graduation", class: "supervisor", unit: "percent", direction: "higher", target: 85, setBy: "Project Operations" },
  { key: "coordinators_on_target", label: "Coordinators at 75% or more", class: "supervisor", unit: "percent", direction: "higher", target: 100, ceiling: true, setBy: "Project Operations" },
  { key: "review_days", label: "Review time", class: "quality", unit: "days", direction: "lower", target: 3, needsBands: true, setBy: "Quality Lead", suggested: [2, 3, 5, 7] },
  { key: "overturned", label: "Verdicts overturned later", class: "quality", unit: "percent", direction: "lower", target: 0, needsBands: true, manual: true, setBy: "Quality Lead", suggested: [0, 2, 5, 10] },
];

export const metricByKey = new Map(metrics.map((m) => [m.key, m]));
/** The system numbers a person is scored on: those of their kind of work (and, for a coach, their kind of coaching). */
export function metricsFor(cls: EvalClass, kind: CoachKind | null = null): Metric[] {
  return metrics.filter((m) => m.class === cls && (!m.kinds || (kind !== null && m.kinds.includes(kind))));
}

/** Where each of the five scores begins: the value needed for 5, 4, 3 and 2; anything worse is a 1. */
export type Bands = { direction: "higher" | "lower"; cutoffs: [number, number, number, number] };

export type EvaluationConfig = {
  /** A cycle's own targets, where they differ from the brief's. */
  targets?: Record<string, number>;
  /** Bands a manager has set, by number. */
  bands?: Record<string, Bands & { set_by?: string; set_at?: string }>;
  /** Whether reaching a 100% target scores 5 (see bandsFromTarget). Off follows the brief to the letter. */
  ceilingTop?: boolean;
  projectManagers?: string[];
  supervisorManagers?: string[];
  coachTeam?: "track" | "kind";
  /** "admins": a trial before the real start, open to the administrators only. Anything else (or nothing) is everyone. */
  audience?: "admins";
};

export const targetOf = (m: Metric, config: EvaluationConfig) => {
  const t = config.targets?.[m.key];
  return typeof t === "number" && Number.isFinite(t) ? t : m.target;
};

/**
 * The bands the brief gives a percentage number: 10 points or more above the
 * target is a 5, at the target a 4, up to 10 below a 3, 10 to 20 below a 2,
 * more than 20 below a 1. A number whose target is 100% (sessions held,
 * attendance logged the same day, coordinators at 75%) can never be 10 points
 * above it, so as written its best score is a 4. With `ceilingTop` on, the
 * whole scale moves up one step for those numbers: the target itself is a 5, up
 * to 10 below a 4, and so on. Numbers that need bands set by hand have none
 * until a manager sets them.
 */
export function bandsFromTarget(m: Metric, config: EvaluationConfig = {}): Bands | null {
  if (m.needsBands || m.direction === "lower") return null;
  const t = targetOf(m, config);
  const cutoffs: [number, number, number, number] = m.ceiling && config.ceilingTop ? [t, t - 10, t - 20, t - 30] : [t + 10, t, t - 10, t - 20];
  return { direction: "higher", cutoffs };
}

/** A manager's bands are valid when each step is strictly worse than the one before it. */
export function validBands(b: unknown): b is Bands {
  const x: any = b;
  if (!x || (x.direction !== "higher" && x.direction !== "lower") || !Array.isArray(x.cutoffs) || x.cutoffs.length !== 4) return false;
  const c = x.cutoffs as unknown[];
  if (!c.every((n) => typeof n === "number" && Number.isFinite(n))) return false;
  const n = c as number[];
  return x.direction === "higher" ? n[0] > n[1] && n[1] > n[2] && n[2] > n[3] : n[0] < n[1] && n[1] < n[2] && n[2] < n[3];
}

/** The bands in force for a number: the ones a manager saved, else those the brief gives, else none (not scored yet). */
export function bandsOf(m: Metric, config: EvaluationConfig = {}): Bands | null {
  const saved = config.bands?.[m.key];
  if (saved && validBands(saved)) return { direction: saved.direction, cutoffs: saved.cutoffs };
  return bandsFromTarget(m, config);
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** A number's score from 1 to 5. The value is read to one decimal, as it is shown. */
export function scoreValue(value: number, bands: Bands): 1 | 2 | 3 | 4 | 5 {
  const v = round1(value);
  const [c5, c4, c3, c2] = bands.cutoffs;
  if (bands.direction === "higher") return v >= c5 ? 5 : v >= c4 ? 4 : v >= c3 ? 3 : v >= c2 ? 2 : 1;
  return v <= c5 ? 5 : v <= c4 ? 4 : v <= c3 ? 3 : v <= c2 ? 2 : 1;
}

// --------------------------------------------------------------------------
// One person's score
// --------------------------------------------------------------------------

export type ResultLabel = "Excellent" | "Good" | "Needs improvement" | "Below standard";
/** The score is read to one decimal first, so the word always agrees with the number beside it. */
export function resultLabel(score: number): ResultLabel {
  const s = round1(score);
  return s >= 4.5 ? "Excellent" : s >= 3.5 ? "Good" : s >= 2.5 ? "Needs improvement" : "Below standard";
}

export type NumberValue = { key: string; value: number; source: "system" | "manual"; detail?: string };
export type Decision = "ratings_only" | "exclude";
export type ScoreItem = { key: string; label: string; unit: MetricUnit; target: number; value: number | null; score: number | null; source: "system" | "manual" | null; detail?: string; missing: "value" | "bands" | null };
export type PersonScore = {
  /**
   * complete: every number and every rating group needed is there.
   * partial: scored, but a system number is missing (no value, or no bands yet).
   * waiting: the manager has not rated, so the score is only a first reading.
   * needs_decision: no system number at all; the Quality Lead decides, and no score is given.
   * excluded: the Quality Lead left them out of this round.
   */
  status: "complete" | "partial" | "waiting" | "needs_decision" | "excluded";
  score: number | null;
  label: ResultLabel | null;
  system: { score: number | null; weight: number; items: ScoreItem[] };
  ratings: Record<Relation, { count: number; mean: number | null; weight: number }>;
  notes: string[];
};

export type ScoreInput = {
  cls: EvalClass;
  kind: CoachKind | null;
  /** Each submitted rater's own mean, by the group they rate in. */
  ratings: Record<Relation, number[]>;
  numbers: NumberValue[];
  config?: EvaluationConfig;
  decision?: Decision | null;
};

export function scorePerson(input: ScoreInput): PersonScore {
  const config = input.config ?? {};
  const counts = { manager: input.ratings.manager.length, worked_with: input.ratings.worked_with.length, team: input.ratings.team.length };
  const w = effectiveWeights(input.cls, counts);
  const means = { manager: raterMean(input.ratings.manager), worked_with: raterMean(input.ratings.worked_with), team: raterMean(input.ratings.team) };
  const ratings = Object.fromEntries(relations.map((r) => [r, { count: counts[r], mean: means[r] === null ? null : round1(means[r]!), weight: w[r] }])) as PersonScore["ratings"];

  const items: ScoreItem[] = metricsFor(input.cls, input.kind).map((m) => {
    const n = input.numbers.find((x) => x.key === m.key);
    const bands = bandsOf(m, config);
    const base = { key: m.key, label: m.label, unit: m.unit, target: targetOf(m, config) };
    if (!n) return { ...base, value: null, score: null, source: null, missing: "value" as const };
    if (!bands) return { ...base, value: n.value, score: null, source: n.source, detail: n.detail, missing: "bands" as const };
    return { ...base, value: n.value, score: scoreValue(n.value, bands), source: n.source, detail: n.detail, missing: null };
  });
  const scored = items.filter((i) => i.score !== null) as (ScoreItem & { score: number })[];
  const systemScore = scored.length ? scored.reduce((a, i) => a + i.score, 0) / scored.length : null;
  const notes: string[] = [];
  let systemWeight = w.system;

  if (systemScore === null) {
    // No system number at all is not a zero: the Quality Lead decides what to do with this person.
    if (input.decision === "exclude") return { status: "excluded", score: null, label: null, system: { score: null, weight: 0, items }, ratings, notes: ["Left out of this round by the Quality Lead."] };
    if (input.decision === "ratings_only") {
      systemWeight = 0;
      notes.push("Scored from the ratings alone, as the Quality Lead decided.");
    } else return { status: "needs_decision", score: null, label: null, system: { score: null, weight: w.system, items }, ratings, notes: ["No system number yet: the Quality Lead decides."] };
  }

  const parts: { w: number; mean: number }[] = [];
  if (systemWeight > 0 && systemScore !== null) parts.push({ w: systemWeight, mean: systemScore });
  for (const r of relations) if (w[r] > 0 && means[r] !== null) parts.push({ w: w[r], mean: means[r]! });
  const total = parts.reduce((a, p) => a + p.w, 0);
  const score = total > 0 ? round1(parts.reduce((a, p) => a + p.w * p.mean, 0) / total) : null;
  const waiting = w.manager > 0 && means.manager === null;
  const partial = items.some((i) => i.missing !== null) && systemScore !== null;
  if (waiting) notes.push("The manager has not rated yet.");
  if (partial) notes.push("Scored on the numbers it has; some are missing.");
  return {
    status: waiting ? "waiting" : partial ? "partial" : "complete",
    score,
    label: score === null ? null : resultLabel(score),
    system: { score: systemScore === null ? null : round1(systemScore), weight: systemWeight, items },
    ratings,
    notes,
  };
}

/** Whether this person may run the evaluation (build the lists, open and close it, set bands, decide). */
export const managesEvaluation = (roles: string[]) => can(roles, evaluationManagers);

/**
 * A person as someone who may not read the ratings sees them: the score, the result and the three averages are taken out.
 * What stays is how far the evaluation has got (who has sent, the status, the weights) and the system numbers, which are
 * not ratings, so the Quality Lead can still run it and decide for people with no system number.
 */
export function withoutRatings<T extends { score: PersonScore }>(p: T): T {
  const ratings = Object.fromEntries(relations.map((r) => [r, { ...p.score.ratings[r], mean: null }])) as PersonScore["ratings"];
  return { ...p, score: { ...p.score, score: null, label: null, ratings } };
}

/** The people who take part in an evaluation that is open to the administrators only. */
export const evaluationAdminRoles = ["Operations Systems / Admin"];
/** Whether an evaluation is a trial, open to the administrators only, before it opens to everyone (31 December 2026). */
export const adminsOnly = (config: EvaluationConfig | null | undefined) => config?.audience === "admins";
/** Whether this person may see and answer the forms of a cycle: everyone, except in the trial, where only the administrators may. */
export const takesPart = (config: EvaluationConfig | null | undefined, roles: string[]) => !adminsOnly(config) || can(roles, evaluationAdminRoles);

/**
 * Whether this rater sees the coordinators' services question about this
 * coordinator: only the supervisor of a service group that the coordinator runs
 * (the brief: it must never appear to coaches). `isServiceGroup` is the
 * services list's own test (buysServices), passed in so this file stays free of
 * it, and the rater must hold the supervisor role.
 */
export function serviceSupervisorOf(
  groups: PlanGroup[],
  rateeId: string,
  rater: { id: string; roles: string[] },
  isServiceGroup: (groupId: string) => boolean,
): boolean {
  if (!(rater.roles ?? []).includes("Team Supervisor")) return false;
  return groups.some((g) => String(g.coordinator ?? "") === rateeId && String(g.supervisor ?? "") === rater.id && isServiceGroup(String(g.id)));
}
