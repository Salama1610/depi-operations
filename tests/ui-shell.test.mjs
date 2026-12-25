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
  // Each kept tab's block filters its rows by the toolbar's search (qMatch).
  for (const tab of pageToolbarTabs) {
    const start = page.search(new RegExp(`\\} else if \\(module === "${tab}"\\) \\{`));
    const at = tab === "accounts" ? page.indexOf(`} else if (module === "accounts" || module === "service-operations") {`) : start;
    assert.ok(at > 0, tab);
    const next = page.indexOf("} else if (module ===", at + 10);
    assert.match(page.slice(at, next > 0 ? next : undefined), /qMatch/, `${tab} filters by the toolbar's search`);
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

// [selector, the background it sits on, the colour it had, the property]
const darkened = [
  [".app-sidebar [data-slot=sidebar-group-label]", "#ffffff", "#96a0b0"],
  [".breadcrumb", "#ffffff", "#8a94a5"],
  [".demo-banner", "#f6f7fb", "#8c97a9"],
  [".eyebrow", "#f6f7fb", "#8792a5"],
  [".greeting p", "#f6f7fb", "#7c879d"],
  [".page-heading p", "#f6f7fb", "#7c879d"],
  [".app-footer", "#f6f7fb", "#9aa6b7"],
  [".panel th", "#fbfcff", "#8593aa"],
  [".table-name small", "#ffffff", "#94a2b7"],
  [".stat small", "#ffffff", "#8793a9"],
  [".empty p", "#ffffff", "#91a0b5"],
  [".action-dialog [data-slot=dialog-description]", "#ffffff", "#91a0b5"],
  [".access-btn.is-missing", "#f5f7fa", "#8a96a9"],
  [".auth-help", "#f7f8fc", "#919db0"],
  [".search-box input::placeholder", "#ffffff", "#98a4b6"],
  [".dash-table td.is-zero", "#ffffff", "#b4bccb"],
  [".badge", "#eff2f7", "#7c8aa0"],
  [".badge.muted", "#eef1f5", "#8a94a5"],
  [".badge.green", "#e8f6f1", "#388679"],
  [".student-status.success", "#e7f6f0", "#32856f"],
  [".badge.amber", "#fff5dd", "#a67a31"],
  [".cue.is-warn", "#fff5dd", "#9a6f22"],
  [".student-status.pending", "#fff5df", "#a4792e"],
  [".priority.amber", "#fffbf3", "#b58c44"],
  [".badge.red", "#fdf0ee", "#b96d67"],
  [".cue.is-bad", "#fdf0ee", "#b0564e"],
  [".student-status.danger", "#fdeeea", "#b26054"],
  [".badge.neutral", "#edf1fb", "#6e81a9"],
  [".cue.is-info", "#edf1fb", "#6e81a9"],
  [".field input", "#ffffff", "#dae2ef", "border-color"],
  [".field select", "#ffffff", "#dae2ef", "border-color"],
  [".field textarea", "#ffffff", "#dae2ef", "border-color"],
];

test("every darkened colour passes AA on its background and keeps its hue", () => {
  const shell = rules(source("app/ui-shell.css"));
  const globals = source("app/globals.css").replace(/\s+/g, " ");
  for (const [selector, background, before, property = "color"] of darkened) {
    const now = shell.get(selector)?.[property];
    assert.ok(now, `${selector} sets ${property} in app/ui-shell.css`);
    const needed = property === "border-color" ? 3 : 4.5;
    assert.ok(contrast(before, background) < needed, `${selector} was below AA (${contrast(before, background).toFixed(2)})`);
    assert.ok(contrast(now, background) >= needed, `${selector}: ${now} on ${background} is ${contrast(now, background).toFixed(2)}`);
    assert.ok(hueGap(before, now) <= 8, `${selector} keeps its hue (${hue(before).toFixed(0)}° to ${hue(now).toFixed(0)}°)`);
    // The selector is one globals.css really styles, with the colour it had.
    assert.ok(globals.includes(before), `${before} is still the old value in globals.css`);
  }
});

test("the new blocks' own colours pass AA", () => {
  const shell = rules(source("app/ui-shell.css"));
  const page = "#f6f7fb";
  assert.ok(contrast(shell.get(".state-view").color, page) >= 4.5);
  assert.ok(contrast(shell.get(".state-view .state-view-title").color, page) >= 4.5);
  assert.ok(contrast(shell.get(".state-view.is-error .state-view-title").color, page) >= 4.5);
  // White on --fy-navy-deep.
  assert.equal(shell.get(".skip-link").background, "var(--fy-navy-deep)");
  assert.match(source("app/globals.css"), /--fy-navy-deep: #094268;/);
  assert.ok(contrast("#ffffff", "#094268") >= 4.5);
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
