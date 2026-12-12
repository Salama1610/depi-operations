import test from "node:test";
import assert from "node:assert/strict";
import { cleanReport, roundReportRoles } from "../lib/domain/round-report.ts";

test("only the administrators read the post-round report (12 Dec 2026)", () => {
  assert.deepEqual(roundReportRoles, ["Operations Systems / Admin"]);
});

test("a stored report is read into text, tables and lists, and nothing else", () => {
  const stored = {
    title: "  Report  ",
    subtitle: "Round 5",
    source: "Sources: the system",
    sections: [
      {
        id: "money",
        title: "Money",
        blocks: [
          { type: "text", text: "About 1.76M EGP." },
          { type: "heading", text: "Lines" },
          { type: "table", head: ["Line", "Total"], rows: [["Sessions", "360,000"], ["Bonus"], "not a row", ["Extra", "1", "dropped"]] },
          { type: "list", items: ["one", "", 3, "two"], ordered: true },
          { type: "script", text: "<img onerror=alert(1)>" },
          { type: "text", text: "   " },
        ],
      },
      { title: "Empty", blocks: [] },
      { id: "x", title: "", blocks: [{ type: "text", text: "no title" }] },
      "nonsense",
    ],
  };
  const report = cleanReport(stored);
  assert.equal(report.title, "Report");
  assert.deepEqual(report.sections.map((s) => s.id), ["money"], "a section needs a title and a block");
  const [text, heading, table, list] = report.sections[0].blocks;
  assert.deepEqual([text.type, heading.type, table.type, list.type], ["text", "heading", "table", "list"], "an unknown block and a blank one are dropped");
  assert.deepEqual(table.rows, [["Sessions", "360,000"], ["Bonus", ""], ["Extra", "1"]], "every row is as wide as the head, and a non-row is dropped");
  assert.deepEqual([list.items, list.ordered], [["one", "two"], true]);
  // The same, kept as text, as the database may hand it over.
  assert.deepEqual(cleanReport(JSON.stringify(stored)), report);
});

test("a damaged or foreign value is no report", () => {
  for (const value of [null, undefined, 3, "not json", "[]", {}, { title: "T" }, { title: "T", sections: [] }, { title: "", sections: [{ title: "S", blocks: [{ type: "text", text: "x" }] }] }])
    assert.equal(cleanReport(value), null);
});

test("sizes are capped, so one report cannot fill the page", () => {
  const long = "x".repeat(10000);
  const report = cleanReport({ title: "T", sections: [{ title: "S", blocks: [{ type: "text", text: long }, { type: "table", head: Array(20).fill("h"), rows: Array(200).fill(Array(20).fill(long)) }] }] });
  const [text, table] = report.sections[0].blocks;
  assert.equal(text.text.length, 4000);
  assert.deepEqual([table.head.length, table.rows.length, table.rows[0].length, table.rows[0][0].length], [8, 80, 8, 800]);
});
