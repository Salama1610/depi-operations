/**
 * The stronger lock (1 January 2027, owner: "i need everyone to not be able to view except the review for now").
 *
 * While the staff evaluation is open to everyone and the hiding is on, the menu already shows only the evaluation. This is
 * the same rule on the server: every data request from a real staff account is refused except the evaluation's own, the
 * workspace load (which then carries no records at all) and the evaluation's notices. Demo accounts, students and the
 * scheduled jobs are not affected. A manager ends it with "Show the other pages again" on the evaluation page, or by
 * closing the evaluation.
 */
export const lockedMessage = "The staff evaluation is open. Everything else is closed until it ends.";

/**
 * The lists of a workspace that stay when it is blank: the programme's own settings, which hold no person's record. Every
 * other list is emptied, so a list added to the workspace later is closed by default, not open by default.
 */
export const lockKeeps = new Set(["tracks", "taskBank", "gates", "fxRates", "policies", "roles"]);

/** The workspace as a locked account receives it: its own profile and the settings, and no records. */
export function blankWorkspace<T extends Record<string, any>>(data: T): T {
  const out: Record<string, any> = {};
  for (const [key, value] of Object.entries(data)) out[key] = Array.isArray(value) && !lockKeeps.has(key) ? [] : value;
  return out as T;
}
