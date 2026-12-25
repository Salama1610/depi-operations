import assert from "node:assert/strict";
import test from "node:test";

import { replaceReasons } from "../lib/domain/portal-sheets.ts";
import { accountColumnsByPosition, accountDifference, accountSheetColumns, readAccountRows } from "../lib/domain/accounts-sheet.ts";
import { matchTeamsAttendance, nameWordsKey, teamsPeople } from "../lib/domain/teams-attendance.ts";
import { creatableImportKinds, importKindFor, retiredImportKinds } from "../lib/domain/import-kinds.ts";
import { readFileSync } from "node:fs";

// The pure parts of the sheet uploads, as changed on 25 December 2026.

test("a new portal sheet replaces the one in use at once unless it takes records away", () => {
  const codes = (sheet, c) => replaceReasons(sheet, c).map((r) => r.code);
  const base = { first: false, rows_before: 100, rows_now: 100, missing_now: 0, graduates_before: 10, graduates_now: 10, no_longer_graduated: 0 };
  assert.deepEqual(codes("students", base), []);
  // The first upload has nothing to compare with.
  assert.deepEqual(codes("students", { first: true, rows_before: 0, rows_now: 3, missing_now: 0, graduates_before: 0, graduates_now: 0, no_longer_graduated: 0 }), []);
  // Up to 5% fewer rows passes; more does not.
  assert.deepEqual(codes("students", { ...base, rows_now: 95 }), []);
  assert.deepEqual(codes("students", { ...base, rows_now: 94 }), ["rows"]);
  assert.deepEqual(codes("gigs", { first: false, rows_before: 1000, rows_now: 949, missing_now: 51 }), ["rows"]);
  // More rows and more graduates is what every ordinary upload looks like.
  assert.deepEqual(codes("students", { ...base, rows_now: 140, graduates_now: 14 }), []);
  // Fewer graduates, or one who no longer is, each asks.
  assert.deepEqual(codes("students", { ...base, graduates_now: 9, no_longer_graduated: 1 }), ["graduates", "ungraduated"]);
  // As many graduates as before, but not the same people.
  assert.deepEqual(codes("students", { ...base, no_longer_graduated: 2 }), ["ungraduated"]);
  // The gigs sheet has no graduates to count.
  assert.deepEqual(codes("gigs", { first: false, rows_before: 10, rows_now: 10, missing_now: 4 }), []);
  const [reason] = replaceReasons("students", { ...base, rows_now: 50 });
  assert.match(reason.text, /50 students.*100/);
});

test("a file of the same size that holds other records is held too", () => {
  const codes = (sheet, c) => replaceReasons(sheet, c).map((r) => r.code);
  const students = { first: false, rows_before: 100, rows_now: 100, missing_now: 0, graduates_before: 10, graduates_now: 10, no_longer_graduated: 0 };
  // As many students as before, but more than 5% of those in use are gone.
  assert.deepEqual(codes("students", { ...students, missing_now: 5 }), []);
  assert.deepEqual(codes("students", { ...students, missing_now: 6 }), ["missing"]);
  assert.deepEqual(codes("students", { ...students, rows_now: 120, missing_now: 30 }), ["missing"], "more rows does not hide it");
  // The gigs sheet is measured by the students its gigs belong to.
  const gigs = { first: false, rows_before: 200, rows_now: 200, missing_now: 0, named_before: 100, named_missing: 0, orphans_before: 4, orphans_now: 4 };
  assert.deepEqual(codes("gigs", gigs), []);
  assert.deepEqual(codes("gigs", { ...gigs, named_missing: 5 }), []);
  assert.deepEqual(codes("gigs", { ...gigs, named_missing: 6 }), ["missing"]);
  // Gigs naming a student the students sheet does not have: above 5% of the file, and a larger share than before.
  assert.deepEqual(codes("gigs", { ...gigs, orphans_now: 10 }), [], "5% is allowed");
  assert.deepEqual(codes("gigs", { ...gigs, orphans_now: 11 }), ["orphans"]);
  assert.deepEqual(codes("gigs", { ...gigs, orphans_before: 30, orphans_now: 30 }), [], "no worse than the sheet in use");
  assert.deepEqual(codes("gigs", { ...gigs, orphans_before: 30, orphans_now: 31 }), ["orphans"]);
  assert.deepEqual(codes("gigs", { ...gigs, rows_now: 400, orphans_before: 30, orphans_now: 60 }), [], "the share, not the count");
  // With no students sheet there is nothing to measure against.
  assert.deepEqual(codes("gigs", { ...gigs, orphans_before: null, orphans_now: null }), []);
  // A Student ID column mapped wrongly: every row is there and none fits. Asked of a first gigs sheet too.
  assert.deepEqual(codes("gigs", { ...gigs, named_missing: 100, orphans_now: 200 }), ["missing", "orphans"]);
  assert.deepEqual(codes("gigs", { first: true, rows_before: 0, rows_now: 50, missing_now: 0, orphans_before: null, orphans_now: 50 }), ["orphans"]);
  for (const r of replaceReasons("gigs", { ...gigs, named_missing: 100, orphans_now: 200 })) assert.ok(r.text.length > 40 && !/_/.test(r.text), r.text);
  assert.match(replaceReasons("students", { ...students, missing_now: 6 })[0].text, /6 of the 100 students/);
});

