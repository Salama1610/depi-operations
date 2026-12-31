// "Who sees what" for the administrators (31 December 2026): the nine roles
// against the 27 tabs, grouped under the eight sidebar sections.
//
// The table is built by asking the real rule, tabsFor() in lib/domain/access,
// about a person who holds one role. Nothing here knows why a role does or does
// not see a tab: that is the one thing this file must never decide for itself,
// or the table would be a second copy of the rules that could drift from the
// sidebar and the server. A role alone, with no team and no records, is the
// plain answer ("yes" or "no"). A tab that is not in that answer but does
// appear for the same role in some situation (on the Service Team, on the
// Target Team, written on an account, coordinating a Service Team group, sent
// an account) is "conditional", and whyThisTab() says which situation.
//
// Pure: no database, no React. tests/access-view.test.mjs checks it against
// tabsFor for every role.
import {
  allRoles,
  tabReasons,
  tabSections,
  tabsFor,
  whyThisTab,
  type Role,
  type TabContext,
  type TabId,
  type TabReason,
} from "./access.ts";

export type MatrixAccess = "yes" | "no" | "conditional";

export type MatrixCell = {
  access: MatrixAccess;
  /** For a conditional cell: the situations that make the tab appear, as whyThisTab names them. */
  because: TabReason[];
};

export type MatrixRow = {
  tab: TabId;
  /** One cell per role, keyed by the role's name. */
  cells: Record<string, MatrixCell>;
};

export type MatrixSection = { id: string; label: string; rows: MatrixRow[] };

export type AccessMatrix = {
  /** The nine roles, the columns, in the order lib/domain/rules lists them. */
  roles: readonly Role[];
  sections: MatrixSection[];
};

/** The person every probe asks about: made up, and not a demo sign-in. */
const probeId = "probe-person";

/**
 * A situation a person with one role can be in besides the role: the team they
 * are on and the records the workspace sent them. Together they cover every
 * condition in tabsFor today; tests/access-view.test.mjs searches the whole
 * space of situations and fails if a tab shows up in one the probes do not
 * cover, so a new condition cannot be left out of the table unnoticed.
 */
export type Probe = { name: string; team: string | null; context: TabContext };

export const probes: readonly Probe[] = [
  { name: "on the Service Team", team: "Service Team", context: {} },
  { name: "on the Target Team", team: "Target Team", context: {} },
  { name: "written on a client account", team: null, context: { accounts: [{ coordinator_id: probeId, coordinator_2_id: null }] } },
  { name: "sent a client account", team: null, context: { accounts: [{ coordinator_id: "someone-else", coordinator_2_id: null }] } },
  { name: "coordinates a Service Team group", team: null, context: { groups: [{ coordinator: probeId, supervisor_team: "Service Team" }] } },
  // Every record at once, on each of the two teams: a condition that needs two things together would show here.
  {
    name: "everything at once, Service Team",
    team: "Service Team",
    context: {
      accounts: [{ coordinator_id: probeId, coordinator_2_id: null }],
      groups: [{ coordinator: probeId, supervisor_team: "Service Team" }],
    },
  },
  {
    name: "everything at once, Target Team",
    team: "Target Team",
    context: {
      accounts: [{ coordinator_id: probeId, coordinator_2_id: null }],
      groups: [{ coordinator: probeId, supervisor_team: "Service Team" }],
    },
  },
];

const person = (role: Role, team: string | null) => ({ id: probeId, roles: [role], team, scopes: [] as string[] });

/** The tabs a person with only this role sees, with no team and no records. */
export function tabsForRoleAlone(role: Role): TabId[] {
  return tabsFor(person(role, null), {});
}

/** Builds the whole table. Calls tabsFor and whyThisTab; decides nothing itself. */
export function buildAccessMatrix(): AccessMatrix {
  const base = new Map<Role, Set<TabId>>();
  const extra = new Map<Role, Set<TabId>>();
  const reasons = new Map<string, Set<TabReason>>();
  for (const role of allRoles) {
    base.set(role, new Set(tabsForRoleAlone(role)));
    const more = new Set<TabId>();
    for (const probe of probes) {
      const user = person(role, probe.team);
      for (const tab of tabsFor(user, probe.context)) {
        more.add(tab);
        const why = whyThisTab(tab, user, probe.context);
        if (why) {
          const key = role + "|" + tab;
          reasons.set(key, (reasons.get(key) || new Set()).add(why));
        }
      }
    }
    extra.set(role, more);
  }
  const sections = tabSections.map((section) => ({
    id: section.id,
    label: section.label,
    rows: section.tabs.map((tab): MatrixRow => {
      const cells: Record<string, MatrixCell> = {};
      for (const role of allRoles) {
        if (base.get(role)!.has(tab)) cells[role] = { access: "yes", because: [] };
        else if (extra.get(role)!.has(tab)) cells[role] = { access: "conditional", because: tabReasons.filter((r) => reasons.get(role + "|" + tab)?.has(r)) };
        else cells[role] = { access: "no", because: [] };
      }
      return { tab, cells };
    }),
  }));
  return { roles: allRoles, sections };
}
