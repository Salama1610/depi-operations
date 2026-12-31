// Who may see and do what, in one place (25 December 2026).
//
// Until now the rule for each tab was one long condition in the browser
// (app/operations.tsx), the rule for each action its own check in an API
// route, and the only link between them a comment saying "the server checks
// the same". They drifted. This file is the rule both sides read: the sidebar
// asks tabsFor(), and the routes ask the same lists and functions.
//
// Pure on purpose: no database, no React, no import from lib/server, so the
// browser, the server and the tests all load it. Record scope (which students
// a person sees) is still lib/server's scopeSql; this file is about tabs and
// role gates.
//
// tests/access.test.mjs holds the old condition as written on 25 December 2026
// and proves tabsFor() answers the same for every combination of roles.
import { can, roleNames, type Role } from "./rules.ts";
import { roundPaymentRoles } from "./round-payments.ts";
import { roundReportRoles } from "./round-report.ts";
import { teamActivityRoles } from "./team-activity.ts";

export type { Role };

/**
 * A name for each role, so new code writes ROLE.Coach and a misspelling does
 * not compile. The existing role names typed as text across the code still
 * work and are replaced only as each place is touched.
 */
export const ROLE = {
  ProjectOperations: "Project Operations",
  TeamSupervisor: "Team Supervisor",
  OperationsCoordinator: "Operations Coordinator",
  Coach: "Coach",
  CoachOperations: "Coach Operations",
  QualityMember: "Quality Member",
  QualityLead: "Quality Lead",
  HigherBoard: "Higher Board",
  Admin: "Operations Systems / Admin",
} as const satisfies Record<string, Role>;

const { ProjectOperations, TeamSupervisor, OperationsCoordinator, Coach, CoachOperations, QualityMember, QualityLead, HigherBoard, Admin } = ROLE;

/** Every role, in the order lib/domain/rules lists them. */
export const allRoles: readonly Role[] = roleNames;

/** What the rules below read of a member of staff. `roles` is the list actor() returns, or the JSON text a users row holds. */
export type AccessUser = {
  id?: unknown;
  roles?: unknown;
  team?: unknown;
  scopes?: unknown;
};

/** The roles a person holds, read from a list or from a users row's JSON text; none when it cannot be read. */
export function heldRoles(user: AccessUser): string[] {
  try {
    return (Array.isArray(user.roles) ? user.roles : JSON.parse((user.roles as string) || "[]")) as string[];
  } catch {
    return [];
  }
}

const holds = (user: AccessUser, allowed: readonly string[]) => can(heldRoles(user), allowed as string[]);

/** A demo sign-in (lib/demo.ts): made-up groups only, by the DEMO- prefix of its ID. */
export const isDemoAccount = (user: AccessUser) => String(user.id || "").startsWith("DEMO-");

/**
 * The quality team is here to review and nothing else, so someone whose every
 * role is a quality role gets the reviewing tabs only. Anyone who also holds
 * an operations role keeps the rest.
 */
export function isQualityOnly(user: AccessUser) {
  const held = heldRoles(user);
  return held.length > 0 && held.every((role) => role === QualityMember || role === QualityLead);
}

/** Someone whose only role is Coach: no task list, and services are not theirs to see. */
export function isOnlyCoach(user: AccessUser) {
  const held = heldRoles(user);
  return held.length > 0 && held.every((role) => role === Coach);
}

/**
 * Who keeps the client accounts: the Service Team's supervisor and Project
 * Operations, alongside Higher Board and administrators. They see the account
 * pool and its credit history, record each top-up and change an account's
 * status, including unblocking it. The server (lib/server re-exports this) and
 * the screen now ask this one function; before 25 December 2026 each had its
 * own copy.
 */
export function keepsAccounts(user: AccessUser) {
  return keepsAccountsBecause(user) !== null;
}

/**
 * How a person comes to keep the accounts: by role alone, or as the Service
 * Team's supervisor. One place for the rule, so the chip that says why a person
 * sees the Accounts tab (whyThisTab, 31 December 2026) cannot drift from it.
 */
function keepsAccountsBecause(user: AccessUser): "role" | "service-team" | null {
  if (holds(user, [HigherBoard, ProjectOperations, Admin])) return "role";
  if (holds(user, [TeamSupervisor]) && user.team === "Service Team") return "service-team";
  return null;
}

