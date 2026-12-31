// The review line of the private version (31 December 2026): the lane switch
// between the Quality tab and Portal gigs QC, the Lead desk strip, and review
// mode of the portal gigs (one gig at a time, the keyboard doing the work).
// The pure rules are tested directly; the two screens are rendered without a
// browser in English and Arabic; and the decisions review mode sends are put
// through the real /api/portal-qc route on an in-memory database, the way the
// gig card's own buttons send them. The clock is pinned: nothing here depends
// on today's date.
import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { build } from "esbuild";

import {
  commentLimit,
  decideInput,
  decodeRejectComment,
  encodeRejectComment,
  gigsToGraduate,
  graduationRank,
  nextAfter,
  rejectProblem,
  rejectReasons,
  reviewKeyAction,
  standingFor,
  reviewQueue,
  typingIn,
  waitingFor,
} from "../lib/domain/portal-gig-review.ts";
import { ageParts, gigLaneStats, laneTabs, seesCoachStanding, serviceLaneStats } from "../lib/domain/quality-lanes.ts";
import { tabsFor } from "../lib/domain/access.ts";

const FIXED_NOW = Date.parse("2026-12-31T10:00:00.000Z");
const realNow = Date.now;
Date.now = () => FIXED_NOW;
after(() => {
  Date.now = realNow;
});

// ---- the queue ------------------------------------------------------------------------------

const row = (id, student, extra = {}) => ({
  portal_gig_id: id,
  portal_student_id: student,
  student_id: "S-" + student,
  reviewer: "member-a",
  status: "Pending",
  settled: false,
  assigned_at: "2026-12-20T08:00:00.000Z",
  ...extra,
});

test("the queue puts the students closest to graduation first, then the one waiting longest", () => {
  const standing = new Map([
    ["S-P1", { approved: 0 }],
    ["S-P2", { approved: 2 }],
    ["S-P3", { approved: 1 }],
    ["S-P4", { graduated: true, approved: 3 }],
    ["S-P5", { approved: 3 }],
    ["S-P6", { approved: 2 }],
  ]);
  const reviews = [
    row("G1", "P1", { assigned_at: "2026-12-01T08:00:00.000Z" }),
    row("G2", "P2", { assigned_at: "2026-12-10T08:00:00.000Z" }),
    row("G3", "P3"),
    row("G4", "P4", { assigned_at: "2026-11-01T08:00:00.000Z" }),
    row("G5", "P5"),
    // Two students one approval short: the one waiting longer first, and a student's gigs together.
    row("G6", "P6", { assigned_at: "2026-12-05T08:00:00.000Z" }),
    row("G7", "P2", { assigned_at: "2026-12-11T08:00:00.000Z" }),
    // Not linked to our records: as if nothing were approved yet.
    row("G8", "P8", { student_id: null, assigned_at: "2026-11-15T08:00:00.000Z" }),
    // Not this person's, decided, or settled on the portal first: not in their queue.
    row("G9", "P1", { reviewer: "member-b" }),
    row("G10", "P1", { status: "Approved" }),
    row("G11", "P1", { settled: true }),
  ];
  const of = (r) => (r.student_id ? standing.get(r.student_id) : undefined);
  const order = reviewQueue(reviews, { me: "member-a" }, of).map((r) => r.portal_gig_id);
  assert.deepEqual(order, ["G6", "G2", "G7", "G3", "G8", "G1", "G4", "G5"]);
  // The Quality Lead decides on every member's gigs, so theirs come in too.
  const lead = reviewQueue(reviews, { me: "lead", lead: true }, of).map((r) => r.portal_gig_id);
  assert.ok(lead.includes("G9"));
  assert.ok(!lead.includes("G10") && !lead.includes("G11"));
  assert.equal(waitingFor(reviews, { me: "member-b" }).length, 1);
});

