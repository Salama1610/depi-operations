// The kinds of record the "Spreadsheet import" dialog can add, and which of
// them a page's Import button opens the dialog on.
//
// Gigs and their proof stopped being recorded in the app on 12 November 2026
// (they come from the portal sheets), but the Services page's Import button
// still opened the dialog on "gigs": the upload was refused, and "Download
// XLSX template" was handed a template that does not exist (25 December 2026).

/** What "Add new records" offers, in the order the dialog lists them. */
export const creatableImportKinds = [
  "staff",
  "students",
  "groups",
  "contacts",
  "tasks",
  "sessions",
  "attendance",
  "task_bank",
  "accounts",
  "requests",
  "cases",
  "applications",
  "assessments",
  "assessment_results",
  "withdrawals",
  "post_program_outcomes",
];

/** Kinds that were importable once and are not any more: a page for them has no import. */
export const retiredImportKinds = ["gigs", "evidence"];

/**
 * The kind a page's Import button opens the dialog on: the page's own kind
 * when the import takes it, students for a page with no kind of its own (as
 * the button always did for Quality, Reports and My work), and null for a page
 * whose kind was retired, where the button is not shown.
 */
export function importKindFor(page: string): string | null {
  if (retiredImportKinds.includes(page)) return null;
  return creatableImportKinds.includes(page) ? page : "students";
}
