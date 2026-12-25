// Who may see and do what, on one page (25 December 2026).
//
// The app has nine staff roles, three per-person scopes and two team names that
// act as conditions. Which tab a person sees lives in lib/domain/access.ts, but
// what a person may DO is decided in about seventy separate places: every case
// of the big switch in app/api/operations/route.ts starts with its own check,
// and so does each of the other routes. Nobody could read, on one page, "what
// can a Team Supervisor see and do", and so nobody could correct it.
//
// This script builds that page. It reads the source code only: no database, no
// network, no environment file. It asks lib/domain/access.ts for the tabs
// (never re-deriving that rule), and reads the routes as a syntax tree, so a
// new action or a new route shows up in the page by itself and
// tests/access-matrix.test.mjs fails if one is missed.
//
//   node --experimental-strip-types scripts/access-matrix.mjs --out <folder>
//
// It writes access-matrix.md and access-matrix.html (one file, no outside
// assets, readable on a phone) into the folder and prints one line.
//
// Where a check is a role list we can read, the page says who passes. Where it
// is anything else (a condition, a helper, a second check further down) the
// page says "decided by a condition" and quotes the code instead of guessing.
// Beside a quoted condition it adds what the code settles for each role, only
// when every step of that can be followed; anything it cannot follow is left
// as "depends on the record or the person".
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import {
  ROLE,
  allRoles,
  isOnlyCoach,
  isQualityOnly,
  keepsAccounts,
  recordsAccountOrders,
  seesServiceQueue,
  tabIds,
  tabSections,
  tabsFor,
} from "../lib/domain/access.ts";

export const defaultRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const ADMIN = ROLE.Admin;
const TEAMS = [null, "Service Team", "Target Team"];
const OPERATIONS_ROUTE = "app/api/operations/route.ts";
const CONSOLE_FILE = "app/operations.tsx";
const GATE_TEST_FILE = "tests/route-gates.test.mjs";
const SERVER_FILE = "lib/server.ts";
const ACCESS_FILE = "lib/domain/access.ts";
const UNKNOWN = Symbol("unknown");

// ---------------------------------------------------------------------------
// Reading the source
// ---------------------------------------------------------------------------

/** The files of the project, read and parsed once. `overrides` lets a test hand in a made-up file. */
export class Sources {
  constructor(root = defaultRoot, overrides = {}) {
    this.root = root;
    this.overrides = new Map(Object.entries(overrides));
    this.parsed = new Map();
    this.tables = new Map();
  }
  isFile(rel) {
    if (this.overrides.has(rel)) return true;
    try {
      return fs.statSync(path.join(this.root, rel)).isFile();
    } catch {
      return false;
    }
  }
  text(rel) {
    return this.overrides.get(rel) ?? fs.readFileSync(path.join(this.root, rel), "utf8");
  }
  file(rel) {
    let sf = this.parsed.get(rel);
    if (!sf) {
      sf = ts.createSourceFile(rel, this.text(rel), ts.ScriptTarget.Latest, true);
      this.parsed.set(rel, sf);
    }
    return sf;
  }
  /** The project file an import points at (`@/lib/x`, `./x`), or null for a package. */
  resolve(fromRel, spec) {
    let base;
    if (spec.startsWith("@/")) base = spec.slice(2);
    else if (spec.startsWith(".")) base = path.posix.join(path.posix.dirname(fromRel), spec);
    else return null;
    for (const ext of ["", ".ts", ".tsx", ".mjs", ".js", "/index.ts"]) if (this.isFile(base + ext)) return base + ext;
    return null;
  }
  /** What a file declares at its top level: constants, functions, imports. */
  symbols(rel) {
    let table = this.tables.get(rel);
    if (table) return table;
    table = { consts: new Map(), destructured: new Map(), functions: new Map(), imports: new Map() };
    const isFn = (n) => n && (ts.isArrowFunction(n) || ts.isFunctionExpression(n));
    for (const st of this.file(rel).statements) {
      if (ts.isFunctionDeclaration(st) && st.name) table.functions.set(st.name.text, st);
      else if (ts.isImportDeclaration(st) && st.importClause?.namedBindings && ts.isNamedImports(st.importClause.namedBindings)) {
        for (const el of st.importClause.namedBindings.elements)
          table.imports.set(el.name.text, { spec: st.moduleSpecifier.text, imported: (el.propertyName || el.name).text });
      } else if (ts.isVariableStatement(st)) {
        for (const d of st.declarationList.declarations) {
          if (!d.initializer) continue;
          if (ts.isIdentifier(d.name)) {
            table.consts.set(d.name.text, d.initializer);
            if (isFn(d.initializer)) table.functions.set(d.name.text, d.initializer);
          } else if (ts.isObjectBindingPattern(d.name)) {
            for (const el of d.name.elements)
              if (ts.isIdentifier(el.name)) table.destructured.set(el.name.text, { init: d.initializer, prop: (el.propertyName || el.name).getText() });
          }
        }
      }
    }
    this.tables.set(rel, table);
    return table;
  }
}

const routePattern = /^route\.(ts|tsx|js|mjs)$/;
/** Every route file under app/, as a path from the project root, the way tests/route-gates.test.mjs finds them. */
export function findRouteFiles(sources) {
  const found = [];
  const walk = (rel) => {
    for (const entry of fs.readdirSync(path.join(sources.root, rel), { withFileTypes: true })) {
      const child = `${rel}/${entry.name}`;
      if (entry.isDirectory()) walk(child);
      else if (routePattern.test(entry.name)) found.push(child);
    }
  };
  walk("app");
  return found.sort();
}

const oneLine = (text, max = 220) => {
  const flat = String(text).replace(/\s+/g, " ").replace(/,\s*([)\]])/g, "$1").replace(/([([])\s+/g, "$1").trim();
  return flat.length > max ? flat.slice(0, max - 1).trimEnd() + "…" : flat;
};
const unwrap = (node) => {
  while (
    node &&
    (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isNonNullExpression(node) || ts.isTypeAssertionExpression(node))
  )
    node = node.expression;
  return node;
};
const unwrapAwait = (node) => {
  node = unwrap(node);
  while (node && ts.isAwaitExpression(node)) node = unwrap(node.expression);
  return node;
};
const lineOf = (node) => node.getSourceFile().getLineAndCharacterOfPosition(node.getStart()).line + 1;
const isCallTo = (node, name) => ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === name;
const sortRoles = (list) => allRoles.filter((r) => list.includes(r));
const isFunctionNode = (n) => n && (ts.isFunctionDeclaration(n) || ts.isArrowFunction(n) || ts.isFunctionExpression(n));
const person = (roles, team = null) => ({ id: "probe-person", roles, team, scopes: [] });
const rolesText = (list) => (list.length === allRoles.length ? "Everyone" : list.join(", "));
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** The statement a function or helper is declared in, so its comment can be found. */
function statementOf(node) {
  let n = node;
  while (n.parent && !ts.isFunctionDeclaration(n) && !ts.isVariableStatement(n)) n = n.parent;
  return n;
}
/** The comment written just above a declaration, as plain words. */
function commentAbove(node) {
  const st = statementOf(node);
  const text = st.getSourceFile().text;
  const ranges = ts.getLeadingCommentRanges(text, st.getFullStart()) || [];
  if (!ranges.length) return "";
  // A block comment stands alone; a run of // lines is one comment.
  let first = ranges.length - 1;
  if (ranges[first].kind === ts.SyntaxKind.SingleLineCommentTrivia) while (first > 0 && ranges[first - 1].kind === ts.SyntaxKind.SingleLineCommentTrivia) first--;
  return text
    .slice(ranges[first].pos, ranges[ranges.length - 1].end)
    .replace(/\/\*+|\*+\//g, "")
    .split("\n")
    .map((l) => l.replace(/^\s*(\/\/|\*)\s?/, "").trim())
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

// ---------------------------------------------------------------------------
// Reading a role list out of the code
// ---------------------------------------------------------------------------

/**
 * Works out what a piece of code stands for without running it: text, lists
 * (with spreads), named lists declared at the top of a file or imported from
 * another, `ROLE.Coach`, and `list.filter(...)`. Anything else is UNKNOWN, and
 * the caller then quotes the code instead of guessing.
 */
class Reader {
  constructor(sources) {
    this.sources = sources;
  }
  value(node, rel, seen = new Set()) {
    node = unwrap(node);
    if (!node) return UNKNOWN;
    if (ts.isStringLiteralLike(node)) return node.text;
    if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
    if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
    if (ts.isArrayLiteralExpression(node)) {
      const out = [];
      for (const el of node.elements) {
        if (ts.isSpreadElement(el)) {
          const v = this.value(el.expression, rel, seen);
          if (!Array.isArray(v)) return UNKNOWN;
          out.push(...v);
        } else {
          const v = this.value(el, rel, seen);
          if (v === UNKNOWN) return UNKNOWN;
          out.push(v);
        }
      }
      return out;
    }
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "Set" && node.arguments?.length === 1)
      return this.value(node.arguments[0], rel, seen);
    if (ts.isObjectLiteralExpression(node)) {
      const out = {};
      for (const p of node.properties) {
        if (ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name))) out[p.name.text] = this.value(p.initializer, rel, seen);
        else if (ts.isShorthandPropertyAssignment(p)) out[p.name.text] = this.value(p.name, rel, seen);
      }
      return out;
    }
    if (ts.isIdentifier(node)) return this.named(node.text, rel, seen);
    if (ts.isPropertyAccessExpression(node)) {
      const owner = this.value(node.expression, rel, seen);
      return owner && typeof owner === "object" && !Array.isArray(owner) && node.name.text in owner ? owner[node.name.text] : UNKNOWN;
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const method = node.expression.name.text;
      const base = this.value(node.expression.expression, rel, seen);
      if (!Array.isArray(base)) return UNKNOWN;
      if (method === "concat") {
        const out = [...base];
        for (const arg of node.arguments) {
          const v = this.value(arg, rel, seen);
          if (v === UNKNOWN) return UNKNOWN;
          if (Array.isArray(v)) out.push(...v);
          else out.push(v);
        }
        return out;
      }
      const fn = node.arguments[0] && unwrap(node.arguments[0]);
      if (method === "filter" && node.arguments.length === 1 && fn && (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) && ts.isIdentifier(fn.parameters[0]?.name)) {
        const param = fn.parameters[0].name.text;
        const keep = [];
        for (const item of base) {
          const verdict = this.test(fn.body, new Map([[param, item]]), rel, seen);
          if (verdict === UNKNOWN) return UNKNOWN;
          if (verdict) keep.push(item);
        }
        return keep;
      }
    }
    return UNKNOWN;
  }
  /** A small yes/no expression over one name, such as `(r) => r !== "Coach"`. */
  test(node, env, rel, seen) {
    node = unwrap(node);
    if (!node || ts.isBlock(node)) return UNKNOWN;
    if (ts.isIdentifier(node) && env.has(node.text)) return env.get(node.text);
    if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) {
      const v = this.test(node.operand, env, rel, seen);
      return v === UNKNOWN ? UNKNOWN : !v;
    }
    if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken.kind;
      const left = this.test(node.left, env, rel, seen);
      const right = this.test(node.right, env, rel, seen);
      if (left === UNKNOWN || right === UNKNOWN) return UNKNOWN;
      if (op === ts.SyntaxKind.AmpersandAmpersandToken) return left && right;
      if (op === ts.SyntaxKind.BarBarToken) return left || right;
      if (op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.EqualsEqualsToken) return left === right;
      if (op === ts.SyntaxKind.ExclamationEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsToken) return left !== right;
      return UNKNOWN;
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "includes" && node.arguments.length === 1) {
      const list = this.value(node.expression.expression, rel, seen);
      const item = this.test(node.arguments[0], env, rel, seen);
      return Array.isArray(list) && item !== UNKNOWN ? list.includes(item) : UNKNOWN;
    }
    return this.value(node, rel, seen);
  }
  named(name, rel, seen) {
    const key = `${rel}#${name}`;
    if (seen.has(key)) return UNKNOWN;
    const next = new Set(seen).add(key);
    const table = this.sources.symbols(rel);
    if (table.consts.has(name)) return this.value(table.consts.get(name), rel, next);
    if (table.destructured.has(name)) {
      const d = table.destructured.get(name);
      const owner = this.value(d.init, rel, next);
      return owner && typeof owner === "object" && !Array.isArray(owner) && d.prop in owner ? owner[d.prop] : UNKNOWN;
    }
    const imp = table.imports.get(name);
    if (imp) {
      const target = this.sources.resolve(rel, imp.spec);
      return target ? this.named(imp.imported, target, next) : UNKNOWN;
    }
    return UNKNOWN;
  }
  /** A list of role names, or null when the code is not one we can read. */
  roleList(node, rel) {
    const v = this.value(node, rel);
    return Array.isArray(v) && v.every((x) => allRoles.includes(x)) ? sortRoles(v) : null;
  }
  /** A fixed piece of text (a literal, or a named constant such as a refusal message), or null. */
  text(node, rel) {
    const v = node ? this.value(node, rel) : UNKNOWN;
    return typeof v === "string" ? v : null;
  }
}

