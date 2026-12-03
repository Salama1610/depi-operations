// The gap between the portal's gigs waiting for the coach and our system.
import test from "node:test";
import assert from "node:assert/strict";
import { coachApprovedFirst, portalCoachGap } from "../lib/domain/portal-gap.ts";
import { proofKey, settledProofs, waitsForCoach } from "../lib/domain/portal-review.ts";

const ours = { student_id: "S1", lifecycle: "Active", delivery_model: "Regular", group_id: "G1", coach_id: "C1", coach_name: "Coach One", coach_active: 1 };
const gig = (id, fields = {}) => ({
  ...ours,
  portal_gig_id: id,
  portal_student_id: "P1",
  proof_url: "https://proof.example.org/" + id,
  status: "Pending",
  provider_status: "Pending",
  created_on: "2026-11-01",
  ...fields,
});
const placeOf = (gap, id) => {
  const g = gap.gigs.find((x) => x.id === id);
  return g && [g.place, g.why];
};

test("only the gigs waiting for the coach are counted: the portal's overall status settles the rest", () => {
  const gap = portalCoachGap(
    [
      gig("wait"),
      gig("edited", { status: "Edited", provider_status: "Edited" }),
      gig("blank", { provider_status: "" }),
      gig("auditor", { provider_status: "Approved" }),
      gig("approved", { status: "Approved", provider_status: "Approved" }),
      gig("rejected", { status: "Rejected", provider_status: "Pending" }),
    ],
    [],
  );
  assert.deepEqual(gap.gigs.map((g) => g.id).sort(), ["blank", "edited", "wait"]);
  assert.equal(gap.waiting.gigs, 3);
  assert.equal(gap.waiting.students, 1);
});

test("each waiting gig has one place, and the places add up to the portal's count", () => {
  const gap = portalCoachGap(
    [
      gig("checked-ok", { qc: "Approved" }),
      gig("checked-no", { qc: "Rejected", portal_student_id: "P2" }),
      gig("open", { qc: "Pending" }),
      gig("new"),
      gig("edited", { status: "Edited", provider_status: "Edited" }),
      gig("unlinked", { qc: "Approved", student_id: null, lifecycle: null, group_id: null, coach_id: null, coach_name: null, coach_active: null }),
    ],
    [],
  );
  assert.deepEqual(placeOf(gap, "checked-ok"), ["coach_tab", null]);
  assert.deepEqual(placeOf(gap, "checked-no"), ["coach_tab", null]);
  assert.deepEqual(placeOf(gap, "open"), ["with_qc", null]);
  assert.deepEqual(placeOf(gap, "new"), ["not_in_queue", "new"], "the queue takes it when Portal gigs QC next opens");
  assert.deepEqual(placeOf(gap, "edited"), ["not_in_queue", "new"], "an edited gig waits for the coach, so the queue takes it too");
  assert.deepEqual(placeOf(gap, "unlinked"), ["no_coach", "not_linked"]);
  const { not_in_queue, no_coach, with_qc, coach_tab } = gap.places;
  assert.deepEqual([not_in_queue.gigs, no_coach.gigs, with_qc.gigs, coach_tab.gigs], [2, 1, 1, 2]);
  assert.equal(not_in_queue.gigs + no_coach.gigs + with_qc.gigs + coach_tab.gigs, gap.waiting.gigs);
  assert.equal(gap.in_our_system.gigs, gap.waiting.gigs - not_in_queue.gigs);
});

