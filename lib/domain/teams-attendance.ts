// A Microsoft Teams attendance report, matched to a session's register.
//
// Whoever appears in the report attended. Until 25 December 2026 a student was
// found by their email anywhere in the file or by their name written exactly
// as we have it, and everyone else was marked Absent with nothing said about
// who had not matched. Now a name is compared the Arabic-aware way the portal
// sheets use (nameKey: no tashkeel, one spelling of alef, taa marbuta and yaa),
// as written first and then whatever the order of its words, and it marks a
// student only when exactly one student of the group fits. The result names
// everything that did not meet: the people in the file who matched nobody,
// the names that fit more than one student, and the students of the group who
// were not found. The person taking attendance reads them before saving;
// nothing here is saved by itself.

import { nameKey } from "./portal-sheets.ts";

export type TeamsStudent = { id: string; name?: string | null; email?: string | null };

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;

/** A name as written, reduced for comparison. Teams' own notes, such as "(Guest)", are dropped. */
export function nameExactKey(value: unknown) {
  return nameKey(String(value ?? "").replace(/\([^)]*\)/g, " "));
}

/** A name whatever the order of its words. */
export function nameWordsKey(value: unknown) {
  return nameExactKey(value).split(" ").filter(Boolean).sort().join(" ");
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
  // next numbered section, or the first blank line after its people (a blank
  // line straight under the heading does not end a list that has not begun).
  // A plain list has no such line: every line is a person, except the
  // report's own labels.
  const hasLists = lines.some(heading);
  const people: { name: string; emails: string[] }[] = [];
  const seen = new Set<string>();
  let inList = false;
  let readInList = 0;
  for (const line of lines) {
    if (/^\s*\d+\.\s/.test(line)) {
      inList = false;
      continue;
    }
    if (!line.trim()) {
      if (readInList > 0) inList = false;
      continue;
    }
    if (heading(line)) {
      inList = true;
      readInList = 0;
      continue;
    }
    if (hasLists && !inList) continue;
    readInList++;
    const name = cellsOf(line)[0] || "";
    if (!/\p{L}/u.test(name) || name.includes("@") || SUMMARY_LABELS.has(nameKey(name))) continue;
    const emails = (line.toLowerCase().match(EMAIL) || []).filter((e, i, all) => all.indexOf(e) === i);
    // A report lists a person again in each of its sections: once is enough.
    // As written, not by its words: two people whose names are the same words
    // in another order are two people.
    const key = nameExactKey(name) + "|" + emails.join(",");
    if (seen.has(key)) continue;
    seen.add(key);
    people.push({ name, emails });
  }
  return people;
}

/**
 * Who of the register the report shows. A student is present when their email
 * is anywhere in the file, or when a person listed has their name and that
 * name fits nobody else in the group.
 *
 * A name is tried as written first (reduced the Arabic-aware way), then
 * whatever the order of its words. Either way it marks a student only when
 * exactly one student of the group fits: with "Mohamed Ahmed Ali" and "Ahmed
 * Mohamed Ali" both in a group, the name as written finds its own student, and
 * a name in some third order fits both, so it marks neither and is listed
 * for the person to tick by hand. Two students with the very same name are
 * treated the same way (until 25 December 2026 one such line marked both
 * Present). A name of three letters or fewer is too short to trust and is not
 * matched, as before.
 *
 * Returns the students found, the students not found, the names in the file
 * that fit no student (the coach and any guest are among those), and the
 * names that fit more than one.
 */
export function matchTeamsAttendance(text: string, roster: TeamsStudent[]) {
  const people = teamsPeople(text);
  const emailsInFile = new Set(String(text || "").toLowerCase().match(EMAIL) || []);
  const byEmail = new Map<string, string>();
  const byExact = new Map<string, string[]>();
  const byWords = new Map<string, string[]>();
  const add = (map: Map<string, string[]>, key: string, id: string) => {
    if (key.length > 3) map.set(key, [...(map.get(key) || []), id]);
  };
  for (const st of roster) {
    const email = String(st.email || "").trim().toLowerCase();
    if (email) byEmail.set(email, st.id);
    add(byExact, nameExactKey(st.name), st.id);
    add(byWords, nameWordsKey(st.name), st.id);
  }
  const here = new Set<string>();
  for (const [email, id] of byEmail) if (emailsInFile.has(email)) here.add(id);
  const unmatched: string[] = [];
  const ambiguous: string[] = [];
  const listed = new Set<string>();
  const list = (into: string[], name: string) => {
    const key = nameExactKey(name);
    if (listed.has(key)) return;
    listed.add(key);
    into.push(name);
  };
  for (const p of people) {
    // The email on the person's own line is the surest sign: the name is not needed.
    if (p.emails.some((e) => byEmail.has(e))) continue;
    const exact = byExact.get(nameExactKey(p.name)) || [];
    const fits = exact.length ? exact : byWords.get(nameWordsKey(p.name)) || [];
    if (fits.length === 1) here.add(fits[0]);
    else if (fits.length > 1) list(ambiguous, p.name);
    else list(unmatched, p.name);
  }
  const present: string[] = [];
  const missing: { id: string; name: string }[] = [];
  for (const st of roster) {
    if (here.has(st.id)) present.push(st.id);
    else missing.push({ id: st.id, name: String(st.name || st.id) });
  }
  return { present, missing, unmatched, ambiguous };
}