// ---------------------------------------------------------------------------
// Reading a check as a yes/no question about one imagined person
// ---------------------------------------------------------------------------

/**
 * Words that make a refusal a question about who the caller is, rather than
 * about the record: their roles, team, scopes or ID, or one of the access
 * helpers. `x.roles` of some other person (a coordinator being chosen) does
 * not count.
 */
const gateWords = new RegExp(
  [
    String.raw`\bcan\(\s*(?:u|user|staff|me)\.roles\b`,
    String.raw`\b(?:u|user|staff|me)\.(?:roles|team|scopes|id)\b`,
    String.raw`\b(?:keepsAccounts|unlocksAccounts|revokesStudents|recordsAccountOrders|seesServiceQueue|isOnlyCoach|isQualityOnly)\(`,
  ].join("|"),
);
const userNamesByDefault = ["u", "user", "staff"];
const knownHelpers = { keepsAccounts, recordsAccountOrders, seesServiceQueue, isOnlyCoach, isQualityOnly };

/** Arrow helpers declared inside a body (mayOrder, allowed, ...), by name. */
function localArrows(root) {
  const found = new Map();
  const visit = (n) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && isFunctionNode(n.initializer)) found.set(n.name.text, n.initializer);
    ts.forEachChild(n, visit);
  };
  visit(root);
  return found;
}

/** The caller's name for a person in the handler: whatever `await actor()` was put into. */
function userNames(root) {
  const names = new Set(userNamesByDefault);
  const visit = (n) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && isCallTo(unwrapAwait(n.initializer), "actor")) names.add(n.name.text);
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(n.left) && isCallTo(unwrapAwait(n.right), "actor")) names.add(n.left.text);
    ts.forEachChild(n, visit);
  };
  visit(root);
  return names;
}

/**
 * Reads checks as yes/no questions about one imagined person (a role held
 * alone, on a team or none). It follows only what it can follow: role lists,
 * `can(u.roles, list)`, `&&`, `||`, `!`, the helpers of the same file, the
 * access helpers of lib/domain/access, `u.team === "..."`, and "is this null"
 * questions answered by a helper's early return. Whatever it cannot follow is
 * UNKNOWN, never a guess.
 */
class Gate {
  constructor(reader, rel, extra = new Map()) {
    this.reader = reader;
    this.rel = rel;
    this.extra = extra;
    this.table = reader.sources.symbols(rel);
  }
  /** A helper by name: declared in the body, at the top of the file, or an alias of one. */
  lookup(name) {
    for (let step = 0; step < 4; step++) {
      const fn = this.extra.get(name) || this.table.functions.get(name);
      if (fn) return fn;
      const init = this.table.consts.get(name) && unwrap(this.table.consts.get(name));
      if (init && ts.isIdentifier(init)) name = init.text;
      else return null;
    }
    return null;
  }
  /** Whether a condition asks who the caller is, directly or through a helper. */
  mentionsGate(cond, depth = 0) {
    if (gateWords.test(cond.getText())) return true;
    if (depth > 2) return false;
    let hit = false;
    const scan = (n) => {
      if (hit) return;
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) {
        const fn = this.lookup(n.expression.text);
        if (fn && (gateWords.test(fn.getText()) || this.mentionsGate(fn.body || fn, depth + 1))) {
          hit = true;
          return;
        }
      }
      ts.forEachChild(n, scan);
    };
    scan(cond);
    return hit;
  }
  isUser(node, env) {
    node = unwrapAwait(node);
    return Boolean(node && ts.isIdentifier(node) && env.get(node.text)?.kind === "user");
  }
  bool(node, env, probe, depth = 0) {
    node = unwrapAwait(node);
    if (!node || depth > 8) return UNKNOWN;
    if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
    if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
    if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) {
      const v = this.bool(node.operand, env, probe, depth + 1);
      return v === UNKNOWN ? UNKNOWN : !v;
    }
    if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken.kind;
      if (op === ts.SyntaxKind.AmpersandAmpersandToken) {
        const l = this.bool(node.left, env, probe, depth + 1);
        if (l === false) return false;
        const r = this.bool(node.right, env, probe, depth + 1);
        if (r === false) return false;
        return l === true && r === true ? true : UNKNOWN;
      }
      if (op === ts.SyntaxKind.BarBarToken) {
        const l = this.bool(node.left, env, probe, depth + 1);
        if (l === true) return true;
        const r = this.bool(node.right, env, probe, depth + 1);
        if (r === true) return true;
        return l === false && r === false ? false : UNKNOWN;
      }
      const equal = op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.EqualsEqualsToken;
      const unequal = op === ts.SyntaxKind.ExclamationEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsToken;
      if (equal || unequal) {
        const isNothing = (n) => n.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(n) && n.text === "undefined");
        const left = unwrapAwait(node.left);
        const right = unwrapAwait(node.right);
        if (isNothing(right) || isNothing(left)) {
          const kind = this.nullness(isNothing(right) ? left : right, env, probe, depth + 1);
          if (kind === UNKNOWN) return UNKNOWN;
          return equal ? kind === "null" : kind !== "null";
        }
        if (ts.isPropertyAccessExpression(left) && left.name.text === "team" && this.isUser(left.expression, env) && ts.isStringLiteralLike(right))
          return equal ? (probe.team ?? null) === right.text : (probe.team ?? null) !== right.text;
      }
      return UNKNOWN;
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const name = node.expression.text;
      const args = node.arguments;
      if (name === "can" && args.length >= 2) {
        const owner = unwrap(args[0]);
        if (!(ts.isPropertyAccessExpression(owner) && owner.name.text === "roles" && this.isUser(owner.expression, env))) return UNKNOWN;
        const list = this.reader.roleList(args[1], this.rel);
        return list ? probe.roles.some((r) => list.includes(r)) : UNKNOWN;
      }
      if (name in knownHelpers && args.length >= 1 && this.isUser(args[0], env)) return Boolean(knownHelpers[name](probe));
      const fn = this.lookup(name);
      if (fn) return this.run(fn, args, env, probe, depth + 1, "bool");
      return UNKNOWN;
    }
    if (ts.isIdentifier(node)) {
      const entry = env.get(node.text);
      if (entry?.kind === "expr") return this.bool(entry.node, entry.env || env, probe, depth + 1);
    }
    return UNKNOWN;
  }
  /** Whether a value is null, answered from the code that produces it: "null", "nonnull" or UNKNOWN. */
  nullness(node, env, probe, depth = 0) {
    node = unwrapAwait(node);
    if (!node || depth > 8) return UNKNOWN;
    if (node.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(node) && node.text === "undefined")) return "null";
    if (ts.isIdentifier(node)) {
      const entry = env.get(node.text);
      return entry?.kind === "expr" ? this.nullness(entry.node, entry.env || env, probe, depth + 1) : UNKNOWN;
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const fn = this.lookup(node.expression.text);
      return fn ? this.run(fn, node.arguments, env, probe, depth + 1, "null") : UNKNOWN;
    }
    if (ts.isNewExpression(node) || ts.isObjectLiteralExpression(node) || ts.isArrayLiteralExpression(node) || ts.isStringLiteralLike(node) || ts.isNumericLiteral(node)) return "nonnull";
    return UNKNOWN;
  }
  /** Runs a helper: its parameters take the arguments, its early returns decide. */
  run(fn, args, callerEnv, probe, depth, mode) {
    const env = new Map(callerEnv);
    fn.parameters.forEach((p, i) => {
      if (!ts.isIdentifier(p.name)) return;
      const arg = args[i];
      if (arg && this.isUser(arg, callerEnv)) env.set(p.name.text, { kind: "user" });
      else if (arg) env.set(p.name.text, { kind: "expr", node: arg, env: callerEnv });
      else env.delete(p.name.text);
    });
    const result = (expr) => (mode === "bool" ? this.bool(expr, env, probe, depth + 1) : this.nullness(expr, env, probe, depth + 1));
    if (!ts.isBlock(fn.body)) return result(fn.body);
    const hasReturn = (n) => {
      if (ts.isReturnStatement(n)) return true;
      if (isFunctionNode(n)) return false;
      let hit = false;
      ts.forEachChild(n, (c) => {
        hit = hit || hasReturn(c);
      });
      return hit;
    };
    for (const st of fn.body.statements) {
      if (ts.isReturnStatement(st)) return st.expression ? result(st.expression) : mode === "null" ? "null" : UNKNOWN;
      if (ts.isIfStatement(st) && !st.elseStatement) {
        const only = ts.isBlock(st.thenStatement) ? (st.thenStatement.statements.length === 1 ? st.thenStatement.statements[0] : null) : st.thenStatement;
        if (only && ts.isReturnStatement(only)) {
          const asked = this.bool(st.expression, env, probe, depth + 1);
          if (asked === UNKNOWN) return UNKNOWN;
          if (asked) return only.expression ? result(only.expression) : mode === "null" ? "null" : UNKNOWN;
          continue;
        }
      }
      if (ts.isVariableStatement(st)) {
        for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name) && d.initializer) env.set(d.name.text, { kind: "expr", node: d.initializer, env });
        continue;
      }
      if (hasReturn(st)) return UNKNOWN;
    }
    return UNKNOWN;
  }
  /** For each role and team: does a condition pass? Sorted into who always passes, who passes on some teams, who depends, who never passes. */
  buckets(cond, env) {
    const per = allRoles.map((role) => ({ role, results: TEAMS.map((team) => this.bool(cond, env, person([role], team))) }));
    if (per.every((p) => p.results.every((r) => r === UNKNOWN))) return null;
    return sortBuckets(per);
  }
}