test("the accounts workbook is read by its headings only when they leave no doubt, and by position otherwise", async () => {
  // The usual layout, with its heading row: the same as reading by position.
  const usual = ["Account", "Password", "Coordinator", "Account on", "Active or Not", "Credits Available", "الرصيد المعلق", "Comments"];
  assert.deepEqual(accountSheetColumns(usual), accountColumnsByPosition);
  // A row of data, or anything short of the eight headings, is not a heading row.
  assert.equal(accountSheetColumns(["one@example.com", "Password", "Coordinator", "Kafeel"]), null);
  assert.equal(accountSheetColumns(["Account", "Secret", "Coordinator", "Account on"]), null);
  assert.equal(accountSheetColumns(["Name", "Password"]), null);
  assert.equal(accountSheetColumns(undefined), null);
  // The "Not Active" tab has no heading over its email column, and a heading the app does not know
  // stands for no field: neither is the known layout.
  assert.equal(accountSheetColumns(["", ...usual.slice(1)]), null);
  assert.equal(accountSheetColumns(usual.map((h) => (h === "Credits Available" ? "Balance ($)" : h))), null);
  // A field named twice leaves a doubt.
  assert.equal(accountSheetColumns([...usual, "Comments"]), null);
  assert.equal(accountSheetColumns(["Account", "Password", "Password", ...usual.slice(2)]), null);
  assert.equal(accountSheetColumns([...usual, "New Password", "Updated password"]), null);

  // A column added before Password and two columns swapped: every field still found.
  const moved = ["Account", "Team", "Password", "Coordinator", "Account on", "Credits Available", "Active or Not", "الرصيد المعلق", "Comments", "New Password"];
  assert.deepEqual(accountSheetColumns(moved), { account: 0, password: 2, owner: 3, platform: 4, state: 6, credits: 5, pending: 7, comments: 8, newer: 9 });
  const byHeading = await readAccountRows([
    { sheet: "Accounts", cells: moved },
    { sheet: "Accounts", cells: ["Moved.One@Example.com", "Service Team", "first-pass", "Example Coordinator", "Kafeel", "$12.50", "Active", "-", "A note", ""] },
    { sheet: "Accounts", cells: ["moved.two@example.com", "Service Team", "old-pass", "example coordinator", "Nafezly", "3", "Not Active", "1.5", "", "new-pass"] },
  ]);
  assert.deepEqual(
    byHeading.accounts.map((a) => [a.label, a.platform, a.status, a.credits, a.pending, a.owner, a.comments, a.password]),
    [
      ["moved.one@example.com", "Kafeel", "Available", 12.5, 0, "Example Coordinator", "A note", "first-pass"],
      ["moved.two@example.com", "Nafezly", "Access Issue", 3, 1.5, "Example Coordinator", null, "new-pass"],
    ],
  );
  assert.deepEqual(byHeading.skipped, {});
  assert.deepEqual(byHeading.layout, { Accounts: "headings" });
  // The untitled column after Comments is the newer password only where the usual layout keeps it: last.
  assert.equal(accountSheetColumns(["Account", "Team", ...usual.slice(1), ""]).newer, 9);
  // Where the headings cannot place the newer password, the tab is read by position, as the
  // original did: an unknown heading over column I, or an untitled I with another column after it.
  assert.equal(accountSheetColumns([...usual, "", "Team"]), null);
  assert.equal(accountSheetColumns([...usual, "Updated"]), null);
  assert.equal(accountSheetColumns([...usual, "", "Phone"]), null);
  for (const heading of [[...usual, "Updated"], [...usual, "", "Phone"]]) {
    const read = await readAccountRows([
      { sheet: "Accounts", cells: heading },
      { sheet: "Accounts", cells: ["upd.one@example.com", "older-pass", "Example Coordinator", "Kafeel", "Active", "4", "-", "A note", "newer-pass", "0100"] },
      { sheet: "Accounts", cells: ["upd.two@example.com", "only-pass", "Example Coordinator", "Nafezly", "Active", "1", "-", "", "", ""] },
    ]);
    assert.deepEqual(read.layout, { Accounts: "position" }, heading.join(","));
    assert.deepEqual(read.accounts.map((a) => a.password), ["newer-pass", "only-pass"], "the newer password is stored, not the older one");
    assert.deepEqual(read.skipped, {}, "the heading row is not counted as a bad row");
  }

  // Rows without a heading row are read A to I, as they always were.
  const byPosition = await readAccountRows([
    { sheet: "Accounts", cells: ["plain.one@example.com", "plain-pass", "Example Coordinator", "Kafeel", "Active", "$7", "-", "Kept", ""] },
    { sheet: "Not Active", cells: ["plain.two@example.com", "older", "Example Coordinator", "Khamsat", "", "", "", "", "newer"] },
    { sheet: "Not Active", cells: ["", "", "", "", "", "", "", "", ""] },
    { sheet: "Not Active", cells: ["no email here", "x", "", "Kafeel"] },
  ]);
  assert.deepEqual(
    byPosition.accounts.map((a) => [a.label, a.platform, a.status, a.credits, a.password]),
    [
      ["plain.one@example.com", "Kafeel", "Available", 7, "plain-pass"],
      ["plain.two@example.com", "Khamsat", "Under Review", 0, "newer"],
    ],
  );
  assert.deepEqual(byPosition.skipped, { "row without an email": 1 });
  assert.deepEqual(byPosition.layout, { Accounts: "position", "Not Active": "position" });

  // Each tab keeps its own layout, and the check says which way each was read.
  const mixed = await readAccountRows([
    { sheet: "Accounts", cells: moved },
    { sheet: "Accounts", cells: ["tab.one@example.com", "Service Team", "p1", "", "Kafeel", "1", "Active", "", "", ""] },
    { sheet: "Not Active", cells: ["", ...usual.slice(1)] },
    { sheet: "Not Active", cells: ["tab.two@example.com", "p2", "", "Nafezly", "Not Active", "2", "", ""] },
  ]);
  assert.deepEqual(mixed.accounts.map((a) => [a.label, a.platform, a.credits, a.password]), [
    ["tab.one@example.com", "Kafeel", 1, "p1"],
    ["tab.two@example.com", "Nafezly", 2, "p2"],
  ]);
  assert.deepEqual(mixed.layout, { Accounts: "headings", "Not Active": "position" });
  assert.deepEqual(mixed.skipped, {}, "the heading row of a tab read by position is not counted as a bad row");
});

