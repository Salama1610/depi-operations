// A Microsoft Teams attendance report, matched to a session's register.
//
// Whoever appears in the report attended. Until 25 December 2026 a student was
// found by their email anywhere in the file or by their name written exactly
// as we have it, and everyone else was marked Absent with nothing said about
// who had not matched. Now a name is compared the Arabic-aware way the portal
// sheets use (nameKey: no tashkeel, one spelling of alef, taa marbuta and yaa)
// and whatever the order of its words, and the result names both sides that
// did not meet: the people in the file who matched nobody, and the students
// of the group who were not found. The person taking attendance reads both
// before saving; nothing here is saved by itself.

import { nameKey } from "./portal-sheets.ts";

export type TeamsStudent = { id: string; name?: string | null; email?: string | null };

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;

/** A name whatever the order of its words. Teams' own notes, such as "(Guest)", are dropped. */
export function nameWordsKey(value: unknown) {
  return nameKey(String(value ?? "").replace(/\([^)]*\)/g, " "))
    .split(" ")
    .filter(Boolean)
    .sort()
    .join(" ");
}

// The first cell of the lines that open a list of people, and of the report's
// own summary lines, which are not people.
const LIST_HEADINGS = new Set(["name", "full name", "الاسم", "الاسم الكامل"].map(nameKey));
const SUMMARY_LABELS = new Set(
  [
    "meeting summary", "meeting title", "meeting id", "attended participants", "total number of participants",
    "start time", "end time", "meeting start time", "meeting end time", "meeting duration", "average attendance time",
    "summary", "participants", "in-meeting activities", "in-meeting activity",
  ].map(nameKey),
);

/** The people a report lists: each with the name as written and any email on its line. */
export function teamsPeople(text: string) {
  const lines = String(text || "").split(/\r?\n/);
  const cellsOf = (line: string) => (line.includes("\t") ? line.split("\t") : line.split(",")).map((c) => c.trim().replace(/^"(.*)"$/, "$1").trim());
  const heading = (line: string) => LIST_HEADINGS.has(nameKey(cellsOf(line)[0]));
  // A report with a "Name" line lists people only under such a line, up to the
  // next blank line or numbered section. A plain list has no such line: every
  // line is a person, except the report's own labels.
  const hasLists = lines.some(heading);
  const people: { name: string; emails: string[] }[] = [];
  const seen = new Set<string>();
  let inList = false;
  for (const line of lines) {
    if (!line.trim() || /^\s*\d+\.\s/.test(line)) {
      inList = false;
      continue;
    }
    if (heading(line)) {
      inList = true;
      continue;
    }
    if (hasLists && !inList) continue;
    const name = cellsOf(line)[0] || "";
    if (!/\p{L}/u.test(name) || name.includes("@") || SUMMARY_LABELS.has(nameKey(name))) continue;
    const emails = (line.toLowerCase().match(EMAIL) || []).filter((e, i, all) => all.indexOf(e) === i);
    // A report lists a person again in each of its sections: once is enough.
    const key = nameWordsKey(name) + "|" + emails.join(",");
    if (seen.has(key)) continue;
    seen.add(key);
    people.push({ name, emails });
  }
  return people;
}

/**
 * Who of the register the report shows. A student is present when their email
 * is anywhere in the file, or a person listed has their name, whatever the
 * order of its words (a name of three letters or fewer is too short to trust
 * and is not matched, as before). Returns the students found, the students not
 * found, and the names in the file that matched no student (the coach and any
 * guest are among those).
 */
export function matchTeamsAttendance(text: string, roster: TeamsStudent[]) {
  const people = teamsPeople(text);
  const emailsInFile = new Set(String(text || "").toLowerCase().match(EMAIL) || []);
  const namesInFile = new Set(people.map((p) => nameWordsKey(p.name)).filter((k) => k.length > 3));
  const rosterEmails = new Set<string>();
  const rosterNames = new Set<string>();
  const present: string[] = [];
  const missing: { id: string; name: string }[] = [];
  for (const st of roster) {
    const email = String(st.email || "").trim().toLowerCase();
    const key = nameWordsKey(st.name);
    if (email) rosterEmails.add(email);
    if (key.length > 3) rosterNames.add(key);
    if ((email && emailsInFile.has(email)) || (key.length > 3 && namesInFile.has(key))) present.push(st.id);
    else missing.push({ id: st.id, name: String(st.name || st.id) });
  }
  const unmatched: string[] = [];
  const listed = new Set<string>();
  for (const p of people) {
    const key = nameWordsKey(p.name);
    if (p.emails.some((e) => rosterEmails.has(e)) || rosterNames.has(key) || listed.has(key)) continue;
    listed.add(key);
    unmatched.push(p.name);
  }
  return { present, missing, unmatched };
}