test("a checked gig reaches the coach under the same conditions as the coach's Gigs tab", () => {
  const stuck = (fields) => placeOf(portalCoachGap([gig("g", { qc: "Approved", ...fields })], []), "g");
  assert.deepEqual(stuck({}), ["coach_tab", null]);
  assert.deepEqual(stuck({ student_id: null }), ["no_coach", "not_linked"]);
  assert.deepEqual(stuck({ lifecycle: "Revoked" }), ["no_coach", "revoked"]);
  assert.deepEqual(stuck({ lifecycle: "Withdrawn" }), ["no_coach", "not_active"]);
  assert.deepEqual(stuck({ delivery_model: "Industry" }), ["no_coach", "industry"]);
  assert.deepEqual(stuck({ coach_id: null }), ["no_coach", "no_coach"]);
  assert.deepEqual(stuck({ coach_id: "system-unassigned-coach" }), ["no_coach", "no_coach"]);
  assert.deepEqual(stuck({ coach_active: 0 }), ["no_coach", "no_coach"], "a coach whose account is off");
  assert.deepEqual(placeOf(portalCoachGap([gig("g", { lifecycle: "Revoked" })], []), "g"), ["not_in_queue", "revoked"], "the queue leaves a revoked student out");
});

test("a review still open is in the gap only when its proof no longer waits on the portal", () => {
  const open = (id, fields = {}) => ({ ...gig(id), proof_key: "/" + id, qc: "Pending", in_sheet: id, ...fields });
  const gap = portalCoachGap(
    [gig("still", { qc: "Pending" }), gig("gone", { status: "Approved", provider_status: "Approved", qc: "Pending" })],
    [open("still"), open("gone", { status: "Approved", provider_status: "Approved" }), open("left", { in_sheet: null, status: null, provider_status: null })],
  );
  assert.deepEqual(placeOf(gap, "still"), ["with_qc", null]);
  assert.equal(placeOf(gap, "gone"), undefined, "decided on the portal: the coach-approved count reads it (coachApprovedFirst)");
  assert.deepEqual(placeOf(gap, "left"), ["moved_on", "not_in_sheet"]);
  assert.equal(gap.places.moved_on.gigs, 1);
  assert.equal(gap.waiting.gigs, 1, "the other direction does not change the portal's count");
});

test("the counts by coach add up, those our QC checked first, with the oldest gig", () => {
  const gap = portalCoachGap(
    [
      gig("a", { coach_id: "C2", coach_name: "Coach Two", created_on: "2026-11-03" }),
      gig("b", { coach_id: "C2", coach_name: "Coach Two", qc: "Pending", created_on: "2026-10-20" }),
      gig("c", { qc: "Approved" }),
      gig("d", { qc: "Rejected" }),
      gig("e", { student_id: null, coach_id: null, coach_name: null, created_on: null }),
    ],
    [],
  );
  assert.deepEqual(
    gap.coaches.map((c) => [c.coach_id, c.waiting, c.qc_approved, c.qc_rejected, c.with_qc, c.not_in_queue, c.oldest]),
    [
      ["C1", 2, 1, 1, 0, 0, "2026-11-01"],
      ["C2", 2, 0, 0, 1, 1, "2026-10-20"],
      [null, 1, 0, 0, 0, 1, null],
    ],
  );
  assert.equal(gap.coaches.reduce((n, c) => n + c.waiting, 0), gap.waiting.gigs);
  assert.deepEqual(gap.gigs.map((g) => g.id).slice(0, 2), ["e", "b"], "oldest first, an undated gig before them");
});

test("the QC queue takes what waits for the coach: edited gigs yes, gigs the portal settled no", () => {
  assert.equal(waitsForCoach({ status: "Pending", provider_status: "Pending" }), true);
  assert.equal(waitsForCoach({ status: "Pending", provider_status: "" }), true);
  assert.equal(waitsForCoach({ status: "Edited", provider_status: "Edited" }), true);
  assert.equal(waitsForCoach({ status: "Edited", provider_status: "Pending" }), true);
  assert.equal(waitsForCoach({ status: "Rejected", provider_status: "Pending" }), false, "the portal has rejected it");
  assert.equal(waitsForCoach({ status: "Approved", provider_status: "Approved" }), false);
  assert.equal(waitsForCoach({ status: "Pending", provider_status: "Approved" }), false, "the coach has approved it: it waits for the auditor");
  assert.equal(waitsForCoach({ status: "Pending", trainer_status: "Approved", provider_status: "Pending" }), false, "Trainer Status is the coach: approved, it waits for the portal's QC");
  assert.equal(waitsForCoach({ status: "Pending", trainer_status: "Pending", provider_status: "Approved" }), true, "the portal's QC does not decide for the coach");
});