/**
 * Published services are reviewed by the quality team. Everyone else with a
 * stake (the coordinator of the group, their supervisor, Project Operations,
 * Coach Operations) watches the queue and the coverage without deciding on it.
 */
export function seesServiceQueue(user: AccessUser) {
  return holds(user, [CoachOperations, QualityMember, QualityLead, OperationsCoordinator, TeamSupervisor, ProjectOperations, Admin]);
}

/**
 * Who may record an order bought through a client account, by role: Project
 * Operations, administrators, coordinators, supervisors and the people who keep
 * the accounts. /api/operations (account_order) also lets the coordinators
 * written on that one account; /api/files asks this before taking an order's
 * proof (POH), so whoever may record the order may attach its screenshot.
 */
export function recordsAccountOrders(user: AccessUser) {
  return holds(user, [ProjectOperations, Admin, OperationsCoordinator, TeamSupervisor]) || keepsAccounts(user);
}

/** The Reports tab and /api/reports behind it: supervisors, the leaders and Higher Board (administrators pass every gate). */
export const reportReaders: Role[] = [TeamSupervisor, ProjectOperations, CoachOperations, Admin, HigherBoard];

/**
 * Who reads the ministry portal's whole cohort (the same people /api/portal
 * calls leaders): they open any portal proof. Everyone else opens only the
 * proofs of their own students' gigs (see /api/portal-proof).
 */
export const portalCohortReaders: Role[] = [HigherBoard, Admin, QualityMember, TeamSupervisor, ProjectOperations, CoachOperations, QualityLead];

/**
 * Who may open a proof file through /api/portal-proof: every role that has a
 * screen with a proof link on it. Those screens are the portal view, the
 * portal gigs QC and the coach's Gigs tab, which between them reach all nine
 * roles today; the list is still written out so a tenth role is not let in
 * without a decision. tests/access.test.mjs checks it against tabsFor().
 */
export const portalProofRoles: Role[] = [
  Coach,
  QualityLead,
  QualityMember,
  TeamSupervisor,
  ProjectOperations,
  CoachOperations,
  HigherBoard,
  OperationsCoordinator,
  Admin,
];

/** Every tab of the staff console, in the order app/operations.tsx lists them in `nav`. */
export const tabIds = [
  "home",
  "dashboard",
  "round-report",
  "round-payments",
  "team-activity",
  "program",
  "work",
  "weekly",
  "students",
  "progress",
  "groups",
  "sessions",
  "coaches",
  "accounts",
  "service-operations",
  "gigs",
  "opportunities",
  "portal",
  "portal-qc",
  "coach-gigs",
  "quality",
  "feedback-review",
  "attendance-check",
  "quality-reports",
  "cases",
  "reports",
  "administration",
] as const;
export type TabId = (typeof tabIds)[number];

/**
 * What a tab rule reads besides the person: the records the workspace sent
 * them. Only the fields named here matter.
 */
export type TabContext = {
  /** The client accounts this person was sent (`accounts` of the workspace load). */
  accounts?: readonly { coordinator_id?: unknown; coordinator_2_id?: unknown }[] | null;
  /** The groups this person was sent (`groups` of the workspace load). */
  groups?: readonly { coordinator?: unknown; supervisor_team?: unknown }[] | null;
};

/**
 * The conditions behind a tab, as the "why you see this" chip names them
 * (31 December 2026). A stable key each; the sentence is the screen's
 * (app/why-chip.tsx).
 */
export const tabReasons = ["service-team", "service-group", "written-on-account", "sent-account", "target-team"] as const;
export type TabReason = (typeof tabReasons)[number];

/**
 * Who works the client accounts and the orders bought through them, and why:
 * "role" for the people who see the tabs whoever they are (Higher Board,
 * Project Operations, administrators), otherwise the first condition that
 * holds, or null. seesTab asks whether it is null; whyThisTab reads the reason.
 */
