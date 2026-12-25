import test from "node:test";
import assert from "node:assert/strict";
import {
  attendanceReasons,
  exceptionRules,
  feedbackReasons,
  checkDone,
  inSample,
  needsALook,
  reviewDone,
  sampleWeek,
  worstLevel,
} from "../lib/domain/quality-exceptions.ts";

// Made-up sessions only: ids, groups and times, no people.
const HOUR = 3600000;
const now = Date.parse("2026-12-24T12:00:00Z");
const ago = (hours) => new Date(now - hours * HOUR).toISOString();
/** A held session of three hours that started `hours` ago. */
const held = (id, hours, marks = {}, extra = {}) => ({
  id,
  group_id: "G-1",
  starts_at: ago(hours),
  duration_minutes: 180,
  ended_at: null,
  present: 0,
  absent: 0,
  enrolled: 10,
  first_marked_at: null,
  ...marks,
  ...extra,
});
const codes = (map, id) => (map.get(id) || []).map((r) => r.code);

test("the numbers are first choices kept in one place", () => {
  assert.equal(exceptionRules.registerWithinHours, 24);
  assert.equal(exceptionRules.allPresentFromStudents, 5);
  assert.equal(exceptionRules.attendanceSwingPoints, 30);
  assert.equal(exceptionRules.partRegisterFromStudents, 3);
  assert.equal(exceptionRules.sampleShare, 0.1);
  // "What did you like most?" is not a comment to read: nearly every session has one.
  assert.deepEqual([...exceptionRules.commentFields], ["comments"]);
});

test("a register with no mark a day after the session ended needs a look, not before", () => {
  // Started 30 hours ago, ended 27 hours ago: past the day.
  const late = attendanceReasons([held("S-1", 30)], now);
  assert.deepEqual(late.get("S-1"), [{ code: "register_missing", level: "act" }]);
  // Ended 20 hours ago: there is still time to take it.
  assert.equal(attendanceReasons([held("S-2", 23)], now).has("S-2"), false);
  // Marked done early: the day runs from when it was marked done.
  const early = held("S-3", 26, {}, { ended_at: ago(25) });
  assert.deepEqual(codes(attendanceReasons([early], now), "S-3"), ["register_missing"]);
  // A group with no students has no register to take.
  assert.equal(attendanceReasons([held("S-4", 30, { enrolled: 0 })], now).has("S-4"), false);
  // A session still running raises nothing.
  assert.equal(attendanceReasons([held("S-5", 1)], now).size, 0);
});

test("a register saved or changed more than a day after the session ended needs a look", () => {
  const end = now - 47 * HOUR; // started 50 hours ago
  const taken = (at) => held("S-1", 50, { present: 6, absent: 4, first_marked_at: new Date(at).toISOString() });
  assert.deepEqual(attendanceReasons([taken(end + 25 * HOUR)], now).get("S-1"), [{ code: "register_late", level: "watch" }]);
  assert.equal(attendanceReasons([taken(end + 2 * HOUR)], now).has("S-1"), false, "taken two hours after: fine");
  assert.equal(attendanceReasons([taken(end + 24 * HOUR)], now).has("S-1"), false, "exactly a day is still within it");
  // Without the time it cannot tell, so it says nothing.
  assert.equal(attendanceReasons([held("S-1", 50, { present: 6, absent: 4 })], now).has("S-1"), false);
});

test("a register where nobody is present needs a look, once the session has ended", () => {
  const nobody = attendanceReasons([held("S-1", 5, { absent: 8, first_marked_at: ago(1) })], now);
  assert.deepEqual(nobody.get("S-1"), [{ code: "nobody_present", level: "act" }]);
  // During the session the register is still being taken.
  assert.equal(attendanceReasons([held("S-2", 1, { absent: 8 })], now).has("S-2"), false);
  // No marks at all is a missing register, not "nobody present" as well.
  assert.deepEqual(codes(attendanceReasons([held("S-3", 30)], now), "S-3"), ["register_missing"]);
});

test("every student present needs a look in a group of five or more", () => {
  const full = (enrolled, present, absent = 0) => held("S-1", 5, { enrolled, present, absent, first_marked_at: ago(2) });
  assert.deepEqual(attendanceReasons([full(5, 5)], now).get("S-1"), [{ code: "all_present", level: "watch" }]);
  assert.deepEqual(codes(attendanceReasons([full(12, 12)], now), "S-1"), ["all_present"]);
  assert.equal(attendanceReasons([full(4, 4)], now).has("S-1"), false, "four students all present is ordinary");
  assert.equal(attendanceReasons([full(6, 5, 1)], now).has("S-1"), false, "one absent");
  assert.equal(attendanceReasons([full(6, 5)], now).has("S-1"), false, "one not marked yet");
});