test("a student's standing: the workspace's figures first, else the count the queue sends", () => {
  assert.deepEqual(standingFor({ portal_approved: 2 }, { graduated: true, approved: 3 }), { graduated: true, approved: 3 });
  assert.deepEqual(standingFor({ portal_approved: 2 }), { approved: 2 });
  assert.deepEqual(standingFor({ portal_approved: 0 }), { approved: 0 });
  assert.equal(standingFor({ portal_approved: null }), undefined);
  assert.equal(standingFor({}), undefined);
  // A Quality Member's workspace rarely holds the student: the count alone orders the queue.
  const reviews = [row("G1", "P1", { student_id: null, portal_approved: 0 }), row("G2", "P2", { student_id: null, portal_approved: 2 }), row("G3", "P3", { student_id: null, portal_approved: 1 })];
  assert.deepEqual(reviewQueue(reviews, { me: "member-a" }, (r) => standingFor(r)).map((r) => r.portal_gig_id), ["G2", "G3", "G1"]);
});

test("what a student still needs to graduate", () => {
  assert.equal(gigsToGraduate({ approved: 2 }), 1);
  assert.equal(gigsToGraduate({ approved: 0 }), 3);
  assert.equal(gigsToGraduate(undefined), 3);
  assert.equal(gigsToGraduate({ approved: 5 }), 0);
  assert.equal(gigsToGraduate({ graduated: true, approved: 1 }), 0);
  assert.deepEqual([graduationRank({ approved: 2 }), graduationRank({ approved: 1 }), graduationRank(null), graduationRank({ graduated: true })], [1, 2, 3, 9]);
});

test("after a decision or a skip the next gig not skipped comes, going round to the start", () => {
  const ids = ["A", "B", "C", "D"];
  assert.equal(nextAfter(ids, "A"), "B");
  assert.equal(nextAfter(ids, "D"), "A", "goes round");
  assert.equal(nextAfter(ids, "A", new Set(["B", "C"])), "D", "skipped ones are passed over");
  assert.equal(nextAfter(ids, "A", new Set(["B", "C", "D"])), "B", "when only skipped ones are left, they come back");
  assert.equal(nextAfter(["A"], "A"), null, "nothing else waits");
  assert.equal(nextAfter([], null), null);
  assert.equal(nextAfter(ids, null), "A");
});

// ---- the keys -------------------------------------------------------------------------------

test("the key table: each key, never while typing, and only the reason keys while rejecting", () => {
  const k = (key, extra = {}, rejecting = false) => reviewKeyAction({ key, ...extra }, { rejecting })?.kind ?? null;
  const table = [
    ["a", "approve"], ["A", "approve"], ["r", "reject"], ["s", "skip"], ["j", "next"], ["k", "prev"],
    ["ArrowDown", "next"], ["ArrowUp", "prev"], ["o", "openProof"], ["g", "openGig"], ["u", "undo"], ["z", "undo"],
    ["?", "help"], ["Escape", "cancel"], ["Enter", null], ["x", null], [" ", null], ["1", null],
  ];
  for (const [key, want] of table) assert.equal(k(key), want, "key " + key);
  // The Arabic layout types other letters on the same keys: the key's place decides.
  assert.equal(k("ش", { code: "KeyA" }), "approve");
  assert.equal(k("ق", { code: "KeyR" }), "reject");
  assert.equal(k("؟", { code: "Slash", shiftKey: true }), "help");
  // Shortcuts of the browser and the system are left alone.
  assert.equal(k("a", { ctrlKey: true }), null);
  assert.equal(k("r", { metaKey: true }), null);
  assert.equal(k("j", { altKey: true }), null);
  // Never while typing in a box.
  for (const target of [{ tagName: "INPUT", type: "text" }, { tagName: "INPUT", type: "search" }, { tagName: "TEXTAREA" }, { tagName: "SELECT" }, { tagName: "DIV", isContentEditable: true }, { tagName: "INPUT" }])
    assert.equal(k("a", { target }), null, JSON.stringify(target));
  // A focused button or checkbox is not typing.
  assert.equal(k("a", { target: { tagName: "BUTTON" } }), "approve");
  assert.equal(k("a", { target: { tagName: "INPUT", type: "checkbox" } }), "approve");
  assert.equal(typingIn(null), false);
  // While the reasons are open: the numbers pick, Enter sends, A does nothing.
  const reason = (key, extra) => reviewKeyAction({ key, ...extra }, { rejecting: true });
  assert.deepEqual(reason("1"), { kind: "reason", index: 0 });
  assert.deepEqual(reason("5"), { kind: "reason", index: 4 });
  assert.deepEqual(reason("٣", { code: "Digit3" }), { kind: "reason", index: 2 });
  assert.equal(reason("6"), null);
  assert.equal(k("Enter", {}, true), "send");
  assert.equal(k("a", {}, true), null);
  assert.equal(k("j", {}, true), null);
  assert.equal(k("Escape", {}, true), "cancel");
  assert.equal(k("Enter", { target: { tagName: "TEXTAREA" } }, true), null, "Enter in the comment box is a new line");
});