test("a proof is settled only when the sheet has it and no row of it still waits for the coach", () => {
  const settled = settledProofs([
    { portal_gig_id: "1", proof_url: "https://p/ONE", status: "Approved", provider_status: "Approved" },
    { portal_gig_id: "2", proof_url: "https://p/two", status: "Pending", provider_status: "Pending" },
    { portal_gig_id: "3", proof_url: "https://p/shared", status: "Approved", provider_status: "Approved" },
    { portal_gig_id: "4", proof_url: "https://p/shared", status: "Pending", provider_status: "Pending" },
    { portal_gig_id: "5", proof_url: "", status: "Rejected", provider_status: "Pending" },
  ]);
  assert.deepEqual([...settled].sort(), ["/one", "gig:5"], "the shared proof still waits on one of its rows");
  // The portal moved its files to another host on 12 November 2026, with the same paths: the same review.
  assert.equal(
    proofKey({ proof_url: "https://depiback.eyouthlearning.com/media/status_proof_screenshot/Gig_1.PDF" }),
    proofKey({ proof_url: "https://depi-green.s3.eu-west-2.amazonaws.com/media/status_proof_screenshot/Gig_1.pdf" }),
  );
  assert.equal(settled.has("https://p/not-in-the-sheet"), false);
});

test("a coach's decision against our verdict is counted only when the sheet does not show they decided first", () => {
  const gap = portalCoachGap(
    [],
    [],
    [
      gig("after", { status: "Approved", provider_status: "Approved", qc: "Rejected", qc_at: "2026-11-02T10:00:00Z", updated_on: "2026-11-03" }),
      gig("same-day", { status: "Approved", provider_status: "Approved", qc: "Rejected", qc_at: "2026-11-02T10:00:00Z", updated_on: "2026-11-02" }),
      gig("first", { status: "Rejected", provider_status: "Rejected", qc: "Approved", qc_at: "2026-11-02T10:00:00Z", updated_on: "2026-11-01" }),
      gig("undated", { status: "Approved", provider_status: "Approved", qc: "Rejected", qc_at: "2026-11-02T10:00:00Z", updated_on: null }),
      gig("agree-yes", { status: "Approved", provider_status: "Approved", qc: "Approved", qc_at: "2026-11-02T10:00:00Z" }),
      gig("agree-no", { status: "Rejected", provider_status: "Rejected", qc: "Rejected", qc_at: "2026-11-02T10:00:00Z" }),
    ],
  );
  assert.deepEqual(placeOf(gap, "after"), ["disagree", "unclear"]);
  assert.deepEqual(placeOf(gap, "same-day"), ["disagree", "unclear"]);
  assert.deepEqual(placeOf(gap, "undated"), ["disagree", "unclear"]);
  assert.deepEqual(placeOf(gap, "first"), ["disagree", "coach_first"]);
  assert.equal(placeOf(gap, "agree-yes"), undefined);
  assert.equal(placeOf(gap, "agree-no"), undefined);
  assert.equal(gap.places.disagree.gigs, 4);
  assert.equal(gap.waiting.gigs, 0, "decided gigs do not change the portal's count");
  assert.equal(gap.coaches.find((c) => c.coach_id === "C1").against_qc, 3, "not the one the coach decided first");
});

