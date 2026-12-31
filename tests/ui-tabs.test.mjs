import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// The quiet tabs (31 December 2026, private version): one row of text tabs with an underline under the open one, shared by
// every screen that nests tabs. These read the stylesheet, so a later change cannot quietly bring back the wrapped
// two-row bar of filled buttons.

const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const boardCss = readFileSync(new URL("../app/order-board.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const boardSource = readFileSync(new URL("../app/order-board.tsx", import.meta.url), "utf8");

const rule = (selector) => {
  // The quiet-tab rules each start a line; older base rules for the same selectors sit inside long lines above them.
  const start = css.indexOf("\n" + selector + "{");
  assert.ok(start >= 0, `${selector} has a rule`);
  return css.slice(start, css.indexOf("}", start) + 1);
};

test("a bar of tabs stays on one row and scrolls sideways when it is too wide", () => {
  const list = rule("[data-slot=tabs-list]");
  assert.match(list, /flex-wrap:nowrap/);
  assert.match(list, /overflow-x:auto/);
  assert.doesNotMatch(list, /flex-wrap:wrap/);
});

test("the open tab is marked by an underline, not a filled button", () => {
  assert.match(rule("[data-slot=tabs-trigger][data-state=active]::after"), /background:#315ce8/);
  const open = rule("[data-slot=tabs-trigger][data-state=active]");
  assert.match(open, /background:transparent/);
  assert.doesNotMatch(open, /background:#315ce8/);
  assert.match(rule("[data-slot=tabs-trigger]"), /border:0/);
});

test("a tab is still a comfortable touch target and shows keyboard focus", () => {
  assert.match(rule("[data-slot=tabs-trigger]"), /min-height:44px/);
  assert.match(css, /\[data-slot=tabs-trigger\]:focus-visible\{outline:2px solid/);
});

test("a bar of eight or more tabs packs tighter so it fits one row", () => {
  assert.match(css, /\[data-slot=tabs-list\]:has\(>\[data-slot=tabs-trigger\]:nth-child\(8\)\)/);
});

test("the underline and the dense bar use logical properties, so Arabic mirrors", () => {
  assert.match(rule("[data-slot=tabs-trigger]::after"), /inset-inline:6px/);
});

test("the Board | Table switch shares the row with the table's sub-tabs", () => {
  assert.match(boardSource, /ob-view-wrap\$\{view === "table" \? " is-table" : ""\}/);
  assert.match(boardCss, /\.ob-views \{[^}]*position: absolute;[^}]*inset-inline-end: 0;/);
  assert.match(boardCss, /\.ob-view-wrap\.is-table > \[data-slot="tabs"\] > \[data-slot="tabs-list"\] \{\s*padding-inline-end: 188px/);
  // On a phone the switch goes back above the bar and spans the width.
  assert.match(boardCss, /@media \(max-width: 767px\)[\s\S]*\.ob-views \{\s*position: static;/);
});