test("a heading that only mentions a password never decides which cell is the password", async () => {
  const usual = ["Account", "Password", "Coordinator", "Account on", "Active or Not", "Credits Available", "الرصيد المعلق", "Comments"];
  const open = (a) => [a.label, a.platform, a.status, a.credits, a.pending, a.owner, a.comments];
  // A recovery password in a column after the usual ones: it is nobody's sign-in password.
  const recovery = [...usual, "", "Recovery Password"];
  assert.equal(accountSheetColumns(recovery), null);
  const first = ["rec.one@example.com", "main-pass", "Example Coordinator", "Kafeel", "Active", "5", "-", "A note", "", "recovery-secret"];
  const second = ["rec.two@example.com", "older-pass", "Example Coordinator", "Nafezly", "Active", "2", "-", "", "newer-pass", "recovery-secret-2"];
  let read = await readAccountRows([recovery, first, second].map((cells) => ({ sheet: "Accounts", cells })));
  assert.deepEqual(read.layout, { Accounts: "position" });
  assert.deepEqual(read.accounts.map((a) => a.password), ["main-pass", "newer-pass"], "column I is the newer password, as it always was");
  assert.ok(!JSON.stringify(read).includes("recovery-secret"), "the recovery password is not read at all");
  // Exactly what reading the same rows with no heading row gives.
  assert.deepEqual(read.accounts, (await readAccountRows([first, second].map((cells) => ({ sheet: "Accounts", cells })))).accounts);

  // "Old password" before "Password": two headings speak of a password, so the row is not the known
  // layout, and the tab is read A to I exactly as before.
  const old = ["Account", "Old password", "Password", ...usual.slice(2)];
  assert.equal(accountSheetColumns(old), null);
  const rows = [
    ["old.one@example.com", "older-pass", "Example Coordinator", "Kafeel", "Active", "5", "-", "A note", ""],
    ["old.two@example.com", "older-pass-2", "Example Coordinator", "Nafezly", "Not Active", "0", "-", "", "newer-pass-2"],
  ];
  read = await readAccountRows([old, ...rows].map((cells) => ({ sheet: "Accounts", cells })));
  assert.deepEqual(read.layout, { Accounts: "position" });
  assert.deepEqual(read.accounts, (await readAccountRows(rows.map((cells) => ({ sheet: "Accounts", cells })))).accounts);
  assert.deepEqual(read.skipped, {});

  // Arabic headings that mention a password are treated the same way.
  assert.equal(accountSheetColumns([...usual, "", "كلمة السر القديمة"]), null);
  assert.equal(accountSheetColumns([...usual, "كلمة السر الجديدة"]).newer, 8);

  // Read by headings, a password is only ever taken from the Password column or the new-password
  // column: it never lands in a field that is shown.
  const moved = ["Account", "Team", "Password", "Coordinator", "Account on", "Credits Available", "Active or Not", "الرصيد المعلق", "Comments", "New Password"];
  read = await readAccountRows([moved, ["safe@example.com", "Service Team", "pass-one", "Example Coordinator", "Kafeel", "1", "Active", "", "A note", "pass-two"]].map((cells) => ({ sheet: "Accounts", cells })));
  assert.equal(read.accounts[0].password, "pass-two");
  assert.ok(!JSON.stringify(open(read.accounts[0])).includes("pass-"), "no password in a field that is shown");
});

