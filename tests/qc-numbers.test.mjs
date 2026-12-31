// The QC numbers of the portal gigs (31 December 2026, the private version):
// one rule for "waiting" and "settled" on every screen, and our verdict kept on
// a gig whose proof link the portal changed after we decided it.
//
// The pure rules are tested on a fixture that reproduces what the live counts
// showed (an open review under an old proof whose gig the portal has since
// approved; coach-stage proofs we already decided; a proof on three gigs; a gig
// gone from the sheet). Then the real /api/portal, /api/portal-gap and
// /api/portal-qc routes run on an in-memory database with the same story, and
// the numbers before (the old SQL, run on the same rows) and after are checked
// screen by screen. Then the strip, the agreement panel and the proof-replaced
// mark are rendered in English and Arabic. The clock is pinned; all names are
// invented.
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
  agreementOf,
  attachedStage,
  indexSheet,
  isWaiting,
  markPlaces,
  notCheckedYet,
  pendingPlace,
  percent,
  proofReplaced,
  qcNumbers,
  queueCounts,
  queueState,
} from "../lib/domain/qc-numbers.ts";
import { proofKey, reviewOfGigSql, settledProofs, threadKeyOf } from "../lib/domain/portal-review.ts";
import { gigLaneStats } from "../lib/domain/quality-lanes.ts";
import { waitingFor } from "../lib/domain/portal-gig-review.ts";

const FIXED_NOW = Date.parse("2026-12-31T10:00:00.000Z");
const realNow = Date.now;
Date.now = () => FIXED_NOW;
after(() => {
  Date.now = realNow;
});

const host = "https://depiback.eyouthlearning.com";
const proof = (name) => host + "/media/status_proof_screenshot/" + name + ".png";
const keyOf = (name) => proofKey({ proof_url: proof(name) });

// A sheet row: "coach" (waiting for the coach), "approved", "rejected" or "auditor" (coach approved, waiting for the auditor).
const statuses = {
  coach: { status: "Pending", trainer_status: "Pending", provider_status: "" },
  approved: { status: "Approved", trainer_status: "Approved", provider_status: "Approved" },
  rejected: { status: "Rejected", trainer_status: "Rejected", provider_status: "" },
  auditor: { status: "Pending", trainer_status: "Approved", provider_status: "Pending" },
};
const sheetRow = (gig, student, stage, proofName) => ({ portal_gig_id: gig, portal_student_id: student, proof_url: proof(proofName), ...statuses[stage] });
const review = (gig, student, status, proofName, reviewer = "member-a") => ({ portal_gig_id: gig, portal_student_id: student, status, proof_key: keyOf(proofName), reviewer });

// ---- the pure rules -----------------------------------------------------------------------

// The live pattern, in small.
const sheetRows = [
  sheetRow("G1", "PS-1", "approved", "g1-new"), // R1's gig, approved on the portal with a new proof
  sheetRow("G3", "PS-1", "coach", "g3"), // waits for the coach; we approved it
  sheetRow("G4", "PS-3", "coach", "g4"), // waits for the coach; we rejected it
  sheetRow("G5a", "PS-2", "coach", "g5"), // one proof on three gigs
  sheetRow("G5b", "PS-2", "coach", "g5"),
  sheetRow("G5c", "PS-2", "coach", "g5"),
  sheetRow("G8", "PS-1", "rejected", "g8"), // settled by its own proof, as before
  sheetRow("G9", "PS-2", "coach", "g9"), // waits for the coach, not in our queue
];
const reviews = [
  review("G1", "PS-1", "Pending", "g1-old"),
  review("G3", "PS-1", "Approved", "g3"),
  review("G4", "PS-3", "Rejected", "g4", "member-b"),
  review("G5a", "PS-2", "Pending", "g5"),
  review("G7", "PS-3", "Pending", "g7", "member-b"), // gone from the sheet, by proof and by gig
  review("G8", "PS-1", "Pending", "g8"),
];

