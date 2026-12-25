import assert from "node:assert/strict";
import test from "node:test";

import { replaceReasons } from "../lib/domain/portal-sheets.ts";
import { accountColumnsByPosition, accountDifference, accountSheetColumns, readAccountRows } from "../lib/domain/accounts-sheet.ts";
import { matchTeamsAttendance, nameWordsKey, teamsPeople } from "../lib/domain/teams-attendance.ts";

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

test("the accounts workbook is read by its headings, and by position when it has none", async () => {
  // The usual layout, with its heading row: the same as reading by position.
  const usual = ["Account", "Password", "Coordinator", "Account on", "Active or Not", "Credits Available", "الرصيد المعلق", "Comments"];
  assert.deepEqual(accountSheetColumns(usual), accountColumnsByPosition);
  // The "Not Active" tab has no heading over its email column.
  assert.deepEqual(accountSheetColumns(["", "Password", "Coordinator", "Account on", "Active or Not", "Credits Available", "الرصيد المعلق", "Comments"]), accountColumnsByPosition);
  // A row of data, or anything without the headings, is not a heading row.
  assert.equal(accountSheetColumns(["one@example.com", "Password", "Coordinator", "Kafeel"]), null);
  assert.equal(accountSheetColumns(["Account", "Secret", "Coordinator", "Account on"]), null);
  assert.equal(accountSheetColumns(["Name", "Password"]), null);
  assert.equal(accountSheetColumns(undefined), null);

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

  // The same rows without their heading row are read A to I, as before: with
  // the added column that is the wrong reading, which is why the page now sends the heading.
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

  // Each tab keeps its own layout: the second tab has no heading row and is read by position.
  const mixed = await readAccountRows([
    { sheet: "Accounts", cells: moved },
    { sheet: "Accounts", cells: ["tab.one@example.com", "Service Team", "p1", "", "Kafeel", "1", "Active", "", "", ""] },
    { sheet: "Not Active", cells: ["tab.two@example.com", "p2", "", "Nafezly", "Not Active", "2", "", ""] },
  ]);
  assert.deepEqual(mixed.accounts.map((a) => [a.label, a.platform, a.credits, a.password]), [
    ["tab.one@example.com", "Kafeel", 1, "p1"],
    ["tab.two@example.com", "Nafezly", 2, "p2"],
  ]);

  // A heading the app does not know: the field keeps its usual place when no
  // known heading is there, and is left empty when one is.
  assert.equal(accountSheetColumns(["Account", "Password", "Coordinator", "Account on", "Active or Not", "Balance ($)", "الرصيد المعلق", "Comments"]).credits, 5);
  assert.equal(accountSheetColumns(["Account", "Team", "Password", "Coordinator", "Account on", "Active or Not", "Balance ($)", "Comments"]).credits, -1);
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

test("a Teams attendance report is matched by email and by name, whatever the order of the words", () => {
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
    // The words in another order, with Teams' own note after the name.
    "Fathy, Mona Samir (Guest)\t12/20/26, 7:02:00 PM\t12/20/26, 9:00:00 PM\t1h 58m\t\t\tAttendee",
    // Found by email although the name on Teams is something else.
    "O.K. Laptop\t12/20/26, 7:05:00 PM\t12/20/26, 9:00:00 PM\t1h 55m\tOMAR@example.com\tomar@example.com\tAttendee",
    "Someone Else\t12/20/26, 7:05:00 PM\t12/20/26, 9:00:00 PM\t1h 55m\tsomeone@example.org\t\tAttendee",
    "Ali\t12/20/26, 7:05:00 PM\t12/20/26, 9:00:00 PM\t1h 55m\t\t\tAttendee",
    "",
    "3. In-Meeting Activities",
    "Name\tJoin Time\tLeave Time\tDuration\tEmail\tRole",
    "Someone Else\t12/20/26, 7:05:00 PM\t12/20/26, 8:00:00 PM\t55m\tsomeone@example.org\tAttendee",
  ].join("\r\n");
  const result = matchTeamsAttendance(report, roster);
  assert.deepEqual(result.present, ["S1", "S2", "S4"]);
  // The students not found are named, and so are the people in the file who matched nobody.
  assert.deepEqual(result.missing, [
    { id: "S3", name: "فاطمة الزهراء مصطفى" },
    // A name of three letters is too short to trust, as before.
    { id: "S5", name: "Ali" },
    { id: "S6", name: "Hana Adel Nour" },
  ]);
  assert.deepEqual(result.unmatched, ["Example Coach", "Someone Else", "Ali"], "the summary lines are not people, and a person listed twice is named once");

  // A plain list of names, with no heading line.
  const plain = matchTeamsAttendance("Nour Adel Hana\nفاطمه الزهراء مصطفي\nMeeting title\tSomething\n", roster);
  assert.deepEqual(plain.present, ["S3", "S6"]);
  assert.deepEqual(plain.unmatched, []);

  // An email that only contains a student's email is not theirs.
  assert.deepEqual(matchTeamsAttendance("Name\tEmail\nX Person\tnotomar@example.com\n", roster).present, []);
  assert.equal(nameWordsKey("  Samir   MONA fathy "), nameWordsKey("Mona Samir Fathy"));
  assert.deepEqual(teamsPeople("Full Name,Email\n\"Mona Samir Fathy\",mona@example.com\n"), [{ name: "Mona Samir Fathy", emails: ["mona@example.com"] }]);
  assert.deepEqual(matchTeamsAttendance("", roster).present, []);
});
