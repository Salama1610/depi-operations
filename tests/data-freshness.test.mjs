import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

import { FRESH_AMBER_HOURS, FRESH_RED_HOURS, asOfParts, cairoDaysBetween, freshnessOf, timeOf } from "../lib/domain/data-freshness.ts";

// The "Portal data as of" line and the Portal feed panel (31 December 2026,
// slice "feed"). The clock is pinned: every age below is measured from a fixed
// moment, never from today. Every name here is made up.

const NOW = Date.parse("2026-12-31T12:00:00.000Z"); // 14:00 in Cairo (UTC+2 in winter)
const realNow = Date.now;
Date.now = () => NOW;
after(() => {
  Date.now = realNow;
});
const H = 3600000;
const ago = (ms) => new Date(NOW - ms).toISOString();

// ---- freshnessOf --------------------------------------------------------------

test("the two limits are 6 and 24 hours, kept in one place", () => {
  assert.equal(FRESH_AMBER_HOURS, 6);
  assert.equal(FRESH_RED_HOURS, 24);
});

test("fresh under 6 hours, aging from 6, stale from 24: the boundaries", () => {
  assert.equal(freshnessOf(ago(6 * H - 1), NOW).state, "fresh", "a moment before 6 hours");
  assert.equal(freshnessOf(ago(6 * H), NOW).state, "aging", "exactly 6 hours");
  assert.equal(freshnessOf(ago(24 * H - 1), NOW).state, "aging", "a moment before 24 hours");
  assert.equal(freshnessOf(ago(24 * H), NOW).state, "stale", "exactly 24 hours");
  assert.equal(freshnessOf(ago(5 * H + 59 * 60000), NOW).label, "5 h ago");
  assert.equal(freshnessOf(ago(6 * H), NOW).hours, 6);
  assert.equal(freshnessOf(ago(3 * 24 * H), NOW).state, "stale");
});

test("never uploaded is unknown, with no age", () => {
  for (const nothing of [null, undefined, "", "not a date"]) {
    const f = freshnessOf(nothing, NOW);
    assert.equal(f.state, "unknown", String(nothing));
    assert.equal(f.hours, null);
    assert.equal(f.label, "never uploaded");
  }
});

test("a time ahead of the clock counts as just now, never a negative age", () => {
  const f = freshnessOf(new Date(NOW + 2 * H).toISOString(), NOW);
  assert.equal(f.state, "fresh");
  assert.equal(f.hours, 0);
  assert.equal(f.label, "just now");
});

test("the words: just now, minutes, hours, yesterday, days", () => {
  assert.equal(freshnessOf(ago(30000), NOW).label, "just now");
  assert.equal(freshnessOf(ago(45 * 60000), NOW).label, "45 min ago");
  assert.deepEqual(freshnessOf(ago(45 * 60000), NOW).values, { v0: 45 });
  assert.equal(freshnessOf(ago(3 * H), NOW).key, "{v0} h ago");
  assert.equal(freshnessOf("2026-12-28T10:00:00.000Z", NOW).label, "3 days ago");
});

test("yesterday is the Cairo calendar day, not the UTC one", () => {
  // 00:30 on 31 December in Cairo is 22:30 UTC on the 30th.
  const lateNight = Date.parse("2026-12-30T22:30:00.000Z");
  // 08:00 Cairo on the 30th: the same UTC date, but yesterday in Cairo.
  assert.equal(freshnessOf("2026-12-30T06:00:00.000Z", lateNight).label, "yesterday");
  // 21:00 Cairo on the 30th, seen at 00:30: hours read better than "yesterday".
  assert.equal(freshnessOf("2026-12-30T19:00:00.000Z", lateNight).label, "3 h ago");
  // 01:00 Cairo on the 31st (23:00 UTC on the 30th), seen at 20:00 Cairo: the same Cairo day.
  assert.equal(freshnessOf("2026-12-30T23:00:00.000Z", Date.parse("2026-12-31T18:00:00.000Z")).label, "19 h ago");
  assert.equal(cairoDaysBetween(Date.parse("2026-12-30T23:00:00.000Z"), Date.parse("2026-12-31T18:00:00.000Z")), 0);
  // Summer time: Cairo is UTC+3, so 21:30 UTC is already the next day.
  assert.deepEqual(asOfParts("2026-07-01T21:30:00.000Z", Date.parse("2026-07-02T08:00:00.000Z")), { time: "00:30", day: "today", ymd: "2026-07-02" });
});