test("an open review under an old proof whose gig the portal has decided is settled, not waiting", () => {
  const sheet = indexSheet(sheetRows);
  const place = (gig) => pendingPlace(reviews.find((r) => r.portal_gig_id === gig), sheet);
  assert.equal(place("G1"), "settled", "the 52: its proof is gone, its gig is approved on the portal");
  assert.equal(place("G8"), "settled", "its own proof is decided on the portal, as before");
  assert.equal(place("G5a"), "waiting");
  assert.equal(place("G7"), "not_in_sheet");
  // Before (31 December 2026): only the proof key was asked, so G1 and G7 waited.
  const before = settledProofs(sheetRows);
  const waitingBefore = reviews.filter((r) => r.status === "Pending" && !before.has(r.proof_key)).map((r) => r.portal_gig_id);
  assert.deepEqual(waitingBefore, ["G1", "G5a", "G7"]);
  const waitingAfter = reviews.filter((r) => r.status === "Pending" && pendingPlace(r, sheet) === "waiting").map((r) => r.portal_gig_id);
  assert.deepEqual(waitingAfter, ["G5a"]);
  // A gig still waiting for the coach under a new proof still waits (the sync checks it again).
  assert.equal(pendingPlace(review("G9", "PS-2", "Pending", "g9-old"), sheet), "waiting");
  // A proof still waiting on another row keeps its review waiting, whatever its own gig says.
  assert.equal(pendingPlace(review("G1", "PS-1", "Pending", "g5"), sheet), "waiting");
  // With no sheet at all, every open review waits, as before.
  assert.equal(pendingPlace(reviews[0], indexSheet([])), "waiting");
});

test("the reconciliation: one number per idea, a proof on three gigs counted once", () => {
  const all = qcNumbers(sheetRows, reviews);
  assert.deepEqual(all, {
    share: "all",
    portalWaiting: 4, // g3, g4, g5 (three rows), g9
    reviewedWaitingForCoach: { approved: 1, rejected: 1 },
    pendingAtCoach: 1,
    notYetTaken: 1,
    needsReview: 1,
    settledByPortal: 2,
    notInSheet: 1,
  });
  assert.equal(all.portalWaiting, all.reviewedWaitingForCoach.approved + all.reviewedWaitingForCoach.rejected + all.pendingAtCoach + all.notYetTaken);
  // A Quality Member's share: their reviews, and their students' gigs not taken yet.
  const mine = qcNumbers(sheetRows, reviews.filter((r) => r.reviewer === "member-a"), { mine: "member-a" });
  assert.deepEqual(mine, {
    share: "mine",
    portalWaiting: 3, // g3, g5, and g9 of their student PS-2
    reviewedWaitingForCoach: { approved: 1, rejected: 0 },
    pendingAtCoach: 1,
    notYetTaken: 1,
    needsReview: 1,
    settledByPortal: 2,
    notInSheet: 0,
  });
  // A row the person does not see (a revoked student) is left out.
  const hidden = qcNumbers(sheetRows, reviews, { hidden: (g) => g.portal_student_id === "PS-2" });
  assert.equal(hidden.portalWaiting, 2);
});

test("the page's counters, the lane chip and review mode read the same flags", () => {
  const sheet = indexSheet(sheetRows);
  const marked = markPlaces(reviews.map((r) => ({ ...r })), sheet);
  assert.deepEqual(marked.map(queueState), ["Settled", "Approved", "Rejected", "Pending", "NotInSheet", "Settled"]);
  const counts = queueCounts(marked);
  assert.deepEqual(counts, { waiting: 1, approved: 1, rejected: 1, settled: 2, notInSheet: 1, students: 3 });
  assert.equal(counts.waiting, qcNumbers(sheetRows, reviews).needsReview);
  assert.equal(gigLaneStats(marked).waiting, counts.waiting);
  assert.equal(waitingFor(marked, { lead: true }).length, counts.waiting);
  assert.equal(marked.filter(isWaiting).length, counts.waiting);
  // A decided review is its verdict, whatever flag it carried.
  assert.equal(queueState({ status: "Approved", settled: true }), "Approved");
});