test("attendance that moves 30 points from the group's previous held session needs a look", () => {
  const week = (id, hoursAgo, present, absent, group = "G-1") =>
    held(id, hoursAgo, { present, absent, first_marked_at: ago(hoursAgo - 3) }, { group_id: group });
  // Given newest first, as the screen lists them.
  const sessions = [week("S-3", 10, 9, 1), week("S-2", 178, 5, 5), week("S-1", 346, 6, 4), week("S-9", 20, 2, 8, "G-2")];
  const reasons = attendanceReasons(sessions, now);
  // S-3 is 90% against 50% the week before: 40 points.
  assert.deepEqual(reasons.get("S-3"), [{ code: "attendance_swing", level: "watch", values: { rate: 90, previous: 50 } }]);
  // S-2 is 50% against 60%: 10 points. S-1 has nothing before it.
  assert.equal(reasons.has("S-2"), false);
  assert.equal(reasons.has("S-1"), false);
  // Another group's session is not "the previous one".
  assert.equal(reasons.has("S-9"), false);
  // 29 points is not enough; exactly 30 is.
  const pair = (now1, before1) => attendanceReasons([week("B", 10, now1, 100 - now1), week("A", 178, before1, 100 - before1)], now);
  assert.equal(pair(79, 50).has("B"), false);
  assert.deepEqual(codes(pair(80, 50), "B"), ["attendance_swing"]);
  assert.deepEqual(codes(pair(20, 50), "B"), ["attendance_swing"], "a fall counts as much as a rise");
  // A previous session with no marks has no rate to compare with.
  assert.equal(attendanceReasons([week("B", 10, 9, 1), held("A", 178)], now).get("B"), undefined);
});

test("a part-taken register needs a look: three or more of the group's students left unmarked", () => {
  const part = (present, absent, enrolled = 25) => held("S-1", 30, { present, absent, enrolled, first_marked_at: ago(26) });
  // 5 of 25 marked: fewer than half, so it leads the list.
  assert.deepEqual(attendanceReasons([part(5, 0)], now).get("S-1"), [{ code: "register_partial", level: "act", values: { unmarked: 20, enrolled: 25 } }]);
  // 20 of 25 marked: most of it is there.
  assert.deepEqual(attendanceReasons([part(15, 5)], now).get("S-1"), [{ code: "register_partial", level: "watch", values: { unmarked: 5, enrolled: 25 } }]);
  // Two unmarked is ordinary (a student who joined since, someone missed).
  assert.equal(attendanceReasons([part(20, 3)], now).has("S-1"), false);
  // No mark at all is a missing register, not a part-taken one.
  assert.deepEqual(codes(attendanceReasons([part(0, 0)], now), "S-1"), ["register_missing"]);
  // More marks than today's students (some have left since) is not part taken.
  assert.equal(attendanceReasons([part(20, 8, 10)], now).has("S-1"), false);
});

test("a register a person checked as having problems stays listed, whatever it says", () => {
  const fine = held("S-1", 30, { present: 8, absent: 2, first_marked_at: ago(26) });
  assert.equal(attendanceReasons([fine], now).has("S-1"), false);
  assert.deepEqual(attendanceReasons([{ ...fine, check_status: "Has problems" }], now).get("S-1"), [{ code: "check_problems", level: "act" }]);
  assert.equal(attendanceReasons([{ ...fine, check_status: "Valid" }], now).has("S-1"), false);
  // Even for a session still running.
  assert.deepEqual(codes(attendanceReasons([held("S-2", 1, {}, { check_status: "Has problems" })], now), "S-2"), ["check_problems"]);
  assert.equal(checkDone({ check_status: "Valid" }), true);
  assert.equal(checkDone({ check_status: "Has problems" }), false);
  assert.equal(checkDone({ check_status: null }), false);
});

test("one register can have several reasons, and the worst leads", () => {
  const before = held("A", 178, { present: 9, absent: 1, first_marked_at: ago(175) });
  const after = held("B", 60, { absent: 10, first_marked_at: ago(20) });
  const reasons = attendanceReasons([after, before], now).get("B");
  assert.deepEqual(reasons.map((r) => r.code), ["register_late", "nobody_present", "attendance_swing"]);
  assert.equal(worstLevel(reasons), "act");
  assert.equal(worstLevel([]), null);
});

const fbSession = (id, starts_at = "2026-12-20T09:00:00Z") => ({ id, group_id: "G-1", coach_id: "C-1", week: 12, starts_at });
const answer = (session_id, a, extra = {}) => ({ session_id, satisfaction: a, clarity: a, usefulness: a, comments: null, liked: null, ...extra });

