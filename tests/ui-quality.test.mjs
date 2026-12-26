import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { createServer } from "vite";

import { activeFilterChips, foldedActiveCount, oldProofsToAct, qualityTabs } from "../lib/domain/quality-view.ts";
import { firstVerdict, gigLists, waitsForCoach } from "../lib/domain/coach-gigs-view.ts";

// The Quality and portal screens (25 December 2026): the Quality tab in three
// sections, the portal's cohort table ahead of its analysis panels, the
// folded filters of the feedback review and the attendance check, the coach's
// Gigs tab opening on what waits for them, and labels, keyboard access and
// right-to-left safety on the way. Markup is rendered without a browser; the
// rest is checked on the source, so a later change cannot quietly undo it.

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

const read = (file) => readFile(new URL("../" + file, import.meta.url), "utf8");
const parse = (file, source) => ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

async function renderIn(locale, modulePath, exportName, props = {}, children = []) {
  const { LocaleProvider } = await vite.ssrLoadModule("/lib/i18n/context.tsx");
  const mod = await vite.ssrLoadModule(modulePath);
  return renderToStaticMarkup(React.createElement(LocaleProvider, { locale }, React.createElement(mod[exportName], props, ...children)));
}

// ---- the Quality tab's sections -------------------------------------------

test("the Quality tab opens on the queue for reviewers and on the students' status for everyone else", () => {
  assert.deepEqual(qualityTabs({ seesQueue: true, decides: true }), { tabs: ["review", "status", "older"], first: "review" });
  // A coordinator, supervisor or Coach Operations watch the queue but do not decide on it.
  assert.deepEqual(qualityTabs({ seesQueue: true, decides: false }), { tabs: ["review", "status", "older"], first: "status" });
  // Higher Board does not see the queue at all, so it is not offered.
  assert.deepEqual(qualityTabs({ seesQueue: false, decides: false }), { tabs: ["status", "older"], first: "status" });
  // Deciding without seeing the queue cannot happen, but the first section must still exist.
  assert.equal(qualityTabs({ seesQueue: false, decides: true }).first, "status");
});