test("a verdict attaches by proof, else by gig ID once the portal has moved past the gig", () => {
  const rows = [
    sheetRow("A1", "P", "approved", "a1"),
    sheetRow("A2", "P", "rejected", "a2-new"), // the 949: proof changed after our verdict
    sheetRow("A3", "P", "coach", "a3"),
    sheetRow("A5", "P", "rejected", "a5"),
    sheetRow("A6", "P", "approved", "a6"),
    sheetRow("A7", "P", "auditor", "a7"),
    sheetRow("A9", "P", "coach", "a9-new"), // still with the coach under a new proof: no carry-over
    sheetRow("A10", "P", "approved", "a10"), // one proof on two gigs, one review
    sheetRow("A10b", "P", "approved", "a10"),
    sheetRow("A11", "P", "approved", "a11-new"), // its old proof is still on another row: the proof decides
    sheetRow("A11x", "P", "coach", "a11-old"),
  ];
  const sheet = indexSheet(rows);
  const decided = [
    review("A1", "P", "Approved", "a1"),
    review("A2", "P", "Approved", "a2-old"),
    review("A3", "P", "Approved", "a3"),
    review("A4", "P", "Rejected", "a4"), // gone
    review("A5", "P", "Rejected", "a5"),
    review("A6", "P", "Rejected", "a6"),
    review("A7", "P", "Approved", "a7"),
    review("A9", "P", "Approved", "a9-old"),
    review("A10", "P", "Approved", "a10"),
    review("A11", "P", "Rejected", "a11-old"),
  ];
  assert.deepEqual(
    decided.map((r) => attachedStage(r, sheet)),
    ["approved", "rejected", "coach", null, "rejected", "approved", "auditor", null, "approved", "coach"],
  );
  assert.deepEqual(agreementOf(decided, sheet), {
    ourApproved: { portalApproved: 2, portalRejected: 1, atCoach: 1, atAuditor: 1, notMatched: 1 },
    ourRejected: { portalApproved: 1, portalRejected: 1, atCoach: 1, atAuditor: 0, notMatched: 1 },
  });
  assert.equal(percent(1, 3), 33);
  assert.equal(percent(0, 0), 0);
});

test("the proof replaced: when the sync put a decided review back to waiting", () => {
  const notes = [
    { kind: "decision", status: "Approved", comment: "Clear proof", created_at: "2026-12-01T08:00:00.000Z", author_name: "Invented Member" },
    { kind: "new_proof", status: null, comment: null, created_at: "2026-12-20T08:00:00.000Z" },
  ];
  assert.deepEqual(proofReplaced(notes, "Pending"), {
    at: "2026-12-20T08:00:00.000Z",
    previous: { status: "Approved", comment: "Clear proof", at: "2026-12-01T08:00:00.000Z", by: "Invented Member" },
  });
  assert.equal(proofReplaced(notes, "Approved"), null, "decided again: nothing to point out");
  assert.equal(proofReplaced([...notes, { kind: "decision", status: "Pending", created_at: "2026-12-21T08:00:00.000Z" }], "Pending"), null, "reopened by hand after the new proof");
  assert.deepEqual(proofReplaced([notes[1]], "Pending"), { at: "2026-12-20T08:00:00.000Z", previous: null }, "replaced before any verdict");
  assert.equal(proofReplaced([], "Pending"), null);
  assert.equal(proofReplaced(null, "Pending"), null);
});

test("the homes' figure: waiting for the coach without our verdict", () => {
  assert.equal(notCheckedYet({ coach: 35, waiting_qc_approved: 26, waiting_qc_rejected: 9 }), 0);
  assert.equal(notCheckedYet({ coach: 5, waiting_qc_approved: 1, waiting_qc_rejected: 1 }), 3);
  assert.equal(notCheckedYet({}), 0);
  assert.equal(threadKeyOf({ qc_key: "/old.png", proof_url: proof("new") }), "/old.png");
  assert.equal(threadKeyOf({ proof_url: proof("new") }), keyOf("new"));
});

