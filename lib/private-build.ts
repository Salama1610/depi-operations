import { env } from "./env.ts";

/**
 * The owner's private version of the workspace (25 December 2026).
 *
 * The `next` branch is deployed at its own address on the same live database
 * as the main app, so that the owner can use the reworked version on real
 * records before anyone else sees it. A copy of the app that is not the main
 * one is private: only a member of staff holding the "next-version" scope
 * gets in, and students never do.
 *
 * How the app knows which copy it is: Vercel tells every deployment whether it
 * is the production one (the `main` branch, the address staff and students
 * use) or a preview of another branch. The main address is never private, so
 * merging this file into `main` locks nobody out. `PRIVATE_BUILD=1` forces it
 * on, for a host that does not say.
 */
export const PRIVATE_SCOPE = "next-version";

/** Where everyone else works. */
export const MAIN_SITE = "https://depi-r5.vercel.app";

export const PRIVATE_REFUSAL =
  "This is a private test version of the workspace. Use the main address: depi-r5.vercel.app.";

type HostEnv = { PRIVATE_BUILD?: string; VERCEL_ENV?: string };

export function isPrivateBuild() {
  const host = env as unknown as HostEnv;
  if (host.PRIVATE_BUILD?.trim() === "1") return true;
  return host.VERCEL_ENV?.trim() === "preview";
}

/** Whether this member of staff may use the private version. */
export function holdsPrivateAccess(scopes: unknown) {
  return Array.isArray(scopes) && scopes.includes(PRIVATE_SCOPE);
}
