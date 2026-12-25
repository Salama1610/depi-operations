import { failure } from "@/lib/errors";
import {
  actor,
  stmt,
  auditStmt,
  db,
  uid,
  now,
  rateLimit,
  scopeSql,
  refuseDemo,
} from "@/lib/server";
import { can, dataTransferRefusal, dataTransferRoles, ensure, roles } from "@/lib/domain/rules";
import { applyMapping, isNationalId, nationalIdProblem, normalizeNationalId } from "@/lib/domain/sheet-mapping";
import { POST as operate } from "@/app/api/operations/route";
import { POST as program } from "@/app/api/program/route";
const allowed: Record<string, string[]> = {
  staff: ["name", "email", "roles", "title", "team", "national_id", "phone", "active", "reason"],
  students: ["id", "name", "group_id", "email", "phone", "lifecycle", "engagement", "coaching"],
  groups: [
    "id",
    "name",
    "track",
    "provider",
    "coordinator",
    "supervisor",
    "coach",
    "account_manager",
    "pathway",
    "delivery_model",
    "start_date",
  ],
  contacts: [
    "student_id",
    "channel",
    "outcome",
    "occurred_at",
    "proof_id",
    "next_action",
    "owner",
    "due",
    "notes",
  ],
  tasks: ["student_id", "title", "owner", "due", "category", "priority"],
  sessions: [
    "id",
    "group_id",
    "coach_id",
    "title",
    "starts_at",
    "week",
    "duration_minutes",
  ],
  attendance: ["session_id", "student_id", "status", "source"],
  task_bank: ["id", "track", "title", "platform", "value"],
  accounts: ["id", "label", "platform", "credits"],
  requests: [
    "student_id",
    "platform",
    "title",
    "value",
    "task_bank_id",
    "notes",
  ],
  gigs: [
    "id",
    "student_id",
    "platform",
    "title",
    "value",
    "currency",
    "order_ref",
    "due",
  ],
  evidence: ["student_id", "gig_id", "proof_id", "payment_proof_id", "source"],
  cases: ["student_id", "title", "type", "severity", "owner", "due"],
  applications: [
    "id",
    "external_ref",
    "name",
    "email",
    "phone",
    "preferred_track",
    "source",
    "consent_ref",
    "owner",
    "submitted_at",
  ],
  assessments: [
    "id",
    "group_id",
    "title",
    "type",
    "max_score",
    "pass_score",
    "due_at",
  ],
  assessment_results: [
    "id",
    "assessment_id",
    "student_id",
    "score",
    "evidence_id",
    "notes",
  ],
  withdrawals: [
    "id",
    "student_id",
    "ministry_reference",
    "decision",
    "decided_at",
    "reason",
  ],
  post_program_outcomes: [
    "id",
    "student_id",
    "type",
    "organization",
    "title",
    "value",
    "currency",
    "status",
    "proof_id",
    "follow_up_at",
    "owner",
  ],
};
const actions: Record<string, string> = {
  staff: "staff",
  students: "student",
  groups: "group",
  contacts: "contact",
  tasks: "task",
  sessions: "session",
  attendance: "session_attendance",
  task_bank: "task_bank",
  accounts: "account",
  requests: "account_request",
  gigs: "gig",
  evidence: "evidence",
  cases: "case",
  applications: "application",
  assessments: "assessment",
  assessment_results: "assessment_result",
  withdrawals: "withdrawal_decision",
  post_program_outcomes: "post_program_outcome",
};
const required: Record<string, string[]> = {
  staff: ["name", "email", "roles"],
  students: ["id", "name", "group_id", "email"],
  groups: [
    "id",
    "name",
    "track",
    "provider",
    "coordinator",
    "supervisor",
    "coach",
    "pathway",
    "delivery_model",
    "start_date",
  ],
  // No proof_id: a screenshot has been optional for a contact since 10 October
  // 2026 (validateContact in lib/domain/rules), but this list still demanded
  // one, so every contact row without it was rejected (25 December 2026).
  contacts: [
    "student_id",
    "channel",
    "outcome",
    "occurred_at",
    "next_action",
    "owner",
    "due",
  ],
  tasks: ["title", "owner", "due"],
  sessions: [
    "id",
    "group_id",
    "coach_id",
    "title",
    "starts_at",
    "week",
    "duration_minutes",
  ],
  attendance: ["session_id", "student_id", "status", "source"],
  task_bank: ["id", "track", "title", "platform", "value"],
  accounts: ["id", "label", "platform", "credits"],
  requests: ["student_id"],
  gigs: [
    "id",
    "student_id",
    "platform",
    "title",
    "value",
    "order_ref",
    "due",
  ],
  evidence: [
    "student_id",
    "gig_id",
    "proof_id",
    "payment_proof_id",
    "source",
  ],
  cases: ["student_id", "title", "type", "severity", "owner", "due"],
  applications: ["id", "name", "preferred_track", "source", "owner"],
  assessments: [
    "id",
    "group_id",
    "title",
    "type",
    "max_score",
    "pass_score",
    "due_at",
  ],
  assessment_results: ["id", "assessment_id", "student_id", "score"],
  withdrawals: [
    "id",
    "student_id",
    "ministry_reference",
    "decision",
    "decided_at",
    "reason",
  ],
  post_program_outcomes: [
    "id",
    "student_id",
    "type",
    "title",
    "status",
    "follow_up_at",
    "owner",
  ],
};
/**
 * Update mode: a spreadsheet that modifies records that already exist.
 *
 * Operations data arrives from several sources (ministry lists, provider
 * sheets, the previous cohort's workbook), each holding a few columns for
 * the same people. A sheet in update mode is matched to existing records
 * and only the columns it carries are changed; an empty cell leaves the
 * stored value alone, so partial sheets merge instead of blanking data.
 *
 * Fields that the workflow governs with their own rules (moving a student,
 * lifecycle and engagement states, account status) are refused here with a
 * pointer to the action that owns them, so a spreadsheet can never bypass
 * the evidence and approvals those actions require.
 */