test("the SQL fragment is plain SQLite: no PostgreSQL-only syntax", () => {
  const sql = reviewOfGigSql("z");
  assert.doesNotMatch(sql, /::|ILIKE|DISTINCT ON|LATERAL|FILTER\s*\(|\$\d/i);
  assert.match(sql, /^COALESCE\(\(SELECT rk\.portal_gig_id FROM portal_gig_reviews rk WHERE rk\.proof_key=z\.proof_key\),/);
});

// ---- the routes, on an in-memory database -------------------------------------------------

const root = fileURLToPath(new URL("..", import.meta.url));

async function harness() {
  const dir = fs.mkdtempSync(join(tmpdir(), "depi-qcnum-"));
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
  const who = { current: { id: "lead-x", email: "lead-x@example.com" } };
  globalThis.__testEnv = { DB, BUCKET: {}, LOCAL_DATA_FALLBACK: "1" };
  globalThis.__testSupabaseUser = () => ({ id: who.current.id, email: who.current.email, user_metadata: { full_name: who.current.email } });
  globalThis.__testHeaders = () => new Headers();
  const bundle = async (name) => {
    const outfile = join(dir, name + ".mjs");
    await build({
      entryPoints: [fileURLToPath(new URL("../app/api/" + name + "/route.ts", import.meta.url))],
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
    return import(pathToFileURL(outfile).href);
  };
  return { sqlite, who, bundle };
}

test("the routes: our verdict stays on a gig whose proof changed, and every QC number agrees", async () => {
  const { sqlite, who, bundle } = await harness();
  const [portal, gap, qc] = [await bundle("portal"), await bundle("portal-gap"), await bundle("portal-qc")];
  const at = "2026-12-30T08:00:00.000Z";
  for (const u of [
    ["lead-x", "lead-x@example.com", "Invented Admin", '["Operations Systems / Admin"]'],
    ["member-a", "member-a@example.com", "Invented Member A", '["Quality Member"]'],
    ["member-b", "member-b@example.com", "Invented Member B", '["Quality Member"]'],
  ])
    sqlite.prepare("INSERT INTO users(id,email,name,roles,scopes,active) VALUES(?,?,?,?,'[]',1)").run(...u);
  const upload = sqlite.prepare("INSERT INTO portal_uploads(id,sheet,batch_id,status,rows_total,rows_linked,mapping,uploaded_by,created_at,committed_at) VALUES(?,?,?,'Active',0,0,'{}','lead-x',?,?)");
  upload.run("U-S", "students", "B-S", at, at);
  upload.run("U-G", "gigs", "B-G", at, at);
  for (const [id, name] of [["PS-1", "Invented Student One"], ["PS-2", "Invented Student Two"], ["PS-3", "Invented Student Three"]])
    sqlite.prepare("INSERT INTO portal_students(id,batch_id,portal_id,full_name,email) VALUES(?,?,?,?,?)").run("ST-" + id, "B-S", id, name, id.toLowerCase() + "@example.com");
  const gigRow = sqlite.prepare(
    "INSERT INTO portal_gigs(id,batch_id,portal_gig_id,portal_student_id,title,status,trainer_status,provider_status,proof_url,proof_key,created_on) VALUES(?,'B-G',?,?,?,?,?,?,?,?,?)",
  );
  const put = (gig, student, stage, proofName) => {
    const s = statuses[stage];
    gigRow.run("Z-" + gig, gig, student, "Invented gig " + gig, s.status, s.trainer_status, s.provider_status, proof(proofName), keyOf(proofName), "2026-12-01T08:00:00.000Z");
  };
  put("G1", "PS-1", "approved", "g1-new");
  put("G2", "PS-1", "approved", "g2-new"); // our Approved under g2-old: the 949
  put("G3", "PS-1", "coach", "g3");
  put("G8", "PS-1", "rejected", "g8");
  put("G5a", "PS-2", "coach", "g5");
  put("G5b", "PS-2", "coach", "g5");
  put("G5c", "PS-2", "coach", "g5");
  put("G9", "PS-2", "coach", "g9");
  put("G10a", "PS-2", "approved", "g10"); // one proof on two gigs, one review: as before
  put("G10b", "PS-2", "approved", "g10");
  put("G4", "PS-3", "coach", "g4");
  put("G6", "PS-3", "coach", "g6-new"); // our Approved under g6-old, the gig back with the coach: no carry-over
  put("G11", "PS-3", "approved", "g11-new"); // our Rejected under g11-old: a disagreement the gap should now see
  put("G12", "PS-3", "rejected", "g12");
  put("G13", "PS-3", "auditor", "g13");
  const addReview = sqlite.prepare(
    "INSERT INTO portal_gig_reviews(portal_gig_id,proof_key,portal_student_id,reviewer,assigned_at,status,reviewed_by,reviewed_at,comment) VALUES(?,?,?,?,?,?,?,?,?)",
  );
  const rv = (gig, student, status, proofName, reviewer) =>
    addReview.run(gig, keyOf(proofName), student, reviewer, "2026-12-02T08:00:00.000Z", status, status === "Pending" ? null : reviewer, status === "Pending" ? null : "2026-12-03T08:00:00.000Z", status === "Rejected" ? "Invented reason" : null);
  rv("G1", "PS-1", "Pending", "g1-old", "member-a");
  rv("G2", "PS-1", "Approved", "g2-old", "member-a");
  rv("G3", "PS-1", "Approved", "g3", "member-a");
  rv("G8", "PS-1", "Pending", "g8", "member-a");
  rv("G5a", "PS-2", "Pending", "g5", "member-a");
  rv("G10a", "PS-2", "Approved", "g10", "member-a");
  rv("G4", "PS-3", "Rejected", "g4", "member-b");
  rv("G6", "PS-3", "Approved", "g6-old", "member-b");
  rv("G7", "PS-3", "Pending", "g7", "member-b");
  rv("G11", "PS-3", "Rejected", "g11-old", "member-b");
  rv("G12", "PS-3", "Rejected", "g12", "member-b");
  rv("G13", "PS-3", "Approved", "g13", "member-b");
  // The verdict on G6's first proof, in its thread.
  sqlite.prepare("INSERT INTO portal_gig_review_notes(id,proof_key,portal_gig_id,kind,status,comment,author,created_at) VALUES('N-1',?,'G6','decision','Approved','Clear proof','member-b','2026-12-03T08:00:00.000Z')").run(keyOf("g6-old"));

  // -- The Gigs portal view (/api/portal): the per-student counts and the per-gig QC column.
  who.current = { id: "lead-x", email: "lead-x@example.com" };
  const oldCounts = (status) =>
    Object.fromEntries(
      sqlite
        .prepare(`SELECT portal_student_id s,sum(CASE WHEN EXISTS (SELECT 1 FROM portal_gig_reviews r WHERE r.proof_key=z.proof_key AND r.status=?) THEN 1 ELSE 0 END) n FROM portal_gigs z WHERE batch_id='B-G' GROUP BY 1`)
        .all(status)
        .map((r) => [r.s, r.n]),
    );
  const before = { approved: oldCounts("Approved"), rejected: oldCounts("Rejected") };
  const list = await (await portal.GET(new Request("https://test.local/api/portal"))).json();
  assert.equal(list.error, undefined, list.error);
  const counts = Object.fromEntries(list.gigCounts.map((g) => [g.portal_student_id, [Number(g.qc_approved), Number(g.qc_rejected)]]));
  assert.deepEqual([before.approved["PS-1"], before.rejected["PS-1"]], [1, 0], "before: G2's verdict dropped off");
  assert.deepEqual(counts["PS-1"], [2, 0], "after: G2 counts as approved by our QC");
  assert.deepEqual([before.approved["PS-3"], before.rejected["PS-3"]], [1, 2]);
  assert.deepEqual(counts["PS-3"], [1, 3], "G11's rejection counts; G6 waiting for the coach under a new proof does not take the old approval");
  assert.deepEqual([before.approved["PS-2"], counts["PS-2"][0]], [2, 2], "one proof on two gigs with one review: as before");
  const oldColumn = sqlite.prepare("SELECT z.portal_gig_id,r.status FROM portal_gigs z LEFT JOIN portal_gig_reviews r ON r.proof_key=z.proof_key WHERE z.portal_student_id='PS-1' ORDER BY 1").all();
  assert.deepEqual(Object.fromEntries(oldColumn.map((r) => [r.portal_gig_id, r.status])), { G1: null, G2: null, G3: "Approved", G8: "Pending" });
  const one = await (await portal.GET(new Request("https://test.local/api/portal?student=PS-1"))).json();
  const qcOf = Object.fromEntries(one.gigs.map((g) => [g.portal_gig_id, g.qc_status]));
  assert.deepEqual(qcOf, { G1: "Coach took action before QC", G2: "Approved", G3: "Approved", G8: null });
  assert.ok(one.gigs.every((g) => !("qc_key" in g)), "the review's key is used for the thread, not sent");
  const ps3 = await (await portal.GET(new Request("https://test.local/api/portal?student=PS-3"))).json();
  assert.equal(ps3.gigs.find((g) => g.portal_gig_id === "G6").qc_status, null, "waiting for the coach under a new proof: no verdict carried over");
  assert.equal(ps3.gigs.find((g) => g.portal_gig_id === "G11").qc_status, "Rejected");

  // -- The portal gap (/api/portal-gap): a coach's decision against our verdict now sees G11.
  const oldDisagree = sqlite
    .prepare("SELECT count(*) n FROM portal_gigs z JOIN portal_gig_reviews r ON r.proof_key=z.proof_key AND r.status IN ('Approved','Rejected') WHERE z.batch_id='B-G' AND ((lower(z.trainer_status)='approved' AND r.status='Rejected') OR (lower(z.trainer_status)='rejected' AND r.status='Approved'))")
    .get().n;
  const theGap = await (await gap.GET()).json();
  assert.equal(theGap.error, undefined, theGap.error);
  assert.equal(oldDisagree, 0);
  assert.equal(theGap.places.disagree.gigs, 1, "our rejection of G11 against the coach's approval");
  assert.equal(theGap.waiting.gigs, 7, "seven rows wait for the coach on the portal");
  assert.equal(theGap.in_our_system.gigs, 5, "G9 and the rows of G6's new proof are not in our queue before the sync");

  // -- Portal gigs QC as the Lead (an administrator): the sync runs, then everything agrees.
  const lead = await (await qc.GET()).json();
  assert.equal(lead.error, undefined, lead.error);
  const g6 = sqlite.prepare("SELECT status,proof_key FROM portal_gig_reviews WHERE portal_gig_id='G6'").get();
  assert.deepEqual({ ...g6 }, { status: "Pending", proof_key: keyOf("g6-new") }, "a new proof on a gig waiting for the coach is checked again, as before");
  assert.ok(sqlite.prepare("SELECT 1 FROM portal_gig_reviews WHERE portal_gig_id='G9'").get(), "G9 was taken into the queue");
  const leadCounts = queueCounts(lead.reviews);
  assert.deepEqual(lead.reconcile, {
    share: "all",
    portalWaiting: 5, // g3, g4, g5 (three rows), g6-new, g9
    reviewedWaitingForCoach: { approved: 1, rejected: 1 },
    pendingAtCoach: 3,
    notYetTaken: 0,
    needsReview: 3,
    settledByPortal: 2,
    notInSheet: 1,
  });
  assert.equal(leadCounts.waiting, lead.reconcile.needsReview, "the Waiting for review counter is needsReview");
  assert.equal(leadCounts.settled, lead.reconcile.settledByPortal);
  assert.equal(leadCounts.notInSheet, lead.reconcile.notInSheet);
  assert.equal(gigLaneStats(lead.reviews, lead.reviewers).waiting, lead.reconcile.needsReview, "the lane chip");
  assert.equal(waitingFor(lead.reviews, { me: lead.me, lead: true }).length, lead.reconcile.needsReview, "review mode's queue");
  const lane = gigLaneStats(lead.reviews, lead.reviewers);
  assert.equal(lane.members.reduce((n, m) => n + m.waiting, 0), lead.reconcile.needsReview, "the Lead strip's members add up to it");
  // The old rule, on the same rows, said five were waiting (G1 and G7 among them).
  const sheetNow = sqlite.prepare("SELECT portal_gig_id,portal_student_id,proof_url,status,trainer_status,provider_status FROM portal_gigs WHERE batch_id='B-G'").all();
  const oldSettled = settledProofs(sheetNow);
  const allPending = sqlite.prepare("SELECT portal_gig_id,proof_key FROM portal_gig_reviews WHERE status='Pending'").all();
  assert.equal(allPending.filter((r) => !oldSettled.has(r.proof_key)).length, 5);
  assert.equal(lead.reviews.find((r) => r.portal_gig_id === "G1").settled, true);
  assert.equal(lead.reviews.find((r) => r.portal_gig_id === "G7").not_in_sheet, true);
  // Each member's load counts students genuinely waiting: member-a PS-2 (G5a, G9), member-b PS-3 (G6).
  assert.deepEqual(Object.fromEntries(lead.reviewers.map((p) => [p.id, p.pending])), { "member-a": 1, "member-b": 1 });
  // The agreement, counts only.
  assert.deepEqual(lead.agreement, {
    ourApproved: { portalApproved: 2, portalRejected: 0, atCoach: 1, atAuditor: 1, notMatched: 0 },
    ourRejected: { portalApproved: 1, portalRejected: 1, atCoach: 1, atAuditor: 0, notMatched: 0 },
  });
  assert.doesNotMatch(JSON.stringify(lead.agreement), /member|Invented|@/);
  // G6's card: the proof replaced, with the verdict it had before.
  const card = lead.reviews.find((r) => r.portal_gig_id === "G6");
  assert.deepEqual(proofReplaced(card.notes, card.status)?.previous, { status: "Approved", comment: "Clear proof", at: "2026-12-03T08:00:00.000Z", by: "Invented Member B" });

  // -- As a Quality Member: their share, the same agreement between list, counters and strip.
  who.current = { id: "member-a", email: "member-a@example.com" };
  const mine = await (await qc.GET()).json();
  assert.equal(mine.error, undefined, mine.error);
  assert.ok(mine.reviews.every((r) => r.reviewer === "member-a"));
  assert.ok(!mine.reviews.some((r) => r.settled), "a member is not sent what the portal settled");
  assert.deepEqual(mine.reconcile, {
    share: "mine",
    portalWaiting: 3, // g3, g5, g9
    reviewedWaitingForCoach: { approved: 1, rejected: 0 },
    pendingAtCoach: 2,
    notYetTaken: 0,
    needsReview: 2,
    settledByPortal: 2,
    notInSheet: 0,
  });
  assert.equal(queueCounts(mine.reviews).waiting, mine.reconcile.needsReview);
  assert.equal(gigLaneStats(mine.reviews).waiting, mine.reconcile.needsReview);
  assert.equal(waitingFor(mine.reviews, { me: "member-a" }).length, mine.reconcile.needsReview);
  assert.equal(mine.agreement, null, "the agreement is the Lead's");

  // -- The same SQL fragment the seven reads use, checked against the pure rule.
  const attached = sqlite
    .prepare(`SELECT z.portal_gig_id gig,r.portal_gig_id review FROM portal_gigs z LEFT JOIN portal_gig_reviews r ON r.portal_gig_id=${reviewOfGigSql("z")} WHERE z.batch_id='B-G' ORDER BY 1`)
    .all();
  assert.equal(attached.length, sheetNow.length, "a gig never matches two reviews");
  const pure = indexSheet(sheetNow);
  const reviewsNow = sqlite.prepare("SELECT portal_gig_id,proof_key,status FROM portal_gig_reviews").all();
  for (const row of attached) {
    if (!row.review) continue;
    const r = reviewsNow.find((x) => x.portal_gig_id === row.review);
    assert.notEqual(attachedStage(r, pure), null, row.gig + " attaches in SQL and in the pure rule");
  }
  assert.deepEqual(
    Object.fromEntries(attached.filter((r) => ["G2", "G6", "G10a", "G10b", "G11"].includes(r.gig)).map((r) => [r.gig, r.review])),
    { G2: "G2", G6: "G6", G10a: "G10a", G10b: "G10a", G11: "G11" },
  );
});

// ---- the screens, rendered ----------------------------------------------------------------

const vite = await createServer({ appType: "custom", configFile: false, root, resolve: { alias: { "@": root } }, server: { middlewareMode: true } });
after(async () => {
  await vite.close();
});
async function renderIn(locale, exportName, props = {}, modulePath = "/app/qc-reconcile.tsx") {
  const { LocaleProvider } = await vite.ssrLoadModule("/lib/i18n/context.tsx");
  const mod = await vite.ssrLoadModule(modulePath);
  return renderToStaticMarkup(React.createElement(LocaleProvider, { locale }, React.createElement(mod[exportName], props)));
}

const numbers = { share: "all", portalWaiting: 35, reviewedWaitingForCoach: { approved: 26, rejected: 9 }, pendingAtCoach: 0, notYetTaken: 0, needsReview: 0, settledByPortal: 52, notInSheet: 0 };

test("the strip tells the story in words, the Lead's whole queue or a member's share", async () => {
  const html = await renderIn("en", "QcReconcileStrip", { numbers, gapHref: "#pqc-gap" });
  assert.match(html, /The portal is waiting on 35 gigs for the coach\./);
  assert.match(html, /We have reviewed 35 of them \(26 approved, 9 rejected\)\./);
  assert.match(html, /0 still need our review\./);
  assert.match(html, /52 older ones were settled by the portal and are left out of the waiting queue\./);
  assert.match(html, /The whole queue/);
  assert.match(html, /href="#pqc-gap"/);
  assert.doesNotMatch(html, /not in our queue yet|no longer in the latest/);
  const member = await renderIn("en", "QcReconcileStrip", { numbers: { ...numbers, share: "mine", needsReview: 4, notYetTaken: 2, notInSheet: 1, settledByPortal: 0 } });
  assert.match(member, /Your share: the gigs given to you/);
  assert.match(member, /class="qcr-due">4 still need our review\./);
  assert.match(member, /2 are not in our queue yet\./);
  assert.match(member, /1 still open are no longer in the latest gigs sheet/);
  assert.doesNotMatch(member, /href=|settled by the portal/);
  const ar = await renderIn("ar", "QcReconcileStrip", { numbers, gapHref: "#pqc-gap" });
  assert.match(ar, /البوابة تنتظر الكوتش في 35 جيجز\./);
  assert.match(ar, /الطابور كله/);
  assert.match(ar, /اعرض فجوة البوابة/);
  assert.doesNotMatch(ar, /The portal is waiting|still need our review|The whole queue/);
  assert.equal(await renderIn("en", "QcReconcileStrip", { numbers: null }), "");
});

test("the agreement panel: counts and percentages, the caution in words, an empty state", async () => {
  const agreement = {
    ourApproved: { portalApproved: 1946, portalRejected: 448, atCoach: 26, atAuditor: 3, notMatched: 2 },
    ourRejected: { portalApproved: 122, portalRejected: 293, atCoach: 9, atAuditor: 0, notMatched: 0 },
  };
  const html = await renderIn("en", "QcAgreementPanel", { agreement });
  assert.match(html, /Agreement with the portal/);
  assert.match(html, /We approved 2394 that the portal has decided: the portal approved 1946 \(81%\) and rejected 448 \(19%\)\./);
  assert.match(html, /We rejected 415 that the portal has decided: the portal rejected 293 \(71%\) and approved 122 \(29%\)\./);
  assert.match(html, /Not final yet: 26 we approved and 9 we rejected are still at the coach; 3 are with the portal&#x27;s auditor\./);
  assert.match(html, /2 of our verdicts match no gig of the latest sheet\./);
  assert.match(html, /A difference is not automatically an error/);
  const ar = await renderIn("ar", "QcAgreementPanel", { agreement });
  assert.match(ar, /التوافق مع البوابة/);
  assert.match(ar, /اعتمدنا 2394 حسمتها البوابة/);
  assert.match(ar, /الاختلاف ليس خطأً بالضرورة/);
  assert.doesNotMatch(ar, /Agreement with the portal|We approved|Not final yet/);
  const blank = { portalApproved: 0, portalRejected: 0, atCoach: 0, atAuditor: 0, notMatched: 0 };
  const empty = await renderIn("en", "QcAgreementPanel", { agreement: { ourApproved: blank, ourRejected: blank } });
  assert.match(empty, /None of our verdicts has a final decision on the portal yet\./);
  assert.doesNotMatch(empty, /We approved/);
  assert.match(await renderIn("ar", "QcAgreementPanel", { agreement: { ourApproved: blank, ourRejected: blank } }), /لا يوجد قرار نهائي على البوابة/);
  assert.equal(await renderIn("en", "QcAgreementPanel", { agreement: null }), "");
});

const replacedNotes = [
  { kind: "decision", status: "Approved", comment: "Clear proof", created_at: "2026-12-01T08:00:00.000Z", author_name: "Invented Member" },
  { kind: "new_proof", status: null, comment: null, created_at: "2026-12-20T08:00:00.000Z" },
];

test("the proof-replaced mark, on the card and in review mode, in English and Arabic", async () => {
  const html = await renderIn("en", "ProofReplacedChip", { notes: replacedNotes, status: "Pending" });
  assert.match(html, /Proof replaced: checked again/);
  assert.match(html, /Before the new proof: Approved · <bdi dir="auto">Clear proof<\/bdi>/);
  const ar = await renderIn("ar", "ProofReplacedChip", { notes: replacedNotes, status: "Pending" });
  assert.match(ar, /تم استبدال الإثبات: يُراجع من جديد/);
  assert.match(ar, /قبل الإثبات الجديد: معتمد/);
  assert.equal(await renderIn("en", "ProofReplacedChip", { notes: replacedNotes, status: "Approved" }), "");
  assert.equal(await renderIn("en", "ProofReplacedChip", { notes: [], status: "Pending" }), "");
  // In review mode, on the gig in focus.
  const item = {
    portal_gig_id: "G6", portal_student_id: "PS-3", student_id: null, reviewer: "member-b", status: "Pending", settled: false, not_in_sheet: false,
    assigned_at: "2026-12-20T08:00:00.000Z", title: "Invented gig G6", proof_url: proof("g6-new"), in_sheet: 1, proof_checked: false,
    same_proof: [], same_picture: [], same_link_day: [], notes: replacedNotes,
  };
  const mode = await renderIn("en", "PortalGigReview", { queue: [item], busy: false, send: async () => true, standingOf: () => undefined }, "/app/portal-gig-review.tsx");
  assert.match(mode, /Proof replaced: checked again/);
});

test("the new CSS mirrors in right-to-left and is loaded", () => {
  const css = fs.readFileSync(new URL("../app/qc-reconcile.css", import.meta.url), "utf8");
  assert.doesNotMatch(css, /\b(margin|padding|border)-(left|right)\b|text-align:\s*(left|right)|float:\s*(left|right)|(^|[{;\s])(left|right)\s*:/);
  assert.match(fs.readFileSync(new URL("../app/layout.tsx", import.meta.url), "utf8"), /import "\.\/qc-reconcile\.css";/);
  const page = fs.readFileSync(new URL("../app/portal-qc.tsx", import.meta.url), "utf8");
  assert.match(page, /<QcReconcileStrip numbers=\{data\.reconcile\}/);
  assert.match(page, /queueCounts\(reviews\)/);
});