test("as of: the Cairo clock time, today, yesterday or earlier", () => {
  assert.deepEqual(asOfParts(ago(2 * H), NOW), { time: "12:00", day: "today", ymd: "2026-12-31" });
  assert.equal(asOfParts("2026-12-30T10:00:00.000Z", NOW).day, "yesterday");
  assert.equal(asOfParts("2026-12-20T10:00:00.000Z", NOW).day, "earlier");
  assert.equal(asOfParts(null, NOW), null);
});

test("PostgreSQL's text form of a time is read too", () => {
  assert.equal(timeOf("2026-12-31 10:00:00+00"), Date.parse("2026-12-31T10:00:00.000Z"));
  assert.equal(freshnessOf("2026-12-31 10:00:00+00", NOW).label, "2 h ago");
});

// ---- The components -------------------------------------------------------------

const root = fileURLToPath(new URL("..", import.meta.url));
const vite = await createServer({ appType: "custom", configFile: false, root, resolve: { alias: { "@": root } }, server: { middlewareMode: true } });
after(async () => {
  await vite.close();
});
const { LocaleProvider } = await vite.ssrLoadModule("/lib/i18n/context.tsx");
const fresh = await vite.ssrLoadModule("/app/data-freshness.tsx");
const feed = await vite.ssrLoadModule("/app/portal-feed.tsx");
const render = (element, locale = "en") => renderToStaticMarkup(React.createElement(LocaleProvider, { locale }, element));
const text = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const line = (info, more = {}) => render(React.createElement(fresh.FreshnessLine, { info, now: NOW, ...more }), more.locale);

test("the line draws nothing while loading, and nothing for a person the upload times are not shown to", () => {
  assert.equal(line(null), "");
  assert.equal(line({ shown: false }), "");
});

