import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { holdsPrivateAccess, MAIN_SITE, PRIVATE_SCOPE, PRIVATE_SITE } from "../lib/private-version.ts";

// The owner's private version (25 December 2026): the link to it is shown to
// one person, the holder of the mark. The link is a shortcut and never the
// lock, but it must not appear for anybody else.

test("only a record that carries the mark opens the private version", () => {
  assert.equal(PRIVATE_SCOPE, "next-version");
  assert.equal(holdsPrivateAccess(["account-unlock", "next-version"]), true);
  assert.equal(holdsPrivateAccess(["account-unlock", "account-owner", "revoke-students"]), false);
  assert.equal(holdsPrivateAccess([]), false);
  assert.equal(holdsPrivateAccess(undefined), false);
  assert.equal(holdsPrivateAccess("next-version"), false, "a text that merely contains the word is not a list of marks");
});

test("the two addresses are different secure addresses", () => {
  assert.match(MAIN_SITE, /^https:\/\//);
  assert.match(PRIVATE_SITE, /^https:\/\//);
  assert.notEqual(new URL(MAIN_SITE).host, new URL(PRIVATE_SITE).host);
});

test("the workspace shows the link only behind the mark", () => {
  const source = fs.readFileSync(fileURLToPath(new URL("../app/operations.tsx", import.meta.url)), "utf8");
  const uses = source.split("PRIVATE_SITE").length - 1;
  assert.equal(uses, 2, "imported once and used once");
  const at = source.lastIndexOf("PRIVATE_SITE");
  const before = source.slice(Math.max(0, at - 200), at);
  assert.match(before, /holdsPrivateAccess\(user\.scopes\) && \(/, "the link sits inside the check of the person's own marks");
});