test("feedback: a red flag, an orange score and a written answer each need a look", () => {
  const sessions = ["F-flag", "F-watch", "F-few", "F-good", "F-said", "F-liked", "F-handled"].map((id) => fbSession(id));
  const answers = [
    answer("F-flag", 2), answer("F-flag", 2), answer("F-flag", 3),
    answer("F-watch", 3), answer("F-watch", 4),
    answer("F-few", 1), answer("F-few", 2),
    answer("F-good", 5), answer("F-good", 4),
    answer("F-said", 5, { comments: "The examples helped" }), answer("F-said", 5, { comments: "   " }), answer("F-said", 4, { liked: "The pace" }),
    answer("F-liked", 5, { liked: "Everything" }), answer("F-liked", 5, { liked: "The coach" }),
    answer("F-handled", 2),
  ];
  const reasons = feedbackReasons(sessions, answers, new Set(["F-handled"]));
  assert.deepEqual(reasons.get("F-flag"), [{ code: "feedback_flag", level: "act" }]);
  assert.deepEqual(reasons.get("F-watch"), [{ code: "feedback_watch", level: "watch" }]);
  // Below 3 from two answers is orange by the existing rule, not a flag.
  assert.deepEqual(codes(reasons, "F-few"), ["feedback_watch"]);
  assert.equal(reasons.has("F-good"), false);
  // One written comment (a blank one does not count, nor does "liked most"), and the score is fine.
  assert.deepEqual(reasons.get("F-said"), [{ code: "feedback_comment", level: "none", values: { answers: 1 } }]);
  // Praise alone is not a reason: nearly every session has some.
  assert.equal(reasons.has("F-liked"), false);
  // Handled as a flag with one answer: still a flag, as the red-flag count has it.
  assert.deepEqual(codes(reasons, "F-handled"), ["feedback_flag"]);
});

test("feedback: an answer to a session not in view is not counted", () => {
  const reasons = feedbackReasons([fbSession("F-1")], [answer("F-2", 1, { comments: "Elsewhere" }), answer("F-1", 5)], new Set());
  assert.equal(reasons.size, 0);
});

test("feedback: a review the lead handed over by hand, or one waiting again with a note, needs a look", () => {
  const review = (id, extra = {}) => ({ ...fbSession(id), status: "Pending", note: null, assigned_by: null, assigned_at: "2026-12-20T10:00:00.000Z", ...extra });
  const sessions = [
    review("R-auto"),
    review("R-hand", { assigned_by: "LEAD", assigned_at: "2026-12-21T08:00:00.000Z" }),
    // Shared out again: the lead is on every one of them, at the same moment.
    review("R-share-1", { assigned_by: "LEAD", assigned_at: "2026-12-22T09:00:00.000Z" }),
    review("R-share-2", { assigned_by: "LEAD", assigned_at: "2026-12-22T09:00:00.000Z" }),
    review("R-again", { note: "Looked fine" }),
    review("R-done", { status: "Reviewed", note: "Looked fine", assigned_by: "LEAD", assigned_at: "2026-12-23T09:00:00.000Z" }),
  ];
  const answers = sessions.map((s) => answer(s.id, 5));
  const reasons = feedbackReasons(sessions, answers, new Set());
  assert.equal(reasons.has("R-auto"), false);
  assert.deepEqual(reasons.get("R-hand"), [{ code: "review_given", level: "none" }]);
  assert.equal(reasons.has("R-share-1") || reasons.has("R-share-2"), false, "shared out again is not a hand-over");
  assert.deepEqual(reasons.get("R-again"), [{ code: "review_reopened", level: "none" }]);
  assert.equal(reasons.has("R-done"), false, "a finished review has neither");
  assert.equal(reviewDone({ status: "Reviewed" }), true);
  assert.equal(reviewDone({ status: "Pending" }), false);
});

test("a session's draw is the same every time, and a different week would draw differently", () => {
  // Thursday 23:30 and Friday 00:30 in Cairo (two hours ahead of UTC in winter).
  assert.equal(sampleWeek("2026-12-24T21:30:00Z"), "2026-12-18");
  assert.equal(sampleWeek("2026-12-24T22:30:00Z"), "2026-12-25");
  assert.equal(sampleWeek(Date.parse("2026-12-31T20:00:00Z")), "2026-12-25");
  const ids = Array.from({ length: 5000 }, (_, i) => `SES-${String(i).padStart(5, "0")}`);
  const pick = (week) => ids.filter((id) => inSample(id, week));
  const first = pick("2026-12-25");
  assert.deepEqual(pick("2026-12-25"), first, "the same sessions every time the page loads that week");
  const next = pick("2027-01-01");
  assert.notDeepEqual(next, first, "sessions of another week are drawn apart");
  const both = first.filter((id) => next.includes(id)).length;
  assert.ok(both < first.length / 3, "and mostly different sessions: " + both);
});

