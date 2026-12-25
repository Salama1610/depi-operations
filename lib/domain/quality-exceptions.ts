/**
 * Checking by exception (25 December 2026).
 *
 * The quality team used to open every held session's register (Attendance
 * check) and every session's feedback (Feedback review) one by one. Most have
 * nothing wrong, so the few that do were found late. The owner agreed to check
 * by exception instead: these rules point at the sessions that need a person,
 * a random tenth of the rest is added as a sample, and the reviewer can still
 * open everything.
 *
 * After an independent review the same day: the list is the work still to do,
 * so a register checked Valid or feedback already reviewed leaves it; what a
 * person recorded or handed over is a reason of its own (a check marked "Has
 * problems", a review the Quality Lead gave to someone by hand, a review with
 * a note that is waiting again); a part-taken register is a reason; and the
 * sample is drawn once per session, not again every week, so the backlog of
 * sessions with no reason is not slowly sampled in full.
 *
 * Nothing here writes anything. A session the rules do not list is simply not
 * shown in the "Needs a look" view: no check or review is recorded or closed
 * for it, and every figure other pages work out from recorded checks stays as
 * it was.
 *
 * The rules read only what the two screens already load:
 *
 *   Attendance check   each held session with its present, absent and
 *                      enrolled counts, its end, its recorded check, and the
 *                      earliest of the times its marks were last saved.
 *   Feedback review    each session with feedback, its answers, its review
 *                      (state, note, who handed it over and when) and, for
 *                      those allowed to know, which sessions Coach Operations
 *                      handled as a red flag.
 *
 * Left out: "a held session has no feedback at all three days after it
 * ended". The Feedback review loads only sessions that have feedback, so a
 * session without any is not in its data; listing them needs one more query.
 */

import { isFlag, levelFor, sessionSummaries, type FeedbackSession, type Ratings } from "./feedback.ts";
import { statusLevel, type Level } from "./levels.ts";
import { cairoDay, programmeWeekStart } from "./programme-week.ts";
import { sessionEnd } from "./session-time.ts";

/**
 * The numbers behind the rules. These are first choices (25 December 2026);
 * the owner may change any of them, and every rule reads them from here.
 */
export const exceptionRules = {
  /** A register should be taken within this many hours of the session's end (one day). */
  registerWithinHours: 24,
  /** "Every student present" is only unusual in a group of at least this many students. */
  allPresentFromStudents: 5,
  /** Attendance that moves by this many percentage points from the group's previous held session. */
  attendanceSwingPoints: 30,
  /** A register with marks that leaves this many of the group's students or more unmarked is part taken. */
  partRegisterFromStudents: 3,
  /** The share of sessions with no reason that is added as a sample (a tenth). */
  sampleShare: 0.1,
  /**
   * The free-text question whose answers are comments to read: "Any comments
   * or support needed?". "What did you like most?" is not one: almost every
   * session has an answer to it, so it would list almost every session.
   */
  commentFields: ["comments"] as const,
} as const;

export type ReasonCode =
  | "register_missing"
  | "register_late"
  | "register_partial"
  | "check_problems"
  | "nobody_present"
  | "all_present"
  | "attendance_swing"
  | "feedback_flag"
  | "feedback_watch"
  | "feedback_comment"
  | "review_given"
  | "review_reopened";

/**
 * Why a session needs a look. The code is stable (screens turn it into words);
 * the level is on the app's one warning scale (lib/domain/levels.ts). Some
 * reasons carry the figures that explain them.
 */
export type Reason = { code: ReasonCode; level: Level; values?: Record<string, number> };

/** The levels, worst first: the order the "Needs a look" list follows. */
const levelOrder: Record<Level, number> = { act: 0, watch: 1, none: 2, ok: 3 };

/** The worst level among some reasons, or null when there are none. */
export function worstLevel(reasons: Reason[]): Level | null {
  let worst: Level | null = null;
  for (const r of reasons) if (worst === null || levelOrder[r.level] < levelOrder[worst]) worst = r.level;
  return worst;
}

// ---- Attendance check ------------------------------------------------------

/** One held session as /api/attendance-check lists it. */
export type RegisterSession = {
  id: string;
  group_id: string;
  starts_at: string;
  duration_minutes?: number | string | null;
  ended_at?: string | null;
  present: number | string;
  absent: number | string;
  /** The group's current students (Active or Paused, not revoked). */
  enrolled: number | string;
  /**
   * The earliest of the times its marks were last saved. Saving a register
   * saves every mark again, so in practice this is when the register was last
   * saved or corrected, not when it was first taken; the first time is not
   * kept anywhere.
   */
  first_marked_at?: string | null;
  /** The check a person recorded: "Valid", "Has problems", or none yet. */
  check_status?: string | null;
};

/** A register's attendance rate in whole percent, or null with no marks. */
function rateOf(s: RegisterSession): number | null {
  const present = Number(s.present) || 0;
  const marked = present + (Number(s.absent) || 0);
  return marked ? Math.round((100 * present) / marked) : null;
}