test("an account already in the app is compared with the sheet by what its state means, and by its credit", () => {
  const sheet = (status, credits) => ({ status, credits });
  assert.equal(accountDifference({ status: "Available", credits: 5.5 }, sheet("Available", 5.5)).differs, false);
  // Assigned and Cooldown are still "Active" in the sheet's words.
  assert.equal(accountDifference({ status: "Assigned", credits: "5.50" }, sheet("Available", 5.5)).differs, false);
  assert.equal(accountDifference({ status: "Cooldown", credits: 0 }, sheet("Available", 0)).differs, false);
  // Blocked, Locked and Retired agree with "Not Active".
  for (const status of ["Blocked", "Locked", "Funding Block", "Retired", "Access Issue"])
    assert.equal(accountDifference({ status, credits: 0 }, sheet("Access Issue", 0)).status, false, status);
  assert.deepEqual(accountDifference({ status: "Blocked", credits: 9 }, sheet("Available", 5.5)), { status: true, credit: true, differs: true });
  assert.deepEqual(accountDifference({ status: "Available", credits: 5.5 }, sheet("Access Issue", 5.5)), { status: true, credit: false, differs: true });
  assert.deepEqual(accountDifference({ status: "Assigned", credits: 4 }, sheet("Available", 5.5)), { status: false, credit: true, differs: true });
  assert.equal(accountDifference({ status: "Under Review", credits: null }, sheet("Under Review", 0)).differs, false);
});