type UpdateSpec = {
  table: string;
  /** Columns that identify the record; the first present one is used. */
  keys: string[];
  editable: string[];
  /** Governed columns: accepted only when the value already matches. */
  protectedHints: Record<string, string>;
  /** Columns that must stay unique across the table. */
  unique: string[];
  roles: string[];
};
const updatable: Record<string, UpdateSpec> = {
  students: {
    table: "students",
    keys: ["id", "national_id", "email", "tp_id"],
    editable: ["name", "name_ar", "email", "phone", "national_id", "tp_id", "job_profile", "student_type", "coaching"],
    protectedHints: {
      group_id: "Use the Transfer action to move a student between groups",
      lifecycle: "Use the Lifecycle action; it records the reason and evidence",
      engagement: "Use the Engagement action; it records the reason and evidence",
    },
    unique: ["email", "national_id", "tp_id"],
    // Supervisors update only the students of their own groups: the review
    // below matches rows inside the importer's scope.
    roles: ["Project Operations", "Coach Operations", "Team Supervisor", "Operations Systems / Admin"],
  },
  groups: {
    table: "groups",
    keys: ["id"],
    editable: ["name", "track", "provider", "coordinator", "supervisor", "coach", "account_manager", "pathway", "delivery_model", "start_date"],
    protectedHints: {
      status: "Use the group close, gate and archive actions to change a group's status",
      policy_id: "Policies are applied through the policy approval workflow",
    },
    unique: [],
    roles: ["Project Operations", "Operations Systems / Admin"],
  },
  accounts: {
    table: "accounts",
    keys: ["id"],
    // Credit moves only through top-ups and orders, each a ledger row; an
    // older sheet re-imported must never roll a balance back (12 November 2026).
    editable: ["label", "platform"],
    protectedHints: {
      status: "Use the account status action; blocking and retiring are audited decisions",
      secret_ref: "Credentials are managed from the credential panel",
    },
    unique: [],
    roles: ["Project Operations", "Operations Systems / Admin"],
  },
};
const platforms = ["Kafeel", "Nafezly", "Khamsat"];

/** Reference data an update review needs, fetched once per batch. */
type Lookups = { users: Set<string>; tracks: Set<string>; staffByRef: Map<string, string | null> };

// Columns that name a member of staff. A sheet written by a person carries an
// email or a name, never this application's internal reference, so all three
// are accepted and resolved to the reference before anything is written.
const staffFields = ["coordinator", "supervisor", "coach", "account_manager"];

/** Field-level validation of a new value for an update; returns an error or null. */
function validateUpdate(module: string, field: string, value: string, lookups: Lookups) {
  if (module === "students") {
    if (field === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return "A valid student email is required for Supabase sign-in";
    if (field === "national_id" && !isNationalId(value)) return nationalIdProblem(value);
    if (field === "name" && value.length < 2) return "Name is too short";
    if (field === "coaching" && value.length > 80) return "Coaching status is too long";
  }
  if (module === "groups") {
    if (staffFields.includes(field)) {
      const resolved = lookups.staffByRef.get(value.toLowerCase());
      if (resolved === undefined) return "Not an active member of staff — add them first, or check the spelling";
      if (resolved === null) return "Two active people share this name; use their email address instead";
    }
    if (field === "track" && !lookups.tracks.has(value)) return "Not an active approved track";
    if (field === "pathway" && !["Outcome", "Support"].includes(value)) return "Pathway must be Outcome or Support";
    if (field === "delivery_model" && value !== "Regular") return "Delivery model must be Regular";
    if (field === "start_date" && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value)))) return "Start date must be YYYY-MM-DD";
  }
  if (module === "accounts") {
    if (field === "platform" && !platforms.includes(value)) return "Platform must be " + platforms.join(", ");
    if (field === "credits" && !(Number.isFinite(Number(value)) && Number(value) >= 0)) return "Credits must be a number of at least 0";
  }
  return null;
}

