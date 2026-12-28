import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { createServer } from "vite";

import { exportModuleFor, mainContentId, pageToolbarTabs, showsPageToolbar, toastPosition } from "../lib/ui/shell.ts";
import { rowOpener } from "../lib/ui/row-opener.ts";
import { tabIds } from "../lib/domain/access.ts";

// The shell, its accessibility and the shared look (25 December 2026): the
// page toolbar only where it works, the toasts away from the sidebar, rows and
// file buttons the keyboard can use, colours that pass WCAG AA, and the page
// marked up with one <main>, a named <nav> and the open tab marked.

const root = fileURLToPath(new URL("..", import.meta.url));
const source = (file) => readFileSync(new URL("../" + file, import.meta.url), "utf8");
const vite = await createServer({
  appType: "custom",
  configFile: false,
  root,
  resolve: { alias: { "@": root } },
  server: { middlewareMode: true },
});
after(async () => {
  await vite.close();
});

// --- The page toolbar ------------------------------------------------------

// Every tab, and whether it carries the toolbar. A new tab fails here until
// someone says whether its list reads the toolbar's search.
const toolbarByTab = {
  home: false,
  dashboard: false,
  "round-report": false,
  "round-payments": false,
  "team-activity": false,
  program: false,
  work: true,
  weekly: false,
  students: true,
  progress: false,
  groups: true,
  sessions: true,
  coaches: false,
  accounts: true,
  "service-operations": false,
  gigs: true,
  opportunities: false,
  portal: false,
  "portal-qc": false,
  "coach-gigs": false,
  quality: true,
  "feedback-review": false,
  "attendance-check": false,
  "quality-reports": false,
  cases: true,
  reports: false,
  administration: false,
};

test("the page toolbar shows only on the tabs whose lists read it", () => {
  assert.deepEqual([...tabIds].sort(), Object.keys(toolbarByTab).sort(), "every tab is decided here");
  for (const tab of tabIds) assert.equal(showsPageToolbar(tab, false), toolbarByTab[tab], tab);
  assert.deepEqual([...pageToolbarTabs], ["work", "students", "groups", "sessions", "accounts", "gigs", "quality", "cases"]);
  // A coach-only account's Students tab is their students' progress.
  assert.equal(showsPageToolbar("students", true), false);
  assert.equal(showsPageToolbar("sessions", true), true);
  assert.equal(showsPageToolbar("anything-new", false), false);
});

