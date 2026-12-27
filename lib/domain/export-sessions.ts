/**
 * The sessions sheet names the instructor beside the session (27 December 2026).
 *
 * A session row holds only `coach_id`, a user id, so an exported sheet showed a
 * code and nobody could read who teaches what. The name is added as
 * `instructor_name`, right after `coach_id`, in every row, so every row has the
 * same columns (a sheet takes its columns from its first row).
 *
 * The instructor is the one the Sessions tab shows: the session's own coach,
 * and when the session names none, its group's coach. A session with neither
 * has an empty cell: never "Unassigned", "N/A" or any other filler.
 *
 * The app keeps a placeholder user for "no coach yet" (id "system-unassigned-coach",
 * named "Unassigned coach", not active): it is not a person, so it counts as nobody.
 */
type Row = Record<string, any>;

/** The "no coach yet" stand-ins (system-unassigned-coach and its kin), by id or by the name they carry. */
const placeholderId = (id: unknown) => /^system-unassigned/i.test(String(id || ""));
const placeholderName = (name: unknown) => /^\s*(unassigned\b|(n\/?a|none|-+)\s*$)/i.test(String(name || ""));
const person = (id: unknown, name: unknown) => (placeholderId(id) || placeholderName(name) ? "" : String(name || ""));

export function withInstructorNames(sessions: Row[], staff: Row[], groups: Row[]): Row[] {
  const staffName = new Map<string, string>();
  for (const p of staff) if (p?.id && p.name) staffName.set(String(p.id), String(p.name));
  const groupCoach = new Map<string, { id: string; name: string }>();
  for (const g of groups) if (g?.id) groupCoach.set(String(g.id), { id: String(g.coach || ""), name: String(g.coach_name || "") });

  const nameFor = (session: Row) => {
    // The session's own coach wins, as on the Sessions tab; only a session with none falls back to its group's.
    if (session.coach_id) return person(session.coach_id, staffName.get(String(session.coach_id)));
    const group = groupCoach.get(String(session.group_id));
    return group ? person(group.id, staffName.get(group.id) || group.name) : "";
  };

  return sessions.map((session) => {
    const name = nameFor(session);
    const out: Row = {};
    for (const [key, value] of Object.entries(session)) {
      out[key] = value;
      if (key === "coach_id") out.instructor_name = name;
    }
    if (!("instructor_name" in out)) out.instructor_name = name;
    return out;
  });
}