function accountsAccess(user: AccessUser, context: TabContext): "role" | TabReason | null {
  const keeps = keepsAccountsBecause(user);
  if (keeps) return keeps;
  const accounts = context.accounts || [];
  const groups = context.groups || [];
  if (holds(user, [OperationsCoordinator])) {
    if (groups.some((g) => g.coordinator === user.id && g.supervisor_team === "Service Team")) return "service-group";
    if (accounts.some((a) => a.coordinator_id === user.id || a.coordinator_2_id === user.id)) return "written-on-account";
  }
  if (holds(user, [TeamSupervisor]) && accounts.length > 0) return "sent-account";
  return null;
}

/**
 * Who sees the Opportunities tab, and why: every supervisor, coach, Project
 * Operations and administrator by role; a coordinator only on the Target Team.
 */
function opportunitiesAccess(user: AccessUser): "role" | "target-team" | null {
  if (holds(user, [TeamSupervisor, Coach, ProjectOperations, Admin])) return "role";
  if (holds(user, [OperationsCoordinator]) && user.team === "Target Team") return "target-team";
  return null;
}

function seesTab(tab: TabId, user: AccessUser, context: TabContext): boolean {
  const demo = isDemoAccount(user);
  const has = (...allowed: Role[]) => holds(user, allowed);
  if (isQualityOnly(user)) {
    switch (tab) {
      case "home":
      case "quality":
      case "feedback-review":
      case "attendance-check":
        return true;
      // The problem reports and the portal sheets hold real students, so a demo sign-in does not open them.
      case "quality-reports":
      case "portal":
      case "portal-qc":
        return !demo;
      default:
        return false;
    }
  }
  const onlyCoach = isOnlyCoach(user);
  // Client accounts and the orders bought through them: the people who keep
  // the accounts (Higher Board, Project Operations and administrators among
  // them), a supervisor who was sent any account, and a coordinator who runs a
  // group under the Service Team or is written on an account. The rule is
  // accountsAccess, above, so the "why you see this" chip reads the same one.
  const worksAccounts = () => accountsAccess(user, context) !== null;
  switch (tab) {
    // Everyone on the staff has these.
    case "home":
    case "students":
    case "groups":
    case "sessions":
    case "cases":
      return true;
    // Coaches have no task list (20 October 2026).
    case "work":
      return !onlyCoach;
    // Services are not a coach-only account's to see.
    case "gigs":
      return !onlyCoach;
    // Students' session feedback, given out to the quality team to review; a
    // coach reads their own sessions' feedback there, read-only.
    case "feedback-review":
      return has(QualityLead, QualityMember, Admin, Coach);
    // The quality team reports a group's problems; Coach and Project
    // Operations read the ones sent to them.
    case "quality-reports":
      return !demo && has(QualityLead, QualityMember, CoachOperations, ProjectOperations, Admin);
    // The quality team checks each held session's register; Coach and Project
    // Operations read their checks and notes.
    case "attendance-check":
      return has(QualityLead, QualityMember, CoachOperations, ProjectOperations, Admin);
    // The coach's portal gigs our quality team approved or rejected.
    case "coach-gigs":
      return has(Coach) && !demo;
    // Our quality team's check of the portal gigs before the coach decides.
    case "portal-qc":
      return !demo && has(QualityLead, QualityMember, Admin);
    // Every coach with their free and booked hours, to find who is free when.
    case "coaches":
      return has(CoachOperations, Admin);
    // What each coach, coordinator and supervisor is owed: the administrators only (12 December 2026).
    case "round-payments":
      return holds(user, roundPaymentRoles) && !demo;
    // The post-round report, money included: the administrators only (12 December 2026).
    case "round-report":
      return holds(user, roundReportRoles) && !demo;
    // How the staff use the system, counted from the activity log: the administrators only (28 December 2026).
    case "team-activity":
      return holds(user, teamActivityRoles) && !demo;
    // Every tracker and what everyone did: the administrator's view.
    case "dashboard":
      return has(Admin) && !demo;
    case "administration":
      return has(Admin);
    // The portal sheets hold real students, so demo sign-ins do not open them.
    case "portal":
      return !demo && has(TeamSupervisor, ProjectOperations, CoachOperations, QualityLead, QualityMember, HigherBoard, Admin, OperationsCoordinator);
    // Jobs found for a track's students: the Target Team's coordinators, every
    // supervisor, the coaches and Project Operations post and read them.
    case "opportunities":
      return opportunitiesAccess(user) !== null;
    // A coach's read-only view of their own students' gigs. A coach-only
    // account has it as its Students page instead.
    case "progress":
      return has(Coach) && !onlyCoach;
    case "program":
      return has(ProjectOperations, CoachOperations, Admin);
    case "weekly":
      return has(OperationsCoordinator, TeamSupervisor, ProjectOperations, CoachOperations, Admin, HigherBoard);
    case "reports":
      return holds(user, reportReaders);
    // The service-link list: its reviewers, everyone following their own
    // students' links, and Higher Board.
    case "quality":
      return seesServiceQueue(user) || has(HigherBoard);
    // Buying the service groups' gigs through the client accounts (16 November 2026).
    case "service-operations":
      return worksAccounts();
    // Freelance client accounts only. A session's sign-in accounts stay on the session.
    case "accounts":
      return worksAccounts();
  }
}