// ---- the reasons in the comment ------------------------------------------------------------

test("reject reasons are written into the comment in one fixed form and read back", () => {
  assert.deepEqual([...rejectReasons], ["Proof unclear", "Wrong marketplace", "Not matching the service", "Duplicate", "Other"]);
  assert.equal(encodeRejectComment(["Proof unclear"], "The screenshot is cut off."), "[reason: Proof unclear] The screenshot is cut off.");
  // Always in the listed order, once each, whatever order they were picked in; unknown names are dropped.
  assert.equal(encodeRejectComment(["Duplicate", "Proof unclear", "Duplicate", "Made up"], ""), "[reason: Proof unclear; Duplicate]");
  assert.equal(encodeRejectComment([], "  Only words.  "), "Only words.");
  for (const [reasons, text] of [
    [["Proof unclear"], "The screenshot is cut off."],
    [["Wrong marketplace", "Not matching the service"], "Posted on another site; see the link."],
    [["Duplicate"], ""],
    [["Other"], "Arabic words too: الإثبات غير واضح"],
    [[...rejectReasons], "Line one\nline two"],
    [[], "No reason picked"],
  ]) {
    const back = decodeRejectComment(encodeRejectComment(reasons, text));
    assert.deepEqual(back, { reasons, text: text.trim() }, JSON.stringify(reasons));
  }
  // A comment written before (or by the list's own box) has no reasons.
  assert.deepEqual(decodeRejectComment("Proof is blurry"), { reasons: [], text: "Proof is blurry" });
  assert.deepEqual(decodeRejectComment(null), { reasons: [], text: "" });
  assert.deepEqual(decodeRejectComment("[reason: Not a listed one] words"), { reasons: [], text: "words" });
});

test("a rejection needs a reason or words, words for Other, and stays under the server's limit", () => {
  assert.match(rejectProblem([], ""), /Pick a reason/);
  assert.match(rejectProblem([], "no"), /Pick a reason/);
  assert.equal(rejectProblem([], "Blurry proof"), null);
  assert.equal(rejectProblem(["Duplicate"], ""), null, "a reason alone is enough for the coach");
  assert.match(rejectProblem(["Other"], ""), /Other/);
  assert.equal(rejectProblem(["Other"], "Wrong price"), null);
  assert.match(rejectProblem(["Duplicate"], "x".repeat(commentLimit)), /2,000/);
  // What is sent passes the server's own rule (3 characters at least).
  assert.ok(encodeRejectComment(["Duplicate"], "").length >= 3);
});

