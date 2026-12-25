/**
 * The owner's private "next" version of the workspace (25 December 2026).
 *
 * A second copy of the app, with fixes under review, runs at its own address
 * on the same live records. Only a member of staff whose record carries the
 * `next-version` mark may use it. This file holds the names both copies need
 * and nothing else: it imports nothing, so a screen can read it as well as the
 * server.
 */
export const PRIVATE_SCOPE = "next-version";

/** The address everybody works at. */
export const MAIN_SITE = "https://depi-r5.vercel.app";

/** The address of the private version: Vercel's address for the `next` branch. */
export const PRIVATE_SITE = "https://depi-operations-git-next-career-180-tms.vercel.app";

/** Whether this person's record carries the mark that opens the private version. */
export function holdsPrivateAccess(scopes: unknown) {
  return Array.isArray(scopes) && scopes.includes(PRIVATE_SCOPE);
}
