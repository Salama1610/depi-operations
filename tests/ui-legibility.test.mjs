// Stored titles read in the reader's language, and the top-bar buttons have a
// usable size (28 December 2026). The colours are checked in ui-shell.test.mjs.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

// The dictionary and the helper import each other without file extensions, so
// they are loaded the way tests/i18n.test.mjs loads them.
const root = fileURLToPath(new URL("..", import.meta.url));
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
const { translator } = await vite.ssrLoadModule("/lib/i18n/index.ts");
const { riskReasonText, storedTitle } = await vite.ssrLoadModule("/lib/i18n/stored-title.ts");

const source = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const ar = translator("ar");
const en = translator("en");

test("a stored title the dictionary knows is shown in Arabic, and one it does not is left as written", () => {
  assert.equal(storedTitle(ar, "Contact the student this week"), "تواصل مع الطالب هذا الأسبوع");
  assert.equal(storedTitle(ar, "Something nobody has translated"), "Something nobody has translated");
  assert.equal(storedTitle(ar, null), "");
  assert.equal(storedTitle(ar, undefined), "");
});

test("recovery-plan and supervisor titles translate the prefix and each reason", () => {
  assert.equal(
    storedTitle(ar, "Recovery plan: No valid contact in 7 days; Attendance 60%"),
    "خطة استرداد: لا يوجد تواصل صالح منذ 7 أيام؛ الحضور 60%",
  );
  assert.equal(storedTitle(ar, "Supervisor intervention: 3 milestones behind"), "تدخل المشرف: متأخر 3 مرحلة");
  // A reason with no Arabic keeps its English; the prefix still translates.
  assert.equal(storedTitle(ar, "Recovery plan: Coach has not replied"), "خطة استرداد: Coach has not replied");
});

test("in English a stored title reads exactly as stored", () => {
  for (const title of [
    "Contact the student this week",
    "Recovery plan: No valid contact in 7 days; Attendance 60%",
    "Supervisor intervention: 1 milestone behind",
    "Complete weekly student check-in",
  ]) {
    assert.equal(storedTitle(en, title), title);
  }
});

test("the risk reasons keep their numbers", () => {
  assert.equal(riskReasonText(ar, "Attendance 62%"), "الحضور 62%");
  assert.equal(riskReasonText(ar, "4 failed attempts in 7 days"), "4 محاولات فاشلة خلال 7 أيام");
  assert.equal(riskReasonText(en, "2 milestones behind"), "2 milestones behind");
  // One milestone is singular in English (the console used to print "1 milestones behind").
  assert.equal(riskReasonText(en, "1 milestone behind"), "1 milestone behind");
  assert.equal(riskReasonText(ar, "1 milestone behind"), "متأخر مرحلة واحدة");
});

test("every screen that prints a stored title goes through the helper", () => {
  const operations = source("app/operations.tsx");
  assert.doesNotMatch(operations, /<strong>\{task\.title\}<\/strong>/);
  assert.doesNotMatch(operations, /<span>\{s\.next_task\?\.title/);
  assert.doesNotMatch(operations, /\$\{selectedStudent\.next_task\.title\}/);
  assert.match(operations, /storedTitle\(t, task\.title\)/);
  assert.match(operations, /storedTitle\(t, s\.next_task\.title\)/);
  assert.match(operations, /const riskReason = \(text: string\) => riskReasonText\(t, text\)/);
  assert.match(source("app/weekly-progress.tsx"), /storedTitle\(t, s\.next_task\.title\)/);
  assert.match(source("app/control-center.tsx"), /storedTitle\(t, n\.title\)/);
});

test("the top-bar buttons are at least 36px, and 44px on a phone", () => {
  const css = source("app/ui-shell.css").replace(/\/\*[\s\S]*?\*\//g, "");
  const wide = css.match(/\.header-actions \.icon-btn,[^{]*\{([^}]*)\}/);
  assert.ok(wide, "a rule sizes the top-bar buttons");
  assert.match(wide[1], /min-width:\s*36px/);
  assert.match(wide[1], /min-height:\s*36px/);
  const phone = css.match(/@media \(max-width: 767px\) \{\s*\.header-actions \.icon-btn,[^{]*\{([^}]*)\}/);
  assert.ok(phone, "a phone rule sizes them larger");
  assert.match(phone[1], /min-width:\s*44px/);
  assert.match(phone[1], /min-height:\s*44px/);
});

test("the sizes below 11px the audit found are raised", () => {
  const css = source("app/ui-shell.css").replace(/\/\*[\s\S]*?\*\//g, "");
  for (const selector of [".demo-label", ".table-subline"]) {
    const rule = css.match(new RegExp(`${selector.replace(/[.\[\]]/g, "\\$&")}\\s*\\{([^}]*)\\}`));
    assert.ok(rule, `${selector} has a rule`);
    const size = rule[1].match(/font-size:\s*(\d+)px/);
    assert.ok(size && Number(size[1]) >= 11, `${selector} is at least 11px`);
  }
});
