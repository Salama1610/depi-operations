/**
 * Students' feedback after their sessions, summarised for the people who run
 * the groups.
 *
 * Each response rates the session three ways, 1 to 5: how satisfied the student
 * was, how clear the coach's explanation was, and how useful the mentorship
 * was. A session's score is the average of every rating its students gave it,
 * to one decimal. One rule colours a score everywhere in the app:
 *
 *   4 or more        good
 *   3 up to 4        watch (orange)
 *   below 3          flag (red): it stays on Coach Operations' first screen
 *                    until someone records what was done about it
 *
 * A red flag needs at least three answers (25 December 2026). Below 3 from one
 * or two students is orange, with a note that there are too few answers to
 * flag: one unhappy student used to flag a whole session. A flag someone has
 * already recorded stays a flag while its score is below 3, however many
 * answers there are.
 *
 * The feedback page and the quality team's Feedback review count red flags
 * with redFlags() below (25 December 2026), so they give the same number for
 * the same sessions to anyone who may know which flags were handled. The
 * administrators' dashboard keeps its own count: every figure on its feedback
 * tab goes by when the answer was given, and its red flags do too.
 */

export type FeedbackLevel = "good" | "watch" | "flag";

/** Scores below this are orange. */
export const watchBelow = 4;
/** Scores below this are red flags. */
export const flagBelow = 3;
/** A red flag needs at least this many responses. */
export const minFlagResponses = 3;

export type Ratings = { satisfaction: number | string; clarity: number | string; usefulness: number | string };

export type FeedbackSession = {
  id: string;
  group_id: string;
  coach_id?: string | null;
  week?: number | string | null;
  starts_at: string;
};

export type SessionSummary = {
  session_id: string;
  group_id: string;
  coach_id: string | null;
  week: number;
  starts_at: string;
  responses: number;
  score: number;
  level: FeedbackLevel;
  /** Below 3, but from too few answers to be a red flag: shown orange with a note. */
  too_few: boolean;
};

/** A rating as stored, if it is one: a whole number from 1 to 5. */
function rating(value: number | string): number | null {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 5 ? n : null;
}

/** The three ratings of one response. */
function ratingsOf(row: Ratings) {
  return [row.satisfaction, row.clarity, row.usefulness].map(rating).filter((n): n is number => n !== null);
}

/** The mean to one decimal, or null when there is nothing to average. */
function averageOf(values: number[]): number | null {
  return values.length ? Math.round((values.reduce((sum, n) => sum + n, 0) / values.length) * 10) / 10 : null;
}

/**
 * The average of every rating in these responses, to one decimal, or null
 * when there are none. The level is taken from this rounded figure, so the
 * colour always agrees with the number shown beside it.
 */
export function scoreOf(rows: Ratings[]): number | null {
  return averageOf(rows.flatMap(ratingsOf));
}

export function levelOf(score: number | null | undefined): FeedbackLevel | null {
  if (score === null || score === undefined || !Number.isFinite(score)) return null;
  return score < flagBelow ? "flag" : score < watchBelow ? "watch" : "good";
}

/** Whether a score is below 3 from fewer answers than a red flag needs. */
export function tooFewToFlag(score: number | null | undefined, responses: number): boolean {
  return levelOf(score) === "flag" && responses < minFlagResponses;
}

/**
 * The level of a score that came from this many responses: the colour rule
 * above, except that a red flag needs at least three answers. Every place that
 * decides whether a session is a flag asks this, so they agree.
 */
export function levelFor(score: number | null | undefined, responses: number): FeedbackLevel | null {
  return tooFewToFlag(score, responses) ? "watch" : levelOf(score);
}

/**
 * Whether a session is a red flag on the screens that list them: flagged by
 * the rule, or already recorded as handled when the rule would now call it too
 * few answers. A record in feedback_flags keeps a session listed only while
 * its score is below 3: if later answers lift it to 3 or more, or none of its
 * answers can be seen any more (a revoked student's are hidden), it is no
 * longer listed. The record itself is kept either way (corrected 25 December
 * 2026; this comment used to say such a record is never hidden).
 */
export function isFlag(summary: Pick<SessionSummary, "session_id" | "level" | "too_few">, handled: Set<string>): boolean {
  return summary.level === "flag" || (summary.too_few && handled.has(summary.session_id));
}

/** Every rated session with its score and level, newest first. */
export function sessionSummaries<R extends Ratings & { session_id: string }>(
  sessions: FeedbackSession[],
  rows: R[],
): SessionSummary[] {
  const bySession = new Map<string, R[]>();
  for (const row of rows) {
    const list = bySession.get(row.session_id);
    if (list) list.push(row);
    else bySession.set(row.session_id, [row]);
  }
  const out: SessionSummary[] = [];
  for (const session of sessions) {
    const given = bySession.get(session.id);
    const score = given ? scoreOf(given) : null;
    if (!given || score === null) continue;
    out.push({
      session_id: session.id,
      group_id: session.group_id,
      coach_id: session.coach_id || null,
      week: Number(session.week) || 0,
      starts_at: session.starts_at,
      responses: given.length,
      score,
      level: levelFor(score, given.length)!,
      too_few: tooFewToFlag(score, given.length),
    });
  }
  return out.sort((a, b) => b.starts_at.localeCompare(a.starts_at));
}