test("a Teams attendance report is matched by email and by name as written; a name in another order is left to tick by hand", () => {
  const roster = [
    { id: "S1", name: "أحمد محمد علي", email: "ahmed@example.com" },
    { id: "S2", name: "Mona Samir Fathy", email: "mona@example.com" },
    { id: "S3", name: "فاطمة الزهراء مصطفى", email: "" },
    { id: "S4", name: "Omar Khaled", email: "omar@example.com" },
    { id: "S5", name: "Ali", email: "" },
    { id: "S6", name: "Hana Adel Nour", email: "hana@example.com" },
  ];
  const report = [
    "1. Summary",
    "Meeting title\tCoaching session week 3",
    "Attended participants\t5",
    "Start time\t12/20/26, 7:00:00 PM",
    "",
    "2. Participants",
    "Name\tFirst Join\tLast Leave\tIn-Meeting Duration\tEmail\tParticipant ID (UPN)\tRole",
    "Example Coach\t12/20/26, 6:58:00 PM\t12/20/26, 9:00:00 PM\t2h 2m\tcoach@example.com\tcoach@example.com\tOrganizer",
    // Another spelling of alef and yaa, and tashkeel: the same name.
    "احمد محمد على\t12/20/26, 7:01:00 PM\t12/20/26, 9:00:00 PM\t1h 59m\t\t\tAttendee",
    // The words in another order, with Teams' own note after the name: it may be Mona, or someone
    // else whose name has the same words, so it marks nobody by itself.
    "Fathy, Mona Samir (Guest)\t12/20/26, 7:02:00 PM\t12/20/26, 9:00:00 PM\t1h 58m\t\t\tAttendee",
    // Found by email although the name on Teams is something else.
    "O.K. Laptop\t12/20/26, 7:05:00 PM\t12/20/26, 9:00:00 PM\t1h 55m\tOMAR@example.com\tomar@example.com\tAttendee",
    // A blank line in the middle of the attendees does not end the list.
    "",
    "Someone Else\t12/20/26, 7:05:00 PM\t12/20/26, 9:00:00 PM\t1h 55m\tsomeone@example.org\t\tAttendee",
    "Ali\t12/20/26, 7:05:00 PM\t12/20/26, 9:00:00 PM\t1h 55m\t\t\tAttendee",
    // A guest Teams shows by an email address that is no student's.
    "guest.person@example.net\t12/20/26, 7:06:00 PM\t12/20/26, 9:00:00 PM\t1h 54m\tguest.person@example.net\t\tAttendee",
    "",
    "3. In-Meeting Activities",
    "Name\tJoin Time\tLeave Time\tDuration\tEmail\tRole",
    "Someone Else\t12/20/26, 7:05:00 PM\t12/20/26, 8:00:00 PM\t55m\tsomeone@example.org\tAttendee",
  ].join("\r\n");
  const result = matchTeamsAttendance(report, roster);
  // "Fathy, Mona Samir (Guest)" is Teams' family-name-first form of S2's name.
  assert.deepEqual(result.present, ["S1", "S2", "S4"]);
  // The students not found are named, and so are the people in the file who matched nobody.
  assert.deepEqual(result.missing, [
    { id: "S3", name: "فاطمة الزهراء مصطفى" },
    // A name of three letters is too short to trust, as before.
    { id: "S5", name: "Ali" },
    { id: "S6", name: "Hana Adel Nour" },
  ]);
  assert.deepEqual(
    result.unmatched,
    ["Example Coach", "Someone Else", "Ali", "guest.person@example.net"],
    "the summary lines are not people, a person listed twice is named once, and the rows after the blank line are read",
  );
  assert.deepEqual(result.ambiguous, [], "the family-name-first form needs no hand tick");
  // The same words in another order without the comma mark nobody and are listed, with who it might be.
  const shuffled = matchTeamsAttendance("Name\nFathy Mona Samir\n", roster);
  assert.deepEqual(shuffled.present, []);
  assert.deepEqual(shuffled.ambiguous, [{ name: "Fathy Mona Samir", might_be: ["Mona Samir Fathy"] }]);
  // A comma that does not turn into one student's name in order is not trusted either.
  assert.deepEqual(matchTeamsAttendance("Name\tEmail\nSamir, Fathy Mona\t\n", roster).present, []);

  // A plain list of names, with no heading line.
  const plain = matchTeamsAttendance("Nour Adel Hana\nفاطمه الزهراء مصطفي\nMeeting title\tSomething\n", roster);
  assert.deepEqual(plain.present, ["S3"]);
  assert.deepEqual(plain.unmatched, []);
  assert.deepEqual(plain.ambiguous, [{ name: "Nour Adel Hana", might_be: ["Hana Adel Nour"] }]);

  // A blank line under the "Name" heading, or among the people, does not end the list: until
  // 25 December 2026 the people after it were left out of every list.
  const gaps = matchTeamsAttendance("2. Participants\nName\tEmail\n\nMona Samir Fathy\t\n\nOmar Khaled\t\n\nNot A Person\t\n", roster);
  assert.deepEqual([gaps.present, gaps.unmatched], [["S2", "S4"], ["Not A Person"]]);
  assert.deepEqual(teamsPeople("Name\n\n\nMona Samir Fathy\n\nAfter The List\n").map((p) => p.name), ["Mona Samir Fathy", "After The List"]);
  // A numbered section still ends one: its people come under a "Name" line of their own.
  assert.deepEqual(teamsPeople("Name\nMona Samir Fathy\n3. In-Meeting Activities\nNot read\nName\nOmar Khaled\n").map((p) => p.name), ["Mona Samir Fathy", "Omar Khaled"]);

  // An address on the name's place is matched by email like any other line.
  const byAddress = matchTeamsAttendance("Name\tEmail\nomar@example.com\t\nnobody.known@example.org\t\n", roster);
  assert.deepEqual([byAddress.present, byAddress.unmatched], [["S4"], ["nobody.known@example.org"]]);

  // An email that only contains a student's email is not theirs.
  assert.deepEqual(matchTeamsAttendance("Name\tEmail\nX Person\tnotomar@example.com\n", roster).present, []);
  assert.equal(nameWordsKey("  Samir   MONA fathy "), nameWordsKey("Mona Samir Fathy"));
  assert.deepEqual(teamsPeople("Full Name,Email\n\"Mona Samir Fathy\",mona@example.com\n"), [{ name: "Mona Samir Fathy", emails: ["mona@example.com"] }]);
  assert.deepEqual(matchTeamsAttendance("", roster).present, []);
});

