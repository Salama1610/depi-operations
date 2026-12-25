import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

// No route answers without knowing who is asking (25 December 2026).
//
// Each route has its own check, written by hand, and nothing made sure a new
// one had any. This walks every route.ts under app/ and reads each handler it
// exports (GET, POST, ...): the handler must call actor() (a member of staff),
// currentStudent() (a student) or identity() (anyone signed in), itself or
// through a function of the same file. A route that is open by design is
// named in the table below with its reason. A new route that is in neither
// fails here, with what to do about it.
//
// This proves a route asks who the caller is. It does not prove the role or
// scope check after it is the right one: tests/access-gates.test.mjs and the
// integration suite do that route by route.

const appDir = fileURLToPath(new URL("../app/", import.meta.url));

/** Routes anyone may call, signed in or not, each with why. Paths are under app/. */
const openOnPurpose = {
  "api/health/route.ts": "Uptime monitoring: says only whether the app reaches its database, nothing about the data.",
  "api/auth/login/route.ts": "Signing in: the caller is nobody yet. Wrong passwords are rate-limited per account and address.",
  "api/auth/logout/route.ts": "Signing out: ends the caller's own session, and a click from another site is ignored.",
  "api/auth/reset/route.ts": "Asking for a password-reset email: the caller cannot sign in. The answer is the same whether or not the email exists.",
  "api/auth/update-password/route.ts": "Setting a new password from a reset link: the identity service checks the reset session itself, before any staff or student record exists to look up.",
  "api/automation/route.ts": "The scheduled runner: no person is signed in. It verifies an HMAC signature over the request, then acts as the configured staff account and checks that account's role.",
  "auth/callback/route.ts": "The link in a sign-in or reset email: exchanges its one-time code for a session, then redirects inside the app only.",
};

const methods = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);
const asksWho = /\b(actor|currentStudent|identity)\(\)/;

function routeFiles(dir = appDir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return routeFiles(full);
    return /^route\.(ts|tsx|js|mjs)$/.test(entry.name) ? [full] : [];
  });
}
const relative = (file) => path.relative(appDir, file).replaceAll("\\", "/");

/** The handlers a route file exports, each with whether it asks who the caller is. */
function handlers(file) {
  const source = fs.readFileSync(file, "utf8");
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const isFunction = (node) => node && (ts.isArrowFunction(node) || ts.isFunctionExpression(node));
  // Every function declared at the top of the file, by name, and what each export points at.
  const local = new Map();
  const exported = [];
  for (const statement of sf.statements) {
    const isExport = statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) || false;
    if (ts.isFunctionDeclaration(statement) && statement.name) {
      local.set(statement.name.text, statement.getText(sf));
      if (isExport) exported.push({ name: statement.name.text, text: statement.getText(sf) });
    } else if (ts.isVariableStatement(statement)) {
      for (const d of statement.declarationList.declarations) {
        if (!ts.isIdentifier(d.name) || !d.initializer) continue;
        if (isFunction(d.initializer)) local.set(d.name.text, d.initializer.getText(sf));
        // `export const GET = logout` points at a function of the file.
        if (isExport) exported.push({ name: d.name.text, text: d.initializer.getText(sf), alias: ts.isIdentifier(d.initializer) ? d.initializer.text : null });
      }
    }
  }
  const asks = (text, seen = new Set()) => {
    if (asksWho.test(text)) return true;
    for (const [name, body] of local) {
      if (seen.has(name) || !new RegExp(`\\b${name}\\(`).test(text)) continue;
      seen.add(name);
      if (asks(body, seen)) return true;
    }
    return false;
  };
  return exported
    .filter((e) => methods.has(e.name))
    .map((e) => ({ method: e.name, asks: asks(e.alias && local.has(e.alias) ? local.get(e.alias) : e.text) }));
}

test("every route asks who is calling, or is open on purpose with a reason", () => {
  const files = routeFiles();
  assert.ok(files.length >= 40, "the routes were found");
  const problems = [];
  for (const file of files) {
    const route = relative(file);
    const found = handlers(file);
    if (!found.length) {
      problems.push(`app/${route} exports no handler this test can read. Export GET, POST, ... as a function, or teach tests/route-gates.test.mjs the new shape.`);
      continue;
    }
    if (route in openOnPurpose) continue;
    for (const h of found)
      if (!h.asks)
        problems.push(
          `app/${route} (${h.method}) does not ask who is calling. Start the handler with actor() for staff or currentStudent() for a student (identity() if any signed-in person may call it), then check the role with permit() and the records with scopeSql(). If anyone at all may call it by design, add "${route}" to openOnPurpose in tests/route-gates.test.mjs with a one-line reason.`,
        );
  }
  assert.deepEqual(problems, []);
});

test("the open-on-purpose table names real routes that are still open", () => {
  const files = new Map(routeFiles().map((file) => [relative(file), file]));
  for (const [route, reason] of Object.entries(openOnPurpose)) {
    assert.ok(reason.trim().length > 20, `${route}: say why it is open`);
    assert.ok(files.has(route), `app/${route} is in openOnPurpose but no longer exists: remove it from the table.`);
    assert.ok(
      handlers(files.get(route)).some((h) => !h.asks),
      `app/${route} now asks who is calling in every handler: remove it from openOnPurpose so it stays that way.`,
    );
  }
});

test("the automation route, open to no signed-in person, still verifies its signature and its account's role", () => {
  const source = fs.readFileSync(path.join(appDir, "api/automation/route.ts"), "utf8");
  assert.match(source, /verifyRequest\(env\.AUTOMATION_HMAC_SECRET/);
  assert.match(source, /permit\(user,/);
});