test("the tabs that keep the toolbar read its search, and the ones that lose it do not", () => {
  const page = source("app/operations.tsx");
  // Each kept tab's block filters its rows by the toolbar's search: through qMatch, or on Cases through
  // the register, which is given the same deferred search value (searchQuery) and also finds a case by its student.
  for (const tab of pageToolbarTabs) {
    const start = page.search(new RegExp(`\\} else if \\(module === "${tab}"\\) \\{`));
    const at = tab === "accounts" ? page.indexOf(`} else if (module === "accounts" || module === "service-operations") {`) : start;
    assert.ok(at > 0, tab);
    const next = page.indexOf("} else if (module ===", at + 10);
    assert.match(page.slice(at, next > 0 ? next : undefined), tab === "cases" ? /query=\{searchQuery\}/ : /qMatch/, `${tab} filters by the toolbar's search`);
  }
  // The condition near the toolbar is the function, and nothing else.
  assert.match(page, /\{showsPageToolbar\(module, onlyCoach\) && \(\s*<div className="toolbar">/);
  assert.doesNotMatch(page, /\["administration", "program", "weekly", "service-operations"\]\.includes\(module\)/);
});

test("the toolbar's Export asks only for what the export route accepts", () => {
  const route = source("app/api/export/route.ts");
  const keysOf = (name) => {
    const body = route.match(new RegExp(`const ${name}: Record<string, string> = \\{([\\s\\S]*?)\\n\\};`))[1];
    return [...body.matchAll(/^\s+([a-z_]+):/gm)].map((m) => m[1]);
  };
  const accepted = new Set(["workbook", ...keysOf("datasets"), ...keysOf("exportOnly")]);
  assert.ok(accepted.has("students") && accepted.has("tasks"), "the route's lists were read");
  for (const tab of pageToolbarTabs) assert.ok(accepted.has(exportModuleFor(tab)), `${tab} exports ${exportModuleFor(tab)}`);
  assert.equal(exportModuleFor("work"), "tasks");
  assert.equal(exportModuleFor("quality"), "evidence");
  assert.equal(exportModuleFor("students"), "students");
  assert.match(source("app/operations.tsx"), /const m = exportModuleFor\(module\);/);
});

// --- Toasts ------------------------------------------------------------------

test("toasts sit on the side away from the sidebar", () => {
  assert.equal(toastPosition("ltr"), "bottom-right");
  assert.equal(toastPosition("rtl"), "bottom-left");
  const page = source("app/operations.tsx");
  // The sidebar is on the left in English and on the right in Arabic.
  assert.match(page, /<Sidebar className="app-sidebar" side=\{dir === "rtl" \? "right" : "left"\}>/);
  assert.match(page, /<Toaster richColors position=\{toastPosition\(dir\)\} theme="light"/);
  assert.doesNotMatch(page, /position="bottom-right"/);
});

// --- Rows that open something ------------------------------------------------

test("a clickable row takes focus and opens with Enter or Space", () => {
  let opened = 0;
  const props = rowOpener(() => opened++);
  assert.equal(props.tabIndex, 0);
  assert.equal(props["data-clickable"], "");
  props.onClick();
  assert.equal(opened, 1);
  const row = {};
  const press = (key, target = row) => {
    let prevented = false;
    props.onKeyDown({ key, target, currentTarget: row, preventDefault: () => (prevented = true) });
    return prevented;
  };
  assert.equal(press("Enter"), true);
  assert.equal(press(" "), true);
  assert.equal(opened, 3);
  assert.equal(press("a"), false);
  assert.equal(press("Tab"), false);
  // A key on a link or button inside the row is that control's.
  assert.equal(press("Enter", {}), false);
  assert.equal(opened, 3);
});

test("the dashboard's clickable rows use it, and none of its rows answers the mouse only", () => {
  // The feedback breakdown rows (feedback-review.tsx) and Weekly's expanding
  // rows are other slices' of this wave.
  const dashboard = source("app/dashboard.tsx");
  assert.equal((dashboard.match(/rowOpener\(\(\) => pick(Person|Group)\(/g) || []).length, 4);
  assert.doesNotMatch(dashboard, /<tr[^>]*\sonClick=/);
  assert.match(dashboard, /import \{ rowOpener \} from "@\/lib\/ui\/row-opener";/);
});

// --- File buttons ----------------------------------------------------------

test("file buttons keep their input reachable by the keyboard", async () => {
  const { FilePicker } = await vite.ssrLoadModule("/components/file-picker.tsx");
  const html = renderToStaticMarkup(
    React.createElement(FilePicker, { accept: ".xlsx", onFile: () => {}, className: "small-btn" }, "Upload"),
  );
  assert.match(html, /<label class="file-picker small-btn">Upload<input type="file" class="sr-only" accept=".xlsx"\/><\/label>/);
  assert.doesNotMatch(html, /hidden/);
  // A hidden file input cannot take focus. portal-view.tsx's sheet upload is the quality slice's.
  for (const file of ["app/operations.tsx", "app/support/page.tsx", "app/portal-coaches.tsx", "app/accounts-sheet.tsx"]) {
    const text = source(file);
    for (const input of text.match(/<input[^>]*type="file"[^>]*>/g) || []) assert.doesNotMatch(input, /\shidden[\s/>]/, file);
  }
});

// --- Colours -----------------------------------------------------------------

const lin = (c) => {
  c /= 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const rgb = (hex) => [0, 2, 4].map((i) => parseInt(hex.replace("#", "").slice(i, i + 2), 16));
const luminance = (hex) => {
  const [r, g, b] = rgb(hex).map(lin);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** WCAG 2.x contrast ratio of two #rrggbb colours. */
function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
const hue = (hex) => {
  const [r, g, b] = rgb(hex).map((v) => v / 255);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  if (!d) return 0;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
};
const hueGap = (a, b) => {
  const d = Math.abs(hue(a) - hue(b));
  return Math.min(d, 360 - d);
};

test("the contrast function gives the WCAG figures", () => {
  assert.equal(contrast("#000000", "#ffffff").toFixed(2), "21.00");
  assert.equal(contrast("#ffffff", "#ffffff").toFixed(2), "1.00");
  // Two the audit measured before the change.
  assert.equal(contrast("#96a0b0", "#ffffff").toFixed(2), "2.64");
  assert.equal(contrast("#dae2ef", "#ffffff").toFixed(2), "1.30");
});

/** selector -> its declarations in app/ui-shell.css, the last one winning. */
function rules(css) {
  const out = new Map();
  for (const [, selectors, body] of css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const decls = Object.fromEntries(
      body
        .split(";")
        .map((d) => d.split(":"))
        .filter((d) => d.length >= 2)
        .map(([k, ...v]) => [k.trim(), v.join(":").trim()]),
    );
    for (const s of selectors.split(",")) {
      const key = s.trim().replace(/\s+/g, " ");
      out.set(key, { ...(out.get(key) || {}), ...decls });
    }
  }
  return out;
}

// --- The cascade of the two stylesheets ------------------------------------
// The colour tests read every colour, the backgrounds included, from
// globals.css and ui-shell.css as the browser would: ui-shell.css is loaded
// second, a later rule of the same selector wins, !important wins, and a
// rule of a higher specificity wins wherever it is. Rules inside @layer,
// @theme or @utility (Tailwind's own) lose to every rule here, so they are
// left out; rules inside @media are kept for the specificity check.

/** Splits at `separator` outside brackets and parentheses. */
function splitTop(text, separator) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth--;
    else if (ch === separator && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map((p) => p.trim()).filter(Boolean);
}
/** One spelling per selector: no quotes in attributes, one space. */
const normal = (selector) =>
  selector
    .replace(/\[([\w-]+)=["']([^"']*)["']\]/g, "[$1=$2]")
    .replace(/\s*([>+~])\s*/g, " $1 ")
    .replace(/\s+/g, " ")
    .trim();

function stylesheet(file) {
  const text = source(file).replace(/\/\*[\s\S]*?\*\//g, "");
  const out = [];
  const closing = (open) => {
    for (let i = open, depth = 0; i < text.length; i++) {
      if (text[i] === "{") depth++;
      else if (text[i] === "}" && --depth === 0) return i;
    }
    return text.length;
  };
  const declarations = (body) =>
    body
      .replace(/[^;{}]*\{[^{}]*\}/g, "")
      .split(";")
      .map((d) => {
        const at = d.indexOf(":");
        if (at < 0) return null;
        const value = d.slice(at + 1).trim();
        return { prop: d.slice(0, at).trim(), value: value.replace(/\s*!important$/i, ""), important: /!important$/i.test(value) };
      })
      .filter((d) => d && d.prop);
  const scan = (from, to, media) => {
    let start = from;
    for (let i = from; i < to; i++) {
      if (text[i] === ";" || text[i] === "}") start = i + 1;
      if (text[i] !== "{") continue;
      const prelude = text.slice(start, i).trim();
      const end = closing(i);
      if (prelude.startsWith("@media")) scan(i + 1, end, prelude);
      else if (!prelude.startsWith("@")) {
        out.push({ file, media, selectors: splitTop(prelude, ",").map(normal), decls: declarations(text.slice(i + 1, end)) });
      }
      i = end;
      start = end + 1;
    }
  };
  scan(0, text.length, null);
  return out;
}
const globalRules = stylesheet("app/globals.css");
const shellRules = stylesheet("app/ui-shell.css");
const allRules = [...globalRules, ...shellRules];

/** The properties that set `prop`, shorthands included. */
const family = (prop) =>
  ({
    background: ["background", "background-color"],
    "border-color": ["border", "border-color"],
    "outline-color": ["outline", "outline-color"],
  })[prop] || [prop];

/** The declaration of `prop` that wins for an element all of `selectors`
 *  match (all of one specificity), outside @media, with the file it is in. */
function winner(selectors, prop, from = allRules) {
  const names = family(prop);
  const wanted = [selectors].flat().map(normal);
  let best = null;
  for (const rule of from) {
    if (rule.media || !rule.selectors.some((s) => wanted.includes(s))) continue;
    for (const decl of rule.decls) {
      if (!names.includes(decl.prop)) continue;
      if (best?.important && !decl.important) continue;
      best = { ...decl, file: rule.file };
    }
  }
  return best;
}

/** The colour in a value, as #rrggbb, with var() looked up on :root. */
function colourOf(value) {
  const match = String(value).match(/var\(\s*(--[\w-]+)[^)]*\)|#[0-9a-f]{3,8}\b|\b(?:white|black)\b/i);
  if (!match) return null;
  if (match[1]) {
    const root = winner(":root", match[1]);
    return root ? colourOf(root.value) : null;
  }
  const v = match[0].toLowerCase();
  if (v === "white") return "#ffffff";
  if (v === "black") return "#000000";
  if (v.length === 4) return "#" + [...v.slice(1)].map((c) => c + c).join("");
  assert.equal(v.length, 7, `${v} is a plain colour, with no transparency`);
  return v;
}
/** A background: a variable, or the background its selector wins with. */
function ground(ref) {
  const colour = ref.startsWith("var(") ? colourOf(ref) : colourOf(winner(ref, "background")?.value);
  assert.ok(colour, `${ref} has a background colour`);
  return colour;
}

/** [ids, classes and attributes and pseudo-classes, elements]. */
function specificity(selector) {
  // :where() counts nothing, :not() :is() :has() count what they hold, and
  // the argument of any other pseudo-class (:nth-child(2n+1)) is dropped.
  let s = selector
    .replace(/:where\((?:[^()]|\([^()]*\))*\)/g, " ")
    .replace(/:(?:not|is|has)\(/g, " (")
    .replace(/(:[\w-]+)\([^()]*\)/g, "$1")
    .replace(/[()]/g, " ");
  const attributes = (s.match(/\[[^\]]*\]/g) || []).length;
  s = s.replace(/\[[^\]]*\]/g, " ");
  const elements = (s.match(/::[\w-]+/g) || []).length;
  s = s.replace(/::[\w-]+/g, " ");
  const ids = (s.match(/#[\w-]+/g) || []).length;
  const classes = (s.match(/[.:][\w-]+/g) || []).length;
  const names = (s.replace(/[.#:][\w-]+/g, " ").match(/(?:^|[\s>+~(])[a-zA-Z][\w-]*/g) || []).length;
  return [ids, attributes + classes, elements + names];
}
const higher = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
/** The simple selectors of each compound, outermost first. */
const compounds = (selector) =>
  splitTop(normal(selector).replace(/ [>+~] /g, " "), " ").map(
    (part) => part.match(/\[[^\]]*\]|::?[\w-]+(?:\((?:[^()]|\([^()]*\))*\))?|[.#][\w-]+|^[a-zA-Z*][\w-]*/g) || [],
  );
/** The simple selectors of the last compound: the element a rule styles. */
const target = (selector) => compounds(selector).at(-1);
/** The simple selectors of the compounds around it. */
const context = (selector) => compounds(selector).slice(0, -1).flat();

// Rules of globals.css that win over a darkened colour on purpose, because
// they colour the same element on a background of their own: rule -> the
// selector that paints that background.
const ownGround = {
  ".journey-card .eyebrow": ".journey-card",
};

/** Rules of globals.css that style the same element as `selector` (the same
 *  last compound, or that plus a state such as :hover, inside at least the
 *  same surroundings) and would beat it:
 *  of a higher specificity, or !important. A rule ui-shell.css overrides in
 *  its turn is left to its own check, and one that passes AA where it is
 *  drawn is fine. */
function beaten(selector, prop, needed, backgrounds) {
  const mine = target(selector);
  const around = context(selector);
  const spec = specificity(selector);
  const names = family(prop);
  const found = [];
  const own = winner(selector, prop, shellRules);
  for (const rule of globalRules) {
    for (const other of rule.selectors) {
      const theirs = target(other) || [];
      if (!mine.every((t) => theirs.includes(t))) continue;
      if (!theirs.every((t) => mine.includes(t) || /^:(?!:)/.test(t))) continue;
      if (!around.every((t) => context(other).includes(t))) continue;
      // Outside @media a later rule of the same selector may set it again:
      // the one that counts is the last.
      if (!rule.decls.some((d) => names.includes(d.prop))) continue;
      const decl = rule.media ? rule.decls.findLast((d) => names.includes(d.prop)) : winner(other, prop, globalRules);
      const same = other === normal(selector);
      const wins = same ? decl.important && !own?.important : decl.important || higher(specificity(other), spec) > 0;
      if (!wins) continue;
      if (!same && winner(other, prop, shellRules)) continue;
      const colour = colourOf(decl.value);
      const under = ownGround[other] ? [ground(ownGround[other])] : backgrounds;
      if (colour && under.every((b) => contrast(colour, b) >= needed)) continue;
      found.push(`${other} { ${decl.prop}: ${decl.value} }`);
    }
  }
  return [...new Set(found)];
}

test("the stylesheet reader follows the cascade", () => {
  assert.deepEqual(specificity(".a .b"), [0, 2, 0]);
  assert.deepEqual(specificity(".search-box input::placeholder"), [0, 1, 2]);
  assert.deepEqual(specificity(".field select:focus-visible"), [0, 2, 1]);
  assert.deepEqual(specificity(".app-sidebar [data-slot=sidebar-group-label]"), [0, 2, 0]);
  assert.deepEqual(specificity("#main-content:focus"), [1, 1, 0]);
  assert.deepEqual(target(".dash-table tr.is-picked"), ["tr", ".is-picked"]);
  assert.deepEqual(target(".app-sidebar > [data-slot=sidebar-group] a:hover"), ["a", ":hover"]);
  assert.deepEqual(context(".app-sidebar > [data-slot=sidebar-group] a:hover"), [".app-sidebar", "[data-slot=sidebar-group]"]);
  // A rule that colours an eyebrow on a dark card is found, and passes there.
  assert.deepEqual(beaten(".eyebrow", "color", 4.5, ["#ffffff"]), []);
  // The card is #172d54 at first and the brand deep navy later in the file.
  assert.equal(ground(".journey-card"), "#094268");
  assert.equal(normal('.app-sidebar [data-active="true"]'), ".app-sidebar [data-active=true]");
  // Read from globals.css: the page, a white box, a !important background.
  assert.equal(ground("var(--background)"), "#f6f7fb");
  assert.equal(ground(".panel"), "#ffffff");
  assert.equal(ground(".action-dialog"), "#ffffff");
  assert.equal(winner(".action-dialog", "background").important, true);
  // A later same-selector rule wins: globals.css line 243 makes inputs navy.
  assert.equal(colourOf(winner(".field input:focus", "border-color").value), "#1b4e79");
  // A rule inside @media is not the resting value: the phone size of the
  // demo banner (10px, later in the file) does not replace the 12px.
  assert.equal(winner(".demo-banner", "font-size").value, "12px");
});

// The colours the shell audit (ui-audit-4, section 4) and its review found
// below WCAG AA: [the selector, the property, the backgrounds it is drawn on,
// each named by the selector or variable that paints it].
const page = [".app-main", "var(--background)"];
const onCard = ["var(--card)", "var(--background)"];
const darkened = [
  [".app-sidebar [data-slot=sidebar-group-label]", "color", ["var(--sidebar)"]],
  [".staff-only", "color", ["var(--sidebar)"]],
  [".breadcrumb", "color", [".topbar"]],
  [".demo-banner", "color", page],
  [".eyebrow", "color", page],
  [".greeting p", "color", page],
  [".page-heading p", "color", page],
  [".app-footer", "color", page],
  [".panel th", "color", [".panel th"]],
  [".table-name small", "color", [".panel"]],
  [".stat small", "color", [".stat"]],
  [".empty p", "color", [".panel"]],
  [".action-dialog [data-slot=dialog-description]", "color", [".action-dialog"]],
  [".access-btn.is-missing", "color", [".access-btn.is-missing"]],
  [".auth-help", "color", [".auth-shell"]],
  [".search-box input::placeholder", "color", [".search-box"]],
  [".dash-table td.is-zero", "color", [".dash-card", ".dash-table tbody tr:hover", ".dash-table tr.is-picked"]],
  [".badge", "color", [".badge"]],
  [".badge.muted", "color", [".badge.muted"]],
  [".badge.green", "color", [".badge.green"]],
  [".student-status.success", "color", [".student-status.success"]],
  [".badge.amber", "color", [".badge.amber"]],
  [".cue.is-warn", "color", [".cue.is-warn"]],
  [".student-status.pending", "color", [".student-status.pending"]],
  [".badge.red", "color", [".badge.red"]],
  [".cue.is-bad", "color", [".cue.is-bad"]],
  [".student-status.danger", "color", [".student-status.danger"]],
  [".badge.neutral", "color", [".badge.neutral"]],
  [".cue.is-info", "color", [".cue.is-info"]],
  // The three Home tiles: Overdue actions, Critical students, Due today.
  [".priority.red", "color", [".priority.red"]],
  [".priority.amber", "color", [".priority.amber"]],
  [".priority.blue", "color", [".priority.blue"]],
  [".field input", "border-color", [".field input", ".panel", ".action-dialog"]],
  [".field select", "border-color", [".field select", ".panel", ".action-dialog"]],
  [".field textarea", "border-color", [".field textarea", ".panel", ".action-dialog"]],
  // Found by measuring the rendered console on invented data (28 December 2026):
  // the secondary lines of student rows, group cards, tasks and tables.
  [".student-identity small", "color", onCard],
  [".student-next small", "color", onCard],
  [".group-owners", "color", onCard],
  [".group-metrics", "color", onCard],
  [".group-card > p", "color", onCard],
  [".footnote", "color", onCard],
  [".text-link.muted", "color", onCard],
  [".text-link.muted span", "color", onCard],
  [".table-subline", "color", onCard],
  [".due.late", "color", onCard],
  [".pick-label", "color", onCard],
  [".round-tag", "color", [".topbar"]],
  [".demo-label", "color", [".demo-label"]],
  [".dash-kpi small", "color", onCard],
  [".pagination", "color", onCard],
  [".mini-stats span", "color", onCard],
  [".queue-tabs button", "color", onCard],
  [".group-link", "color", onCard],
  [".confirm-pill.is-wait", "color", [".confirm-pill.is-wait"]],
  [".ac-gap", "color", onCard],
  [".credit-empty", "color", onCard],
  [".avatar.rose", "color", [".avatar.rose"]],
  // text-muted-foreground of the shared components: on the page, on white
  // and on the grey of a tab list.
  [":root", "--muted-foreground", ["var(--background)", "var(--card)", "var(--muted)"]],
];

test("every darkened colour wins the cascade, passes AA on its backgrounds and keeps its hue", () => {
  for (const [selector, property, refs] of darkened) {
    const backgrounds = refs.map(ground);
    const needed = property === "border-color" ? 3 : 4.5;
    const won = winner(selector, property);
    assert.equal(won?.file, "app/ui-shell.css", `${selector} { ${property} } is set last by app/ui-shell.css`);
    const now = colourOf(won.value);
    const before = colourOf(winner(selector, property, globalRules)?.value);
    assert.ok(before, `${selector} had a ${property} in globals.css`);
    const worst = (colour) => Math.min(...backgrounds.map((b) => contrast(colour, b)));
    assert.ok(worst(before) < needed, `${selector} was below AA (${worst(before).toFixed(2)})`);
    for (const [i, b] of backgrounds.entries()) {
      assert.ok(contrast(now, b) >= needed, `${selector}: ${now} on ${refs[i]} (${b}) is ${contrast(now, b).toFixed(2)}`);
    }
    assert.ok(hueGap(before, now) <= 8, `${selector} keeps its hue (${hue(before).toFixed(0)}° to ${hue(now).toFixed(0)}°)`);
    if (selector !== ":root") assert.deepEqual(beaten(selector, property, needed, backgrounds), [], `nothing in globals.css beats ${selector}`);
  }
});

test("the phone drawer's headings and menu text are dark enough too", () => {
  const sidebar = source("components/ui/sidebar.tsx");
  const drawer = sidebar.slice(sidebar.indexOf("if (isMobile) {"), sidebar.indexOf("</SheetContent>"));
  const sheet = drawer.match(/<SheetContent[\s\S]*?side=\{side\}\s*>/)?.[0];
  assert.ok(sheet, "the drawer is a SheetContent");
  // The drawer is marked, painted with --sidebar, and given no className: no
  // rule under .app-sidebar reaches it, so its own selector is needed.
  assert.match(sheet, /data-mobile="true"/);
  assert.match(sheet, /className="[^"]*\bbg-sidebar\b[^"]*\btext-sidebar-foreground\b[^"]*"/);
  assert.doesNotMatch(sheet, /className=\{/);
  const back = ground("var(--sidebar)");
  for (const rule of shellRules) {
    for (const selector of rule.selectors.filter((s) => s.startsWith(".app-sidebar "))) {
      const twin = selector.replace(".app-sidebar ", "[data-mobile=true] ");
      const colour = colourOf(winner(selector, "color").value);
      assert.equal(colourOf(winner(twin, "color")?.value), colour, `${twin} has the colour of ${selector}`);
      assert.ok(contrast(colour, back) >= 4.5);
      assert.deepEqual(beaten(twin, "color", 4.5, [back]), []);
    }
  }
  // Menu text: the drawer's own colours (Tailwind's sidebar tokens) and the
  // desktop sidebar's (globals.css), plain and open.
  assert.ok(contrast(ground("var(--sidebar-foreground)"), back) >= 4.5);
  assert.match(sidebar, /data-\[active=true\]:bg-sidebar-accent data-\[active=true\]:font-medium data-\[active=true\]:text-sidebar-accent-foreground/);
  assert.ok(contrast(ground("var(--sidebar-accent-foreground)"), ground("var(--sidebar-accent)")) >= 4.5);
  assert.ok(contrast(colourOf(winner(".app-sidebar [data-slot=sidebar-menu-button]", "color").value), back) >= 4.5);
  const open = ".app-sidebar [data-active=true]";
  assert.ok(contrast(colourOf(winner(open, "color").value), ground(open)) >= 4.5);
});

test("a list or text box with focus gets a darker edge and a ring that can be seen", () => {
  const navy = colourOf(winner(".field input:focus", "border-color").value);
  for (const field of [".field select", ".field textarea"]) {
    const resting = colourOf(winner(field, "border-color").value);
    const focused = winner(`${field}:focus`, "border-color");
    assert.equal(focused.file, "app/ui-shell.css");
    const edge = colourOf(focused.value);
    assert.equal(edge, navy, `${field} turns the navy of an input`);
    assert.ok(contrast(edge, "#ffffff") >= 3, `${edge} on white is ${contrast(edge, "#ffffff").toFixed(2)}`);
    assert.ok(contrast(edge, ground(field)) >= 3);
    assert.ok(luminance(edge) <= luminance(resting), `${edge} is not lighter than the resting ${resting}`);
    assert.deepEqual(beaten(`${field}:focus`, "border-color", 3, ["#ffffff"]), []);
    // From the keyboard both :focus and :focus-visible match; they are of
    // one specificity, so the later rule draws the ring.
    const states = [`${field}:focus`, `${field}:focus-visible`];
    assert.equal(higher(specificity(states[0]), specificity(states[1])), 0);
    const ring = winner(states, "outline-color");
    assert.equal(ring.file, "app/ui-shell.css");
    assert.equal(ring.prop, "outline");
    assert.ok(parseFloat(ring.value) >= 2, `the ring is ${ring.value}`);
    const colour = colourOf(ring.value);
    for (const b of ["#ffffff", ground("var(--background)"), ground(".panel"), ground(".action-dialog")]) {
      assert.ok(contrast(colour, b) >= 3, `the ring ${colour} on ${b} is ${contrast(colour, b).toFixed(2)}`);
    }
    // It stands off the edge, so the page colour lies between ring and edge.
    assert.ok(parseFloat(winner(states, "outline-offset").value) >= 1);
  }
});

test("the new blocks' own colours pass AA", () => {
  const back = ground("var(--background)");
  for (const selector of [".state-view", ".state-view .state-view-title", ".state-view.is-error .state-view-title"]) {
    assert.ok(contrast(colourOf(winner(selector, "color").value), back) >= 4.5, selector);
  }
  assert.ok(contrast(colourOf(winner(".skip-link", "color").value), ground(".skip-link")) >= 4.5);
  assert.equal(ground(".skip-link"), "#094268");
});

test("the missing classes are defined, and motion stops when the system asks", () => {
  const css = source("app/ui-shell.css");
  const shell = rules(css);
  assert.equal(shell.get(".chip-row").display, "flex");
  assert.equal(shell.get(".chip-row").gap, "8px");
  assert.equal(shell.get(".table-wrap")["overflow-x"], "auto");
  for (const name of [".skip-link", ".shell-nav", ".state-view", ".file-picker", "tr[data-clickable]:focus-visible"]) assert.ok(shell.has(name), name);
  const motion = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
  assert.ok(motion.length > 40, "a reduced-motion block");
  assert.match(motion, /animation-duration: 0\.01ms !important/);
  assert.match(motion, /transition-duration: 0\.01ms !important/);
  // The file is loaded, after globals.css, so its rules win.
  assert.match(source("app/layout.tsx"), /import "\.\/globals\.css";\r?\nimport "\.\/ui-shell\.css";/);
  // No physical left or right in the new rules.
  assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ""), /(margin|padding|border)-(left|right)|[^-]left:|[^-]right:|text-align: (left|right)/);
});

// --- Right to left in the shared components ---------------------------------

test("table headers, dialog headers and the sidebar's buttons start on the reading side", () => {
  for (const file of ["components/ui/table.tsx", "components/ui/dialog.tsx", "components/ui/sidebar.tsx"])
    assert.doesNotMatch(source(file), /\btext-left\b/, file);
  assert.doesNotMatch(source("components/ui/table.tsx"), /\bpr-0\b/);
  const button = source("components/ui/sidebar.tsx").match(/const sidebarMenuButtonVariants = cva\(\s*"([^"]+)"/)[1];
  assert.match(button, /\btext-start\b/);
  assert.match(button, /:pe-8\b/);
  assert.doesNotMatch(button, /:pr-8\b/);
});

test("the shared table header renders start-aligned", async () => {
  const { TableHead } = await vite.ssrLoadModule("/components/ui/table.tsx");
  const html = renderToStaticMarkup(React.createElement("table", null, React.createElement("thead", null, React.createElement("tr", null, React.createElement(TableHead, null, "Name")))));
  assert.match(html, /<th data-slot="table-head" class="[^"]*\btext-start\b/);
});

// --- The shell's markup --------------------------------------------------------

async function render(locale, modulePath, exportName, props = {}, children) {
  const { LocaleProvider } = await vite.ssrLoadModule("/lib/i18n/context.tsx");
  const mod = await vite.ssrLoadModule(modulePath);
  return renderToStaticMarkup(
    React.createElement(LocaleProvider, { locale }, React.createElement(mod[exportName], props, children)),
  );
}

test("the console has one main, a named nav, a skip link and the open tab marked", async () => {
  for (const locale of ["en", "ar"]) {
    const html = await render(locale, "/app/operations.tsx", "default", { module: "students" });
    assert.equal((html.match(/<main\b/g) || []).length, 1, `${locale}: one <main>`);
    assert.match(html, new RegExp(`<main class="workspace" id="${mainContentId}" tabindex="-1"`));
    assert.match(html, new RegExp(`<a class="skip-link" href="#${mainContentId}">`));
    assert.ok(html.indexOf('class="skip-link"') < html.indexOf("<nav"), "the skip link comes before the menu");
    assert.equal((html.match(/<nav\b/g) || []).length, 1);
    assert.match(html, locale === "ar" ? /<nav class="shell-nav" aria-label="القائمة الرئيسية">/ : /<nav class="shell-nav" aria-label="Main menu">/);
    // Exactly one tab is the current page, and it is the one open.
    const current = html.match(/<a[^>]*aria-current="page"[^>]*>/g) || [];
    assert.equal(current.length, 1, `${locale}: one current tab`);
    assert.match(current[0], /href="\/students"/);
    // Each heading names its group of links.
    assert.match(html, /role="group" aria-labelledby="nav-people"/);
    assert.match(html, /id="nav-people"/);
    // While the workspace loads, the placeholder says so to screen readers.
    assert.match(html, /class="loading" role="status" aria-live="polite" aria-busy="true"><span class="sr-only">/);
    if (locale === "ar") {
      assert.match(html, /انتقل إلى محتوى الصفحة/);
      assert.match(html, /جارٍ تحميل مساحة العمل…/);
      assert.match(html, /إظهار القائمة أو إخفاؤها/);
      assert.doesNotMatch(html, /Toggle Sidebar|Skip to the page content|Main menu/);
    }
  }
  const home = await render("en", "/app/operations.tsx", "default", { module: "home" });
  assert.match((home.match(/<a[^>]*aria-current="page"[^>]*>/g) || [""])[0], /href="\/"/);
});

test("the page title follows the tab and focus moves on a change only", () => {
  const nav = source("app/shell-nav.tsx");
  assert.match(nav, /document\.title = title;/);
  assert.match(nav, /if \(shown\.current === tab\) return;/, "nothing moves on the first draw");
  assert.match(nav, /querySelector<HTMLElement>\("\.page-heading h1"\) \|\| main/);
  assert.match(source("app/operations.tsx"), /useTabChange\(module, t\("\{v0\} · DEPI Operations", \{ v0: t\(pageName\(module\) \|\| "Overview"\) \}\)\);/);
  // The phone drawer closes once a tab is chosen, and shows its close button.
  assert.match(nav, /if \(isMobile && event\.defaultPrevented\) setOpenMobile\(false\);/);
  assert.doesNotMatch(source("components/ui/sidebar.tsx"), /\[&>button\]:hidden/);
  // SidebarInset is no second <main>.
  assert.doesNotMatch(source("components/ui/sidebar.tsx"), /^\s*<main\b/m);
});

// --- Loading, empty and error -----------------------------------------------

test("the state block is a live region, and an error offers a retry", async () => {
  const loading = await render("ar", "/components/state-view.tsx", "StateView", { kind: "loading" });
  assert.match(loading, /^<div class="state-view is-loading" role="status" aria-live="polite" aria-busy="true">/);
  assert.match(loading, /جارٍ التحميل…/);
  const empty = await render("en", "/components/state-view.tsx", "StateView", { kind: "empty", title: "No cases match", text: "Clear a filter." });
  assert.match(empty, /role="status" aria-live="polite"/);
  assert.doesNotMatch(empty, /aria-busy/);
  assert.match(empty, /<strong class="state-view-title">No cases match<\/strong><p>Clear a filter.<\/p>/);
  assert.doesNotMatch(empty, /<button/);
  const error = await render("ar", "/components/state-view.tsx", "StateView", { kind: "error", heading: "h2", title: "x", retry: () => {} });
  assert.match(error, /role="alert" aria-live="assertive"/);
  assert.match(error, /<h2 class="state-view-title">x<\/h2>/);
  assert.match(error, /<button type="button" class="small-btn">حاول مرة أخرى<\/button>/);
  // With a placeholder, the placeholder is drawn and the words are for screen readers.
  const skeleton = await render("en", "/components/state-view.tsx", "StateView", { kind: "loading", className: "loading", title: "Loading the page" }, React.createElement("i", null, "bars"));
  assert.equal(skeleton, '<div class="loading" role="status" aria-live="polite" aria-busy="true"><span class="sr-only">Loading the page</span><i>bars</i></div>');
});

test("the workspace's own loading and error use the state block", () => {
  const page = source("app/operations.tsx");
  assert.match(page, /<StateView\s+kind="error"\s+heading="h2"\s+className="workspace-state"\s+title=\{t\("Workspace unavailable"\)\}\s+text=\{error\}\s+retry=\{refresh\}/);
  assert.match(page, /<StateView kind="loading" className="loading" title=\{t\("Loading the workspace…"\)\}>/);
  assert.doesNotMatch(page, /<div className="error-panel" role="alert">/);
});

// --- Arabic for the new files ----------------------------------------------------

test("every string of the new shell files has its Arabic", async () => {
  const { ar } = await vite.ssrLoadModule("/lib/i18n/ar.ts");
  const keys = new Set();
  for (const file of ["app/shell-nav.tsx", "components/state-view.tsx", "components/file-picker.tsx", "components/ui/sidebar.tsx", "components/ui/dialog.tsx", "components/ui/sheet.tsx"]) {
    const sf = ts.createSourceFile(file, source(file), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const visit = (node) => {
      if (ts.isCallExpression(node) && node.expression.getText(sf) === "t" && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0]))
        keys.add(node.arguments[0].text);
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  for (const key of ["Main menu", "Skip to the page content", "Menu", "The tabs of the workspace.", "Show or hide the menu"]) assert.ok(keys.has(key), key);
  const missing = [...keys].filter((key) => !(key in ar));
  assert.deepEqual(missing, [], "untranslated strings in the shell files");
  assert.equal(ar["{v0} · DEPI Operations"], "{v0} · عمليات DEPI");
  assert.ok(ar["Loading the workspace…"]);
});
