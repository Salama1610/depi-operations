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
// This proves a route asks who the caller is, somewhere in the handler. It
// does not prove the call comes before the first read, or that the role or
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
// Real calls only: the handler is read as a syntax tree, so the name in a
// comment or a string, or a method of the same name on some other object
// (`something.actor()`), does not count.
const asksWho = new Set(["actor", "currentStudent", "identity"]);

function routeFiles(dir = appDir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return routeFiles(full);
    return /^route\.(ts|tsx|js|mjs)$/.test(entry.name) ? [full] : [];
  });
}
const relative = (file) => path.relative(appDir, file).replaceAll("\\", "/");

/** The handlers a piece of route source exports, each with whether it asks who the caller is. */
function handlersIn(source, file = "route.ts") {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const isFunction = (node) => node && (ts.isArrowFunction(node) || ts.isFunctionExpression(node));
  // Every function declared at the top of the file, by name, and what each export points at.
  const local = new Map();
  const exported = [];
  for (const statement of sf.statements) {
    const isExport = statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) || false;
    if (ts.isFunctionDeclaration(statement) && statement.name) {
      local.set(statement.name.text, statement);
      if (isExport) exported.push({ name: statement.name.text, node: statement });
    } else if (ts.isVariableStatement(statement)) {
      for (const d of statement.declarationList.declarations) {
        if (!ts.isIdentifier(d.name) || !d.initializer) continue;
        if (isFunction(d.initializer)) local.set(d.name.text, d.initializer);
        // `export const GET = logout` points at a function of the file.
        if (isExport) exported.push({ name: d.name.text, node: d.initializer, alias: ts.isIdentifier(d.initializer) ? d.initializer.text : null });
      }
    }
  }
  /** The plain names this code calls: `actor()` counts, `x.actor()` does not. */
  const called = (node, names = new Set()) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) names.add(node.expression.text);
    // A block body: forEachChild stops at the first callback that returns something.
    ts.forEachChild(node, (child) => {
      called(child, names);
    });
    return names;
  };
  const asks = (node, seen = new Set()) => {
    const names = called(node);
    for (const name of names) if (asksWho.has(name)) return true;
    for (const name of names) {
      if (seen.has(name) || !local.has(name)) continue;
      seen.add(name);
      if (asks(local.get(name), seen)) return true;
    }
    return false;
  };
  return exported
    .filter((e) => methods.has(e.name))
    .map((e) => ({ method: e.name, asks: asks(e.alias && local.has(e.alias) ? local.get(e.alias) : e.node) }));
}
const handlers = (file) => handlersIn(fs.readFileSync(file, "utf8"), file);

test("a name in a comment, a string or another object's method is not a check", () => {
  const open = (body) => handlersIn(`export async function GET() { ${body} }`)[0].asks;
  assert.equal(open("// TODO: call actor() here\n return Response.json([]);"), false);
  assert.equal(open('const note = "actor()"; return Response.json([note]);'), false);
  assert.equal(open("await something.actor(); return Response.json([]);"), false);
  assert.equal(open("const u = await actor(); return Response.json([u.id]);"), true);
  assert.equal(handlersIn("async function who() { return currentStudent(); }\nexport const POST = async () => Response.json(await who());")[0].asks, true);
  assert.equal(handlersIn("async function out() { return Response.json({}); }\nexport const GET = out;")[0].asks, false);
});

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
