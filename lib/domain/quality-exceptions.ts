/**
 * Checking by exception (25 December 2026).
 *
 * The quality team used to open every held session's register (Attendance
 * check) and every session's feedback (Feedback review) one by one. Most have
 * nothing wrong, so the few that do were found late. The owner agreed to check
 * by exception instead: these rules point at the sessions that need a person,
 * a stable random tenth of the rest is added as a sample, and the reviewer can
 * still open everything.
 *
 * Nothing here writes anything. A session the rules do not list is simply not
 * shown in the "Needs a look" view: no check or review is recorded or closed
 * for it, and every figure other pages work out from recorded checks stays as
 * it was.
 *
 * The rules read only what the two screens already load:
 *
 *   Attendance check   each held session with its present, absent and
 *                      enrolled counts, its end, and when its earliest mark
 *                      was last saved.
 *   Feedback review    each session with feedback, its answers, and which
 *                      sessions Coach Operations handled as a red flag.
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
  /** The share of sessions with no reason that is added as a sample (a tenth). */
  sampleShare: 0.1,
  /** The free-text questions of the student's form; a written answer to either is a comment to read. */
  commentFields: ["comments", "liked"] as const,
} as const;

export type ReasonCode =
  | "register_missing"
  | "register_late"
  | "nobody_present"
  | "all_present"
  | "attendance_swing"
  | "feedback_flag"
  | "feedback_watch"
  | "feedback_comment";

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
   * The earliest of the times its marks were last saved. A mark corrected
   * later moves its own time, so this is when the register was taken unless
   * every mark has been saved again since.
   */
  first_marked_at?: string | null;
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
 *   register_late      marks, but the earliest was saved more than a day
 *                      after the session ended (watch)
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
    const end = sessionEnd(s);
    if (!Number.isFinite(end) || end > now) continue;
    const present = Number(s.present) || 0;
    const absent = Number(s.absent) || 0;
    const enrolled = Number(s.enrolled) || 0;
    const marked = present + absent;
    const reasons: Reason[] = [];
    if (!marked) {
      if (enrolled > 0 && now > end + grace) reasons.push({ code: "register_missing", level: "act" });
    } else {
      const first = s.first_marked_at ? Date.parse(s.first_marked_at) : NaN;
      if (Number.isFinite(first) && first > end + grace) reasons.push({ code: "register_late", level: "watch" });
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

/**
 * The reasons each session's feedback needs a look. Only sessions with a
 * reason are in the map.
 *
 *   feedback_flag      a red flag by the one count rule (redFlags() in
 *                      feedback.ts): below 3 from at least three answers, or
 *                      below 3 and already handled as a flag (act)
 *   feedback_watch     orange by the existing rule (levelFor): below 4, or
 *                      below 3 from too few answers to flag (watch)
 *   feedback_comment   a student wrote something in a free-text answer
 *                      (no warning either way: it is there to be read)
 */
export function feedbackReasons(
  sessions: FeedbackSession[],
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

/** The programme week a moment falls in, named by its Friday (YYYY-MM-DD). The sample changes with it. */
export function sampleWeek(now: number | string | Date): string {
  return programmeWeekStart(cairoDay(now));
}

/**
 * Whether a session is in the sample for a programme week. It is worked out
 * from the session's id and the week alone, with nothing stored and no chance
 * at the moment the page draws, so the same session is in or out every time
 * the page loads that week, for every reviewer; the next week the sample is
 * drawn afresh.
 */
export function inSample(sessionId: string, week: string, share: number = exceptionRules.sampleShare): boolean {
  return hash32(week + "|" + sessionId) / 4294967296 < share;
}

export type Listed<T> = T & { reasons: Reason[]; level: Level | null; sample: boolean };

/**
 * The "Needs a look" list: the sessions with a reason, worst level first, then
 * the sample of the others. Within a level the sessions keep the order they
 * came in (the screen's own order). The counts are the line above the list:
 * with a reason, in the sample, and the rest, which add up to every session
 * given.
 */
export function needsALook<T extends { id: string }>(sessions: T[], reasonsOf: Map<string, Reason[]>, week: string) {
  const flagged: Listed<T>[] = [];
  const sampled: Listed<T>[] = [];
  let rest = 0;
  for (const s of sessions) {
    const reasons = reasonsOf.get(s.id) || [];
    if (reasons.length) flagged.push({ ...s, reasons, level: worstLevel(reasons), sample: false });
    else if (inSample(s.id, week)) sampled.push({ ...s, reasons, level: null, sample: true });
    else rest += 1;
  }
  // Array sort is stable, so equal levels keep the screen's order.
  flagged.sort((a, b) => levelOrder[a.level!] - levelOrder[b.level!]);
  return { listed: [...flagged, ...sampled], counts: { reasons: flagged.length, sample: sampled.length, rest } };
}
