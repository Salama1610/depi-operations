/**
 * The staff console's frame: which tabs carry the page toolbar, where its
 * Export sends each tab, and where the toasts sit (25 December 2026).
 *
 * Kept apart from app/operations.tsx so the rules can be tested without
 * drawing the page.
 */

/**
 * The tabs whose lists read the page toolbar's search and filter, and so keep
 * the toolbar (search, filter, saved views, Save view, Import, Export).
 *
 * Every other tab draws its own content: Dashboard, Post-round report, Round
 * payments, Student progress, Coach availability, Opportunities, Gigs portal
 * view, Portal gigs QC, Gigs, Feedback review, Attendance check, Problem
 * reports and Reports never read the toolbar's search. There the box filtered
 * nothing, Save view saved nothing, Import opened the students import, and
 * Export went to an address the server refuses ("This module cannot be
 * exported.") or, on Reports, quietly exported the students (the same export
 * stays on the Students tab).
 * Administration, Program flow, Weekly progress and Service operations never
 * had the toolbar. A new tab gets the toolbar only by being added here.
 */
export const pageToolbarTabs = ["work", "students", "groups", "sessions", "accounts", "gigs", "quality", "cases"] as const;

/**
 * Whether the page toolbar shows on this tab. A coach-only account's Students
 * tab is their own students' progress, which does not read the toolbar either.
 */
export function showsPageToolbar(tab: string, onlyCoach: boolean): boolean {
  if (tab === "students" && onlyCoach) return false;
  return (pageToolbarTabs as readonly string[]).includes(tab);
}

/**
 * The dataset the toolbar's Export asks /api/export for on a tab. Two tabs show
 * a dataset under another name: My work is the task list and Quality's
 * toolbar filter is the proof list. Every other toolbar tab is its dataset.
 */
export function exportModuleFor(tab: string): string {
  return ({ work: "tasks", quality: "evidence" } as Record<string, string>)[tab] || tab;
}

/** The sidebar sits on the start side, so the toasts go to the end side, away from it. */
export function toastPosition(dir: "ltr" | "rtl"): "bottom-left" | "bottom-right" {
  return dir === "rtl" ? "bottom-left" : "bottom-right";
}

/** The id of the page's one <main>: the skip link goes there, and focus goes there on a tab change. */
export const mainContentId = "main-content";
