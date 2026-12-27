// Task and notice titles are written once, in English, by the server (the
// policy check, the weekly list, the automatic rules) and stored as text.
// The console printed them as stored, so an Arabic page showed English task
// names even where the dictionary already had the Arabic (28 December 2026).
// These two helpers translate what the dictionary knows and leave the rest as
// it was: a title nobody has translated reads exactly as before.
import type { Translate } from "./index";

/** A risk reason the server wrote in English ("Attendance 62%"), in the reader's language. */
export function riskReasonText(t: Translate, text: string): string {
  let m = text.match(/^Attendance (\d+)%$/);
  if (m) return t("Attendance {v0}%", { v0: m[1] });
  m = text.match(/^No valid contact in (\d+) days$/);
  if (m) return t("No valid contact in {v0} days", { v0: m[1] });
  m = text.match(/^(\d+) milestones? behind$/);
  // One milestone is "1 milestone behind": the console used to print "1 milestones behind".
  if (m) return m[1] === "1" ? t("1 milestone behind") : t("{v0} milestones behind", { v0: m[1] });
  m = text.match(/^(\d+) failed attempts in (\d+) days$/);
  if (m) return t("{v0} failed attempts in {v1} days", { v0: m[1], v1: m[2] });
  return t(text);
}

/** A stored task, case or notice title in the reader's language. */
export function storedTitle(t: Translate, title: unknown): string {
  const text = String(title ?? "");
  const whole = t(text);
  if (whole !== text) return whole;
  // "Recovery plan: No valid contact in 7 days; Attendance 60%".
  const m = text.match(/^(Recovery plan|Supervisor intervention): (.+)$/);
  if (!m) return text;
  const head = t(m[1]);
  const separator = head !== m[1] ? "؛ " : "; ";
  return `${head}: ${m[2].split("; ").map((reason) => riskReasonText(t, reason)).join(separator)}`;
}