test("the sample is close to a tenth", () => {
  const ids = Array.from({ length: 10000 }, (_, i) => `SES-AC-${i}`);
  for (const week of ["2026-12-18", "2026-12-25", "2027-01-01"]) {
    const share = ids.filter((id) => inSample(id, week)).length / ids.length;
    assert.ok(share > 0.09 && share < 0.11, `${week}: ${share}`);
  }
  assert.equal(ids.filter((id) => inSample(id, "2026-12-25", 0)).length, 0);
  assert.equal(ids.filter((id) => inSample(id, "2026-12-25", 1)).length, ids.length);
});

test("Needs a look lists the reasons worst first, then the sample, and counts the rest", () => {
  const week = "2026-12-25";
  // Find made-up ids in and out of this week's sample.
  const pool = Array.from({ length: 400 }, (_, i) => `X-${i}`);
  const sampled = pool.filter((id) => inSample(id, week)).slice(0, 2);
  const rest = pool.filter((id) => !inSample(id, week)).slice(0, 5);
  const sessions = [
    { id: rest[0], n: 1 }, { id: sampled[0], n: 2 }, { id: rest[1], n: 3 }, { id: rest[2], n: 4 },
    { id: rest[3], n: 5 }, { id: sampled[1], n: 6 }, { id: rest[4], n: 7 },
  ];
  const reasons = new Map([
    [rest[0], [{ code: "feedback_comment", level: "none" }]],
    [rest[1], [{ code: "feedback_watch", level: "watch" }]],
    [rest[2], [{ code: "feedback_watch", level: "watch" }, { code: "feedback_comment", level: "none" }]],
    [rest[3], [{ code: "feedback_flag", level: "act" }]],
  ]);
  const before = JSON.stringify(sessions);
  const { listed, counts } = needsALook(sessions, reasons, { weekOf: () => week });
  assert.deepEqual(listed.map((s) => s.n), [5, 3, 4, 1, 2, 6], "act, then watch in the screen's order, then none, then the sample");
  assert.deepEqual(listed.map((s) => s.level), ["act", "watch", "watch", "none", null, null]);
  assert.deepEqual(listed.map((s) => s.sample), [false, false, false, false, true, true]);
  assert.deepEqual(counts, { reasons: 4, sample: 2, rest: 1, done: 0 });
  assert.equal(counts.reasons + counts.sample + counts.rest + counts.done, sessions.length);
  assert.equal(JSON.stringify(sessions), before, "the sessions given are not changed");
  // A session with a reason is listed for it, never as a sample.
  const both = needsALook([{ id: sampled[0] }], new Map([[sampled[0], [{ code: "all_present", level: "watch" }]]]), { weekOf: () => week });
  assert.deepEqual(both.counts, { reasons: 1, sample: 0, rest: 0, done: 0 });
  // Finished work is off the list and counted, with a reason or in the sample or neither.
  const finished = new Set([rest[3], sampled[1], rest[4]]);
  const left = needsALook(sessions, reasons, { weekOf: () => week, done: (s) => finished.has(s.id) });
  assert.deepEqual(left.listed.map((s) => s.n), [3, 4, 1, 2]);
  assert.deepEqual(left.counts, { reasons: 3, sample: 1, rest: 0, done: 3 });
  // A session that may not be sampled yet (still running) is left with the rest.
  const early = needsALook(sessions, reasons, { weekOf: () => week, sampleable: (s) => s.id !== sampled[0] });
  assert.deepEqual(early.counts, { reasons: 4, sample: 1, rest: 2, done: 0 });
  // Each session is drawn in its own week: one week's pick is not another's.
  const own = needsALook([{ id: sampled[0], w: week }, { id: sampled[1], w: week }], new Map(), { weekOf: (s) => s.w });
  assert.equal(own.counts.sample, 2);
});

test("working out the reasons changes nothing it is given", () => {
  const sessions = [held("S-2", 10, { present: 9, absent: 1 }), held("S-1", 178, { present: 2, absent: 8 })];
  const before = JSON.stringify(sessions);
  attendanceReasons(sessions, now);
  assert.equal(JSON.stringify(sessions), before);
  assert.deepEqual(sessions.map((s) => s.id), ["S-2", "S-1"], "the order is kept");
});