/**
 * The tabs this person sees, in the console's order. The sidebar shows these
 * and nothing else, and a tab that is not here cannot be opened by typing its
 * address either.
 */
export function tabsFor(user: AccessUser, context: TabContext = {}): TabId[] {
  return tabIds.filter((tab) => seesTab(tab, user, context));
}

export type TabSection = { id: string; label: string; tabs: readonly TabId[] };

/**
 * The sidebar's headings. Every tab belongs to exactly one section; a section
 * with nothing in it for this person is not shown. `label` is the English key
 * of the heading (its Arabic is in lib/i18n/ar.ts).
 *
 * Six headings on 25 December 2026 (the tabs had sat in one flat list of
 * twenty-six); eight on 31 December 2026, the v2 design's menu: Quality is its
 * own section again, and Inbox, Delivery and Data are new. Only the grouping
 * moved. Who sees a tab is seesTab above and did not change; no tab was
 * renamed and no address changed.
 */
export const tabSections: readonly TabSection[] = [
  { id: "today", label: "Today", tabs: ["home", "weekly", "coach-gigs"] },
  { id: "inbox", label: "Inbox", tabs: ["work", "cases"] },
  { id: "people", label: "People", tabs: ["students", "progress", "groups", "coaches", "portal"] },
  { id: "delivery", label: "Delivery", tabs: ["sessions", "attendance-check", "feedback-review", "quality-reports"] },
  { id: "services", label: "Services", tabs: ["gigs", "service-operations", "accounts", "opportunities"] },
  { id: "quality", label: "Quality", tabs: ["quality", "portal-qc"] },
  { id: "data", label: "Data", tabs: ["reports"] },
  { id: "management", label: "Management", tabs: ["dashboard", "program", "round-report", "round-payments", "team-activity", "administration"] },
];

/** The sections that have at least one of these tabs, each with its visible tabs in the section's own order. */
export function sectionsFor(tabs: readonly TabId[]): TabSection[] {
  const shown = new Set<TabId>(tabs);
  return tabSections
    .map((section) => ({ ...section, tabs: section.tabs.filter((tab) => shown.has(tab)) }))
    .filter((section) => section.tabs.length > 0);
}

/**
 * Why this person sees a tab that not everyone with their role sees (31
 * December 2026). Nothing on screen said why the Accounts, Service operations
 * and Opportunities tabs were there for one coordinator and not for another;
 * the tab now shows a small "Shown because ..." chip, and this is its answer.
 *
 * A reason key, or null: when the person does not see the tab at all, when
 * they see it by role alone (Project Operations, Higher Board and
 * administrators for the accounts; supervisors, coaches, Project Operations
 * and administrators for Opportunities), and for every other tab. It reads
 * the same rule as seesTab (accountsAccess and opportunitiesAccess), so the
 * chip cannot say something the sidebar does not do.
 */
export function whyThisTab(tab: string, user: AccessUser, context: TabContext = {}): TabReason | null {
  if (!tabIds.includes(tab as TabId) || !seesTab(tab as TabId, user, context)) return null;
  const why = tab === "accounts" || tab === "service-operations" ? accountsAccess(user, context) : tab === "opportunities" ? opportunitiesAccess(user) : null;
  return why === "role" ? null : why;
}
