// How old the portal data on a screen is (31 December 2026, v2 design 6c).
//
// The two portal sheets are uploaded about eight times on an upload day, and
// nothing on the screens that read them said how old they were. Every screen
// that shows the line reads these two limits from here and nowhere else, so
// Project Operations can move them in one place (proposed: amber after 6
// hours, red after 24). Pure on purpose: tests/data-freshness.test.mjs checks
// it with a pinned clock.

/** From this many hours the data is "aging" (amber). */
export const FRESH_AMBER_HOURS = 6;
/** From this many hours the data is "stale" (red). */
export const FRESH_RED_HOURS = 24;

export type FreshState = "fresh" | "aging" | "stale" | "unknown";

export type Freshness = {
  state: FreshState;
  /** Hours since the upload, never below 0; null when nothing was ever uploaded. */
  hours: number | null;
  /** The age in plain English, e.g. "3 h ago" or "yesterday". */
  label: string;
  /** The same as an interface key with its {v0} value, for translation. */
  key: string;
  values: Record<string, number>;
};

const HOUR = 3600000;

/**
 * A time as milliseconds, from an ISO text, PostgreSQL's text form
 * ("2026-12-31 10:00:00+00"), a number or a Date. NaN when it is none of them.
 */
export function timeOf(value: unknown): number {
  if (value === null || value === undefined || value === "") return NaN;
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number") return value;
  const s = String(value).trim();
  const direct = Date.parse(s);
  if (!Number.isNaN(direct)) return direct;
  // "2026-12-31 10:00:00+00": a T between date and time, and a full offset.
  return Date.parse(s.replace(" ", "T").replace(/([+-]\d{2})$/, "$1:00"));
}

const cairoDayFormat = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" });
const cairoTimeFormat = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** The Cairo calendar day of a moment, as YYYY-MM-DD (Egypt keeps summer time; Intl knows when). */
export function cairoDay(ms: number) {
  return cairoDayFormat.format(new Date(ms));
}

/** Whole Cairo calendar days from one moment to a later one: 0 the same day, 1 the day before. */
export function cairoDaysBetween(earlier: number, later: number) {
  const n = (ms: number) => {
    const [y, m, d] = cairoDay(ms).split("-").map(Number);
    return Date.UTC(y, m - 1, d) / 86400000;
  };
  return n(later) - n(earlier);
}

/**
 * How fresh data uploaded at `uploadedAt` is at `now`. Under 6 hours fresh,
 * from 6 hours aging, from 24 hours stale; unknown when nothing was ever
 * uploaded. A time ahead of the clock (a computer whose clock is behind the
 * server's) counts as just now, never as a negative age.
 */
export function freshnessOf(uploadedAt: unknown, now: number | Date = Date.now()): Freshness {
  const at = timeOf(uploadedAt);
  const nowMs = now instanceof Date ? now.getTime() : now;
  if (!Number.isFinite(at)) return { state: "unknown", hours: null, label: "never uploaded", key: "never uploaded", values: {} };
  const ms = Math.max(0, nowMs - at);
  const hours = ms / HOUR;
  const state: FreshState = hours >= FRESH_RED_HOURS ? "stale" : hours >= FRESH_AMBER_HOURS ? "aging" : "fresh";
  const minutes = Math.floor(ms / 60000);
  const days = cairoDaysBetween(Math.min(at, nowMs), nowMs);
  let key: string;
  let values: Record<string, number> = {};
  // Hours read better than "yesterday" just after midnight: 23:00 seen at
  // 01:00 is "2 h ago". From 12 hours on, the Cairo calendar day speaks.
  if (minutes < 1) key = "just now";
  else if (minutes < 60) [key, values] = ["{v0} min ago", { v0: minutes }];
  else if (hours < 12 || days === 0) [key, values] = ["{v0} h ago", { v0: Math.floor(hours) }];
  else if (days === 1) key = "yesterday";
  else [key, values] = ["{v0} days ago", { v0: days }];
  const label = key.replace("{v0}", String(values.v0 ?? ""));
  return { state, hours, label, key, values };
}

/**
 * When the data is "as of", in Cairo: the clock time, and whether that was
 * today, yesterday or earlier (the page writes the date for earlier).
 */
export function asOfParts(uploadedAt: unknown, now: number | Date = Date.now()) {
  const at = timeOf(uploadedAt);
  if (!Number.isFinite(at)) return null;
  const nowMs = now instanceof Date ? now.getTime() : now;
  const days = cairoDaysBetween(Math.min(at, nowMs), nowMs);
  return { time: cairoTimeFormat.format(new Date(at)), day: days <= 0 ? ("today" as const) : days === 1 ? ("yesterday" as const) : ("earlier" as const), ymd: cairoDay(at) };
}