test("the line: the older sheet's time, its age, who, and the state as a word and an icon", () => {
  const info = { shown: true, canUpload: true, opensPortal: true, students: { at: ago(1 * H), by: "Mona Example", rows: 120 }, gigs: { at: ago(2 * H), by: "Hany Sample", rows: 400 } };
  const html = line(info);
  const words = text(html);
  assert.match(words, /Portal data as of 12:00 today · 2 h ago · by Hany Sample/, words);
  assert.match(words, /\(the gigs sheet, the older of the two\)/);
  assert.match(html, /fresh-line is-fresh/);
  assert.match(html, /fresh-chip is-fresh"><svg[^>]*>.*?<\/svg>Fresh</, "an icon beside the word");
  assert.match(words, /Gigs portal view/, "fresh: a way to the tab, not a call to upload");
  assert.doesNotMatch(line(info, { onPortal: true }), /fresh-go/, "no link on the Portal tab itself");
  assert.doesNotMatch(text(line(info, { compact: true })), /by Hany/, "the compact line leaves the name out");
});

test("stale data asks the uploaders to upload; others only get the way to the tab", () => {
  const info = { shown: true, canUpload: true, opensPortal: true, students: { at: ago(30 * H), by: "Mona Example" }, gigs: { at: ago(26 * H), by: "Mona Example" } };
  const html = line(info);
  assert.match(html, /is-stale/);
  assert.match(text(html), /Stale/);
  assert.match(text(html), /Upload/);
  assert.match(text(html), /yesterday/);
  assert.doesNotMatch(text(line({ ...info, canUpload: false })), /Upload/);
  assert.doesNotMatch(line({ ...info, opensPortal: false }), /fresh-go/, "a coach has no Gigs portal view tab");
  assert.match(line({ ...info, students: { at: ago(7 * H) }, gigs: { at: ago(7 * H) } }), /is-aging/);
});

test("nothing uploaded yet reads as such", () => {
  const words = text(line({ shown: true, opensPortal: true, students: null, gigs: null }));
  assert.match(words, /The portal sheets have not been uploaded yet\./);
  assert.match(words, /Not uploaded yet/);
});

test("the line in Arabic", () => {
  const info = { shown: true, canUpload: true, opensPortal: true, students: { at: ago(1 * H), by: "Mona Example" }, gigs: { at: ago(1 * H), by: "Mona Example" } };
  const words = text(line(info, { locale: "ar" }));
  assert.match(words, /بيانات البوابة حتى 13:00 اليوم/, words);
  assert.match(words, /منذ 1 ساعة/);
  assert.match(words, /حديثة/);
  assert.doesNotMatch(words, /Portal data|Fresh|today/);
});

const history = [
  { at: ago(1 * H), by: "Mona Example", sheet: "gigs", rows: 412, added: 12, gone: 3, first: false, file: "portal-gigs.xlsx" },
  { at: ago(3 * H), by: "Hany Sample", sheet: "students", rows: 260, added: 0, gone: 0, first: false, file: "portal-students.xlsx" },
  { at: ago(26 * H), by: "Rasha Test", sheet: "students", rows: 250, added: 250, gone: 0, first: true, file: null },
  { at: ago(50 * H), by: null, sheet: "gigs", rows: 300, added: null, gone: null, first: false, file: null },
];
const panel = (info, more = {}) => render(React.createElement(feed.PortalFeedView, { info, now: NOW, ...more }), more.locale);

test("the feed panel, empty: both sheets not uploaded, no upload in the history", () => {
  const words = text(panel({ shown: true, canUpload: true, students: null, gigs: null, history: [], historyDays: 30 }, { onChooseBoth: () => {} }));
  assert.match(words, /Portal feed/);
  assert.equal(words.match(/Not uploaded yet/g).length, 4, "each sheet: its words and its chip");
  assert.match(words, /No upload in the last 30 days\./);
  assert.match(words, /Choose both files/);
  assert.equal(panel({ shown: false }), "");
});

test("the feed panel, with uploads: each sheet's age, which is older, the history and what changed", () => {
  const before = { students: 250, linked: 240, graduated: 40, gigs: 400, approved: 120, rejected: 10, pending: 30 };
  const after = { ...before, approved: 131, rejected: 12, pending: 25 };
  const applied = [{ sheet: "gigs", fileName: "portal-gigs.xlsx", done: { rows: 412, skipped: 0, changes: { first: false, rows_before: 403, rows_now: 412, missing_now: 3 } }, before, after }];
  const info = { shown: true, canUpload: true, students: { at: ago(1 * H), by: "Mona Example", rows: 260 }, gigs: { at: ago(10 * H), by: "Hany Sample", rows: 412 }, history, historyDays: 30 };
  const html = panel(info, { applied, onClear: () => {} });
  const words = text(html);
  assert.match(words, /Students sheet 13:00 today · 1 h ago by Mona Example/, words);
  assert.match(words, /The gigs sheet is 9 hours older than the students sheet\./);
  assert.match(html, /feed-sheet is-aging/, "the gigs sheet, 10 hours old");
  assert.match(words, /What changed/);
  assert.match(words, /412 gigs in the sheet \(403 before\)\./);
  assert.match(words, /12 new gigs\./);
  assert.match(words, /3 gigs left the sheet\./);
  assert.match(words, /Approved on the portal: 120 → 131\./);
  assert.match(words, /Rejected on the portal: 10 → 12\./);
  assert.match(words, /Upload history/);
  assert.match(words, /\+12 new · −3 gone/);
  assert.match(words, /No rows added or gone/);
  assert.match(words, /First upload/);
  assert.match(words, /Rasha Test/);
  assert.match(words, /12:00 yesterday Rasha Test/, "no second \"yesterday\" under yesterday's time");
  assert.match(html, /title="Uploads before 25 December 2026 did not record what they changed\."/);
  assert.doesNotMatch(html, /Choose both files/, "the button comes only with the page's upload flow");
});

test("the feed panel in Arabic", () => {
  const info = { shown: true, canUpload: true, students: { at: ago(30 * H), by: "Mona Example" }, gigs: { at: ago(1 * H), by: "Mona Example" }, history, historyDays: 30 };
  const words = text(panel(info, { locale: "ar" }));
  assert.match(words, /موجز البوابة/);
  assert.match(words, /سجل الرفع/);
  assert.match(words, /ملف الطلاب أقدم من ملف الأعمال بـ29 ساعة/);
  assert.match(words, /قديمة/);
  assert.match(words, /\+12 جديد · −3 خرج/);
  assert.doesNotMatch(words, /Upload history|Students sheet|Stale/);
});

test("before applying: an identical file says so; another shows its changes", () => {
  const same = { sheet: "students", rowsFile: 3, rowsInUse: 3, added: 0, gone: 0, changed: 0, sameName: true, identical: true };
  const words = text(render(React.createElement(feed.DuplicateNotice, { check: same })));
  assert.match(words, /This looks identical to the last upload \(3 rows, no changes\)\. Nothing needs uploading\. You can still apply it\./);
  const other = text(render(React.createElement(feed.DuplicateNotice, { check: { ...same, added: 2, changed: 1, rowsFile: 5, identical: false, sameName: false } })));
  assert.match(other, /2 new students, 0 gone, 1 with other figures \(5 rows now, 3 in use\)/);
  assert.equal(render(React.createElement(feed.DuplicateNotice, { check: null })), "");
  assert.equal(render(React.createElement(feed.DuplicateNotice, { check: { ...same, rowsInUse: null } })), "", "nothing in use: nothing to compare");
  assert.match(text(render(React.createElement(feed.DuplicateNotice, { check: same }), "ar")), /يبدو هذا الملف مطابقًا لآخر رفع \(3 صف، بلا تغييرات\)/);
});

// ---- One place for the limits ------------------------------------------------------

const source = (path) => readFileSync(join(root, path), "utf8");
const screens = ["app/operations.tsx", "app/portal-view.tsx", "app/portal-qc.tsx", "app/coach-progress.tsx"];

test("every screen given the line draws the shared component, which reads the shared limits", () => {
  for (const file of screens) {
    const s = source(file);
    assert.match(s, /import \{ PortalFreshness \} from "\.\/data-freshness";/, file);
    assert.match(s, /<PortalFreshness\b/, file);
    // No copy of the limits: no hours compared with a bare 6 or 24.
    assert.doesNotMatch(s, /\b(apart|hours|age)\w*\s*[<>]=?\s*(6|24)\b/, file);
  }
  assert.match(source("app/data-freshness.tsx"), /from "@\/lib\/domain\/data-freshness"/);
  assert.match(source("lib/domain/portal-feed.ts"), /import \{ FRESH_AMBER_HOURS, timeOf \} from "\.\/data-freshness\.ts";/);
});

test("the limits are defined once in the whole app", () => {
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(join(root, dir))) {
      const rel = dir + "/" + name;
      if (statSync(join(root, rel)).isDirectory()) walk(rel);
      else if (/\.(ts|tsx|mjs)$/.test(name)) files.push(rel);
    }
  };
  for (const dir of ["app", "lib", "components"]) walk(dir);
  const defining = files.filter((f) => /\b(FRESH_AMBER_HOURS|FRESH_RED_HOURS)\s*=/.test(source(f)));
  assert.deepEqual(defining, ["lib/domain/data-freshness.ts"]);
});