test("review mode and the gig card send the same four fields", () => {
  assert.deepEqual(decideInput("PG-1", "Approved", "", true), { action: "decide", portal_gig_id: "PG-1", status: "Approved", comment: "", proof_checked: true });
  assert.deepEqual(Object.keys(decideInput(7, "Rejected", "x", false)).sort(), ["action", "comment", "portal_gig_id", "proof_checked", "status"]);
  assert.equal(decideInput(7, "Rejected", "x", false).portal_gig_id, "7");
  // Both places build their request with it.
  const card = fs.readFileSync(new URL("../app/portal-qc.tsx", import.meta.url), "utf8");
  const mode = fs.readFileSync(new URL("../app/portal-gig-review.tsx", import.meta.url), "utf8");
  assert.match(card, /send\(decideInput\(g\.portal_gig_id, status as "Approved" \| "Rejected" \| "Pending", comment, proofOpened\)\)/);
  assert.doesNotMatch(card, /action: "decide"/, "the card no longer writes the fields out by hand");
  assert.match(mode, /send\(decideInput\(id, status, comment, opened\.has\(id\)\)\)/);
  assert.match(mode, /send\(decideInput\(last\.id, "Pending", "", false\)\)/);
});

// ---- the lanes ------------------------------------------------------------------------------

test("the lane switch shows only when the person can open both tabs", () => {
  const lanes = (roles, extra = {}) => laneTabs(tabsFor({ id: "u1", roles, ...extra }));
  assert.deepEqual(lanes(["Quality Member"]), ["quality", "portal-qc"]);
  assert.deepEqual(lanes(["Quality Lead"]), ["quality", "portal-qc"]);
  assert.deepEqual(lanes(["Operations Systems / Admin"]), ["quality", "portal-qc"]);
  // They see the service links but not the portal queue: no switch.
  for (const role of ["Operations Coordinator", "Team Supervisor", "Project Operations", "Coach Operations", "Higher Board", "Coach"]) assert.deepEqual(lanes([role]), [], role);
  // A demo sign-in does not open Portal gigs QC (real students), so no switch either.
  assert.deepEqual(lanes(["Quality Member"], { id: "DEMO-q" }), []);
  assert.deepEqual(laneTabs(["quality"]), []);
  // The coach standing is pointed at only for those who can open it.
  assert.equal(seesCoachStanding(["Quality Lead"], tabsFor({ roles: ["Quality Lead"] })), false);
  assert.equal(seesCoachStanding(["Operations Systems / Admin"], tabsFor({ roles: ["Operations Systems / Admin"] })), true);
  assert.equal(seesCoachStanding(["Coach Operations"], ["quality"]), false, "and only with the Gigs portal view among their tabs");
});

test("each lane's figures come from what the page already holds", () => {
  const links = [
    { qc_status: "Pending", qc_actor: "m1", updated_at: "2026-12-29T08:00:00.000Z" },
    { qc_status: "Pending", qc_actor: "m2", updated_at: "2026-12-27T08:00:00.000Z" },
    { qc_status: "Needs Correction", qc_actor: "m1", updated_at: "2026-12-01T08:00:00.000Z" },
    { qc_status: "Locked", qc_actor: "m1", updated_at: "2026-11-01T08:00:00.000Z" },
  ];
  const reviewers = [{ id: "m1", name: "Member One" }, { id: "m2", name: "Member Two" }];
  assert.deepEqual(serviceLaneStats(links, [], reviewers), {
    waiting: 2,
    oldestAt: "2026-12-27T08:00:00.000Z",
    members: [{ id: "m1", name: "Member One", waiting: 1 }, { id: "m2", name: "Member Two", waiting: 1 }],
  });
  // Before the links are loaded: the per-student counts every page has.
  assert.deepEqual(serviceLaneStats(null, [{ links_pending: 2 }, { links_pending: "3" }, {}]), { waiting: 5 });
  const gigs = gigLaneStats(
    [row("G1", "P1", { reviewer: "m1" }), row("G2", "P2", { reviewer: "m2", assigned_at: "2026-12-02T08:00:00.000Z" }), row("G3", "P3", { settled: true, assigned_at: "2026-11-01T08:00:00.000Z" }), row("G4", "P4", { status: "Approved" })],
    reviewers,
  );
  assert.deepEqual(gigs, { waiting: 2, oldestAt: "2026-12-02T08:00:00.000Z", members: [{ id: "m1", name: "Member One", waiting: 1 }, { id: "m2", name: "Member Two", waiting: 1 }] });
  assert.deepEqual(ageParts(74.9), { days: 3, hours: 2 });
  assert.deepEqual(ageParts(-1), { days: 0, hours: 0 });
});