const same = (a: any, b: any) => String(a ?? "").trim() === String(b ?? "").trim();
const keyExpr = (field: string) => (field === "email" ? "lower(email)" : field === "id" ? "id" : `trim(${field})`);

/** `SELECT ... WHERE expr IN (...)` in slices, so a large sheet costs a few round trips instead of one per row. */
async function fetchIn(table: string, columns: string, field: string, values: string[]) {
  const rows: any[] = [];
  const distinct = [...new Set(values)];
  for (let i = 0; i < distinct.length; i += 400) {
    const slice = distinct.slice(i, i + 400);
    const result = await stmt(
      `SELECT ${columns} FROM ${table} WHERE ${keyExpr(field)} IN (${slice.map(() => "?").join(",")})`,
      ...slice,
    ).all();
    rows.push(...(result.results || []));
  }
  return rows;
}

const identityFields = ["email", "national_id"];
const changesIdentity = (u: any) => can(u.roles, ["Project Operations", "Operations Systems / Admin"]);

/**
 * What an import keeps in its logs and the audit trail, with every 14-digit
 * number (a national ID, so a first password) cut to its last three digits.
 */
function withoutNationalIds<T>(value: T): T {
  return JSON.parse(JSON.stringify(value, (_key, v) => (typeof v === "string" ? v.replace(/\d{14}/g, (id) => maskNationalId(id)) : v)));
}

/** A stored national ID as a reviewer outside administration sees it: its last three digits. */
function maskNationalId(value: unknown) {
  const id = String(value ?? "").trim();
  return id ? "•".repeat(Math.max(0, id.length - 3)) + id.slice(-3) : "";
}