test("a name that fits more than one student, or fits one only in another order, marks nobody", () => {
  // Two students whose names are the same words in another order, and two with the very same name.
  const roster = [
    { id: "A1", name: "Mohamed Ahmed Ali", email: "" },
    { id: "A2", name: "Ahmed Mohamed Ali", email: "" },
    { id: "B1", name: "Sara Hassan Nabil", email: "sara.one@example.com" },
    { id: "B2", name: "Sara Hassan Nabil", email: "sara.two@example.com" },
    { id: "C1", name: "Youssef Tarek Samy", email: "" },
  ];
  // Only one of the pair is in the file, written as we have it: only that one attended.
  let result = matchTeamsAttendance("Name\nMohamed Ahmed Ali\n", roster);
  assert.deepEqual(result.present, ["A1"]);
  assert.deepEqual(result.ambiguous, []);
  assert.ok(result.missing.some((m) => m.id === "A2"), "the other student is not marked");
  // Both in the file, each as written: both attended.
  assert.deepEqual(matchTeamsAttendance("Name\nMohamed Ahmed Ali\nAhmed Mohamed Ali\n", roster).present, ["A1", "A2"]);
  // A third order of the same words fits both: neither is marked, and the name is listed to tick by hand.
  result = matchTeamsAttendance("Name\tEmail\nAli Ahmed Mohamed (Guest)\t\nTarek Samy Youssef\t\n", roster);
  assert.deepEqual(result.present, [], "a name in another order marks nobody, even when it fits one student");
  assert.deepEqual(result.ambiguous, [
    { name: "Ali Ahmed Mohamed (Guest)", might_be: ["Mohamed Ahmed Ali", "Ahmed Mohamed Ali"] },
    { name: "Tarek Samy Youssef", might_be: ["Youssef Tarek Samy"] },
  ]);
  assert.deepEqual(result.unmatched, []);
  // Written family name first with a comma, it is exactly one of the pair: only that one attended.
  result = matchTeamsAttendance("Name\tEmail\nAli, Ahmed Mohamed (Guest)\t\n", roster);
  assert.deepEqual([result.present, result.ambiguous], [["A2"], []]);
  // A student found by their name as written needs no tick for another line in another order.
  result = matchTeamsAttendance("Name\tEmail\nYoussef Tarek Samy\t\nTarek Samy Youssef\t\n", roster);
  assert.deepEqual([result.present, result.ambiguous], [["C1"], []]);
  // Two students with the very same name: one line marks neither (it marked both until 25 December 2026).
  result = matchTeamsAttendance("Name\tEmail\nSara Hassan Nabil\t\n", roster);
  assert.deepEqual(result.present, []);
  assert.deepEqual(result.ambiguous, [{ name: "Sara Hassan Nabil", might_be: ["Sara Hassan Nabil", "Sara Hassan Nabil"] }]);
  // Their email on the line settles it.
  result = matchTeamsAttendance("Name\tEmail\nSara Hassan Nabil\tsara.two@example.com\n", roster);
  assert.deepEqual(result.present, ["B2"]);
  assert.deepEqual(result.ambiguous, []);
  // Someone not on the register whose name has a student's words in another order: until
  // 25 December 2026 (after the first change) it marked that student Present.
  result = matchTeamsAttendance("Name\nAli Mohamed Ahmed\n", [{ id: "X1", name: "Mohamed Ahmed Ali", email: "" }]);
  assert.deepEqual(result.present, []);
  assert.deepEqual(result.missing, [{ id: "X1", name: "Mohamed Ahmed Ali" }]);
  assert.deepEqual(result.ambiguous, [{ name: "Ali Mohamed Ahmed", might_be: ["Mohamed Ahmed Ali"] }]);
});