test("the Quality tab's strip marks the role's section and holds only that section", async () => {
  const labels = { review: "To review", status: "Students' status", older: "Older proofs" };
  const { TabsContent } = await vite.ssrLoadModule("/components/ui/tabs.tsx");
  const panes = (...ids) => ids.map((id) => React.createElement(TabsContent, { key: id, value: id }, "PANE-" + id));
  for (const [plan, open, shut] of [
    [qualityTabs({ seesQueue: true, decides: true }), "review", ["status", "older"]],
    [qualityTabs({ seesQueue: true, decides: false }), "status", ["review", "older"]],
  ]) {
    const html = await renderIn("en", "/app/quality-tabs.tsx", "QualityTabs", { plan, labels, counts: { review: 7 } }, panes("review", "status", "older"));
    assert.match(html, /role="tablist"/);
    assert.match(html, /aria-label="Quality review sections"/);
    assert.equal((html.match(/role="tab"/g) || []).length, 3);
    // Exactly one tab is selected, and it is the role's first one (renderToStaticMarkup writes ' as &#x27;).
    const selected = html.split("<button").filter((chunk) => chunk.includes('aria-selected="true"'));
    assert.equal(selected.length, 1);
    assert.ok(selected[0].includes(labels[open].replace(/'/g, "&#x27;")), "the selected tab is " + open);
    assert.match(html, new RegExp("PANE-" + open));
    for (const id of shut) assert.doesNotMatch(html, new RegExp("PANE-" + id), "only the open section is in the page");
    assert.match(html, /<span class="count"><bdi dir="ltr">7<\/bdi><\/span>/, "the queue's waiting count sits on its tab");
  }
  // No count is drawn while it is not known (the service links are still loading).
  const loading = await renderIn("en", "/app/quality-tabs.tsx", "QualityTabs", { plan: qualityTabs({ seesQueue: true, decides: true }), labels }, panes("review"));
  assert.doesNotMatch(loading, /class="count"/);
  // Higher Board's strip has two tabs.
  const board = await renderIn("en", "/app/quality-tabs.tsx", "QualityTabs", { plan: qualityTabs({ seesQueue: false, decides: false }), labels }, panes("status", "older"));
  assert.equal((board.match(/role="tab"/g) || []).length, 2);
  assert.doesNotMatch(board, /To review/);
});

test("the Quality page in operations.tsx has the three sections and no pre-selected decision", async () => {
  const source = await read("app/operations.tsx");
  assert.match(source, /<QualityTabs[\s\S]{0,400}qualityTabs\(\{ seesQueue: canSeeServiceQueue, decides: canDecideServiceLinks \}\)/);
  for (const id of ["review", "status", "older"]) assert.match(source, new RegExp('<TabsContent value="' + id + '">'));
  // Every control of the old page is still inside one of the sections.
  const page = source.slice(source.indexOf("<QualityTabs"), source.indexOf("</QualityTabs>"));
  for (const must of ["service_qc_assign", "evidence_qc_assign", "Export review decisions (Excel)", "Reviewer activity", "submissionPanel", 'open("review", r)', 'open("service_qc_review"', "Quality review queue"])
    assert.ok(page.includes(must), must + " is on the Quality page");
  // The review dialog starts with nothing chosen: an approval is final.
  assert.doesNotMatch(source, /decision: r\.qc_status === "Needs Correction" \? "Lock"/);
  assert.match(source, /open\("service_qc_review", \{ \.\.\.r, service_id: r\.id, student_id: r\.student_id, decision: "" \}\)/);
  assert.match(source, /label: t\("Approve \(final\)"\)/);
  assert.match(source, /label: t\("Reject and send back"\)/);
});

// ---- the count on "Older proofs" -------------------------------------------------

const proof = (status, qc_actor = null, recorder = "someone-else") => ({ status, qc_actor, recorder });

test("the Older proofs count is the proofs this person may act on, by the queue's own button test", () => {
  const rows = [
    proof("Coordinator L1"),
    proof("Quality Review", "me"),
    proof("Quality Review", "them"),
    proof("L3 Review"),
    proof("Accepted"),
    proof("Rejected"),
  ];
  // Someone who may act on everything waiting: the three waiting steps, not the finished or rejected ones.
  assert.equal(oldProofsToAct(rows, { assignedOnly: false, userId: "me", mayReview: () => true }), 4);
  // The permission test decides row by row, and it is the page's own function that is asked.
  assert.equal(oldProofsToAct(rows, { assignedOnly: false, userId: "me", mayReview: (r) => r.status === "Quality Review" }), 2);
  // A reviewer whose only authority is quality review acts on what is assigned to them.
  assert.equal(oldProofsToAct(rows, { assignedOnly: true, userId: "me", mayReview: (r) => r.status === "Quality Review" }), 1);
  assert.equal(oldProofsToAct(rows, { assignedOnly: true, userId: "me", mayReview: () => true }), 1);
  // Nobody may act on any: no number.
  assert.equal(oldProofsToAct(rows, { assignedOnly: false, userId: "me", mayReview: () => false }), 0);
  assert.equal(oldProofsToAct([], { assignedOnly: false, userId: "me", mayReview: () => true }), 0);
  // A proof's own recorder never reviews it: that stays in the page's function, which sees the row.
  const mine = proof("Coordinator L1", null, "me");
  assert.equal(oldProofsToAct([mine, proof("Coordinator L1")], { assignedOnly: false, userId: "me", mayReview: (r) => r.recorder !== "me" }), 1);
});

test("the Older proofs tab shows its count only above zero and the page uses the queue's own rule", async () => {
  const labels = { review: "To review", status: "Students' status", older: "Older proofs" };
  const { TabsContent } = await vite.ssrLoadModule("/components/ui/tabs.tsx");
  const panes = ["review", "status", "older"].map((id) => React.createElement(TabsContent, { key: id, value: id }, "PANE-" + id));
  const plan = qualityTabs({ seesQueue: true, decides: true });
  const withCount = await renderIn("en", "/app/quality-tabs.tsx", "QualityTabs", { plan, labels, counts: { review: 2, older: 5 } }, panes);
  const older = withCount.split("<button").find((chunk) => chunk.includes("Older proofs"));
  assert.match(older, /<span class="count"><bdi dir="ltr">5<\/bdi><\/span>/);
  // Zero is passed as nothing (`|| undefined`), so the tab carries no badge.
  const none = await renderIn("en", "/app/quality-tabs.tsx", "QualityTabs", { plan, labels, counts: { review: 2, older: undefined } }, panes);
  assert.doesNotMatch(none.split("<button").find((chunk) => chunk.includes("Older proofs")), /class="count"/);
  // The role still opens on the same section, with or without the number.
  assert.match(withCount.split("<button").find((chunk) => chunk.includes('aria-selected="true"')), /To review/);
  assert.match(none.split("<button").find((chunk) => chunk.includes('aria-selected="true"')), /To review/);

  const source = await read("app/operations.tsx");
  assert.match(source, /older: oldProofsToAct\(evidence, \{ assignedOnly, userId: user\.id, mayReview: mayReviewEvidence \}\) \|\| undefined/);
  // The queue's buttons still use the very test the number is built from.
  assert.ok(source.includes("(!assignedOnly || r.qc_actor === user.id) && mayReviewEvidence(r) && ("));
});

// ---- the review dialog's words ----------------------------------------------------

test("the review dialog's footnote and the server's refusal are in Arabic and use the buttons' words", async () => {
  const { ar } = await vite.ssrLoadModule("/lib/i18n/ar.ts");
  const source = await read("app/operations.tsx");
  // The footnote names the two buttons by their own labels.
  const footnote = source.match(/!form\.decision && <p className="footnote">\{t\("([^"]+)"\)\}/)?.[1];
  assert.ok(footnote, "the footnote is there");
  assert.ok(footnote.includes("Approve (final)") && footnote.includes("Reject and send back"), footnote);
  assert.ok(source.includes('label: t("Approve (final)")') && source.includes('label: t("Reject and send back")'));
  assert.ok(typeof ar[footnote] === "string" && ar[footnote].includes(ar["Approve (final)"]) && ar[footnote].includes(ar["Reject and send back"]), "its Arabic names the same two buttons");
  assert.ok(!("Choose Approve or Reject first. Nothing is chosen for you." in ar), "the old wording is not left behind");
  // The server's own sentence, read from the route (which is not changed), has an Arabic entry.
  const route = await read("app/api/operations/route.ts");
  const sentence = route.match(/\["Lock", "Needs Correction"\]\.includes\(x\.decision\),\s*"([^"]+)"/)?.[1];
  assert.equal(sentence, "Choose Lock or Needs Correction.");
  assert.ok(typeof ar[sentence] === "string" && ar[sentence].length > 0);
  assert.ok(ar[sentence].includes(ar["Approve (final)"]) && ar[sentence].includes(ar["Reject and send back"]), "it names the buttons the Arabic reader sees");
  // The key is defined once in the file: a second one would be a silent override.
  const raw = await readFile(new URL("../lib/i18n/ar.ts", import.meta.url), "utf8");
  assert.equal(raw.split('"' + sentence + '":').length - 1, 1);
});

// ---- the folded filters ---------------------------------------------------

const blank = { q: "", provider: "All", track: "All", groups: [], coach: "All", week: "All", from: "", to: "", day: "All", time: "All", reviewer: "All", status: "All" };
const folded = ["provider", "track", "groups", "day", "time", "from", "to", "reviewer"];
const describe = (key, value) => ({ label: key, value: String(value) });

test("a filter left alone makes no chip, a filter in effect makes one that undoes it", () => {
  assert.deepEqual(activeFilterChips(blank, blank, folded, describe), []);
  assert.equal(foldedActiveCount(blank, blank, folded), 0);

  const now = { ...blank, provider: "YAT", from: "2026-12-01", coach: "C1", q: "ali" };
  const chips = activeFilterChips(now, blank, folded, describe);
  // Only the folded filters are named: the search and the coach are in plain view.
  assert.deepEqual(chips.map((c) => c.id), ["provider", "from"]);
  assert.deepEqual(chips[0].remove, { provider: "All" });
  assert.deepEqual(chips[1].remove, { from: "" });
  assert.equal(foldedActiveCount(now, blank, folded), 2);
  // Taking a chip off puts that filter back and nothing else.
  assert.deepEqual({ ...now, ...chips[0].remove }, { ...now, provider: "All" });
});

test("a chosen list of groups gives one chip per group, each taken off alone", () => {
  const now = { ...blank, groups: ["G1", "G2", "G3"] };
  const chips = activeFilterChips(now, blank, folded, describe);
  assert.deepEqual(chips.map((c) => c.id), ["groups:G1", "groups:G2", "groups:G3"]);
  assert.deepEqual(chips[1].remove, { groups: ["G1", "G3"] });
  assert.equal(foldedActiveCount(now, blank, folded), 1, "a list counts once on the button");
  // A starting list (none today) is not shown as a chip.
  assert.deepEqual(activeFilterChips({ ...blank, groups: ["G1"] }, { ...blank, groups: ["G1"] }, folded, describe), []);
});

test("the attendance check's own starting value is not a chip", () => {
  const checkers = { ...blank, status: "Not checked", checker: "All" };
  assert.deepEqual(activeFilterChips(checkers, checkers, ["checker"], describe), []);
});

test("the folded-filter pieces render with the right semantics in English and Arabic", async () => {
  const button = await renderIn("en", "/app/filter-fold.tsx", "MoreFiltersButton", { open: false, onToggle() {}, active: 2, controls: "more" });
  assert.match(button, /aria-expanded="false"/);
  assert.match(button, /More filters/);
  assert.match(button, /<span class="count"><bdi dir="ltr">2<\/bdi><\/span>/);
  assert.doesNotMatch(button, /aria-controls/, "nothing to point at while it is folded");
  const open = await renderIn("ar", "/app/filter-fold.tsx", "MoreFiltersButton", { open: true, onToggle() {}, active: 0, controls: "more" });
  assert.match(open, /aria-expanded="true"/);
  assert.match(open, /aria-controls="more"/);
  assert.match(open, /فلاتر أقل/);
  assert.doesNotMatch(open, /class="count"/);

  assert.equal(await renderIn("en", "/app/filter-fold.tsx", "MoreFiltersPanel", { open: false, id: "more" }, ["x"]), "");
  assert.match(await renderIn("en", "/app/filter-fold.tsx", "MoreFiltersPanel", { open: true, id: "more" }, ["x"]), /<div id="more" class="fr-filters fr-filters-more">x<\/div>/);

  const chips = [{ id: "provider", label: "Provider", value: "YAT", remove: { provider: "All" } }];
  const en = await renderIn("en", "/app/filter-fold.tsx", "FilterChips", { chips, onRemove() {}, onClear() {} });
  assert.match(en, /role="group" aria-label="Active filters"/);
  assert.match(en, /aria-label="Remove the filter Provider: YAT"/);
  assert.match(en, /Clear filters/);
  const ar = await renderIn("ar", "/app/filter-fold.tsx", "FilterChips", { chips, onRemove() {} });
  assert.match(ar, /الفلاتر المطبّقة/);
  assert.match(ar, /إزالة الفلتر Provider: YAT/);
  assert.doesNotMatch(ar, /إلغاء التصفية/, "no clear button when there is nothing to clear to");
  assert.equal(await renderIn("en", "/app/filter-fold.tsx", "FilterChips", { chips: [], onRemove() {} }), "");
});

test("the feedback review and the attendance check keep five filters in view and fold the rest", async () => {
  for (const [file, visible, hidden] of [
    ["app/feedback-review.tsx", ["Coach", "Week", "Review"], ["Provider", "Track", "Groups", "Day", "Time", "Reviewer"]],
    ["app/attendance-check.tsx", ["Coach", "Week", "Check"], ["Provider", "Track", "Groups", "Day", "Time", "Checked by"]],
  ]) {
    const source = await read(file);
    const bar = source.slice(source.indexOf('<div className="fr-filters">'), source.indexOf("<MoreFiltersPanel"));
    const panel = source.slice(source.indexOf("<MoreFiltersPanel"), source.indexOf("</MoreFiltersPanel>"));
    for (const label of visible) assert.ok(bar.includes(`label={t("${label}")}`), `${file}: ${label} is in plain view`);
    for (const label of hidden) {
      assert.ok(panel.includes(`label={t("${label}")}`), `${file}: ${label} is under More filters`);
      assert.ok(!bar.includes(`label={t("${label}")}`), `${file}: ${label} is not also in plain view`);
    }
    assert.ok(panel.includes(`t("From")`) && panel.includes(`t("To")`), `${file}: the dates are under More filters`);
    assert.match(source, /<MoreFiltersButton /);
    assert.match(source, /<FilterChips /);
  }
});

// ---- the portal --------------------------------------------------------------

test("the portal's cohort table comes before its analysis panels, and every panel starts folded", async () => {
  const view = await read("app/portal-view.tsx");
  const table = view.indexOf('t("Cohort in the portal · {v0} students"');
  const analysis = view.indexOf('<section className="portal-analysis"');
  assert.ok(table > 0 && analysis > table, "the cohort table is ahead of the analysis section");
  for (const panel of ["<PortalDuplicates />", "<GraduatesByGroup", "<PortalGap", "<PortalCoachStudents"]) {
    assert.ok(view.indexOf(panel, analysis) > analysis, panel + " is inside the analysis section");
    assert.equal(view.split(panel).length - 1, 1, panel + " is drawn once");
  }
  // The panels are <details> and none of them opens by default.
  const graduates = await read("app/graduates-by-group.tsx");
  // It opens only when a caller asks, and the default is closed: nobody passes startOpen.
  assert.match(graduates, /startOpen = false/);
  assert.match(graduates, /<details className="panel portal-gap" open=\{startOpen\}>/);
  assert.doesNotMatch(view, /<GraduatesByGroup[^>]*startOpen/, "the portal tab does not ask for it open");
  assert.match(await read("app/portal-coach-students.tsx"), /<details className="panel portal-gap">/);
  assert.match(await read("app/portal-gap.tsx"), /<details className="panel portal-gap" open=\{open\}>/);
  assert.match(view, /<PortalGap key=/, "the portal tab does not ask for it open");
});

test("the sheet upload can be reached with the keyboard and a failed read offers a retry", async () => {
  const view = await read("app/portal-view.tsx");
  const button = await read("app/sheet-upload-button.tsx");
  assert.doesNotMatch(view + button, /type="file"[^>]*\bhidden\b/, "a hidden file input cannot be tabbed to");
  assert.match(button, /type="file"\s+className="sr-only"/);
  const css = await read("app/globals.css");
  // The ring is for keyboard focus only (not after a click); focus-within would draw it for a mouse click too.
  assert.match(css, /\.portal-file:has\(:focus-visible\)\{outline:3px solid/);
  assert.doesNotMatch(css, /\.portal-file:focus-within/);
  assert.match(view, /loadFailed && \(/);
  assert.match(view, /onClick=\{load\}>\{t\("Try again"\)\}/);
});

test("the two upload fields of the portal are told apart by name, in English and Arabic", async () => {
  const names = (html) => [...html.matchAll(/<input[^>]*type="file"[^>]*>/g)].map((m) => m[0].match(/aria-label="([^"]*)"/)?.[1]);
  const run = (locale, sheet, hasVersion) => renderIn(locale, "/app/sheet-upload-button.tsx", "SheetUploadButton", { sheet, hasVersion, disabled: false, onFile() {} });
  const en = [await run("en", "Students sheet", false), await run("en", "Gigs sheet", false)];
  assert.deepEqual(names(en[0]), ["Upload the Students sheet"]);
  assert.deepEqual(names(en[1]), ["Upload the Gigs sheet"]);
  const again = [await run("en", "Students sheet", true), await run("en", "Gigs sheet", true)];
  assert.deepEqual(names(again[0]), ["Upload a new version of the Students sheet"]);
  assert.deepEqual(names(again[1]), ["Upload a new version of the Gigs sheet"]);
  // The name starts with the words that are shown on the button.
  assert.match(en[0], /Upload<input/);
  assert.match(again[0], /Upload a new version<input/);
  const { ar } = await vite.ssrLoadModule("/lib/i18n/ar.ts");
  const arabic = [await run("ar", ar["Students sheet"], false), await run("ar", ar["Gigs sheet"], true)];
  assert.deepEqual(names(arabic[0]), ["رفع " + ar["Students sheet"]]);
  assert.deepEqual(names(arabic[1]), ["رفع نسخة جديدة من " + ar["Gigs sheet"]]);
  assert.notEqual(names(arabic[0])[0], names(arabic[1])[0]);
  // Still a real file field, visually hidden, that can be reached and is not disabled.
  assert.match(en[0], /<input type="file" class="sr-only" accept="\.xlsx,\.csv"/);
  assert.doesNotMatch(en[0], /disabled/);
  assert.match(en[0], /<label class="small-btn portal-file">/);
  // While an upload is running the field is switched off, as it was.
  const busy = await renderIn("en", "/app/sheet-upload-button.tsx", "SheetUploadButton", { sheet: "Gigs sheet", hasVersion: true, disabled: true, onFile() {} });
  assert.match(busy, /<input[^>]*type="file"[^>]*disabled/);
  // The portal page hands each button its own sheet's name.
  const view = await read("app/portal-view.tsx");
  assert.match(view, /<SheetUploadButton\s+sheet=\{sheet === "students" \? t\("Students sheet"\) : t\("Gigs sheet"\)\}/);
});

// ---- the coach's Gigs tab ------------------------------------------------------

test("the coach's Gigs tab opens on everything waiting, approved and rejected together", () => {
  assert.equal(firstVerdict, "Waiting");
  const gigs = [
    { id: 1, waiting: true, qc_status: "Rejected" },
    { id: 2, waiting: true, qc_status: "Rejected" },
    { id: 3, waiting: true, qc_status: "Pending" },
    { id: 4, waiting: false, qc_status: "Approved" },
    { id: 5, waiting: true, qc_status: "Approved" },
  ];
  const lists = gigLists(gigs);
  // A coach whose waiting gigs are all rejected is no longer told "Nothing in this list".
  assert.deepEqual(lists.Waiting.map((g) => g.id), [1, 2, 5]);
  assert.deepEqual(lists.Approved.map((g) => g.id), [4, 5]);
  assert.deepEqual(lists.Rejected.map((g) => g.id), [1, 2]);
  assert.deepEqual(lists.Pending.map((g) => g.id), [3]);
  assert.equal(lists.All.length, 5);
  // The same number as the Overview notice, which counts a gig the coach has to carry out.
  assert.equal(gigs.filter(waitsForCoach).length, lists.Waiting.length);
  assert.equal(waitsForCoach({ waiting: 0, qc_status: "Approved" }), false);
});

test("the Gigs tab and its Overview notice count the waiting gigs with one rule", async () => {
  const source = await read("app/coach-gigs.tsx");
  assert.match(source, /gigs\.filter\(waitsForCoach\)\.length/);
  assert.match(source, /useState<Verdict>\(firstVerdict\)/);
  assert.match(source, /\["Waiting", t\("Waiting for you · \{v0\}"/);
});

// ---- labels, keyboard and right-to-left -----------------------------------------

test("no search box or comment box in these screens is left with only a placeholder", async () => {
  const files = ["app/feedback-review.tsx", "app/attendance-check.tsx", "app/quality-reports.tsx", "app/portal-view.tsx", "app/portal-qc.tsx", "app/coach-gigs.tsx", "app/feedback-view.tsx"];
  const bare = [];
  for (const file of files) {
    const sf = parse(file, await read(file));
    const visit = (node, inLabel) => {
      const isLabel = ts.isJsxElement(node) && node.openingElement.tagName.getText(sf) === "label";
      const opening = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : null;
      if (opening && ["input", "textarea"].includes(opening.tagName.getText(sf))) {
        const names = opening.attributes.properties.map((p) => (ts.isJsxAttribute(p) ? p.name.getText(sf) : ""));
        const type = opening.attributes.properties.find((p) => ts.isJsxAttribute(p) && p.name.getText(sf) === "type")?.initializer?.getText(sf);
        const named = inLabel || names.includes("aria-label") || names.includes("aria-labelledby") || ["checkbox", "hidden"].includes(String(type).replace(/"/g, ""));
        if (names.includes("placeholder") && !named) bare.push(`${file}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1}`);
        if (!inLabel && !named && ["textarea"].includes(opening.tagName.getText(sf))) bare.push(`${file}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1} (no label)`);
      }
      ts.forEachChild(node, (child) => visit(child, inLabel || isLabel));
    };
    visit(sf, false);
  }
  assert.deepEqual(bare, [], "inputs and text boxes that only have a placeholder");
});

test("the breakdown rows of the feedback review are reachable and named for the keyboard", async () => {
  const source = await read("app/feedback-review.tsx");
  const row = source.slice(source.indexOf('className="fr-pick"'), source.indexOf("</tr>", source.indexOf('className="fr-pick"')));
  assert.match(row, /<button type="button" className="text-link fr-pick-btn"/);
  assert.match(row, /aria-label=\{t\("Narrow the results to \{v0\}"/);
  // The button handles the click itself, so a mouse click on it does not fire the row's handler too.
  assert.match(row, /e\.stopPropagation\(\); pick\(r\)/);
});

test("what these screens add uses logical properties and no direction word", async () => {
  for (const file of ["app/quality-tabs.tsx", "app/filter-fold.tsx", "lib/domain/quality-view.ts", "lib/domain/coach-gigs-view.ts"]) {
    const source = await read(file);
    assert.doesNotMatch(source, /\b(text-left|text-right|pl-\d|pr-\d|ml-\d|mr-\d|left-\d|right-\d)\b/, file);
  }
  // Every figure these screens add is wrapped to keep its digits in order.
  assert.match(await read("app/quality-tabs.tsx"), /<bdi dir="ltr">\{counts\[id\]\}<\/bdi>/);
  assert.match(await read("app/filter-fold.tsx"), /<bdi dir="ltr">\{active\}<\/bdi>/);
  const css = await read("app/globals.css");
  const block = css.slice(css.indexOf("/* next: ui-quality"), css.indexOf(".fr-kpis{display:grid"));
  assert.ok(block.length > 200, "the stylesheet block is there");
  assert.doesNotMatch(block, /\b(margin|padding|border)-(left|right)\b|text-align:\s*(left|right)|float:\s*(left|right)|(^|[{;\s])(left|right)\s*:/, "no physical left or right in the new rules");
});

test("every string these screens add has an Arabic translation with the same placeholders", async () => {
  const { ar } = await vite.ssrLoadModule("/lib/i18n/ar.ts");
  const keys = new Set();
  for (const file of ["app/quality-tabs.tsx", "app/filter-fold.tsx", "app/operations.tsx", "app/feedback-review.tsx", "app/attendance-check.tsx", "app/quality-reports.tsx", "app/portal-view.tsx", "app/portal-qc.tsx", "app/coach-gigs.tsx", "app/sheet-upload-button.tsx"]) {
    const sf = parse(file, await read(file));
    const visit = (node) => {
      if (ts.isCallExpression(node) && node.expression.getText(sf) === "t" && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])) keys.add(node.arguments[0].text);
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  const missing = [...keys].filter((key) => !(key in ar) && !/^(DEPI|Freelance Yard|name@example\.com|depi\/client-account-101|Approved design service|Banner design|https:\/\/…)$/.test(key));
  assert.deepEqual(missing, []);
  const mine = (await read("lib/i18n/ar.ts")).split(/\r?\n/);
  const start = mine.findIndex((line) => line.trim() === "// next: ui-quality");
  assert.ok(start > 0, "the block has its name");
  const entries = mine.slice(start + 1).filter((line) => /^\s+"/.test(line));
  assert.ok(entries.length >= 16);
  for (const line of entries) {
    const [, key, value] = line.match(/^\s+"((?:[^"\\]|\\.)*)":\s*"((?:[^"\\]|\\.)*)",?\s*$/) || [];
    assert.ok(key && value, "a well-formed entry: " + line.slice(0, 60));
    const names = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
    assert.equal(names(value), names(key), `placeholders differ for "${key}"`);
  }
  // The block keeps the file's line endings: all of one kind (a Windows checkout turns them to CRLF, the repository and CI hold LF).
  const raw = await readFile(new URL("../lib/i18n/ar.ts", import.meta.url), "utf8");
  const tail = raw.slice(raw.indexOf("// next: ui-quality"));
  const withCr = (tail.match(/\r\n/g) || []).length;
  const withoutCr = (tail.match(/(?<!\r)\n/g) || []).length;
  assert.ok(withCr === 0 || withoutCr === 0, "the block's line endings are all the same kind, not a mixture");
});