async function reviewUpdates(u: any, module: string, rawRows: any[], options: { mapping?: Record<string, string>; keyField?: string } = {}) {
  const spec = updatable[module];
  ensure(spec, "Update mode is available for students, groups and accounts.");
  ensure(can(u.roles, spec.roles), "You are not permitted to update this module.");
  const known = new Set([...spec.keys, ...spec.editable, ...Object.keys(spec.protectedHints)]);

  // A sheet from another source arrives with its own headings. The mapping the
  // person confirmed says which heading fills which field; everything else is
  // dropped here, so the rest of the review only ever sees this application's
  // own field names.
  const mapping = options.mapping;
  if (mapping) {
    ensure(typeof mapping === "object" && !Array.isArray(mapping), "The column mapping must be a set of column names.");
    const fields = Object.values(mapping).filter(Boolean);
    ensure(fields.length > 0, "Map at least one column before importing.");
    for (const field of fields)
      ensure(known.has(field), `"${field}" is not a field this sheet can fill.`);
    ensure(new Set(fields).size === fields.length, "Two columns are mapped to the same field.");
  }
  const rows = mapping ? applyMapping(rawRows, mapping) : rawRows;
  // Columns the mapping does not use are dropped, but they are still reported:
  // a heading nobody mapped is usually a heading somebody meant to map.
  const unmapped = new Set<string>();
  if (mapping)
    for (const row of rawRows)
      for (const [header, value] of Object.entries(row))
        if (!mapping[header] && String(value ?? "").trim()) unmapped.add(header);
  const forcedKey = options.keyField;
  if (forcedKey) ensure(spec.keys.includes(forcedKey), `Rows cannot be matched on "${forcedKey}".`);

  // Pass 1: normalize every row and note which identifiers it carries.
  // Exported sheets carry derived columns (track, risk, next task) and sheets
  // from other sources carry their own; both are ignored rather than rejected,
  // and reported so a misspelt column name does not pass unnoticed.
  const ignored = new Set<string>(unmapped);
  const prepared = rows.map((row) => {
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(row)) {
      const value = String(v ?? "").trim();
      if (!known.has(k)) {
        if (value) ignored.add(k);
        continue;
      }
      clean[k] = k === "email" ? value.toLowerCase() : value;
    }
    if (clean.national_id) clean.national_id = normalizeNationalId(clean.national_id);
    // The chosen key is used even when its cell is empty, so the row is
    // reported as missing its identifier instead of quietly matching on
    // something else.
    return { row, clean, keyField: forcedKey || spec.keys.find((k) => clean[k]) };
  });

  // Pass 2: everything the review needs, in a handful of queries.
  const current = new Map<string, any>(); // "field:value" -> record
  for (const field of spec.keys) {
    const values = prepared.filter((p) => p.keyField === field).map((p) => p.clean[field]);
    if (!values.length) continue;
    for (const record of await fetchIn(spec.table, "*", field, values))
      current.set(`${field}:${String(record[field] ?? "").trim().toLowerCase()}`, record);
  }
  const taken = new Map<string, string>(); // "field:value" -> id of the record already holding it
  for (const field of spec.unique) {
    const values = prepared.map((p) => p.clean[field]).filter(Boolean);
    if (!values.length) continue;
    for (const record of await fetchIn(spec.table, `id, ${field}`, field, values))
      taken.set(`${field}:${String(record[field] ?? "").trim().toLowerCase()}`, record.id);
  }
  const scope = scopeSql(u, "g", null);
  const groupsInScope =
    module === "students" && scope.sql !== "1=1"
      ? new Set(((await stmt(`SELECT g.id FROM groups g WHERE ${scope.sql}`, ...scope.args).all()).results || []).map((g: any) => g.id))
      : null;
  // A demo sign-in is never made a real group's coordinator, supervisor or coach.
  const staff = ((await stmt("SELECT id, name, email FROM users WHERE active=1 AND id NOT LIKE 'DEMO-%'").all()).results || []) as any[];
  // id, email and name all point at the same person; a name shared by two
  // active people points at nobody, and says so rather than guessing.
  const staffByRef = new Map<string, string | null>();
  const claimName = (key: string, id: string) => {
    if (!key) return;
    staffByRef.set(key, staffByRef.has(key) && staffByRef.get(key) !== id ? null : id);
  };
  for (const person of staff) {
    staffByRef.set(String(person.id).toLowerCase(), person.id);
    if (person.email) staffByRef.set(String(person.email).trim().toLowerCase(), person.id);
  }
  for (const person of staff) claimName(String(person.name || "").trim().toLowerCase(), person.id);
  const lookups: Lookups = {
    users: new Set(staff.map((person) => person.id)),
    tracks: new Set(((await stmt("SELECT name FROM tracks WHERE active=1").all()).results || []).map((r: any) => r.name)),
    staffByRef,
  };

  // Pass 3: the review itself, entirely in memory.
  const seesNationalIds = can(u.roles, ["Operations Systems / Admin"]);
  const claimed = new Map<string, string>(); // "field:value" -> record, for uniqueness inside the batch
  const touched = new Set<string>();
  const checked: any[] = [];
  prepared.forEach(({ row, clean, keyField }, i) => {
    const line = i + 2;
    const errors: any[] = [];
    if (!keyField || !clean[keyField]) {
      const field = keyField || spec.keys[0];
      errors.push({
        row: line,
        field,
        error: field === "national_id" ? "No national ID in this row" : "No identifier",
        expected: forcedKey ? forcedKey.replace(/_/g, " ") : spec.keys.join(" or "),
      });
      checked.push({ row: line, data: row, errors, changes: [], status: "Rejected" });
      return;
    }
    const record = current.get(`${keyField}:${clean[keyField].toLowerCase()}`);
    if (!record) {
      const problem = keyField === "national_id" ? nationalIdProblem(clean[keyField]) : null;
      errors.push({
        row: line,
        field: keyField,
        value: clean[keyField],
        error: problem || (keyField === "national_id" ? "No student has this national ID" : "No existing record matches"),
        expected: "An existing " + module.replace(/s$/, ""),
      });
      checked.push({ row: line, data: row, errors, changes: [], status: "Rejected" });
      return;
    }
    if (touched.has(record.id)) errors.push({ row: line, field: keyField, value: clean[keyField], error: "The same record appears twice in this sheet", expected: "One row per record" });
    touched.add(record.id);
    if (groupsInScope && !groupsInScope.has(record.group_id)) {
      // Nothing about a student outside the caller's groups goes back to them:
      // not their current values, not what is expected, not even their id.
      errors.push({ row: line, field: keyField, value: clean[keyField], error: "Student is outside your scope", expected: "A student in one of your groups" });
      checked.push({ row: line, data: row, errors, changes: [], status: "Rejected" });
      return;
    }
    const changes: any[] = [];
    for (const [field, hint] of Object.entries(spec.protectedHints))
      if (clean[field] && !same(clean[field], record[field]))
        errors.push({ row: line, field, value: clean[field], error: hint, expected: String(record[field] ?? "") });
    if (module === "students" && record.lifecycle === "Revoked")
      errors.push({ row: line, field: keyField, error: "This student's access is revoked; restore them before updating their record", expected: "An active student" });
    for (const field of spec.editable) {
      const value = clean[field];
      if (value === undefined || value === "" || field === keyField) continue;
      // The email and national ID are how a student signs in: changing them
      // moves the sign-in, so only Project Operations and administrators do it (12 November 2026).
      if (module === "students" && identityFields.includes(field) && !same(value, record[field]) && !changesIdentity(u)) {
        errors.push({ row: line, field, error: "Only Project Operations or an administrator changes a student's " + field.replace(/_/g, " "), expected: "Leave it as it is" });
        continue;
      }
      const normalized = field === "credits" && Number.isFinite(Number(value)) ? String(Number(value)) : value;
      if (same(normalized, record[field])) continue;
      if (module === "groups" && staffFields.includes(field) && same(lookups.staffByRef.get(normalized.toLowerCase()), record[field])) continue;
      const problem = validateUpdate(module, field, normalized, lookups);
      if (problem) {
        errors.push({ row: line, field, value, error: problem, expected: "A valid " + field.replace(/_/g, " ") });
        continue;
      }
      if (spec.unique.includes(field)) {
        const tag = `${field}:${normalized.toLowerCase()}`;
        const holder = taken.get(tag);
        if (claimed.has(tag) || (holder && holder !== record.id)) {
          errors.push({ row: line, field, value, error: "Already used by another record", expected: "A unique " + field.replace(/_/g, " ") });
          continue;
        }
        claimed.set(tag, record.id);
      }
      // What the sheet said is what the reviewer sees; what the database
      // gets is the reference it points at.
      const stored =
        module === "groups" && staffFields.includes(field)
          ? String(lookups.staffByRef.get(normalized.toLowerCase()))
          : normalized;
      // A national ID is also a first password: only an administrator sees
      // the stored one; everyone else sees that it changes, not what it was.
      const from = field === "national_id" && !seesNationalIds ? maskNationalId(record[field]) : record[field] ?? "";
      changes.push({ field, from, to: normalized, stored });
    }
    checked.push({
      row: line,
      id: record.id,
      data: row,
      errors,
      changes,
      status: errors.length ? "Rejected" : changes.length ? "Ready" : "Unchanged",
    });
  });
  return { spec, checked, ignored: [...ignored], keyField: forcedKey || null };
}

