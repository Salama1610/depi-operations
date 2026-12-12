// The post-round report, kept inside the system for the administrators
// (12 December 2026: "have them, but only visible to admin for now").
//
// It holds salaries, payments and complaints about named people, so it is
// stored in the database, in system_configuration under a "report:" key with
// the Restricted classification, and never in the code, which is public.
// Widening who reads it later is this one list, and the module's entry in the
// sidebar, which reads it too.

export const roundReportRoles = ["Operations Systems / Admin"];
export const reportKeyPrefix = "report:";

export type ReportBlock =
  | { type: "text"; text: string }
  | { type: "note"; text: string }
  | { type: "heading"; text: string }
  | { type: "list"; items: string[]; ordered: boolean }
  | { type: "table"; head: string[]; rows: string[][] };
export type ReportSection = { id: string; title: string; blocks: ReportBlock[] };
export type Report = { title: string; subtitle: string; source: string; sections: ReportSection[] };

const limits = { sections: 40, blocks: 60, rows: 80, columns: 8, items: 60, text: 4000, cell: 800 };

const words = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/**
 * Reads a stored report into the shapes the page draws, and nothing else:
 * text only, sizes capped, anything unknown dropped. A damaged or foreign
 * value gives null, so the page says there is no report instead of failing.
 */
export function cleanReport(value: unknown): Report | null {
  let v: any = value;
  if (typeof v === "string") {
    try {
      v = JSON.parse(v);
    } catch {
      return null;
    }
  }
  if (!v || typeof v !== "object" || !Array.isArray(v.sections)) return null;
  const sections: ReportSection[] = [];
  for (const s of v.sections.slice(0, limits.sections)) {
    if (!s || typeof s !== "object" || !Array.isArray(s.blocks)) continue;
    const blocks: ReportBlock[] = [];
    for (const b of s.blocks.slice(0, limits.blocks)) {
      if (!b || typeof b !== "object") continue;
      if (b.type === "text" || b.type === "note" || b.type === "heading") {
        const text = words(b.text, limits.text);
        if (text) blocks.push({ type: b.type, text });
      } else if (b.type === "list" && Array.isArray(b.items)) {
        const items = b.items.slice(0, limits.items).map((i: unknown) => words(i, limits.cell)).filter(Boolean);
        if (items.length) blocks.push({ type: "list", items, ordered: b.ordered === true });
      } else if (b.type === "table" && Array.isArray(b.head) && Array.isArray(b.rows)) {
        const head = b.head.slice(0, limits.columns).map((c: unknown) => words(c, limits.cell));
        // Every row has as many cells as the head, so the table always draws square.
        const rows = b.rows
          .slice(0, limits.rows)
          .filter((r: unknown) => Array.isArray(r))
          .map((r: unknown[]) => head.map((_: string, i: number) => words(r[i], limits.cell)));
        if (head.length && rows.length) blocks.push({ type: "table", head, rows });
      }
    }
    const title = words(s.title, 200);
    if (title && blocks.length) sections.push({ id: words(s.id, 60) || "section-" + (sections.length + 1), title, blocks });
  }
  const title = words(v.title, 200);
  if (!title || !sections.length) return null;
  return { title, subtitle: words(v.subtitle, 300), source: words(v.source, 1000), sections };
}