function sortBuckets(per) {
  const out = { always: [], some: [], depends: [], never: [] };
  for (const { role, results } of per) {
    if (results.every((r) => r === true)) out.always.push(role);
    else if (results.every((r) => r === false)) out.never.push(role);
    else if (results.some((r) => r === true) && results.every((r) => r !== UNKNOWN)) out.some.push({ role, teams: TEAMS.filter((_, i) => results[i] === true) });
    else out.depends.push(role);
  }
  return out;
}

const teamWords = (teams) => teams.map((t) => (t ? `the ${t}` : "no team")).join(" or ");

/** What a set of buckets says, in words. */
function passText(b) {
  if (!b) return null;
  if (b.never.length === allRoles.length) return "From the code: no role passes.";
  const parts = [];
  if (b.always.length) parts.push(b.always.length === allRoles.length ? "everyone passes" : `passes: ${b.always.join(", ")}`);
  if (b.some.length) parts.push(`passes only on a team: ${b.some.map((s) => `${s.role} (${teamWords(s.teams)})`).join(", ")}`);
  if (b.depends.length) parts.push(`depends on the record or the person: ${b.depends.join(", ")}`);
  if (b.never.length) parts.push(`refused: ${b.never.join(", ")}`);
  return `From the code: ${parts.join("; ")}.`;
}

// ---------------------------------------------------------------------------
// Finding the checks inside a piece of code
// ---------------------------------------------------------------------------

/** The nearest `if` above this call, read as a condition: "when ..." or "not (...)". */
function guardOf(node, root) {
  for (let child = node, parent = node.parent; parent && child !== root; child = parent, parent = parent.parent) {
    if (ts.isIfStatement(parent)) {
      if (parent.thenStatement === child) return oneLine(parent.expression.getText(), 150);
      if (parent.elseStatement === child) return "not (" + oneLine(parent.expression.getText(), 140) + ")";
    }
  }
  return null;
}