test("coach approved before our QC's verdict: no verdict of ours before the coach approved (3 Dec 2026)", () => {
  const approved = (id, fields = {}) => gig(id, { status: "Pending", provider_status: "Approved", updated_on: "2026-11-20", ...fields });
  const review = (proof, gigId, status, at) => ({ proof_key: proof, portal_gig_id: gigId, status, reviewed_at: at });
  const sheet = [
    approved("none"),
    approved("open"),
    approved("after"),
    approved("before"),
    approved("same-day"),
    approved("old-proof"),
    approved("old-proof-late"),
    gig("rejected-by-portal", { status: "Rejected", provider_status: "Pending", updated_on: "2026-11-20" }),
    gig("waiting", { updated_on: "2026-11-20" }),
  ];
  const reviews = [
    review("/open", "open", "Pending", null),
    review("/after", "after", "Approved", "2026-11-22T10:00:00Z"),
    review("/before", "before", "Rejected", "2026-11-18T10:00:00Z"),
    review("/same-day", "same-day", "Approved", "2026-11-20T15:00:00Z"),
    // The student replaced the proof after our verdict: the gig ID still ties our verdict to it.
    review("/an-earlier-proof", "old-proof", "Approved", "2026-11-19T09:00:00Z"),
    review("/another-earlier-proof", "old-proof-late", "Rejected", "2026-11-25T09:00:00Z"),
  ];
  const lines = coachApprovedFirst(sheet, reviews);
  const why = Object.fromEntries(lines.map((l) => [l.id, l.why]));
  assert.deepEqual(why, { none: "never_queued", open: "decided_on_portal", after: "before_verdict", "old-proof-late": "before_verdict" });
  assert.equal(lines.find((l) => l.id === "after").qc, "Approved");
  // Through the panel: the same, with the counts by kind and by coach.
  const gap = portalCoachGap([], [], [], sheet, reviews);
  assert.deepEqual(
    [gap.places.portal_first.gigs, gap.portal_first.open_with_qc.gigs, gap.portal_first.before_verdict.gigs, gap.portal_first.never_queued.gigs],
    [4, 1, 2, 1],
  );
  assert.equal(gap.coaches.find((c) => c.coach_id === "C1").portal_first, 4);
});

test("coach approved before our QC: one gig per proof, audited verdicts, resubmissions by link, look-alikes marked (3 Dec 2026)", () => {
  const approved = (id, fields = {}) => gig(id, { status: "Pending", provider_status: "Approved", updated_on: "2026-11-20", url: "https://kafiil.com/s/" + id, ...fields });
  const sheet = [
    // The same proof file on two gig rows: one gig.
    approved("twin-a", { proof_url: "https://proof.example.org/shared" }),
    approved("twin-b", { proof_url: "https://proof.example.org/shared" }),
    // Our verdict was erased by a new proof; the audit log still has it, before the coach.
    approved("reopened"),
    // A resubmission: the earlier attempt on the same link was rejected and reviewed by us.
    gig("try-1", { status: "Rejected", provider_status: "Rejected", url: "https://kafiil.com/s/same", created_on: "2026-11-10", updated_on: "2026-11-12" }),
    approved("try-2", { url: "https://kafiil.com/s/same", created_on: "2026-11-14" }),
    // Another student on that link is not a resubmission of theirs.
    approved("other-student", { url: "https://kafiil.com/s/same", created_on: "2026-11-14", portal_student_id: "P9" }),
    // Look-alikes: same student, link and day, each with its own proof.
    approved("alike-1", { url: "https://outlier.ai/task", created_on: "2026-11-15" }),
    approved("alike-2", { url: "https://outlier.ai/task", created_on: "2026-11-15" }),
  ];
  const reviews = [
    { proof_key: "/reopened", portal_gig_id: "reopened", status: "Pending", reviewed_at: null },
    { proof_key: "/try-1", portal_gig_id: "try-1", status: "Rejected", reviewed_at: "2026-11-11T10:00:00Z" },
  ];
  const audited = [{ portal_gig_id: "reopened", status: "Approved", reviewed_at: "2026-11-18T10:00:00Z" }];
  const lines = coachApprovedFirst(sheet, reviews, audited, sheet);
  const ids = lines.map((l) => l.id).sort();
  assert.deepEqual(ids, ["alike-1", "alike-2", "other-student", "twin-a"], "one twin, no reopened, no resubmission");
  assert.deepEqual(lines.filter((l) => l.look_alike).map((l) => [l.id, l.look_alike]).sort(), [["alike-1", 2], ["alike-2", 2]]);
  const gap = portalCoachGap([], [], [], sheet, reviews, audited, sheet);
  assert.equal(gap.portal_first.look_alike.gigs, 2);
  assert.equal(gap.places.portal_first.gigs, 4);
});