test("a page's Import button opens on a kind the import still takes, or is not shown", () => {
  for (const kind of retiredImportKinds) {
    assert.equal(importKindFor(kind), null, kind);
    assert.ok(!creatableImportKinds.includes(kind), kind);
  }
  assert.equal(importKindFor("students"), "students");
  assert.equal(importKindFor("contacts"), "contacts");
  // Pages with no kind of their own open on students, as before.
  for (const page of ["quality", "reports", "work"]) assert.equal(importKindFor(page), "students");
  for (const page of ["gigs", "evidence", "students", "contacts", "quality", "anything"]) {
    const kind = importKindFor(page);
    assert.ok(kind === null || creatableImportKinds.includes(kind), page);
  }
  // The page uses it: the button is hidden where there is no kind, the list is this list, and a kind
  // with no template downloads nothing.
  const page = readFileSync(new URL("../app/operations.tsx", import.meta.url), "utf8");
  assert.match(page, /importKindFor\(module\) && <button/);
  assert.match(page, /setImportModule\(importKindFor\(module\) \|\| "students"\)/);
  assert.match(page, /importMode === "update" \? updatableModules : creatableImportKinds/);
  const guard = page.indexOf("if (!templates[importModule]) {");
  const download = page.indexOf("toXLSX([templates[importModule]])");
  assert.ok(guard > 0 && download > guard && download - guard < 600, "the template is checked just before it is written");
  // Every kind offered has a template in the dialog.
  const templates = page.slice(page.lastIndexOf("const templates", guard), guard);
  for (const kind of creatableImportKinds) assert.match(templates, new RegExp("\\b" + kind + ": \\{"), kind);
});