/**
 * A sheet writes text; some actions expect something else. The roles column of
 * a staff sheet is "Operations Coordinator, Team Supervisor" written by a
 * person, and the action takes a list, so it is split here rather than making
 * whoever fills the sheet write JSON.
 */
const shape: Record<string, (row: any) => any> = {
  // An attendance row is one mark on its session's register.
  attendance: (row) => ({ id: row.session_id, marks: { [row.student_id]: row.status } }),
  staff: (row) => ({
    ...row,
    roles: String(row.roles ?? "")
      .split(/[,;|/]/)
      .map((role: string) => role.trim())
      .filter(Boolean),
    active: String(row.active ?? "").trim() === "" ? undefined : row.active,
    reason: String(row.reason ?? "").trim() || "Bulk staff import",
  }),
};

const programModules = new Set([
  "applications",
  "assessments",
  "assessment_results",
  "withdrawals",
  "post_program_outcomes",
]);
/**
 * The mappings saved for a module, newest first.
 *
 * They are shared: the sheet belongs to the programme, so whoever uploads it
 * next gets the mapping the first person confirmed.
 */
export async function GET(req: Request) {
  try {
    const u = await actor();
    refuseDemo(u);
    ensure(can(u.roles, dataTransferRoles), dataTransferRefusal);
    await rateLimit("import-mappings:" + u.id, 60, 60);
    const module = new URL(req.url).searchParams.get("module") || "";
    ensure(updatable[module], "Update mode is available for students, groups and accounts.");
    const saved = ((await stmt(
      "SELECT id,name,key_field,mapping,updated_at FROM import_mappings WHERE module=? ORDER BY updated_at DESC",
      module,
    ).all()).results || []) as any[];
    return Response.json({
      module,
      fields: updatable[module].editable,
      keys: updatable[module].keys,
      mappings: saved.map((m) => ({
        ...m,
        mapping: typeof m.mapping === "string" ? JSON.parse(m.mapping) : m.mapping,
      })),
    });
  } catch (e: any) {
    return failure(e, "import");
  }
}