/**
 * The whole picture: the average, how often each rating 1 to 5 was given
 * (counting each of a response's three ratings), and each question's average.
 */
export function totals(rows: Ratings[]) {
  const distribution = [0, 0, 0, 0, 0];
  for (const n of rows.flatMap(ratingsOf)) distribution[n - 1] += 1;
  const question = (key: keyof Ratings) => averageOf(rows.map((r) => rating(r[key])).filter((n): n is number => n !== null));
  return {
    responses: rows.length,
    score: scoreOf(rows),
    distribution,
    satisfaction: question("satisfaction"),
    clarity: question("clarity"),
    usefulness: question("usefulness"),
  };
}

/** The average by programme week, oldest first, for the trend line. */
export function trendByWeek(summaries: SessionSummary[], rows: (Ratings & { session_id: string })[]) {
  const weekOf = new Map(summaries.map((s) => [s.session_id, s.week]));
  const byWeek = new Map<number, (Ratings & { session_id: string })[]>();
  for (const row of rows) {
    const week = weekOf.get(row.session_id);
    if (week === undefined) continue;
    const list = byWeek.get(week);
    if (list) list.push(row);
    else byWeek.set(week, [row]);
  }
  return [...byWeek.entries()]
    .map(([week, list]) => ({ week, score: scoreOf(list)!, responses: list.length }))
    .filter((point) => point.score !== null)
    .sort((a, b) => a.week - b.week);
}

export type CoachWeek = {
  coach_id: string | null;
  sessions: number;
  responses: number;
  score: number;
  level: FeedbackLevel;
  flags: number;
  open_flags: number;
};

/**
 * One block per week, newest first: the week's average, its number of
 * responses and red flags, and the same for each coach that week.
 */
export function weeklyBlocks(
  summaries: SessionSummary[],
  rows: (Ratings & { session_id: string })[],
  handled: Set<string>,
) {
  const rowsBySession = new Map<string, (Ratings & { session_id: string })[]>();
  for (const row of rows) {
    const list = rowsBySession.get(row.session_id);
    if (list) list.push(row);
    else rowsBySession.set(row.session_id, [row]);
  }
  const weeks = new Map<number, SessionSummary[]>();
  for (const summary of summaries) {
    const list = weeks.get(summary.week);
    if (list) list.push(summary);
    else weeks.set(summary.week, [summary]);
  }
  return [...weeks.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([week, list]) => {
      const weekRows = list.flatMap((s) => rowsBySession.get(s.session_id) || []);
      const score = scoreOf(weekRows)!;
      const coaches = new Map<string, SessionSummary[]>();
      for (const summary of list) {
        const key = summary.coach_id || "";
        const group = coaches.get(key);
        if (group) group.push(summary);
        else coaches.set(key, [summary]);
      }
      const coachRows: CoachWeek[] = [...coaches.entries()].map(([coach, sessions]) => {
        const coachScore = scoreOf(sessions.flatMap((s) => rowsBySession.get(s.session_id) || []))!;
        const flagged = sessions.filter((s) => isFlag(s, handled));
        const coachResponses = sessions.reduce((n, s) => n + s.responses, 0);
        return {
          coach_id: coach || null,
          sessions: sessions.length,
          responses: coachResponses,
          score: coachScore,
          level: levelFor(coachScore, coachResponses)!,
          flags: flagged.length,
          open_flags: flagged.filter((s) => !handled.has(s.session_id)).length,
        };
      });
      // Lowest first, so the coach who needs attention leads the week.
      coachRows.sort((a, b) => a.score - b.score || b.responses - a.responses);
      const flags = list.filter((s) => isFlag(s, handled));
      return {
        week,
        score,
        level: levelFor(score, weekRows.length)!,
        sessions: list.length,
        responses: weekRows.length,
        flags: flags.length,
        open_flags: flags.filter((s) => !handled.has(s.session_id)).length,
        coaches: coachRows,
      };
    });
}

/** Red flags nobody has handled yet, oldest first: the longest-waiting leads. */
export function openFlags(summaries: SessionSummary[], handled: Set<string>) {
  return summaries
    .filter((s) => s.level === "flag" && !handled.has(s.session_id))
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
}

/**
 * The one count of red flags (25 December 2026). The feedback page and the
 * quality team's Feedback review both ask this, so they agree. Until then the
 * review page left out sessions already handled as a flag that now have too
 * few answers. (The dashboard was moved to it too and moved back the same day:
 * it scores each session on the answers given inside the chosen period, like
 * the other figures on its feedback tab.)
 *
 * Give it the sessions in view (a period picks sessions by when they started),
 * every answer the viewer may see for them (the server already leaves out a
 * revoked student's answers for anyone who may not see that student), and the
 * sessions Coach Operations has handled. A session counts when isFlag says so;
 * an open flag is one nobody has handled, oldest first.
 */
export function redFlags<R extends Ratings & { session_id: string }>(
  sessions: FeedbackSession[],
  rows: R[],
  handled: Set<string>,
) {
  const summaries = sessionSummaries(sessions, rows);
  const flagged = summaries.filter((s) => isFlag(s, handled));
  return { summaries, flagged, open: openFlags(summaries, handled) };
}