/**
 * The reasons each held session's register needs a look, as of `now`
 * (milliseconds). Only sessions with a reason are in the map.
 *
 *   register_missing   no mark at all a day after the session ended (act)
 *   register_late      marks, saved or changed more than a day after the
 *                      session ended (watch). It cannot tell a register
 *                      taken late from one corrected late: both are worth
 *                      a look, and the words on the screen say "saved or
 *                      changed".
 *   register_partial   marks, but three or more of the group's students
 *                      left unmarked (watch; act when fewer than half are
 *                      marked). The group's students are today's, so a
 *                      student who joined after the session counts as
 *                      unmarked.
 *   check_problems     a person checked the register and recorded "Has
 *                      problems" (act); it stays listed until the check
 *                      is changed
 *   nobody_present     marks, and none of them Present (act)
 *   all_present        every student of a group of five or more marked
 *                      present (watch)
 *   attendance_swing   the rate moved 30 points or more from the same group's
 *                      previous held session (watch)
 *
 * What the register says is read only once the session has ended, so a
 * register still being taken during the session raises nothing. A session
 * with no marks raises register_missing a day after it ended, not
 * nobody_present as well.
 */
export function attendanceReasons(sessions: RegisterSession[], now: number): Map<string, Reason[]> {
  const rules = exceptionRules;
  const grace = rules.registerWithinHours * 3600000;
  // Each group's sessions in order, so each one finds the one held before it.
  const byGroup = new Map<string, RegisterSession[]>();
  for (const s of sessions) {
    const list = byGroup.get(s.group_id);
    if (list) list.push(s);
    else byGroup.set(s.group_id, [s]);
  }
  const previous = new Map<string, RegisterSession>();
  for (const list of byGroup.values()) {
    list.sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
    for (let i = 1; i < list.length; i++) previous.set(list[i].id, list[i - 1]);
  }

  const out = new Map<string, Reason[]>();
  for (const s of sessions) {
    const reasons: Reason[] = [];
    // What a person recorded is a reason whatever the register says.
    if (s.check_status === "Has problems") reasons.push({ code: "check_problems", level: "act" });
    const end = sessionEnd(s);
    if (!Number.isFinite(end) || end > now) {
      if (reasons.length) out.set(s.id, reasons);
      continue;
    }
    const present = Number(s.present) || 0;
    const absent = Number(s.absent) || 0;
    const enrolled = Number(s.enrolled) || 0;
    const marked = present + absent;
    if (!marked) {
      if (enrolled > 0 && now > end + grace) reasons.push({ code: "register_missing", level: "act" });
    } else {
      const first = s.first_marked_at ? Date.parse(s.first_marked_at) : NaN;
      if (Number.isFinite(first) && first > end + grace) reasons.push({ code: "register_late", level: "watch" });
      const unmarked = enrolled - marked;
      if (unmarked >= rules.partRegisterFromStudents)
        reasons.push({ code: "register_partial", level: marked * 2 < enrolled ? "act" : "watch", values: { unmarked, enrolled } });
      if (!present) reasons.push({ code: "nobody_present", level: "act" });
      if (enrolled >= rules.allPresentFromStudents && !absent && present >= enrolled)
        reasons.push({ code: "all_present", level: "watch" });
      const before = previous.get(s.id);
      const rate = rateOf(s);
      const earlier = before ? rateOf(before) : null;
      if (rate !== null && earlier !== null && Math.abs(rate - earlier) >= rules.attendanceSwingPoints)
        reasons.push({ code: "attendance_swing", level: "watch", values: { rate, previous: earlier } });
    }
    if (reasons.length) out.set(s.id, reasons);
  }
  return out;
}

// ---- Feedback review -------------------------------------------------------

/** One answer as /api/feedback-review lists it. */
export type FeedbackAnswer = Ratings & { session_id: string; comments?: string | null; liked?: string | null };

/** One session with feedback and its review, as /api/feedback-review lists it. */
export type ReviewSession = FeedbackSession & {
  /** "Pending" or "Reviewed". */
  status?: string | null;
  note?: string | null;
  /** The Quality Lead who handed it over; empty when the system gave it out. */
  assigned_by?: string | null;
  assigned_at?: string | null;
};

/** Whether a session's review is finished, so it is off the list of work to do. */
export function reviewDone(s: { status?: string | null }): boolean {
  return s.status === "Reviewed";
}

/** Whether a register's check is finished: a person recorded it Valid. */
export function checkDone(s: { check_status?: string | null }): boolean {
  return s.check_status === "Valid";
}

/**
 * The reasons each session's feedback needs a look. Only sessions with a
 * reason are in the map.
 *
 *   feedback_flag      a red flag by the one count rule (redFlags() in
 *                      feedback.ts): below 3 from at least three answers, or
 *                      below 3 and already handled as a flag (act)
 *   feedback_watch     orange by the existing rule (levelFor): below 4, or
 *                      below 3 from too few answers to flag (watch)
 *   feedback_comment   a student wrote something under "Any comments or
 *                      support needed?" (no warning either way: it is there
 *                      to be read)
 *   review_given       the review is waiting and the Quality Lead gave it to
 *                      its reviewer by hand. "Share pending reviews out
 *                      again" also records the lead on every pending review,
 *                      all at the same moment, so a hand-over is one whose
 *                      moment no other session here shares. Give this every
 *                      session the page loaded, not a filtered few, or a
 *                      shared-out review alone in a filter looks hand-given.
 *   review_reopened    the review is waiting and already has a reviewer's
 *                      note: it was reviewed before and opened again, or
 *                      handed to someone else after a review
 */