export async function POST(req: Request) {
  try {
    const u = await actor();
    refuseDemo(u);
    ensure(can(u.roles, dataTransferRoles), dataTransferRefusal);
    await rateLimit("import:" + u.id, 20, 60);
    const x = await req.json();

    // Remembering, or forgetting, the column mapping for a recurring sheet.
    if (x.action === "save_mapping" || x.action === "delete_mapping") return await storeMapping(u, x);
    // Creating runs every row through its workflow action; updating is checked
    // in bulk, so a whole roster's worth of corrections fits in one upload.
    const limit = x.mode === "update" ? 5000 : 1000;
    ensure(
      Array.isArray(x.rows) && x.rows.length <= limit && x.rows.length > 0,
      `Import between 1 and ${limit.toLocaleString("en-US")} rows at a time.`,
    );
    if (x.mode === "update") return await updateRecords(u, x);
    // Gigs and their screenshots are no longer recorded in the app (12 November
    // 2026: /api/operations refuses them). Refused here with the same words,
    // before a sheet is checked row by row only to fail on commit (25 December 2026).
    ensure(!["gigs", "evidence"].includes(x.module), "Gigs now come from the portal sheets; they are not recorded here.");
    ensure(
      allowed[x.module],
      "Import is not enabled for this module. Calculated and protected records are export-only.",
    );
    const columns = allowed[x.module];
    const seen = new Set();
    const checked = [];
    for (let i = 0; i < x.rows.length; i++) {
      const row = x.rows[i];
      const errors = [];
      for (const k of Object.keys(row))
        if (!columns.includes(k))
          errors.push({
            row: i + 2,
            field: k,
            value: row[k],
            error: "Unknown or protected column",
            expected: columns.join(", "),
          });
      if (x.module === "staff") {
        row.email = String(row.email || "").trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email))
          errors.push({ row: i + 2, field: "email", value: row.email, error: "A valid work email is required", expected: "name@example.com" });
        if (seen.has(`email:${row.email}`))
          errors.push({ row: i + 2, field: "email", value: row.email, error: "The same person appears twice in this sheet", expected: "One row per person" });
        const listed = String(row.roles ?? "").split(/[,;|/]/).map((role: string) => role.trim()).filter(Boolean);
        for (const role of listed)
          if (!roles.includes(role))
            errors.push({ row: i + 2, field: "roles", value: role, error: "Not a role this workspace has", expected: roles.join(", ") });
        if (!listed.length)
          errors.push({ row: i + 2, field: "roles", error: "Give the person at least one role", expected: roles.join(", ") });
        row.national_id = normalizeNationalId(row.national_id);
        if (row.national_id && !isNationalId(row.national_id))
          errors.push({ row: i + 2, field: "national_id", value: row.national_id, error: nationalIdProblem(row.national_id), expected: "The 14-digit national ID" });
        if (row.national_id && seen.has(`nid:${row.national_id}`))
          errors.push({ row: i + 2, field: "national_id", value: row.national_id, error: "The same national ID appears twice in this sheet", expected: "One row per person" });
        if (row.national_id) seen.add(`nid:${row.national_id}`);
        const state = String(row.active ?? "").trim().toLowerCase();
        if (state && !["1", "0", "true", "false", "active", "inactive", "withdrawn", "yes", "no"].includes(state))
          errors.push({ row: i + 2, field: "active", value: row.active, error: "Write active or withdrawn", expected: "active, withdrawn (or leave it empty)" });
        if (row.email) seen.add(`email:${row.email}`);
      }
      if (x.module === "students") {
        row.email = String(row.email || "").trim().toLowerCase();
        row.lifecycle = String(row.lifecycle || "Active").trim();
        row.engagement = String(row.engagement || "Active").trim();
        row.coaching = String(row.coaching || "In Progress").trim();
        if (
          seen.has(row.id) ||
          (await stmt(
            "SELECT id FROM students WHERE id=?",
            row.id || "",
          ).first())
        )
          errors.push({
            row: i + 2,
            field: "id",
            value: row.id,
            error:
              "Duplicate student ID; existing students are not overwritten",
            expected: "Unique ID",
          });
        if (
          !(await stmt(
            "SELECT id FROM groups WHERE id=?",
            row.group_id || "",
          ).first())
        )
          errors.push({
            row: i + 2,
            field: "group_id",
            value: row.group_id,
            error: "Group does not exist",
            expected: "Existing group ID",
          });
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email))
          errors.push({
            row: i + 2,
            field: "email",
            value: row.email,
            error: "A valid student email is required for Supabase sign-in",
            expected: "Unique email address",
          });
        if (
          row.email &&
          (seen.has(`email:${row.email}`) ||
            (await stmt("SELECT id FROM students WHERE email IS NOT NULL AND trim(email)<>'' AND lower(email)=?", row.email).first()))
        )
          errors.push({
            row: i + 2,
            field: "email",
            value: row.email,
            error: "Duplicate student email; one identity cannot access two records",
            expected: "Unique email address",
          });
        if (!["Active", "Paused", "Transferred", "Withdrawn", "Removed", "Graduate Closed", "Non-Graduate Closed"].includes(row.lifecycle))
          errors.push({ row: i + 2, field: "lifecycle", value: row.lifecycle, error: "Invalid lifecycle status", expected: "Active, Paused, Transferred, Withdrawn, Removed, Graduate Closed, or Non-Graduate Closed" });
        if (!["Active", "At Risk", "Critical", "Unresponsive"].includes(row.engagement))
          errors.push({ row: i + 2, field: "engagement", value: row.engagement, error: "Invalid engagement status", expected: "Active, At Risk, Critical, or Unresponsive" });
        seen.add(row.id);
        if (row.email) seen.add(`email:${row.email}`);
      }
      for (const k of required[x.module])
        if (
          row[k] === undefined ||
          row[k] === null ||
          String(row[k]).trim() === ""
        )
          errors.push({
            row: i + 2,
            field: k,
            error: "Required field missing",
            expected: "Non-empty value",
          });
      if (x.module === "applications" && !row.email && !row.phone)
        errors.push({
          row: i + 2,
          field: "email/phone",
          error: "Applicant contact method missing",
          expected: "At least one email address or phone number",
        });
      checked.push({
        row: i + 2,
        data: row,
        errors,
        status: errors.length ? "Rejected" : "Ready",
      });
    }
    if (!x.confirm)
      return Response.json({
        rows: checked,
        columns,
        notice:
          "Commit rechecks permissions and every workflow rule. Protected statuses cannot be imported.",
      });
    ensure(x.batch_id, "Import batch identifier is required.");
    const existing: any = await stmt(
      "SELECT summary FROM imports WHERE id=? AND actor=?",
      x.batch_id,
      u.id,
    ).first();
    if (existing) return Response.json(JSON.parse(existing.summary));
    const result: any = {
      created: 0,
      updated: 0,
      skipped: 0,
      conflicted: 0,
      rejected: 0,
      errors: [],
    };
    const rowRecords: any[] = [];
    for (const c of checked) {
      let status = "Created";
      const recordId = c.data.id || null;
      if (c.errors.length) {
        result.rejected++;
        result.errors.push(...c.errors);
        status = "Rejected";
      } else {
        const handler = programModules.has(x.module) ? program : operate;
        const route = programModules.has(x.module) ? "/program" : "/operations";
        const r = await handler(
          new Request(req.url.replace("/import", route), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              ...(shape[x.module] ? shape[x.module](c.data) : c.data),
              action: actions[x.module],
              request_id: x.batch_id + "-" + c.row,
            }),
          }),
        );
        const body: any = await r.json();
        if (body.error) {
          result.rejected++;
          result.errors.push({
            row: c.row,
            field: "workflow",
            error: body.error,
            expected: "Valid authorized workflow operation",
          });
          status = "Rejected";
        } else if (body.replayed) {
          result.skipped++;
          status = "Skipped";
        } else result.created++;
      }
      rowRecords.push(
        stmt(
          "INSERT INTO import_rows VALUES(?,?,?,?,?,?)",
          uid("IMROW"),
          x.batch_id,
          c.row,
          status,
          status === "Rejected"
            ? JSON.stringify(
                withoutNationalIds(
                  c.errors.length
                    ? c.errors
                    : result.errors.filter((e: any) => e.row === c.row),
                ),
              )
            : null,
          recordId,
        ),
      );
    }
    await db().batch([
      stmt(
        "INSERT INTO imports VALUES(?,?,?,?,?)",
        x.batch_id,
        u.id,
        x.module,
        JSON.stringify(withoutNationalIds(result)),
        now(),
      ),
      ...rowRecords,
      auditStmt(u, "Spreadsheet import", x.module, withoutNationalIds(result)),
    ]);
    return Response.json(result);
  } catch (e: any) {
    return failure(e, "import");
  }
}