// ---- the screens, rendered ------------------------------------------------------------------

const root = fileURLToPath(new URL("..", import.meta.url));
const vite = await createServer({ appType: "custom", configFile: false, root, resolve: { alias: { "@": root } }, server: { middlewareMode: true } });
after(async () => {
  await vite.close();
});
async function renderIn(locale, modulePath, exportName, props = {}) {
  const { LocaleProvider } = await vite.ssrLoadModule("/lib/i18n/context.tsx");
  const mod = await vite.ssrLoadModule(modulePath);
  return renderToStaticMarkup(React.createElement(LocaleProvider, { locale }, React.createElement(mod[exportName], props)));
}

test("the lane switch: both lanes as links, this page marked in words, the Lead's strip", async () => {
  const stats = {
    quality: { waiting: 12, oldestAt: "2026-12-29T08:00:00.000Z", members: [{ id: "m1", name: "Member One", waiting: 7 }] },
    "portal-qc": { waiting: 54, oldestAt: "2026-12-28T08:00:00.000Z", members: [{ id: "m1", name: "Member One", waiting: 30 }] },
  };
  const open = () => {};
  const html = await renderIn("en", "/app/quality-lanes.tsx", "QualityLanes", { current: "portal-qc", lanes: ["quality", "portal-qc"], stats, open, now: FIXED_NOW });
  assert.match(html, /<nav class="ql" aria-label="Review lanes">/);
  assert.match(html, /href="\/quality"/);
  assert.match(html, /href="\/portal-qc"[^>]*aria-current="page"/);
  assert.match(html, /This page/, "the open lane is said in words, not only coloured");
  assert.match(html, /12 waiting · oldest 2 d 2 h/);
  assert.match(html, /54 waiting · oldest 3 d 2 h/);
  assert.doesNotMatch(html, /Lead desk/, "the strip is the Lead's");
  const lead = await renderIn("en", "/app/quality-lanes.tsx", "QualityLanes", { current: "portal-qc", lanes: ["quality", "portal-qc"], stats, open, lead: true, gapHref: "#pqc-gap", standing: true, now: FIXED_NOW });
  assert.match(lead, /Lead desk/);
  assert.match(lead, /Oldest waiting: Portal gigs · 3 d 2 h/);
  assert.match(lead, /<b>Member One<\/b> Service links 7 · Portal gigs 30/);
  assert.match(lead, /href="#pqc-gap"/);
  assert.match(lead, /href="\/portal"/);
  const noStanding = await renderIn("en", "/app/quality-lanes.tsx", "QualityLanes", { current: "quality", lanes: ["quality", "portal-qc"], stats: { quality: { waiting: 3 } }, open, lead: true, now: FIXED_NOW });
  assert.doesNotMatch(noStanding, /Coach standing/);
  assert.match(noStanding, /href="\/portal-qc"[^>]*>Portal gap \(on Portal gigs QC\)/);
  // With one lane there is nothing to switch between.
  assert.equal(await renderIn("en", "/app/quality-lanes.tsx", "QualityLanes", { current: "quality", lanes: [], open }), "");
  const ar = await renderIn("ar", "/app/quality-lanes.tsx", "QualityLanes", { current: "quality", lanes: ["quality", "portal-qc"], stats, open, lead: true, now: FIXED_NOW });
  assert.match(ar, /مسارات المراجعة/);
  assert.match(ar, /هذه الصفحة/);
  assert.match(ar, /مكتب القائد/);
  assert.doesNotMatch(ar, /Review lanes|This page|Lead desk|Oldest waiting/);
});

const gig = (id, student, extra = {}) => ({
  ...row(id, student),
  title: "Logo design " + id,
  student_name: "Invented Student " + student,
  group_id: "G-01",
  track: "Graphic Design",
  url: "https://example.com/gig/" + id,
  proof_url: "https://depiback.eyouthlearning.com/media/status_proof_screenshot/" + id + ".png",
  in_sheet: 1,
  proof_checked: true,
  same_proof: [],
  same_picture: [],
  same_link_day: [],
  notes: [],
  ...extra,
});