export function feedbackReasons(
  sessions: ReviewSession[],
  answers: FeedbackAnswer[],
  handled: Set<string>,
): Map<string, Reason[]> {
  const out = new Map<string, Reason[]>();
  const add = (id: string, reason: Reason) => {
    const list = out.get(id);
    if (list) list.push(reason);
    else out.set(id, [reason]);
  };
  for (const s of sessionSummaries(sessions, answers)) {
    if (isFlag(s, handled)) add(s.session_id, { code: "feedback_flag", level: statusLevel("flag", "feedback") });
    else if (levelFor(s.score, s.responses) === "watch") add(s.session_id, { code: "feedback_watch", level: statusLevel("watch", "feedback") });
  }
  const listed = new Set(sessions.map((s) => s.id));
  const written = new Map<string, number>();
  for (const a of answers) {
    if (!listed.has(a.session_id)) continue;
    if (exceptionRules.commentFields.some((key) => String(a[key] ?? "").trim())) written.set(a.session_id, (written.get(a.session_id) || 0) + 1);
  }
  for (const [id, n] of written) add(id, { code: "feedback_comment", level: "none", values: { answers: n } });
  const sameMoment = new Map<string, number>();
  for (const s of sessions) if (s.assigned_by && s.assigned_at) sameMoment.set(s.assigned_at, (sameMoment.get(s.assigned_at) || 0) + 1);
  for (const s of sessions) {
    if (reviewDone(s) || s.status !== "Pending") continue;
    if (s.assigned_by && s.assigned_at && sameMoment.get(s.assigned_at) === 1) add(s.id, { code: "review_given", level: "none" });
    if (String(s.note ?? "").trim()) add(s.id, { code: "review_reopened", level: "none" });
  }
  return out;
}

// ---- The sample and the list -----------------------------------------------

/** A 32-bit hash of some text: FNV-1a, then a final mix so ids that differ by one digit spread evenly. */
function hash32(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * The programme week a moment falls in, named by its Friday (YYYY-MM-DD). The
 * screens give the sample each session's own week (the week it started in), so
 * a session is drawn once and stays in or out for good.
 */
export function sampleWeek(now: number | string | Date): string {
  return programmeWeekStart(cairoDay(now));
}

/**
 * Whether a session is in the sample. It is worked out from the session's id
 * and a programme week alone, with nothing stored and no chance at the moment
 * the page draws, so the same session is in or out every time the page loads,
 * for every reviewer. The screens pass the week the session itself started
 * in: each session is then drawn exactly once. (Drawing afresh every week from
 * everything still unchecked would, week by week, pick nearly all of it.)
 */
export function inSample(sessionId: string, week: string, share: number = exceptionRules.sampleShare): boolean {
  return hash32(week + "|" + sessionId) / 4294967296 < share;
}

export type Listed<T> = T & { reasons: Reason[]; level: Level | null; sample: boolean };

export type LookCounts = { reasons: number; sample: number; rest: number; done: number };

/**
 * The "Needs a look" list: the work still to do. Sessions a person has
 * finished (`done`) are left off and counted; then come the sessions with a
 * reason, worst level first, then the sample of the others. Within a level the
 * sessions keep the order they came in (the screen's own order).
 *
 *   weekOf       the programme week the sample draws a session in: its own
 *   done         a person finished it (register checked Valid, feedback
 *                reviewed); without it nothing counts as done
 *   sampleable   whether a session with no reason may be sampled yet (a
 *                session still running may not); without it all may
 *
 * The four counts are the line above the list and add up to every session
 * given.
 */
export function needsALook<T extends { id: string }>(
  sessions: T[],
  reasonsOf: Map<string, Reason[]>,
  how: { weekOf: (session: T) => string; done?: (session: T) => boolean; sampleable?: (session: T) => boolean },
) {
  const flagged: Listed<T>[] = [];
  const sampled: Listed<T>[] = [];
  let rest = 0;
  let done = 0;
  for (const s of sessions) {
    if (how.done?.(s)) {
      done += 1;
      continue;
    }
    const reasons = reasonsOf.get(s.id) || [];
    if (reasons.length) flagged.push({ ...s, reasons, level: worstLevel(reasons), sample: false });
    else if ((how.sampleable?.(s) ?? true) && inSample(s.id, how.weekOf(s))) sampled.push({ ...s, reasons, level: null, sample: true });
    else rest += 1;
  }
  // Array sort is stable, so equal levels keep the screen's order.
  flagged.sort((a, b) => levelOrder[a.level!] - levelOrder[b.level!]);
  const counts: LookCounts = { reasons: flagged.length, sample: sampled.length, rest, done };
  return { listed: [...flagged, ...sampled], counts };
}