async function updateRecords(u: any, x: any) {
  const { spec, checked, ignored, keyField } = await reviewUpdates(u, x.module, x.rows, {
    mapping: x.mapping,
    keyField: x.key_field,
  });
  if (!x.confirm)
    return Response.json({
      rows: checked,
      columns: [...spec.keys, ...spec.editable],
      fields: spec.editable,
      keys: spec.keys,
      key_field: keyField,
      ignored,
      mode: "update",
      notice:
        "Only the columns in the sheet change; empty cells keep the stored value. Governed fields (group, lifecycle, engagement, status) are rejected here and changed through their own actions.",
    });
  ensure(x.batch_id, "Import batch identifier is required.");
  const existing: any = await stmt("SELECT summary FROM imports WHERE id=? AND actor=?", x.batch_id, u.id).first();
  if (existing) return Response.json(JSON.parse(existing.summary));
  const result: any = { mode: "update", created: 0, updated: 0, skipped: 0, conflicted: 0, rejected: 0, errors: [] };
  const jobs: any[] = [];
  for (const c of checked) {
    let status = "Updated";
    if (c.status === "Rejected") {
      result.rejected++;
      result.errors.push(...c.errors);
      status = "Rejected";
    } else if (c.status === "Unchanged") {
      result.skipped++;
      status = "Skipped";
    } else {
      result.updated++;
      const sets = c.changes.map((ch: any) => `${ch.field}=?`).join(",");
      jobs.push(
        stmt(
          `UPDATE ${spec.table} SET ${sets} WHERE id=?`,
          ...c.changes.map((ch: any) => (ch.field === "credits" ? Number(ch.to) : (ch.stored ?? ch.to))),
          c.id,
        ),
        auditStmt(
          u,
          "Spreadsheet update",
          c.id,
          Object.fromEntries(c.changes.map((ch: any) => [ch.field, ch.stored ?? ch.to])),
          Object.fromEntries(c.changes.map((ch: any) => [ch.field, ch.from])),
          x.batch_id + "-" + c.row,
        ),
      );
    }
    jobs.push(
      stmt(
        "INSERT INTO import_rows VALUES(?,?,?,?,?,?)",
        uid("IMROW"),
        x.batch_id,
        c.row,
        status,
        status === "Rejected" ? JSON.stringify(withoutNationalIds(c.errors)) : null,
        c.id || null,
      ),
    );
  }
  await db().batch([
    stmt("INSERT INTO imports VALUES(?,?,?,?,?)", x.batch_id, u.id, x.module, JSON.stringify(withoutNationalIds(result)), now()),
    ...jobs,
    auditStmt(u, "Spreadsheet import", x.module, withoutNationalIds(result)),
  ]);
  return Response.json(result);
}

