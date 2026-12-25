import test from "node:test";
import assert from "node:assert/strict";
import { holdsPrivateAccess, isPrivateBuild, PRIVATE_SCOPE } from "../lib/private-build.ts";

// The settings a deployment would carry, injected the way every other test does.
const withEnv = (values, run) => {
  const before = globalThis.__testEnv;
  globalThis.__testEnv = { ...(before || {}), ...values };
  try {
    return run();
  } finally {
    globalThis.__testEnv = before;
  }
};

test("the main address is never private, so merging to main locks nobody out", () => {
  assert.equal(withEnv({ VERCEL_ENV: "production", PRIVATE_BUILD: undefined }, isPrivateBuild), false);
});

test("a preview of any other branch is private", () => {
  assert.equal(withEnv({ VERCEL_ENV: "preview", PRIVATE_BUILD: undefined }, isPrivateBuild), true);
});

test("a host that does not say which copy it is stays open unless told otherwise", () => {
  assert.equal(withEnv({ VERCEL_ENV: undefined, PRIVATE_BUILD: undefined }, isPrivateBuild), false);
  assert.equal(withEnv({ VERCEL_ENV: undefined, PRIVATE_BUILD: "1" }, isPrivateBuild), true);
});

test("only the next-version scope opens the private version", () => {
  assert.equal(holdsPrivateAccess([PRIVATE_SCOPE]), true);
  assert.equal(holdsPrivateAccess(["account-owner", PRIVATE_SCOPE]), true);
  assert.equal(holdsPrivateAccess(["account-owner"]), false);
  assert.equal(holdsPrivateAccess([]), false);
  assert.equal(holdsPrivateAccess(undefined), false);
  assert.equal(holdsPrivateAccess("next-version"), false, "a text is not a list of scopes");
});