test("review mode, populated and empty, in English and Arabic", async () => {
  const queue = [gig("G1", "P1", { same_picture: ["G9"] }), gig("G2", "P2", { in_sheet: 0 })];
  const standingOf = (r) => ({ "S-P1": { approved: 2 }, "S-P2": { approved: 0 } })[r.student_id];
  const props = { queue, busy: false, send: async () => true, standingOf };
  const html = await renderIn("en", "/app/portal-gig-review.tsx", "PortalGigReview", props);
  assert.match(html, /1 of 2 waiting/);
  assert.match(html, /role="progressbar"[^>]*aria-valuemax="2"[^>]*aria-valuenow="0"/);
  assert.match(html, /Logo design G1/);
  assert.match(html, /2 of 3 gigs approved on the portal: one more and the student graduates/);
  // The proof first: the button says so, and each check has its state in words.
  assert.match(html, /Open the proof/);
  assert.match(html, /Proof not opened yet \(needed before a decision\)/);
  assert.match(html, /Same picture as the proof of gig G9/);
  assert.match(html, /class="pgr-check-word">Look</);
  assert.match(html, /class="pgr-check-word">To do</);
  for (const key of ["A", "R", "S", "J", "K", "O", "U", "?"]) assert.match(html, new RegExp("<kbd>" + key.replace("?", "\\?") + "</kbd>"), "key " + key + " shown on its button");
  assert.match(html, /Undo last/);
  assert.match(html, /Queue, closest to graduation first \(2\)/);
  assert.match(html, /aria-current="true"/);
  assert.equal((html.match(/class="small-btn [^"]*pgr-big/g) || []).length >= 5, true, "the decision buttons are the large ones");
  const ar = await renderIn("ar", "/app/portal-gig-review.tsx", "PortalGigReview", props);
  assert.match(ar, /1 من 2 بالانتظار/);
  assert.match(ar, /فحوص قبل أن تقرر/);
  assert.match(ar, /الطابور، الأقرب إلى التخرج أولًا/);
  assert.doesNotMatch(ar, /Checks before you decide|Undo last|waiting</);
  const empty = await renderIn("en", "/app/portal-gig-review.tsx", "PortalGigReview", { ...props, queue: [] });
  assert.match(empty, /Nothing waiting for your review\./);
  assert.match(empty, /New gigs arrive with the next gigs sheet upload\./);
  assert.doesNotMatch(empty, /Approve/);
  const emptyAr = await renderIn("ar", "/app/portal-gig-review.tsx", "PortalGigReview", { ...props, queue: [] });
  assert.match(emptyAr, /تصل جيجز جديدة مع رفع شيت الجيجز التالي/);
});

