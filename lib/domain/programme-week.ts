// Calendar days and programme weeks in Cairo, shared by the server rules.
// The programme week runs Friday to Thursday (see app/weekly-progress.tsx).

/** The Cairo calendar day of an instant, as YYYY-MM-DD. */
export function cairoDay(at: string | number | Date): string {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(at));
  const part = (type: string) => parts.find((p) => p.type === type)?.value || "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** A calendar day moved by n days. */
export function addDays(day: string, n: number): string {
  const d = new Date(day + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** The Friday that opens the programme week containing `day`. */
export function programmeWeekStart(day: string): string {
  const weekday = new Date(day + "T12:00:00Z").getUTCDay(); // Friday is 5
  return addDays(day, -((weekday - 5 + 7) % 7));
}

/** Whether `at` falls on the same Cairo day as `day`, or on an earlier one. */
export function onOrBeforeDay(at: string | number | Date, day: string): boolean {
  return cairoDay(at) <= day;
}

/** How far Cairo's clock is ahead of UTC at an instant, in milliseconds. */
function cairoOffset(at: number): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Cairo",
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(at));
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const wall = Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"), part("second"));
  return wall - Math.floor(at / 1000) * 1000;
}

/**
 * The last second of the programme week that contains `at`: Thursday 23:59:59
 * in Cairo, as an ISO instant. It is when the week's contact is due
 * (25 December 2026). Cairo is two hours ahead of UTC in winter and three in
 * summer, so the offset is read for that Thursday night, not assumed.
 */
export function programmeWeekEnd(at: string | number | Date): string {
  const thursday = addDays(programmeWeekStart(cairoDay(at)), 6);
  const wall = Date.parse(thursday + "T23:59:59Z");
  // Twice, so a clock change that night settles on the offset in force then.
  const first = wall - cairoOffset(wall);
  return new Date(wall - cairoOffset(first)).toISOString();
}