/** The case labels of the switch this node sits in (a group of fall-through labels counts as all its labels). */
function labelsOf(node, root) {
  for (let child = node, parent = node.parent; parent && child !== root; child = parent, parent = parent.parent) {
    if (ts.isCaseClause(parent)) {
      const clauses = parent.parent.clauses;
      const strip = (c) => c.expression.getText().replace(/^["']|["']$/g, "");
      const labels = [strip(parent)];
      for (let i = clauses.indexOf(parent) - 1; i >= 0 && ts.isCaseClause(clauses[i]) && clauses[i].statements.length === 0; i--) labels.unshift(strip(clauses[i]));
      return labels;
    }
  }
  return [];
}

/**
 * Every refusal in `root` that depends on who is asking: each `permit(u, list)`
 * (resolved to roles when the list can be read) and each `ensure(condition,
 * message)` whose condition mentions roles, teams, scopes or the person's own
 * ID, or calls a helper that does. Plain data checks (`ensure(row, "Not
 * found")`) are left out.
 */
function findChecks(root, rel, reader, knownEnv = null) {
  const found = [];
  const arrows = localArrows(root);
  const gate = new Gate(reader, rel, arrows);
  const env = knownEnv || new Map([...userNames(root)].map((n) => [n, { kind: "user" }]));
  const visit = (node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const name = node.expression.text;
      if (name === "permit" && node.arguments.length >= 2) {
        found.push({
          kind: "permit",
          node,
          roles: reader.roleList(node.arguments[1], rel),
          listText: oneLine(node.arguments[1].getText(), 160),
          guard: guardOf(node, root),
          labels: labelsOf(node, root),
          line: lineOf(node),
        });
      } else if (name === "ensure" && node.arguments.length >= 1 && gate.mentionsGate(node.arguments[0])) {
        found.push({
          kind: "ensure",
          node,
          cond: node.arguments[0],
          condText: oneLine(node.arguments[0].getText()),
          message: reader.text(node.arguments[1], rel),
          passes: gate.buckets(node.arguments[0], env),
          guard: guardOf(node, root),
          labels: labelsOf(node, root),
          line: lineOf(node),
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(root);
  found.arrows = arrows;
  return found;
}

/** A check as a plain item for the page. */
function checkItem(check) {
  if (check.kind === "permit")
    return { kind: "permit", roles: check.roles ? sortRoles([...check.roles, ADMIN]) : null, listText: check.listText, guard: check.guard, labels: check.labels, line: check.line };
  return { kind: "ensure", cond: check.condText, message: check.message, passes: check.passes, guard: check.guard, labels: check.labels, line: check.line };
}

// ---------------------------------------------------------------------------
// The opening check of a handler
// ---------------------------------------------------------------------------

/**
 * The checks every caller passes before a handler reads anything: statements
 * at the top of the handler (inside its `try`, and inside `if (staff)` when
 * `staff` is the signed-in member of staff). Checks deeper inside, which only
 * some requests reach, are counted but not used.
 */
function openingGate(handler, rel, reader) {
  const users = userNames(handler);
  const env = new Map([...users].map((n) => [n, { kind: "user" }]));
  const gate = new Gate(reader, rel, localArrows(handler));
  const steps = [];
  const scan = (statements) => {
    for (const st of statements) {
      if (ts.isVariableStatement(st)) {
        for (const d of st.declarationList.declarations)
          if (ts.isIdentifier(d.name) && d.initializer && !users.has(d.name.text)) env.set(d.name.text, { kind: "expr", node: d.initializer, env });
      } else if (ts.isExpressionStatement(st) && ts.isCallExpression(st.expression) && ts.isIdentifier(st.expression.expression)) {
        const call = st.expression;
        if (call.expression.text === "permit" && call.arguments.length >= 2) steps.push({ kind: "permit", node: call, roles: reader.roleList(call.arguments[1], rel) });
        else if (call.expression.text === "ensure" && call.arguments.length >= 1) steps.push({ kind: "ensure", node: call, cond: call.arguments[0] });
      } else if (ts.isTryStatement(st)) scan(st.tryBlock.statements);
      else if (ts.isIfStatement(st) && ts.isIdentifier(unwrap(st.expression)) && users.has(unwrap(st.expression).text))
        scan(ts.isBlock(st.thenStatement) ? st.thenStatement.statements : [st.thenStatement]);
    }
  };
  if (handler.body && ts.isBlock(handler.body)) scan(handler.body.statements);
  const top = new Set(steps.map((s) => s.node));
  const checks = findChecks(handler, rel, reader, env);
  return { steps, env, checks, deeper: checks.filter((c) => !top.has(c.node)), gate };
}

/** For one imagined person: "allow", "refuse" or "unknown" at the opening check of a handler. */
function passesOpening(opening, probe) {
  let unsure = false;
  for (const step of opening.steps) {
    if (step.kind === "permit") {
      if (!step.roles) {
        unsure = true;
        continue;
      }
      if (!probe.roles.some((r) => r === ADMIN || step.roles.includes(r))) return "refuse";
      continue;
    }
    const verdict = opening.gate.bool(step.cond, opening.env, probe);
    if (verdict === false) return "refuse";
    if (verdict === UNKNOWN && opening.gate.mentionsGate(step.cond)) unsure = true;
  }
  if (unsure) return "unknown";
  // No check at the top, but checks in branches below: the handler decides further in.
  if (!opening.steps.length && opening.deeper.length) return "unknown";
  return "allow";
}

// ---------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------

/** Cases that make a tab depend on the person's records; each is tried, nothing is assumed. */
const dataCases = [
  { id: "sent-an-account", words: "a client account has been sent to them", context: () => ({ accounts: [{ coordinator_id: "someone-else" }] }) },
  { id: "named-on-account", words: "they are written on a client account as its coordinator", context: (id) => ({ accounts: [{ coordinator_id: id }] }) },
  { id: "runs-service-group", words: "they coordinate a group that sits under the Service Team", context: (id) => ({ groups: [{ coordinator: id, supervisor_team: "Service Team" }] }) },
  { id: "runs-other-group", words: "they coordinate a group that sits under another team", context: (id) => ({ groups: [{ coordinator: id, supervisor_team: "Target Team" }] }) },
];

/** The tab names, from the console's own `nav` list. */
function tabLabels(sources) {
  const labels = new Map();
  const visit = (n) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === "nav" && n.initializer) {
      const list = unwrap(n.initializer);
      if (ts.isArrayLiteralExpression(list))
        for (const el of list.elements) if (ts.isArrayLiteralExpression(el) && ts.isStringLiteralLike(el.elements[0]) && ts.isStringLiteralLike(el.elements[1])) labels.set(el.elements[0].text, el.elements[1].text);
    }
    ts.forEachChild(n, visit);
  };
  visit(sources.file(CONSOLE_FILE));
  return labels;
}

export function buildTabs(sources = new Sources()) {
  const labels = tabLabels(sources);
  const labelOf = (id) => labels.get(id) || id;
  const sectionOf = new Map(tabSections.flatMap((s) => s.tabs.map((t) => [t, s.label])));
  const roles = [];
  for (const role of allRoles) {
    const byTeam = TEAMS.map((team) => ({ team, tabs: tabsFor(person([role], team), {}) }));
    const base = byTeam[0].tabs;
    const gains = new Map();
    for (const c of dataCases) {
      for (const { team, tabs } of byTeam) {
        const user = person([role], team);
        const extra = tabsFor(user, c.context(user.id)).filter((t) => !tabs.includes(t));
        if (!extra.length) continue;
        const key = `${c.id}|${extra.join(",")}`;
        if (!gains.has(key)) gains.set(key, { when: c.words, tabs: extra, teams: [] });
        gains.get(key).teams.push(team);
      }
    }
    const demo = tabsFor({ ...person([role]), id: "DEMO-probe" }, {});
    roles.push({
      role,
      byTeam: byTeam.map(({ team, tabs }) => ({
        team,
        tabs,
        differs: team !== null && tabs.join() !== base.join(),
        adds: tabs.filter((t) => !base.includes(t)),
        drops: base.filter((t) => !tabs.includes(t)),
      })),
      dataGains: [...gains.values()].map((g) => ({ ...g, anyTeam: g.teams.length === TEAMS.length })),
      demoHidden: base.filter((t) => !demo.includes(t)),
    });
  }
  const tabs = tabIds.map((id) => {
    const seenBy = [];
    for (const r of roles) {
      const teamsWith = r.byTeam.filter((b) => b.tabs.includes(id)).map((b) => b.team);
      const gainsFor = r.dataGains.filter((g) => g.tabs.includes(id));
      if (teamsWith.length === TEAMS.length) seenBy.push({ role: r.role, always: true, how: "" });
      else if (teamsWith.length || gainsFor.length) {
        const how = [];
        if (teamsWith.length) how.push(`on ${teamWords(teamsWith)}`);
        for (const g of gainsFor) how.push(`when ${g.when}`);
        seenBy.push({ role: r.role, always: false, how: how.join("; or ") });
      }
    }
    return { id, label: labelOf(id), section: sectionOf.get(id) || "", seenBy, hiddenFromDemo: roles.filter((r) => r.demoHidden.includes(id)).map((r) => r.role) };
  });
  return { roles, tabs, labelOf, sectionOf };
}

// ---------------------------------------------------------------------------
// The action route
// ---------------------------------------------------------------------------

/** The prefix a name is grouped under: `session_cancel` -> `session`. */
const prefixOf = (name) => name.split("_")[0];

const prefixHeadings = {
  session: "Session actions",
  account: "Account actions",
  group: "Group actions",
  student: "Student actions",
  policy: "Policy actions",
  task: "Task actions",
  case: "Case actions",
  fx: "Exchange-rate actions",
  service: "Service review actions",
};

function exportedFunction(sf, name) {
  for (const st of sf.statements) {
    if (ts.isFunctionDeclaration(st) && st.name?.text === name) return st;
    if (ts.isVariableStatement(st))
      for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name) && d.name.text === name && isFunctionNode(d.initializer)) return d.initializer;
  }
  return null;
}

/** Checks made inside a function this body hands the caller to (`policyChecks(u, key)`), found one step away. */
function delegatedChecks(body, rel, sources, reader) {
  const out = [];
  const table = sources.symbols(rel);
  const seenCalls = new Set();
  const visit = (n) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.arguments.length && ts.isIdentifier(unwrapAwait(n.arguments[0])) && unwrapAwait(n.arguments[0]).text === "u") {
      const name = n.expression.text;
      const imp = table.imports.get(name);
      if (imp && !seenCalls.has(name)) {
        seenCalls.add(name);
        const target = sources.resolve(rel, imp.spec);
        const fn = target && sources.symbols(target).functions.get(imp.imported);
        if (fn) for (const c of findChecks(fn, target, reader)) if (c.kind === "permit") out.push({ ...checkItem(c), via: `${name} in ${target}` });
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(body);
  return out;
}

export function buildActions(sources = new Sources(), reader = new Reader(sources)) {
  const rel = OPERATIONS_ROUTE;
  const sf = sources.file(rel);
  const post = exportedFunction(sf, "POST");
  if (!post) throw new Error(`${rel} no longer exports POST.`);
  // The switch on the action name: the one with the most cases inside POST.
  let sw = null;
  const findSwitch = (n) => {
    if (ts.isSwitchStatement(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "action" && (!sw || n.caseBlock.clauses.length > sw.caseBlock.clauses.length)) sw = n;
    ts.forEachChild(n, findSwitch);
  };
  findSwitch(post);
  if (!sw) throw new Error(`${rel} no longer switches on the action name.`);
  const actionText = sw.expression.getText();

  const demoList = (() => {
    const init = sources.symbols(rel).consts.get("demoActions");
    const v = init && reader.value(init, rel);
    return Array.isArray(v) ? new Set(v) : new Set();
  })();

  // Actions the preamble refuses as retired: ensure(!["a","b"].includes(x.action), "...").
  const retired = [];
  const findRetired = (n) => {
    if (isCallTo(n, "ensure") && n.arguments.length >= 1 && n.getStart() < sw.getStart()) {
      const cond = unwrap(n.arguments[0]);
      if (ts.isPrefixUnaryExpression(cond) && cond.operator === ts.SyntaxKind.ExclamationToken) {
        const call = unwrap(cond.operand);
        if (ts.isCallExpression(call) && ts.isPropertyAccessExpression(call.expression) && call.expression.name.text === "includes" && call.arguments[0]?.getText() === actionText) {
          const list = reader.value(call.expression.expression, rel);
          if (Array.isArray(list)) retired.push({ names: list, message: reader.text(n.arguments[1], rel) });
        }
      }
    }
    ts.forEachChild(n, findRetired);
  };
  findRetired(post);
  const retiredNames = new Set(retired.flatMap((r) => r.names));

  // Actions handled before the switch.
  const preamble = [];
  const findPreamble = (n) => {
    if (ts.isIfStatement(n) && n.getStart() < sw.getStart()) {
      const cond = unwrap(n.expression);
      if (ts.isBinaryExpression(cond) && cond.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken && cond.left.getText() === actionText && ts.isStringLiteralLike(cond.right)) {
        const calls = new Set();
        const messages = [];
        const scan = (m) => {
          if (ts.isCallExpression(m) && ts.isIdentifier(m.expression)) {
            if (["actor", "identity", "currentStudent"].includes(m.expression.text)) calls.add(m.expression.text);
            if (m.expression.text === "ensure") {
              const message = reader.text(m.arguments[1], rel);
              if (message) messages.push({ message, cond: gateWords.test(m.arguments[0].getText()) ? oneLine(m.arguments[0].getText()) : null });
            }
          }
          ts.forEachChild(m, scan);
        };
        scan(n.thenStatement);
        preamble.push({ name: cond.right.text, signedInOnly: calls.has("identity") && !calls.has("actor"), line: lineOf(n), messages, demo: demoList.has(cond.right.text) });
      }
    }
    ts.forEachChild(n, findPreamble);
  };
  findPreamble(post);

  // The cases: labels that fall through share the body of the next case that has one.
  const rows = [];
  const arrows = new Map();
  let pending = [];
  for (const clause of sw.caseBlock.clauses) {
    if (!ts.isCaseClause(clause)) continue;
    pending.push(clause.expression.getText().replace(/^["']|["']$/g, ""));
    if (!clause.statements.length) continue;
    const labels = pending;
    pending = [];
    const bodyNode = clause.statements.length === 1 && ts.isBlock(clause.statements[0]) ? clause.statements[0] : clause;
    const stmts = ts.isBlock(bodyNode) ? bodyNode.statements : clause.statements;
    const first = stmts[0];
    const firstIsPermit = first && ts.isExpressionStatement(first) && isCallTo(first.expression, "permit");
    const row = { labels, heading: null, demo: labels.map((l) => demoList.has(l)), retired: labels.every((l) => retiredNames.has(l)), line: lineOf(clause) };
    const checks = findChecks(bodyNode, rel, reader);
    for (const [name, fn] of checks.arrows) arrows.set(name, fn);
    if (firstIsPermit) {
      const listNode = first.expression.arguments[1];
      const roles = reader.roleList(listNode, rel);
      const later = checks.filter((c) => c.node !== first.expression).map(checkItem);
      if (roles) Object.assign(row, { kind: "roles", roles: sortRoles([...roles, ADMIN]), listText: oneLine(listNode.getText(), 160), also: later });
      else Object.assign(row, { kind: "condition", conditions: checks.map(checkItem) });
    } else if (checks.length) {
      Object.assign(row, { kind: "condition", conditions: checks.map(checkItem) });
    } else {
      const via = delegatedChecks(bodyNode, rel, sources, reader);
      if (via.length) Object.assign(row, { kind: "delegated", conditions: via });
      else Object.assign(row, { kind: "none", note: "No role check in the code: any member of staff, working on their own records." });
    }
    rows.push(row);
  }

  // Group the rows under headings by the first word of their names.
  const counts = new Map();
  for (const r of rows) if (!r.retired) for (const l of r.labels) counts.set(prefixOf(l), (counts.get(prefixOf(l)) || 0) + 1);
  for (const r of rows) {
    if (r.retired) r.heading = "Retired actions";
    else {
      const p = prefixOf(r.labels[0]);
      r.heading = (counts.get(p) || 0) >= 2 ? prefixHeadings[p] || `${p[0].toUpperCase()}${p.slice(1)} actions` : "Other actions";
    }
  }

  // Plain words for the helpers the conditions name.
  const sourcesOfHelpers = [ACCESS_FILE, SERVER_FILE, rel].filter((f) => sources.isFile(f));
  const helperNames = new Set();
  const allConditions = (r) => [...(r.conditions || []), ...(r.also || [])];
  for (const r of rows) for (const c of allConditions(r)) for (const m of String(c.cond || "").matchAll(/\b([A-Za-z_]\w*)\(/g)) helperNames.add(m[1]);
  const glossary = [];
  for (const name of [...helperNames].sort()) {
    let fn = arrows.get(name);
    let where = rel;
    if (!fn)
      for (const f of sourcesOfHelpers) {
        fn = sources.symbols(f).functions.get(name);
        if (fn) {
          where = f;
          break;
        }
      }
    // Only helpers that decide who may do something; a query helper such as stmt is no part of the rule.
    if (fn && gateWords.test(fn.getText())) glossary.push({ name, where, comment: commentAbove(fn), code: oneLine(fn.getText(), 320) });
  }
  return { rows, preamble, retired, glossary, demoActions: [...demoList], file: rel };
}

// ---------------------------------------------------------------------------
// Every other route
// ---------------------------------------------------------------------------

const handlerMethods = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);

/** The reasons tests/route-gates.test.mjs gives for routes that are open on purpose, read from that file. */
function openRoutes(sources, reader) {
  if (!sources.isFile(GATE_TEST_FILE)) return new Map();
  const init = sources.symbols(GATE_TEST_FILE).consts.get("openOnPurpose");
  const v = init && reader.value(init, GATE_TEST_FILE);
  return new Map(v && typeof v === "object" ? Object.entries(v).filter(([, reason]) => typeof reason === "string") : []);
}

/** The exported request handlers of a route file, the way tests/route-gates.test.mjs reads them. */
function handlersOf(sources, rel) {
  const sf = sources.file(rel);
  const table = sources.symbols(rel);
  const out = [];
  for (const st of sf.statements) {
    const exported = st.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    if (!exported) continue;
    if (ts.isFunctionDeclaration(st) && st.name && handlerMethods.has(st.name.text)) out.push({ method: st.name.text, node: st });
    else if (ts.isVariableStatement(st))
      for (const d of st.declarationList.declarations) {
        if (!ts.isIdentifier(d.name) || !handlerMethods.has(d.name.text) || !d.initializer) continue;
        const init = unwrap(d.initializer);
        const node = ts.isIdentifier(init) && table.functions.has(init.text) ? table.functions.get(init.text) : init;
        out.push({ method: d.name.text, node });
      }
  }
  return out;
}

/** The functions of the same file a node calls, directly or through each other. */
function reachableFunctions(node, rel, sources) {
  const table = sources.symbols(rel);
  const seen = new Set();
  const nodes = [];
  const walk = (from) => {
    const called = new Set();
    const visit = (n) => {
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) called.add(n.expression.text);
      ts.forEachChild(n, visit);
    };
    visit(from);
    for (const name of called) {
      if (seen.has(name) || !table.functions.has(name)) continue;
      seen.add(name);
      nodes.push({ name, node: table.functions.get(name) });
      walk(table.functions.get(name));
    }
  };
  walk(node);
  return nodes;
}

const callerWords = { actor: "a member of staff", currentStudent: "a student", identity: "anyone signed in" };

export function buildRoutes(sources = new Sources(), reader = new Reader(sources)) {
  const open = openRoutes(sources, reader);
  const routes = [];
  for (const rel of findRouteFiles(sources)) {
    const underApp = rel.replace(/^app\//, "");
    const url = "/" + underApp.replace(/\/route\.(ts|tsx|js|mjs)$/, "");
    const handlers = handlersOf(sources, rel).map(({ method, node }) => {
      const reachable = reachableFunctions(node, rel, sources);
      const scope = [node, ...reachable.map((r) => r.node)];
      const calls = new Set();
      for (const n of scope) {
        const visit = (x) => {
          if (ts.isCallExpression(x) && ts.isIdentifier(x.expression) && x.expression.text in callerWords) calls.add(x.expression.text);
          ts.forEachChild(x, visit);
        };
        visit(n);
      }
      const opening = node.body && ts.isBlock(node.body) ? openingGate(node, rel, reader) : null;
      const checks = [];
      const seenNodes = new Set();
      scope.forEach((n, i) => {
        // The handler's own checks are read with what its first lines declare (`scope`, `staff`), so a condition on them can be followed.
        for (const c of i === 0 && opening ? opening.checks : findChecks(n, rel, reader)) {
          if (seenNodes.has(c.node)) continue;
          seenNodes.add(c.node);
          checks.push({ ...checkItem(c), where: i === 0 ? null : reachable[i - 1].name });
        }
      });
      let reads = null;
      if (opening) {
        reads = {};
        for (const role of allRoles) reads[role] = Object.fromEntries(TEAMS.map((team) => [team ?? "none", passesOpening(opening, person([role], team))]));
      }
      return {
        method,
        callers: [...calls].map((c) => callerWords[c]),
        checks,
        reads,
        openingChecks: opening ? opening.steps.length : 0,
        deeperChecks: opening ? opening.deeper.length : 0,
        takesActions: rel === OPERATIONS_ROUTE && method === "POST",
      };
    });
    routes.push({ file: rel, route: underApp, url, openReason: open.get(underApp) || null, handlers });
  }
  return routes;
}

// ---------------------------------------------------------------------------
// Tabs against the server
// ---------------------------------------------------------------------------

/** Routes every screen may reach for something other than its own data (files, search, sign-in), left out of the tie. */
const sharedRoutes = new Set(["files", "notifications", "search", "export", "auth", "operations"]);

/**
 * Which screens each tab mounts, read from the console (app/operations.tsx):
 * the `module === "tab"` branches and the components each one renders, and the
 * routes each of those components calls. A branch that only mounts components
 * (and wrappers such as Suspense) is a screen of its own; a branch with a page
 * of its own markup that also drops a component in is only a panel inside it.
 */
function tabScreens(sources) {
  const rel = CONSOLE_FILE;
  const sf = sources.file(rel);
  const components = new Map();
  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st) && st.importClause?.namedBindings && ts.isNamedImports(st.importClause.namedBindings)) {
      const file = sources.resolve(rel, st.moduleSpecifier.text);
      if (file && file.startsWith("app/")) for (const el of st.importClause.namedBindings.elements) components.set(el.name.text, { file, exported: (el.propertyName || el.name).text });
    }
    if (ts.isVariableStatement(st))
      for (const d of st.declarationList.declarations) {
        if (!ts.isIdentifier(d.name) || !d.initializer || !/lazy\(/.test(d.initializer.getText())) continue;
        const text = d.initializer.getText();
        const spec = /import\(\s*["']([^"']+)["']\s*\)/.exec(text)?.[1];
        const exported = /default:\s*\w+\.(\w+)/.exec(text)?.[1];
        const file = spec && sources.resolve(rel, spec);
        if (file && exported) components.set(d.name.text, { file, exported });
      }
  }
  const apiNames = (node) => {
    const names = new Set();
    const visit = (n) => {
      const text = ts.isStringLiteralLike(n) || ts.isTemplateHead(n) ? n.text : null;
      const name = text && /^\/api\/([a-z0-9-]+)/.exec(text)?.[1];
      if (name) names.add(name);
      ts.forEachChild(n, visit);
    };
    visit(node);
    return names;
  };
  const componentRoutes = (info) => {
    const fn = sources.symbols(info.file).functions.get(info.exported);
    if (!fn) return [];
    const nodes = [fn, ...reachableFunctions(fn, info.file, sources).map((r) => r.node)];
    return [...new Set(nodes.flatMap((n) => [...apiNames(n)]))].filter((n) => !sharedRoutes.has(n));
  };
  const mounts = [];
  const visit = (n) => {
    if (ts.isIfStatement(n)) {
      const tabs = [];
      const scanCond = (c) => {
        if (ts.isBinaryExpression(c) && c.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken && ts.isIdentifier(c.left) && c.left.text === "module" && ts.isStringLiteralLike(c.right)) tabs.push(c.right.text);
        ts.forEachChild(c, scanCond);
      };
      scanCond(n.expression);
      if (tabs.length) {
        const used = new Set();
        let thin = true;
        const scanJsx = (j) => {
          if (ts.isJsxAttribute(j)) return;
          if (ts.isJsxOpeningElement(j) || ts.isJsxSelfClosingElement(j)) {
            const tag = ts.isIdentifier(j.tagName) ? j.tagName.text : "";
            if (components.has(tag)) used.add(tag);
            else if (tag !== "Suspense" && tag !== "Fragment") thin = false;
          }
          ts.forEachChild(j, scanJsx);
        };
        scanJsx(n.thenStatement);
        for (const name of used) {
          const info = components.get(name);
          mounts.push({ tabs, condition: oneLine(n.expression.getText(), 120), onlyCoach: /\bonlyCoach\b/.test(n.expression.getText()), thin, component: info.exported, file: info.file, routes: componentRoutes(info) });
        }
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return mounts;
}

/** Whether a person holding these roles alone (on this team) sees a tab: yes, only with data, or no. */
function tabAccess(tabs, role, tab, team) {
  const row = tabs.roles.find((r) => r.role === role);
  if (row.byTeam.find((b) => b.team === team).tabs.includes(tab)) return "yes";
  return row.dataGains.some((g) => g.tabs.includes(tab) && g.teams.includes(team)) ? "with-data" : "no";
}

/** Whether this person sees a screen: through any tab that mounts it, under that mount's own condition. */
function seesScreen(tabs, screen, role, team) {
  let out = "no";
  for (const m of screen.mounts) {
    if (m.onlyCoach && !isOnlyCoach(person([role], team))) continue;
    for (const tab of m.tabs) {
      const a = tabAccess(tabs, role, tab, team);
      if (a === "yes") return "yes";
      if (a === "with-data") out = "with-data";
    }
  }
  return out;
}

export function buildDisagreements(sources = new Sources(), tabs = buildTabs(sources), routes = buildRoutes(sources)) {
  const mounts = tabScreens(sources);
  const byUrl = new Map(routes.map((r) => [r.route.replace(/^api\//, "").replace(/\/route\.\w+$/, ""), r]));
  // One screen is one component; it may be mounted by more than one tab.
  const screens = new Map();
  for (const m of mounts) {
    if (!m.routes.length) continue;
    const key = `${m.file}#${m.component}`;
    if (!screens.has(key)) screens.set(key, { component: m.component, file: m.file, routes: m.routes, mounts: [] });
    screens.get(key).mounts.push({ tabs: m.tabs, condition: m.condition, onlyCoach: m.onlyCoach, thin: m.thin });
  }
  const compared = [];
  for (const screen of screens.values()) {
    const isScreen = screen.mounts.some((m) => m.thin);
    const shownIn = [...new Set(screen.mounts.flatMap((m) => m.tabs))];
    for (const routeName of screen.routes) {
      const get = byUrl.get(routeName)?.handlers.find((h) => h.method === "GET");
      const entry = { screen, route: routeName, tabs: shownIn, isScreen, hiddenAllowed: new Map(), shownRefused: new Map(), unsure: new Map() };
      if (!get?.reads) {
        compared.push({ ...entry, verdict: "no-read", reason: `/api/${routeName} has no read of its own (it only takes writes), so there is nothing to compare.` });
        continue;
      }
      const addTo = (map, role, team) => {
        if (!map.has(role)) map.set(role, { teams: [] });
        map.get(role).teams.push(team);
      };
      for (const role of allRoles)
        for (const team of TEAMS) {
          const sees = seesScreen(tabs, screen, role, team);
          const server = get.reads[role][team ?? "none"];
          if (server === "unknown") addTo(entry.unsure, role, team);
          else if (sees === "no" && server === "allow") addTo(entry.hiddenAllowed, role, team);
          else if (sees !== "no" && server === "refuse") addTo(entry.shownRefused, role, team);
        }
      compared.push({
        ...entry,
        verdict: entry.hiddenAllowed.size || entry.shownRefused.size ? "differs" : entry.unsure.size ? "unsure" : "agrees",
        sees: Object.fromEntries(allRoles.map((role) => [role, TEAMS.some((team) => seesScreen(tabs, screen, role, team) !== "no")])),
        server: get.reads,
        opening: get.openingChecks,
        deeper: get.deeperChecks,
      });
    }
  }
  const tied = new Set(compared.filter((c) => c.isScreen).flatMap((c) => c.tabs));
  const untied = tabIds.filter((t) => !tied.has(t));
  return { compared, untied };
}

// ---------------------------------------------------------------------------
// The whole matrix
// ---------------------------------------------------------------------------

/** The per-person scopes the server reads, by name: scopes.includes("account-unlock") and the like. */
function scopeNames(sources) {
  const names = new Set();
  if (!sources.isFile(SERVER_FILE)) return [];
  const visit = (n) => {
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "includes" && n.expression.expression.getText() === "scopes" && ts.isStringLiteralLike(n.arguments[0])) names.add(n.arguments[0].text);
    ts.forEachChild(n, visit);
  };
  visit(sources.file(SERVER_FILE));
  return [...names];
}

const countNames = (rows, kind) => rows.filter((r) => r.kind === kind).reduce((n, r) => n + r.labels.length, 0);

export function buildMatrix(root = defaultRoot) {
  const sources = new Sources(root);
  const reader = new Reader(sources);
  const tabs = buildTabs(sources);
  const actions = buildActions(sources, reader);
  const routes = buildRoutes(sources, reader);
  const disagreements = buildDisagreements(sources, tabs, routes);
  const live = actions.rows.filter((r) => !r.retired);
  const summary = {
    roles: allRoles.length,
    tabs: tabIds.length,
    actionRows: actions.rows.length,
    actionLabels: actions.rows.reduce((n, r) => n + r.labels.length, 0),
    // Counted by action name, so the five numbers add up to actionLabels. Some names share one body, hence one check.
    byRoles: countNames(live, "roles"),
    byCondition: countNames(live, "condition"),
    delegated: countNames(live, "delegated"),
    noCheck: countNames(live, "none"),
    retired: actions.rows.filter((r) => r.retired).reduce((n, r) => n + r.labels.length, 0),
    liveChecks: live.length,
    routes: routes.length,
    differences: disagreements.compared.filter((c) => c.isScreen && c.verdict === "differs").length,
    panelDifferences: disagreements.compared.filter((c) => !c.isScreen && c.verdict === "differs").length,
  };
  return { tabs, actions, routes, disagreements, scopes: scopeNames(sources), summary };
}

// ---------------------------------------------------------------------------
// Writing it out: one document, two formats
// ---------------------------------------------------------------------------

/** "Only A, B" or, when the list is everyone, "any member of staff". */
const onlyText = (list) => (list.length === allRoles.length ? "any member of staff" : `only ${list.join(", ")}`);

function teamNote(teams) {
  if (teams.length === TEAMS.length) return "";
  return ` (only ${teams.map((t) => (t ? "on the " + t : "with no team")).join(" or ")})`;
}

/** Each check as plain lines: what it says, then (when the code allows) who passes it. `prefix` goes before the first line of each. */
function checkLines(items, prefix = () => "") {
  const out = [];
  for (const c of items) {
    const when = c.guard ? `When \`${c.guard}\`: ` : "";
    const lead = prefix(c);
    if (c.kind === "permit") out.push(`${lead}${when}${c.roles ? onlyText(c.roles) : "a role list the page cannot read: `" + c.listText + "`"}`);
    else {
      out.push(`${lead}${when}${c.message ? c.message + " " : ""}Condition: \`${c.cond}\``);
      if (c.passes) out.push(passText(c.passes));
    }
  }
  return out;
}

export function buildDocument(matrix) {
  const { tabs, actions, routes, disagreements, summary } = matrix;
  const doc = [];
  const h = (level, text) => doc.push({ type: "h", level, text });
  const p = (text) => doc.push({ type: "p", text });
  const ul = (items) => doc.push({ type: "ul", items });
  const table = (head, rows) => doc.push({ type: "table", head, rows });
  const liveRows = actions.rows.filter((r) => !r.retired);

  h(1, "Who may see and do what in DEPI Operations");
  p("This page is built from the source code by `scripts/access-matrix.mjs`. It reads the code only, and it is built again after any change to who may do what, so it is never older than the code.");
  ul([
    `${summary.roles} staff roles, ${summary.tabs} tabs, ${summary.actionLabels} actions in the main action route (${summary.actionRows} separate checks, because some actions share one), ${summary.routes} routes.`,
    `Counted by action name: ${summary.byRoles} name a list of roles, ${summary.byCondition} are decided by a condition, ${summary.delegated} ${summary.delegated === 1 ? "is" : "are"} checked inside a helper function, ${summary.noCheck} ${summary.noCheck === 1 ? "has" : "have"} no role check, and ${summary.retired} ${summary.retired === 1 ? "is" : "are"} retired and refused before ${summary.retired === 1 ? "it runs" : "they run"}.`,
    `${plural(summary.differences, "screen where", "screens where")} a tab and its server route disagree (section 4).`,
  ]);
  h(2, "How to read this page");
  ul([
    `Roles are ${allRoles.join(", ")}. A person may hold more than one. Each table shows a role held alone unless it says otherwise.`,
    "Some rules look at a person's team. Two team names act as conditions: the Service Team and the Target Team. Where a team changes the answer, the page says so.",
    `Operations Systems / Admin passes every role check written as a list of roles ("permit"), by design. It is listed in every such row.` +
      (matrix.scopes.length ? ` Some actions look at a per-person scope instead of a role (${matrix.scopes.join(", ")}) or at who owns the record.` : ""),
    'Where the page says "decided by a condition" it quotes the code and does not guess. Beside a quoted condition it may add "From the code", which says who passes when every step of the condition could be followed; "depends on the record or the person" means the condition also looks at the record or a scope, which the page cannot know.',
  ]);

  // 1. Tabs
  h(2, "1. Tabs by role");
  p("What the side menu shows each role, held alone, taken from the same function the console uses. A tab that depends on a person's records says so.");
  const sectionsOf = (list) => tabSections.map((s) => ({ s, shown: s.tabs.filter((t) => list.includes(t)) })).filter((x) => x.shown.length).map((x) => `${x.s.label}: ${x.shown.map(tabs.labelOf).join(", ")}`);
  const names = (ids) => ids.map(tabs.labelOf).join(", ");
  for (const r of tabs.roles) {
    h(3, r.role);
    const items = [{ text: "With no team, sees:", items: r.byTeam[0].tabs.length ? sectionsOf(r.byTeam[0].tabs) : ["No tabs."] }];
    for (const t of r.byTeam.slice(1)) {
      if (!t.differs) continue;
      const change = [t.adds.length ? `adds ${names(t.adds)}` : "", t.drops.length ? `removes ${names(t.drops)}` : ""].filter(Boolean).join(" and ");
      items.push({ text: `On the ${t.team}, ${change}. The full list there:`, items: sectionsOf(t.tabs) });
    }
    if (r.byTeam.slice(1).every((t) => !t.differs)) items.push("The team does not change this role's tabs.");
    for (const g of r.dataGains) items.push(`Also sees ${names(g.tabs)} when ${g.when}${g.anyTeam ? "" : ` (for someone on ${teamWords(g.teams)}; on the other teams it changes nothing)`}.`);
    if (!r.dataGains.length) items.push("No tab depends on this role's records.");
    if (r.demoHidden.length) items.push(`Hidden from this role's demo sign-in: ${names(r.demoHidden)}.`);
    ul(items);
  }
  h(3, "Each tab and who sees it");
  table(
    ["Section", "Tab", "Who sees it (each role held alone)", "Hidden from the demo sign-in of"],
    tabs.tabs.map((t) => [
      [t.section],
      [`${t.label} (\`${t.id}\`)`],
      [t.seenBy.length ? t.seenBy.map((s) => (s.always ? s.role : `${s.role} (${s.how})`)).join("; ") : "Nobody holding one role alone"],
      [t.hiddenFromDemo.length ? t.hiddenFromDemo.join(", ") : "-"],
    ]),
  );

  // 2. Actions
  h(2, "2. Actions by role");
  p(`Every action of the main action route (${actions.file}), by the roles it allows. A row with several action names shares one check, because the code runs the same body for all of them.`);
  const demoText = (row) => (row.demo.every(Boolean) ? "Yes" : row.demo.some(Boolean) ? row.labels.filter((_, i) => row.demo[i]).map((l) => `\`${l}\``).join(", ") : "No");
  const headingOrder = [];
  for (const row of actions.rows) if (!headingOrder.includes(row.heading)) headingOrder.push(row.heading);
  headingOrder.sort((a, b) => (a === "Retired actions") - (b === "Retired actions") || (a === "Other actions") - (b === "Other actions"));
  const limited = (lines, max = 8) => (lines.length > max ? [...lines.slice(0, max), `... and ${lines.length - max} more checks in the code.`] : lines);
  for (const heading of headingOrder) {
    h(3, heading);
    table(
      ["Action", "Who may do it", "Demo sign-in may try it"],
      actions.rows
        .filter((r) => r.heading === heading)
        .map((r) => {
          let who;
          if (r.kind === "roles") who = [rolesText(r.roles), ...(r.also.length ? limited(checkLines(r.also, () => "Also inside: ")) : [])];
          else if (r.kind === "condition") who = ["Decided by a condition:", ...limited(checkLines(r.conditions))];
          else if (r.kind === "delegated") who = ["Checked inside a helper: " + [...new Set(r.conditions.map((c) => c.via))].join(", "), ...checkLines(r.conditions)];
          else who = [r.note];
          if (r.retired) who.push("Retired: the code refuses it before this check is reached.");
          return [r.labels.map((l) => `\`${l}\``), who, [demoText(r)]];
        }),
    );
  }
  h(3, "Handled before the switch");
  table(
    ["Action", "What the code checks"],
    actions.preamble.map((a) => [
      [`\`${a.name}\``],
      [
        a.signedInOnly ? "Anyone signed in may ask; the code then refuses unless the workspace is new." : "A member of staff.",
        ...a.messages.map((m) => (m.cond ? `${m.message} Condition: \`${m.cond}\`` : m.message)),
        `Demo sign-in may try it: ${a.demo ? "yes" : "no"}.`,
      ],
    ]),
  );
  h(3, "Refused as retired");
  table(
    ["Actions", "What the person is told"],
    actions.retired.map((r) => [r.names.map((n) => `\`${n}\``), [r.message || "-"]]),
  );
  h(3, "Words used in the conditions");
  p("Helpers the quoted conditions call, each with the comment and code written next to it.");
  ul(actions.glossary.map((g) => `\`${g.name}\` (${g.where}): ${g.comment ? g.comment + " " : ""}Code: \`${g.code}\``));
  h(3, "Quick view: what each role may do");
  p("Only the actions whose check is a role list. Everything decided by a condition is in the tables above.");
  const conditional = liveRows.filter((r) => r.kind !== "roles").length;
  for (const role of allRoles) {
    const mine = liveRows.filter((r) => r.kind === "roles" && r.roles.includes(role));
    const parts = headingOrder
      .filter((x) => x !== "Retired actions")
      .map((x) => ({ x, list: mine.filter((r) => r.heading === x).flatMap((r) => r.labels) }))
      .filter((g) => g.list.length)
      .map((g) => ({ text: `${g.x}:`, items: [g.list.map((l) => `\`${l}\``).join(", ")] }));
    doc.push({ type: "h", level: 4, text: `${role}: ${mine.reduce((n, r) => n + r.labels.length, 0)} actions by role list` });
    ul([...parts, `A further ${plural(conditional, "check is", "checks are")} decided by a condition and not listed here.`]);
  }

  // 3. Other routes
  h(2, "3. Other routes");
  p("Every route file under app/, each exported handler, how it knows who is calling, and every role check found in it (including in functions of the same file that it calls). Where no role check is found it says so. The action route is described in section 2.");
  table(
    ["Route", "Handler", "Who is calling", "Role checks"],
    routes.flatMap((r) =>
      r.handlers.map((hd, i) => {
        const caller = r.openReason
          ? [`Open on purpose: ${r.openReason}`, ...(hd.callers.length ? [`It also asks for ${hd.callers.join(" or ")}.`] : [])]
          : hd.callers.length
            ? [hd.callers.join(", or ")]
            : ["The code does not ask who is calling."];
        const checks = [];
        if (hd.takesActions) checks.push("Each action has its own check: see section 2.");
        else
          for (const c of hd.checks)
            checks.push(...checkLines([c], (x) => (x.labels?.length ? `Action ${x.labels.map((l) => "`" + l + "`").join(", ")}: ` : "") + (c.where ? `in ${c.where}: ` : "")));
        if (!checks.length) checks.push(r.openReason ? "-" : hd.callers.includes("a member of staff") ? "No role check: any staff member, limited to their own records." : "No staff role check: the caller is a student, limited to their own records.");
        return [i === 0 ? [`\`${r.url}\``, r.file] : [""], [hd.method], caller, checks];
      }),
    ),
  );

  // 4. Disagreements
  h(2, "4. Tabs and server that disagree");
  p("For each tab whose screen reads one main route of its own, the roles that see the tab (each held alone) against the roles the route's read lets in. Administrators pass every role-list check, so a difference that only involves them is listed apart.");
  const screens = disagreements.compared.filter((c) => c.isScreen);
  const panels = disagreements.compared.filter((c) => !c.isScreen);
  const tabName = (c) => {
    const parts = c.screen.mounts.map((m) => `"${m.tabs.map(tabs.labelOf).join(" / ")}" tab${m.onlyCoach ? " of an account whose only role is Coach" : ""}`);
    return `The ${parts.join(" and the ")}`;
  };
  const differenceLines = (list) => {
    const lines = [];
    const adminOnly = [];
    for (const c of list) {
      const who = (map) => [...map.entries()].filter(([role]) => role !== ADMIN).map(([role, v]) => `${role}${teamNote(v.teams)}`);
      const hidden = who(c.hiddenAllowed || new Map());
      const shown = who(c.shownRefused || new Map());
      if (hidden.length) lines.push(`${tabName(c)} ${c.screen.mounts.length > 1 ? "are" : "is"} hidden from ${hidden.join(", ")}, but the server lets ${hidden.length > 1 ? "them" : "that role"} read \`/api/${c.route}\`.`);
      if (shown.length) lines.push(`${tabName(c)} ${c.screen.mounts.length > 1 ? "are" : "is"} shown to ${shown.join(", ")}, but \`/api/${c.route}\` refuses ${shown.length > 1 ? "them" : "that role"}.`);
      if (c.hiddenAllowed?.has(ADMIN)) adminOnly.push(`${tabName(c)} ${c.screen.mounts.length > 1 ? "are" : "is"} hidden from administrators, but \`/api/${c.route}\` lets them in (they pass every role-list check).`);
      if (c.shownRefused?.has(ADMIN)) adminOnly.push(`${tabName(c)} ${c.screen.mounts.length > 1 ? "are" : "is"} shown to administrators, but \`/api/${c.route}\` refuses them.`);
      if (c.unsure?.size) lines.push(`Cannot tell for ${[...c.unsure.keys()].join(", ")}: the check on \`/api/${c.route}\` (${tabName(c).toLowerCase()}) is a condition the page cannot follow.`);
    }
    return { lines, adminOnly };
  };
  const found = differenceLines(screens);
  if (found.lines.length) ul(found.lines);
  else p("No differences found for the screens that could be compared.");
  if (found.adminOnly.length) {
    h(3, "Differences that are only the administrators' pass-everything rule");
    ul(found.adminOnly);
  }
  const compareRows = (list) =>
    list.map((c) => {
      const see = allRoles.filter((r) => c.sees?.[r]);
      const lets = c.server ? allRoles.filter((r) => Object.values(c.server[r]).some((v) => v === "allow")) : [];
      const unsure = c.server ? allRoles.filter((r) => Object.values(c.server[r]).some((v) => v === "unknown")) : [];
      const verdict = { agrees: "Agree", differs: "Differ", unsure: "Cannot tell", "no-read": "Nothing to compare" }[c.verdict];
      return [
        [...new Set(c.screen.mounts.map((m) => m.tabs.map(tabs.labelOf).join(" / ") + (m.onlyCoach ? " (coach-only account)" : "")))],
        [`\`/api/${c.route}\``, `(${c.screen.component})`],
        [see.length ? see.join(", ") : "Nobody holding one role alone"],
        c.server ? [lets.length ? rolesText(lets) : "Nobody", ...(unsure.length ? [`Cannot tell: ${unsure.join(", ")}`] : [])] : ["-"],
        [verdict + (c.reason ? `: ${c.reason}` : "")],
      ];
    });
  h(3, "Screen by screen");
  table(["Tab", "Screen reads", "Roles that see the tab", "Roles the server lets in", "Verdict"], compareRows(screens));
  h(3, "Smaller panels inside a tab");
  p("These tabs draw most of their page from the general workspace load, and drop in one panel that reads a route of its own. A panel decides for itself whether to show, so a difference here is not an error unless the panel shows a refusal to someone. They are listed so none is missed.");
  const panelFound = differenceLines(panels);
  if (panelFound.lines.length) ul(panelFound.lines);
  table(["Tab", "Panel reads", "Roles that see the tab", "Roles the server lets in", "Verdict"], compareRows(panels));
  h(3, "Tabs not compared");
  p("These tabs have no screen of their own that reads a route of its own. Their content comes from the general workspace load (`/api/operations`), which every signed-in member of staff may read, limited to their own records. So the tab rule in section 1 is the only gate for the screen itself; there is no second server rule to compare it with, and the page does not guess one.");
  ul(disagreements.untied.map((t) => `${tabs.labelOf(t)} (\`${t}\`)`));
  return doc;
}

// ---------------------------------------------------------------------------
// Two formats from one document
// ---------------------------------------------------------------------------

const escapeMd = (cell) => cell.replace(/\|/g, "\\|");

export function renderMarkdown(doc) {
  const out = [];
  const list = (items, depth = 0) => {
    for (const item of items) {
      if (typeof item === "string") out.push(`${"  ".repeat(depth)}- ${item}`);
      else {
        out.push(`${"  ".repeat(depth)}- ${item.text}`);
        list(item.items, depth + 1);
      }
    }
  };
  for (const b of doc) {
    if (b.type === "h") out.push(`${"#".repeat(b.level)} ${b.text}`, "");
    else if (b.type === "p") out.push(b.text, "");
    else if (b.type === "ul") {
      list(b.items);
      out.push("");
    } else if (b.type === "table") {
      out.push(`| ${b.head.join(" | ")} |`, `| ${b.head.map(() => "---").join(" | ")} |`);
      for (const row of b.rows) out.push(`| ${row.map((cell) => escapeMd(cell.join("<br>")) || " ").join(" | ")} |`);
      out.push("");
    }
  }
  return out.join("\n");
}

const escapeHtml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const inline = (s) => escapeHtml(s).replace(/`([^`]+)`/g, "<code>$1</code>");
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export function renderHtml(doc) {
  const body = [];
  const toc = doc.filter((b) => b.type === "h" && b.level === 2);
  const list = (items) =>
    `<ul>${items.map((i) => (typeof i === "string" ? `<li>${inline(i)}</li>` : `<li>${inline(i.text)}${list(i.items)}</li>`)).join("")}</ul>`;
  const ids = new Map();
  const idFor = (text) => {
    const base = slug(text) || "section";
    const n = ids.get(base) || 0;
    ids.set(base, n + 1);
    return n ? `${base}-${n + 1}` : base;
  };
  for (const b of doc) {
    if (b.type === "h") {
      const id = b.level === 2 ? slug(b.text) : idFor(b.text);
      body.push(`<h${b.level} id="${id}">${inline(b.text)}</h${b.level}>`);
      if (b.level === 1) body.push(`<nav aria-label="Sections"><ul>${toc.map((t) => `<li><a href="#${slug(t.text)}">${inline(t.text)}</a></li>`).join("")}</ul></nav>`);
    } else if (b.type === "p") body.push(`<p>${inline(b.text)}</p>`);
    else if (b.type === "ul") body.push(list(b.items));
    else if (b.type === "table") {
      body.push(
        `<div class="scroll"><table><thead><tr>${b.head.map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>` +
          b.rows.map((row) => `<tr>${row.map((cell, i) => `<td data-label="${escapeHtml(b.head[i])}">${cell.map((l) => `<div>${inline(l)}</div>`).join("")}</td>`).join("")}</tr>`).join("") +
          `</tbody></table></div>`,
      );
    }
  }
  const title = doc.find((b) => b.type === "h" && b.level === 1)?.text || "Access matrix";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  body { font: 16px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; margin: 0 auto; max-width: 1100px; padding: 1rem; color: #1a1a1a; background: #fff; }
  h1 { font-size: 1.6rem; margin: .5rem 0 1rem; }
  h2 { font-size: 1.3rem; margin: 2rem 0 .5rem; border-bottom: 2px solid #ddd; padding-bottom: .25rem; }
  h3 { font-size: 1.05rem; margin: 1.5rem 0 .4rem; }
  h4 { font-size: .98rem; margin: 1rem 0 .3rem; }
  code { background: #f1f1f1; padding: 0 .25em; border-radius: 3px; font-size: .9em; overflow-wrap: anywhere; }
  nav ul { padding-left: 1.2rem; }
  li { margin: .15rem 0; overflow-wrap: anywhere; }
  .scroll { overflow-x: auto; }
  table { border-collapse: collapse; width: 100%; font-size: .92rem; }
  th, td { border: 1px solid #ccc; padding: .35rem .5rem; text-align: left; vertical-align: top; }
  th { background: #f4f4f4; }
  td div { margin: 0 0 .2rem; overflow-wrap: anywhere; }
  @media (max-width: 720px) {
    body { padding: .6rem; }
    table, thead, tbody, tr, th, td { display: block; }
    thead { position: absolute; left: -9999px; }
    tr { border: 1px solid #bbb; border-radius: 6px; margin: 0 0 .7rem; padding: .3rem .5rem; }
    td { border: 0; padding: .25rem 0; }
    td::before { content: attr(data-label); display: block; font-weight: 600; font-size: .78rem; color: #555; }
  }
</style>
</head>
<body>
${body.join("\n")}
</body>
</html>
`;
}

export function summaryLine(matrix, out) {
  const s = matrix.summary;
  return `access-matrix: ${s.roles} roles, ${s.tabs} tabs, ${s.actionLabels} actions (${s.byRoles} by role list, ${s.byCondition} by condition, ${s.delegated} in a helper, ${s.noCheck} unchecked, ${s.retired} retired), ${s.routes} routes, ${s.differences} screens where tab and server differ -> ${out}`;
}

// ---------------------------------------------------------------------------
// The command line
// ---------------------------------------------------------------------------

function main(argv) {
  const at = argv.indexOf("--out");
  const out = at >= 0 ? argv[at + 1] : null;
  if (!out) {
    console.error("Usage: node --experimental-strip-types scripts/access-matrix.mjs --out <folder>");
    process.exit(1);
  }
  const folder = path.resolve(out);
  const matrix = buildMatrix();
  const doc = buildDocument(matrix);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "access-matrix.md"), renderMarkdown(doc), "utf8");
  fs.writeFileSync(path.join(folder, "access-matrix.html"), renderHtml(doc), "utf8");
  console.log(summaryLine(matrix, folder));
}

const here = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]).toLowerCase() === path.resolve(here).toLowerCase()) main(process.argv.slice(2));