async function storeMapping(u: any, x: any) {
  const spec = updatable[x.module];
  ensure(spec, "Update mode is available for students, groups and accounts.");
  ensure(can(u.roles, spec.roles), "You are not permitted to update this module.");
  const name = String(x.name ?? "").trim();
  ensure(name.length >= 2 && name.length <= 80, "Name the source sheet in 2 to 80 characters.");
  if (x.action === "delete_mapping") {
    const existing: any = await stmt("SELECT id FROM import_mappings WHERE module=? AND name=?", x.module, name).first();
    ensure(existing, "No saved mapping by that name.");
    await db().batch([
      stmt("DELETE FROM import_mappings WHERE id=?", existing.id),
      auditStmt(u, "Import mapping removed", existing.id, { module: x.module, name }),
    ]);
    return Response.json({ ok: true, removed: name });
  }
  const mapping = x.mapping;
  ensure(mapping && typeof mapping === "object" && !Array.isArray(mapping), "Map the columns before saving.");
  const known = new Set([...spec.keys, ...spec.editable, ...Object.keys(spec.protectedHints)]);
  const pairs = Object.entries(mapping).filter(([, field]) => field);
  ensure(pairs.length > 0 && pairs.length <= 120, "Map between 1 and 120 columns.");
  for (const [header, field] of pairs) {
    ensure(String(header).length <= 200, "Column names must be 200 characters or fewer.");
    ensure(known.has(String(field)), `"${field}" is not a field this sheet can fill.`);
  }
  const keyField = String(x.key_field ?? spec.keys[0]);
  ensure(spec.keys.includes(keyField), `Rows cannot be matched on "${keyField}".`);
  const clean = Object.fromEntries(pairs.map(([header, field]) => [header, String(field)]));
  const existing: any = await stmt("SELECT id FROM import_mappings WHERE module=? AND name=?", x.module, name).first();
  const mappingId = existing?.id || uid("IMAP");
  await db().batch([
    existing
      ? stmt(
          "UPDATE import_mappings SET key_field=?,mapping=?,updated_at=? WHERE id=?",
          keyField,
          JSON.stringify(clean),
          now(),
          mappingId,
        )
      : stmt(
          "INSERT INTO import_mappings(id,module,name,key_field,mapping,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)",
          mappingId,
          x.module,
          name,
          keyField,
          JSON.stringify(clean),
          u.id,
          now(),
          now(),
        ),
    auditStmt(u, existing ? "Import mapping updated" : "Import mapping saved", mappingId, {
      module: x.module,
      name,
      key_field: keyField,
      columns: pairs.length,
    }),
  ]);
  return Response.json({ ok: true, id: mappingId, name, key_field: keyField, mapping: clean });
}
