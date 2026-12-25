// A Microsoft Teams attendance report, matched to a session's register.
//
// Whoever appears in the report attended. Until 25 December 2026 a student was
// found by their email anywhere in the file or by their name written exactly
// as we have it, and everyone else was marked Absent with nothing said about
// who had not matched. Now a name is compared the Arabic-aware way the portal
// sheets use (nameKey: no tashkeel, one spelling of alef, taa marbuta and yaa),
// and it marks a student only when it is that student's name in the same
// order and no other student's. A name with a student's words in another
// order, or one two students share, marks nobody and is listed with the
// students it might be. The result names everything that did not meet: the
// people in the file who matched nobody, the names to tick by hand, and the
// students of the group who were not found. The person taking attendance
// reads them before saving; nothing here is saved by itself.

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
  // next numbered section ("3. In-Meeting Activities"), which opens with a
  // "Name" line of its own; what comes before the first one is the report's
  // summary. A blank line does not end a list: the original read every line
  // to the end of the file, and a blank line among the attendees left out
  // everyone after it (25 December 2026). A plain list has no such line: every
  // line is a person, except the report's own labels.
  const hasLists = lines.some(heading);
  const people: { name: string; emails: string[] }[] = [];
  const seen = new Set<string>();
  let inList = false;
  for (const line of lines) {
    if (/^\s*\d+\.\s/.test(line)) {
      inList = false;
      continue;
    }
    if (!line.trim()) continue;
    if (heading(line)) {
      inList = true;
      continue;
    }
    if (hasLists && !inList) continue;
    const name = cellsOf(line)[0] || "";
    // A guest may be shown by an email address instead of a name: kept, so an
    // address that is no student's is listed with the people who matched nobody.
    if (!/\p{L}/u.test(name) || SUMMARY_LABELS.has(nameKey(name))) continue;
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
 * is anywhere in the file, or when a person listed has their name, written in
 * the same order (reduced the Arabic-aware way), and that name is no other
 * student's of the group.
 *
 * Teams' own "Family, Given" form is read as "Given Family": "Fathy, Mona
 * Samir" is Mona Samir Fathy when exactly one student has that name. The
 * comma says which part is the family name, so nothing is guessed.
 *
 * Any other name that has a student's words only in another order marks
 * nobody by itself: "Ali Mohamed Ahmed" is another person's name than
 * "Mohamed Ahmed Ali", and both can be real (25 December 2026). It is listed with the students it might be, for the
 * person to tick by hand. So is a name that two students of the group share
 * (until 25 December 2026 one such line marked both Present). A line is not
 * listed when every student it might be was found already. A name of three
 * letters or fewer is too short to trust and is not matched, as before.
 *
 * Returns the students found, the students not found, the names in the file
 * that fit no student (the coach and any guest are among those, and so is a
 * guest shown by an email address that is no student's), and the names to
 * tick by hand, each with the names of the students it might be.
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
  const ambiguous: { name: string; might_be: string[] }[] = [];
  const listed = new Set<string>();
  const firstTime = (name: string) => {
    const key = nameExactKey(name);
    if (listed.has(key)) return false;
    listed.add(key);
    return true;
  };
  const maybe: { name: string; fits: string[] }[] = [];
  for (const p of people) {
    // The email on the person's own line is the surest sign: the name is not needed.
    if (p.emails.some((e) => byEmail.has(e))) continue;
    // Shown by an email address that is no student's: a guest, or a student
    // signed in with another address. Not matched by name.
    if (p.name.includes("@")) {
      if (firstTime(p.name)) unmatched.push(p.name);
      continue;
    }
    const exact = byExact.get(nameExactKey(p.name)) || [];
    // "Family, Given" turned round, when the line has exactly one comma.
    const parts = p.name.replace(/\([^)]*\)/g, " ").split(",");
    const turned = !exact.length && parts.length === 2 ? byExact.get(nameExactKey(parts[1] + " " + parts[0])) || [] : [];
    if (exact.length === 1) here.add(exact[0]);
    else if (turned.length === 1) here.add(turned[0]);
    else {
      const fits = exact.length ? exact : byWords.get(nameWordsKey(p.name)) || [];
      if (fits.length) maybe.push({ name: p.name, fits });
      else if (firstTime(p.name)) unmatched.push(p.name);
    }
  }
  // Read once every line has been: a student found elsewhere in the file needs no tick.
  const nameOf = new Map(roster.map((st) => [st.id, String(st.name || st.id)]));
  for (const m of maybe)
    if (!m.fits.every((id) => here.has(id)) && firstTime(m.name)) ambiguous.push({ name: m.name, might_be: m.fits.map((id) => nameOf.get(id) || id) });
  const present: string[] = [];
  const missing: { id: string; name: string }[] = [];
  for (const st of roster) {
    if (here.has(st.id)) present.push(st.id);
    else missing.push({ id: st.id, name: String(st.name || st.id) });
  }
  return { present, missing, unmatched, ambiguous };
}