test("the new CSS mirrors in right-to-left: logical properties only", () => {
  const css = fs.readFileSync(new URL("../app/review.css", import.meta.url), "utf8");
  assert.doesNotMatch(css, /\b(margin|padding|border)-(left|right)\b|text-align:\s*(left|right)|float:\s*(left|right)|(^|[{;\s])(left|right)\s*:/);
  assert.match(css, /min-block-size:44px/, "touch targets of 44 pixels");
  assert.match(fs.readFileSync(new URL("../app/layout.tsx", import.meta.url), "utf8"), /import "\.\/review\.css";/);
});

// ---- the decisions, through the real route --------------------------------------------------

test("review mode's decisions go through /api/portal-qc exactly as the card's", async () => {
  const dir = fs.mkdtempSync(join(tmpdir(), "depi-review-"));
  after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys=ON");
  for (const f of fs.readdirSync(new URL("../drizzle", import.meta.url)).filter((f) => f.endsWith(".sql")).sort()) sqlite.exec(fs.readFileSync(new URL("../drizzle/" + f, import.meta.url), "utf8"));
  const query = (sql, args = []) => ({
    sql,
    args,
    bind: (...v) => query(sql, v),
    first: async () => sqlite.prepare(sql).get(...args) || null,
    all: async () => ({ results: sqlite.prepare(sql).all(...args) }),
    run: async () => ({ success: true, meta: { changes: sqlite.prepare(sql).run(...args).changes } }),
  });
  const DB = {
    prepare: query,
    async batch(jobs) {
      sqlite.exec("BEGIN");
      try {
        const out = [];
        for (const j of jobs) out.push(/^SELECT/i.test(j.sql.trim()) ? await j.all() : await j.run());
        sqlite.exec("COMMIT");
        return out;
      } catch (e) {
        sqlite.exec("ROLLBACK");
        throw e;
      }
    },
  };
  let current = { id: "member-a", email: "member-a@example.com" };
  globalThis.__testEnv = { DB, BUCKET: {}, LOCAL_DATA_FALLBACK: "1" };
  globalThis.__testSupabaseUser = () => ({ id: current.id, email: current.email, user_metadata: { full_name: current.email } });
  globalThis.__testHeaders = () => new Headers();
  const outfile = join(dir, "portal-qc.mjs");
  await build({
    entryPoints: [fileURLToPath(new URL("../app/api/portal-qc/route.ts", import.meta.url))],
    bundle: true,
    platform: "node",
    format: "esm",
    outfile,
    logLevel: "error",
    plugins: [
      { name: "native-sharp", setup: (b) => b.onResolve({ filter: /^sharp$/ }, () => ({ path: import.meta.resolve("sharp"), external: true })) },
      {
        name: "auth",
        setup(b) {
          b.onResolve({ filter: /supabase\/server$/ }, () => ({ path: "supabase-server", namespace: "auth-mock" }));
          b.onLoad({ filter: /.*/, namespace: "auth-mock" }, () => ({ contents: "export const getSupabaseUser=async()=>globalThis.__testSupabaseUser();export const isSupabaseConfigured=()=>true;", loader: "js" }));
          b.onResolve({ filter: /^(cloudflare:workers|next\/headers)$/ }, (a) => ({ path: a.path, namespace: "mock" }));
          b.onLoad({ filter: /.*/, namespace: "mock" }, (a) => ({ contents: a.path === "cloudflare:workers" ? "export const env=globalThis.__testEnv" : "export const headers=async()=>globalThis.__testHeaders()", loader: "js" }));
        },
      },
    ],
  });
  const qc = await import(pathToFileURL(outfile).href);
  const users = [
    ["member-a", "member-a@example.com", "Invented Member A", '["Quality Member"]'],
    ["member-b", "member-b@example.com", "Invented Member B", '["Quality Member"]'],
  ];
  for (const u of users) sqlite.prepare("INSERT INTO users(id,email,name,roles,scopes,active) VALUES(?,?,?,?,'[]',1)").run(...u);
  const insert = sqlite.prepare("INSERT INTO portal_gig_reviews(portal_gig_id,proof_key,portal_student_id,reviewer,assigned_at,status) VALUES(?,?,?,?,?,'Pending')");
  insert.run("RV-1", "/media/rv-1.png", "PS-1", "member-a", "2026-12-20T08:00:00.000Z");
  insert.run("RV-2", "/media/rv-2.png", "PS-1", "member-a", "2026-12-20T08:00:00.000Z");
  insert.run("RV-3", "/media/rv-3.png", "PS-2", "member-b", "2026-12-20T08:00:00.000Z");
  const send = async (body) =>
    (await qc.POST(new Request("https://test.local/api/portal-qc", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, request_id: crypto.randomUUID() }) }))).json();
  const review = (id) => sqlite.prepare("SELECT status,comment,reviewed_by FROM portal_gig_reviews WHERE portal_gig_id=?").get(id);

  // The server's refusals come back as they are, for review mode to show.
  assert.equal((await send(decideInput("RV-1", "Approved", "", false))).error, "Open the proof before you approve or reject the gig.");
  assert.equal((await send(decideInput("RV-3", "Approved", "", true))).error, "Only the reviewer it was given to, or the Quality Lead, can decide on it.");
  // Approve: the same fields as the card's button.
  assert.deepEqual(await send(decideInput("RV-1", "Approved", "", true)), { ok: true });
  assert.deepEqual({ ...review("RV-1") }, { status: "Approved", comment: null, reviewed_by: "member-a" });
  // Reject with reason chips: the comment is stored exactly as encoded, and reads back.
  const comment = encodeRejectComment(["Proof unclear", "Duplicate"], "Same screenshot as the logo gig.");
  assert.deepEqual(await send(decideInput("RV-2", "Rejected", comment, true)), { ok: true });
  assert.equal(review("RV-2").comment, "[reason: Proof unclear; Duplicate] Same screenshot as the logo gig.");
  assert.deepEqual(decodeRejectComment(review("RV-2").comment), { reasons: ["Proof unclear", "Duplicate"], text: "Same screenshot as the logo gig." });
  // A reason chip alone is enough comment for the server.
  sqlite.prepare("UPDATE portal_gig_reviews SET status='Pending',comment=NULL WHERE portal_gig_id='RV-2'").run();
  assert.deepEqual(await send(decideInput("RV-2", "Rejected", encodeRejectComment(["Duplicate"], ""), true)), { ok: true });
  // Undo last is the server's own reopen: back to waiting, the decision kept in the gig's history and the audit.
  assert.deepEqual(await send(decideInput("RV-1", "Pending", "", false)), { ok: true });
  assert.deepEqual({ ...review("RV-1") }, { status: "Pending", comment: null, reviewed_by: null });
  const notes = sqlite.prepare("SELECT kind,status FROM portal_gig_review_notes WHERE portal_gig_id='RV-1' ORDER BY rowid").all().map((n) => n.kind + ":" + n.status);
  assert.deepEqual(notes, ["decision:Approved", "decision:Pending"]);
  const audit = sqlite.prepare("SELECT action FROM audit_events WHERE entity_id='RV-1' ORDER BY rowid").all().map((a) => a.action);
  assert.deepEqual(audit, ["Portal gig approved by quality", "Portal gig review reopened"]);
  // Another member cannot undo it.
  current = { id: "member-b", email: "member-b@example.com" };
  assert.match((await send(decideInput("RV-2", "Pending", "", false))).error, /Only the reviewer it was given to/);

  // The queue sends each student's gigs approved on the portal, from the sheet it already reads, for the order.
  current = { id: "member-a", email: "member-a@example.com" };
  sqlite.prepare("INSERT INTO portal_uploads(id,sheet,batch_id,status,rows_total,rows_linked,mapping,uploaded_by,created_at,committed_at) VALUES('U-G','gigs','B-G','Active',4,0,'{}','member-a',?,?)").run("2026-12-30T08:00:00.000Z", "2026-12-30T08:00:00.000Z");
  const gigRow = sqlite.prepare("INSERT INTO portal_gigs(id,batch_id,portal_gig_id,portal_student_id,title,status,trainer_status,proof_url) VALUES(?,'B-G',?,?,'Invented gig',?,?,?)");
  gigRow.run("Z1", "RV-1", "PS-1", "Pending", "Pending", "https://proof.example.invalid/media/rv-1.png");
  gigRow.run("Z2", "RV-2", "PS-1", "Pending", "Pending", "https://proof.example.invalid/media/rv-2.png");
  gigRow.run("Z3", "OLD-1", "PS-1", "Approved", "Approved", "https://proof.example.invalid/media/old-1.png");
  gigRow.run("Z4", "OLD-2", "PS-1", "Approved", "Approved", "https://proof.example.invalid/media/old-2.png");
  const view = await (await qc.GET()).json();
  assert.equal(view.error, undefined, view.error);
  const mine = view.reviews.filter((r) => r.portal_student_id === "PS-1");
  assert.ok(mine.length >= 2);
  for (const r of mine) assert.equal(r.portal_approved, 2);
  assert.ok(view.reviews.every((r) => r.reviewer === "member-a"), "a member still sees only their own queue");
});
