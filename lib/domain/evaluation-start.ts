// The staff evaluation opens by itself at a set time (31 December 2026).
//
// The owner asked for the evaluation phase to start at 00:00 on 1 January 2027, Cairo time. Nobody has to be in the
// app at that moment: the first thing that asks after the time has passed (the Vercel cron, any member of staff
// opening the evaluation tab, or the one-off call that is made at midnight) builds the lists from the group
// assignments, opens the cycle and tells each rater once. The schedule is a small setting that the Quality Lead
// and the administrators can switch off; with no setting stored the default below applies.
//
// What the setting holds: { off?: boolean, opens_at?: ISO time, name?: string, done?: cycle id }. Pure rules only;
// the reads and writes are in lib/evaluation-server.
import { cairoDay } from "./programme-week.ts";

export const autoStartKey = "evaluation:auto-start";

/** 00:00 on 1 January 2027 in Cairo (UTC+2 in winter). */
export const defaultAutoStart = { opensAt: "2027-01-01T00:00:00+02:00", name: "Staff evaluation, Round 5" };

export type AutoStart = {
  /** Whether the start is still waiting to happen: switched on, and not already used. */
  on: boolean;
  /** The moment it opens, in milliseconds, and as an ISO string. */
  opensAt: number;
  opensAtIso: string;
  name: string;
  /** The cycle a start made, once it has. The same schedule never starts a second one. */
  done: string | null;
  /** The cycle id this schedule makes: one per scheduled day, so two triggers at once cannot make two. */
  id: string;
};

const parse = (raw: unknown): Record<string, unknown> => {
  if (raw && typeof raw === "object") return raw as Record<string, unknown>;
  if (typeof raw !== "string" || !raw) return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
};

/** The schedule from whatever is stored: anything unreadable falls back to the default. */
export function autoStartFrom(raw: unknown): AutoStart {
  const v = parse(raw);
  const wanted = typeof v.opens_at === "string" ? Date.parse(v.opens_at) : NaN;
  const opensAt = Number.isFinite(wanted) ? wanted : Date.parse(defaultAutoStart.opensAt);
  const name = typeof v.name === "string" && v.name.trim().length >= 3 ? v.name.trim().slice(0, 120) : defaultAutoStart.name;
  const done = typeof v.done === "string" && v.done ? v.done : null;
  return {
    on: v.off !== true && !done,
    opensAt,
    opensAtIso: new Date(opensAt).toISOString(),
    name,
    done,
    id: "EVC-AUTO-" + cairoDay(opensAt).replaceAll("-", ""),
  };
}

/** Whether the time has come. */
export const startIsDue = (s: AutoStart, nowMs: number) => s.on && nowMs >= s.opensAt;

/** The stored form of a schedule after a change: switched off or on, or marked as used by the cycle it started. */
export function autoStartValue(s: AutoStart, patch: { off?: boolean; done?: string }) {
  const done = patch.done ?? s.done;
  const off = patch.off ?? (!s.done && !s.on);
  return { opens_at: s.opensAtIso, name: s.name, off, ...(done ? { done } : {}) };
}

export const focusKey = "evaluation:focus";

/**
 * Whether the operations are hidden while an evaluation is open (the owner, 31 December 2026: "at 00:00 hide all operations
 * from all users and start the feedbacks"). On unless the Quality Lead or an administrator switched it off; the setting
 * holds { off?: boolean }. It only ever applies while a cycle is Open, so a closed or missing evaluation never hides anything.
 */
export const focusOn = (raw: unknown) => parse(raw).off !== true;

/**
 * Who may read the ratings (the owner, 1 January 2027: "the ratings should be anonymous for the rated person, only me and
 * Salama can see them for now"). The setting holds { ids: string[] }: staff accounts that run the evaluation. With nothing
 * saved nobody can read them, so the scores, the averages, each person's answers and comments, and the download of the
 * responses stay closed until someone is named. Whoever else runs the evaluation still sees who has answered.
 */
export const viewersKey = "evaluation:viewers";
export const maxViewers = 6;
export function viewersFrom(raw: unknown): string[] {
  const ids = parse(raw).ids;
  if (!Array.isArray(ids)) return [];
  return [...new Set(ids.filter((v): v is string => typeof v === "string" && v.length > 0 && v.length <= 80))].slice(0, maxViewers);
}

/** Whether an error is the database saying a table does not exist (the evaluation's tables are not created yet). */
export const missingTable = (e: unknown) => /no such table|does not exist|42P01|undefined_table|could not find the table/i.test(String((e as any)?.message ?? e ?? "") + " " + String((e as any)?.code ?? ""));
