import {
  sqliteTable,
  text,
  integer,
  real,
  uniqueIndex,
  index,
} from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";
export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  roles: text("roles").notNull(),
  scopes: text("scopes").notNull().default("[]"),
  active: integer("active").notNull().default(1),
  // Supabase Auth identity binding. Kept last so positional inserts written
  // against the original column order remain valid on both engines.
  auth_user_id: text("auth_user_id").unique(),
  // Added after auth_user_id for the same reason: positional inserts keep working.
  nationalId: text("national_id"),
  phone: text("phone"),
  // What the person is called (Project Coordinator, Operations Coordinator).
  // Permissions come from roles, never from the title.
  title: text("title"),
});
export const policies = sqliteTable("policies", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  status: text("status").notNull(),
  config: text("config").notNull(),
  createdBy: text("created_by").notNull(),
  approvedBy: text("approved_by"),
  createdAt: text("created_at").notNull(),
});
export const groups = sqliteTable("groups", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  track: text("track").notNull(),
  provider: text("provider").notNull(),
  coordinator: text("coordinator")
    .notNull()
    .references(() => users.id),
  supervisor: text("supervisor")
    .notNull()
    .references(() => users.id),
  coach: text("coach")
    .notNull()
    .references(() => users.id),
  pathway: text("pathway").notNull(),
  deliveryModel: text("delivery_model").notNull().default("Regular"),
  startDate: text("start_date").notNull(),
  status: text("status").notNull().default("Active"),
  policyId: text("policy_id")
    .notNull()
    .references(() => policies.id),
  // The tier above the supervisor in service operations. Added later, so it
  // sits last: both engines append a new column, and positional inserts
  // written against the original order must keep working.
  accountManager: text("account_manager").references(() => users.id),
  // The standing Teams or LMS link the group meets on.
  sessionLink: text("session_link"),
  // The group's WhatsApp chat, opened by its coordinator in one tap.
  whatsappLink: text("whatsapp_link"),
});
export const students = sqliteTable(
  "students",
  {
    id: text("id").primaryKey(),
    tpId: text("tp_id"),
    nationalId: text("national_id"),
    name: text("name").notNull(),
    nameAr: text("name_ar"),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id),
    email: text("email"),
    phone: text("phone"),
    jobProfile: text("job_profile"),
    studentType: text("student_type"),
    sourceStatus: text("source_status"),
    serial: text("serial"),
    round1: text("round_1"),
    sourceRow: integer("source_row"),
    lifecycle: text("lifecycle").notNull().default("Active"),
    engagement: text("engagement").notNull().default("Active"),
    coaching: text("coaching").notNull().default("In Progress"),
    milestone: integer("milestone").notNull().default(0),
    lastContact: text("last_contact"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    index("idx_students_group").on(t.groupId),
    uniqueIndex("student_email_identity")
      .on(sql`lower(${t.email})`)
      .where(sql`${t.email} IS NOT NULL AND trim(${t.email}) <> ''`),
    uniqueIndex("student_tp_identity")
      .on(t.tpId)
      .where(sql`${t.tpId} IS NOT NULL AND trim(${t.tpId}) <> ''`),
    uniqueIndex("student_national_identity")
      .on(t.nationalId)
      .where(sql`${t.nationalId} IS NOT NULL AND trim(${t.nationalId}) <> ''`),
  ],
);
export const tasks = sqliteTable(
  "tasks",
  {
    id: text("id").primaryKey(),
    studentId: text("student_id").references(() => students.id),
    title: text("title").notNull(),
    owner: text("owner")
      .notNull()
      .references(() => users.id),
    due: text("due").notNull(),
    category: text("category").notNull(),
    priority: text("priority").notNull(),
    status: text("status").notNull().default("Open"),
    source: text("source").unique(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    index("idx_tasks_owner_status_due").on(t.owner, t.status, t.due),
    index("idx_tasks_student_status_due").on(t.studentId, t.status, t.due),
  ],
);
export const attachments = sqliteTable("attachments", {
  id: text("id").primaryKey(),
  studentId: text("student_id")
    .notNull()
    .references(() => students.id),
  key: text("key").notNull().unique(),
  name: text("name").notNull(),
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  hash: text("hash").notNull(),
  recorder: text("recorder").notNull(),
  createdAt: text("created_at").notNull(),
});
export const contacts = sqliteTable(
  "contacts",
  {
    id: text("id").primaryKey(),
    studentId: text("student_id")
      .notNull()
      .references(() => students.id),
    channel: text("channel").notNull(),
    outcome: text("outcome").notNull(),
    occurredAt: text("occurred_at").notNull(),
    // Optional since 10 Oct 2026: a comment is required instead.
    proofId: text("proof_id").references(() => attachments.id),
    nextAction: text("next_action").notNull(),
    owner: text("owner")
      .notNull()
      .references(() => users.id),
    due: text("due").notNull(),
    notes: text("notes"),
    recorder: text("recorder").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("idx_contacts_student_date").on(t.studentId, t.occurredAt)],
);
export const accounts = sqliteTable("accounts", {
  id: text("id").primaryKey(),
  platform: text("platform").notNull(),
  label: text("label").notNull(),
  status: text("status").notNull(),
  credits: real("credits").notNull(),
  secretRef: text("secret_ref"),
  activeAssignment: text("active_assignment"),
  // The coordinator the accounts sheet names as owner: a recorded value, read
  // only by the keeper of the accounts list and administrators.
  ownerName: text("owner_name"),
  // The coordinator a supervisor has assigned the account to.
  coordinatorId: text("coordinator_id").references(() => users.id),
  pendingCredits: real("pending_credits").notNull().default(0),
  comments: text("comments"),
  // A second coordinator sharing the account; both see it and its sign-in.
  coordinator2Id: text("coordinator_2_id").references(() => users.id),
  // The student this account is the key for, linked automatically once they
  // have two approved services (linked_by null) or by a keeper. Locked until
  // someone holding the "account-unlock" scope releases it.
  studentId: text("student_id"),
  linkedAt: text("linked_at"),
  linkedBy: text("linked_by"),
  // The coordinator's word on the account: In use, Not used yet, Needs a new
  // account, Does not work.
  coordinatorState: text("coordinator_state"),
  coordinatorNote: text("coordinator_note"),
  coordinatorStateAt: text("coordinator_state_at"),
  coordinatorStateBy: text("coordinator_state_by"),
  // The approved service this account orders for (one account per service).
  serviceLinkId: text("service_link_id"),
});

// Marketplace credentials held by the programme, encrypted at rest with a
// server-only key. Never selected by a client: the API decrypts and shows the
// value for a few seconds to an authorised person, and records who and why.
export const accountSecrets = sqliteTable("account_secrets", {
  accountId: text("account_id")
    .primaryKey()
    .references(() => accounts.id),
  username: text("username").notNull(),
  secret: text("secret").notNull(),
  iv: text("iv").notNull(),
  updatedBy: text("updated_by")
    .notNull()
    .references(() => users.id),
  updatedAt: text("updated_at").notNull(),
});
export const requests = sqliteTable("account_requests", {
  id: text("id").primaryKey(),
  studentId: text("student_id")
    .notNull()
    .references(() => students.id),
  task: text("task").notNull(),
  platform: text("platform").notNull(),
  value: real("value").notNull(),
  status: text("status").notNull(),
  taskFit: integer("task_fit").notNull().default(0),
  recorder: text("recorder").notNull(),
  createdAt: text("created_at").notNull(),
});
export const assignments = sqliteTable(
  "account_assignments",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id),
    studentId: text("student_id")
      .notNull()
      .references(() => students.id),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id),
    requestId: text("request_id")
      .notNull()
      .unique()
      .references(() => requests.id),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("account_group_once").on(t.accountId, t.groupId),
    uniqueIndex("student_account_once").on(t.studentId, t.accountId),
  ],
);
export const gigs = sqliteTable(
  "gigs",
  {
    id: text("id").primaryKey(),
    studentId: text("student_id")
      .notNull()
      .references(() => students.id),
    accountId: text("account_id").references(() => accounts.id),
    platform: text("platform").notNull(),
    title: text("title").notNull(),
    value: real("value").notNull(),
    currency: text("currency").notNull().default("USD"),
    orderRef: text("order_ref"),
    status: text("status").notNull(),
    due: text("due").notNull(),
    createdAt: text("created_at").notNull(),
    // The day the client paid; appended so positional inserts keep working.
    paidOn: text("paid_on"),
    // The account the coordinator says paid for the service.
    paidByAccount: text("paid_by_account"),
  },
  (t) => [uniqueIndex("unique_platform_order").on(t.platform, t.orderRef)],
);
export const gigEvents = sqliteTable("gig_events", {
  id: text("id").primaryKey(),
  gigId: text("gig_id")
    .notNull()
    .references(() => gigs.id),
  status: text("status").notNull(),
  proofId: text("proof_id")
    .notNull()
    .references(() => attachments.id),
  performedBy: text("performed_by").notNull(),
  recorder: text("recorder").notNull(),
  occurredAt: text("occurred_at").notNull(),
  createdAt: text("created_at").notNull(),
});
export const evidence = sqliteTable("evidence", {
  id: text("id").primaryKey(),
  studentId: text("student_id")
    .notNull()
    .references(() => students.id),
  gigId: text("gig_id")
    .notNull()
    .unique()
    .references(() => gigs.id),
  proofId: text("proof_id")
    .notNull()
    .references(() => attachments.id),
  source: text("source").notNull(),
  status: text("status").notNull(),
  rejections: integer("rejections").notNull().default(0),
  code: text("code"),
  requirements: text("requirements"),
  recorder: text("recorder").notNull(),
  stageAt: text("stage_at").notNull(),
  createdAt: text("created_at").notNull(),
  policyId: text("policy_id")
    .notNull()
    .references(() => policies.id),
  // The Quality reviewer this package is assigned to. Added later, so it sits
  // last for the same positional-insert reason as the other late columns.
  qcActor: text("qc_actor").references(() => users.id),
});
export const reviews = sqliteTable("evidence_reviews", {
  id: text("id").primaryKey(),
  evidenceId: text("evidence_id")
    .notNull()
    .references(() => evidence.id),
  actor: text("actor").notNull(),
  decision: text("decision").notNull(),
  code: text("code"),
  notes: text("notes").notNull(),
  createdAt: text("created_at").notNull(),
});
export const cases = sqliteTable("cases", {
  id: text("id").primaryKey(),
  studentId: text("student_id").references(() => students.id),
  title: text("title").notNull(),
  type: text("type").notNull(),
  severity: text("severity").notNull(),
  status: text("status").notNull(),
  owner: text("owner")
    .notNull()
    .references(() => users.id),
  due: text("due").notNull(),
  resolution: text("resolution"),
  rootCause: text("root_cause"),
  prevention: text("prevention"),
  verifier: text("verifier"),
  source: text("source").unique(),
  createdAt: text("created_at").notNull(),
});
export const sessions = sqliteTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id),
    coachId: text("coach_id").references(() => users.id),
    title: text("title").notNull(),
    startsAt: text("starts_at").notNull(),
    sessionDay: text("session_day").notNull().default(""),
    durationMinutes: integer("duration_minutes").notNull().default(180),
    status: text("status").notNull(),
    week: integer("week").notNull(),
    confirmedAt: text("confirmed_at"),
    cancelReason: text("cancel_reason"),
    updatedAt: text("updated_at"),
    // When the coordinator marked it done, before its scheduled end.
    endedAt: text("ended_at"),
    endedBy: text("ended_by"),
    // Shared by the sessions one coach teaches together at the same time (a merge).
    mergeKey: text("merge_key"),
  },
  (t) => [
    uniqueIndex("one_active_session_per_group_week")
      .on(t.groupId, t.week)
      .where(sql`${t.status} <> 'Cancelled'`),
    uniqueIndex("one_active_coach_session_per_day")
      .on(t.coachId, t.sessionDay)
      .where(sql`${t.coachId} IS NOT NULL AND ${t.status} <> 'Cancelled' AND ${t.mergeKey} IS NULL`),
    index("idx_sessions_start").on(t.startsAt),
  ],
);
export const attendance = sqliteTable(
  "attendance",
  {
    id: text("id").primaryKey(),
    sessionId: text("session_id")
      .notNull()
      .references(() => sessions.id),
    studentId: text("student_id")
      .notNull()
      .references(() => students.id),
    status: text("status").notNull(),
    recorder: text("recorder").notNull(),
    source: text("source").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [uniqueIndex("one_attendance").on(t.sessionId, t.studentId)],
);
export const ledger = sqliteTable(
  "graduation_ledger",
  {
    id: text("id").primaryKey(),
    studentId: text("student_id")
      .notNull()
      .references(() => students.id),
    policyId: text("policy_id")
      .notNull()
      .references(() => policies.id),
    result: text("result").notNull(),
    evidenceIds: text("evidence_ids").notNull(),
    calculatedAt: text("calculated_at").notNull(),
  },
  (t) => [
    index("idx_graduation_ledger_student_date").on(t.studentId, t.calculatedAt),
  ],
);
export const audit = sqliteTable("audit_events", {
  id: text("id").primaryKey(),
  actor: text("actor").notNull(),
  action: text("action").notNull(),
  entityId: text("entity_id").notNull(),
  previous: text("previous"),
  value: text("value").notNull(),
  reason: text("reason"),
  requestId: text("request_id").notNull().unique(),
  createdAt: text("created_at").notNull(),
});
export const imports = sqliteTable("imports", {
  id: text("id").primaryKey(),
  actor: text("actor").notNull(),
  module: text("module").notNull(),
  summary: text("summary").notNull(),
  createdAt: text("created_at").notNull(),
});
export const notifications = sqliteTable(
  "notifications",
  {
    id: text("id").primaryKey(),
    recipient: text("recipient")
      .notNull()
      .references(() => users.id),
    title: text("title").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    severity: text("severity").notNull(),
    source: text("source").notNull().unique(),
    createdAt: text("created_at").notNull(),
    readAt: text("read_at"),
  },
  (t) => [
    index("idx_notifications_recipient_date").on(t.recipient, t.createdAt),
  ],
);
export const automationRuns = sqliteTable("automation_runs", {
  id: text("id").primaryKey(),
  actor: text("actor").notNull(),
  kind: text("kind").notNull(),
  payloadHash: text("payload_hash").notNull(),
  status: text("status").notNull(),
  result: text("result"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});
export const taskBank = sqliteTable(
  "task_bank",
  {
    id: text("id").primaryKey(),
    track: text("track").notNull(),
    title: text("title").notNull(),
    platform: text("platform").notNull(),
    value: real("value").notNull(),
    active: integer("active").notNull().default(1),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: text("created_at").notNull(),
  },
  (t) => [uniqueIndex("task_bank_track_title").on(t.track, t.title)],
);
export const requestDetails = sqliteTable("account_request_details", {
  requestId: text("request_id")
    .primaryKey()
    .references(() => requests.id),
  taskBankId: text("task_bank_id")
    .notNull()
    .references(() => taskBank.id),
  jobProfile: text("job_profile").notNull(),
  gigNumber: integer("gig_number").notNull(),
  notes: text("notes"),
});
export const attachmentContext = sqliteTable(
  "attachment_context",
  {
    attachmentId: text("attachment_id")
      .primaryKey()
      .references(() => attachments.id),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id),
    gigId: text("gig_id").references(() => gigs.id),
    accountId: text("account_id").references(() => accounts.id),
    activityType: text("activity_type").notNull(),
    platform: text("platform"),
    occurredAt: text("occurred_at").notNull(),
    source: text("source").notNull(),
    performedByType: text("performed_by_type").notNull(),
    performedByStudentId: text("performed_by_student_id").references(
      () => students.id,
    ),
  },
  (t) => [
    index("idx_attachment_context_gig_activity").on(t.gigId, t.activityType),
  ],
);
export const savedViews = sqliteTable(
  "saved_views",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    module: text("module").notNull(),
    name: text("name").notNull(),
    filters: text("filters").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("saved_view_user_module_name").on(t.userId, t.module, t.name),
  ],
);
export const systemConfiguration = sqliteTable("system_configuration", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  classification: text("classification").notNull(),
  updatedBy: text("updated_by")
    .notNull()
    .references(() => users.id),
  updatedAt: text("updated_at").notNull(),
});
export const retentionActions = sqliteTable("retention_actions", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  cutoff: text("cutoff").notNull(),
  action: text("action").notNull(),
  status: text("status").notNull(),
  reason: text("reason").notNull(),
  approvedBy: text("approved_by")
    .notNull()
    .references(() => users.id),
  createdAt: text("created_at").notNull(),
  completedAt: text("completed_at"),
});
export const exportJobs = sqliteTable("export_jobs", {
  id: text("id").primaryKey(),
  actor: text("actor")
    .notNull()
    .references(() => users.id),
  module: text("module").notNull(),
  format: text("format").notNull(),
  filters: text("filters").notNull(),
  count: integer("count").notNull(),
  createdAt: text("created_at").notNull(),
});
export const importRows = sqliteTable(
  "import_rows",
  {
    id: text("id").primaryKey(),
    importId: text("import_id")
      .notNull()
      .references(() => imports.id),
    rowNumber: integer("row_number").notNull(),
    status: text("status").notNull(),
    errors: text("errors"),
    recordId: text("record_id"),
  },
  (t) => [uniqueIndex("import_row_once").on(t.importId, t.rowNumber)],
);

export const rosterImports = sqliteTable("roster_imports", {
  id: text("id").primaryKey(),
  sourceName: text("source_name").notNull(),
  sourceSheet: text("source_sheet").notNull(),
  sourceSha256: text("source_sha256").notNull().unique(),
  totalRows: integer("total_rows").notNull(),
  canonicalStudents: integer("canonical_students").notNull(),
  duplicateRows: integer("duplicate_rows").notNull(),
  status: text("status").notNull(),
  summary: text("summary").notNull(),
  createdAt: text("created_at").notNull(),
});

export const rosterSourceRows = sqliteTable(
  "roster_source_rows",
  {
    id: text("id").primaryKey(),
    importId: text("import_id")
      .notNull()
      .references(() => rosterImports.id),
    rowNumber: integer("row_number").notNull(),
    studentId: text("student_id").references(() => students.id),
    disposition: text("disposition").notNull(),
    reason: text("reason"),
    payload: text("payload").notNull(),
  },
  (t) => [
    uniqueIndex("roster_source_import_row").on(t.importId, t.rowNumber),
    index("idx_roster_source_student").on(t.studentId),
  ],
);
export const caseEvents = sqliteTable(
  "case_events",
  {
    id: text("id").primaryKey(),
    caseId: text("case_id")
      .notNull()
      .references(() => cases.id),
    status: text("status").notNull(),
    actor: text("actor")
      .notNull()
      .references(() => users.id),
    notes: text("notes").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("idx_case_events_case_date").on(t.caseId, t.createdAt)],
);
export const statusEvents = sqliteTable(
  "student_status_events",
  {
    id: text("id").primaryKey(),
    studentId: text("student_id")
      .notNull()
      .references(() => students.id),
    dimension: text("dimension").notNull(),
    previous: text("previous").notNull(),
    value: text("value").notNull(),
    actor: text("actor")
      .notNull()
      .references(() => users.id),
    reason: text("reason").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("idx_status_events_student_date").on(t.studentId, t.createdAt)],
);
export const groupGateChecks = sqliteTable(
  "group_gate_checks",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id),
    week: integer("week").notNull(),
    checkKey: text("check_key").notNull(),
    status: text("status").notNull(),
    evidenceId: text("evidence_id").references(() => attachments.id),
    owner: text("owner")
      .notNull()
      .references(() => users.id),
    due: text("due").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("group_gate_check_once").on(t.groupId, t.week, t.checkKey),
  ],
);
export const rateLimits = sqliteTable(
  "rate_limits",
  {
    id: text("id").primaryKey(),
    count: integer("count").notNull(),
    expiresAt: text("expires_at").notNull(),
  },
  (t) => [index("idx_rate_limits_expiry").on(t.expiresAt)],
);
export const fxRates = sqliteTable(
  "fx_rates",
  {
    id: text("id").primaryKey(),
    currency: text("currency").notNull(),
    usdRate: real("usd_rate").notNull(),
    effectiveDate: text("effective_date").notNull(),
    source: text("source").notNull(),
    status: text("status").notNull().default("Draft"),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    approvedBy: text("approved_by").references(() => users.id),
    createdAt: text("created_at").notNull(),
  },
  (t) => [uniqueIndex("fx_rate_currency_date").on(t.currency, t.effectiveDate)],
);
export const gigFxApplications = sqliteTable("gig_fx_applications", {
  gigId: text("gig_id")
    .primaryKey()
    .references(() => gigs.id),
  fxRateId: text("fx_rate_id")
    .notNull()
    .references(() => fxRates.id),
  usdValue: real("usd_value").notNull(),
  appliedBy: text("applied_by")
    .notNull()
    .references(() => users.id),
  appliedAt: text("applied_at").notNull(),
});

// Round 5 end-to-end program lifecycle. These tables keep pre-admission,
// delivery, certification, and closure records separate from the operational
// student record while linking every accepted transition back to one person.
export const tracks = sqliteTable("tracks", {
  id: text("id").primaryKey(),
  name: text("name").notNull().unique(),
  provider: text("provider"),
  capacity: integer("capacity"),
  active: integer("active").notNull().default(1),
  createdAt: text("created_at").notNull(),
});
export const applications = sqliteTable(
  "applications",
  {
    id: text("id").primaryKey(),
    externalRef: text("external_ref").unique(),
    name: text("name").notNull(),
    email: text("email"),
    phone: text("phone"),
    preferredTrack: text("preferred_track").notNull(),
    status: text("status").notNull().default("Submitted"),
    source: text("source").notNull(),
    consentRef: text("consent_ref"),
    owner: text("owner")
      .notNull()
      .references(() => users.id),
    submittedAt: text("submitted_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    index("idx_applications_status_owner").on(t.status, t.owner),
    index("idx_applications_track_status").on(t.preferredTrack, t.status),
  ],
);
export const screenings = sqliteTable(
  "screenings",
  {
    id: text("id").primaryKey(),
    applicationId: text("application_id")
      .notNull()
      .references(() => applications.id),
    decision: text("decision").notNull(),
    criteria: text("criteria").notNull(),
    reason: text("reason").notNull(),
    reviewer: text("reviewer")
      .notNull()
      .references(() => users.id),
    reviewedAt: text("reviewed_at").notNull(),
  },
  (t) => [
    index("idx_screenings_application_date").on(t.applicationId, t.reviewedAt),
  ],
);
export const admissions = sqliteTable("admissions", {
  id: text("id").primaryKey(),
  applicationId: text("application_id")
    .notNull()
    .unique()
    .references(() => applications.id),
  studentId: text("student_id")
    .notNull()
    .unique()
    .references(() => students.id),
  groupId: text("group_id")
    .notNull()
    .references(() => groups.id),
  assignedBy: text("assigned_by")
    .notNull()
    .references(() => users.id),
  admittedAt: text("admitted_at").notNull(),
});
export const groupCoaches = sqliteTable(
  "group_coaches",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    coachType: text("coach_type").notNull(),
    status: text("status").notNull().default("Active"),
    onboardingStatus: text("onboarding_status").notNull().default("Pending"),
    checklist: text("checklist").notNull().default("[]"),
    assignedBy: text("assigned_by")
      .notNull()
      .references(() => users.id),
    assignedAt: text("assigned_at").notNull(),
    onboardedAt: text("onboarded_at"),
  },
  (t) => [
    uniqueIndex("group_coach_role_once").on(t.groupId, t.userId, t.coachType),
    index("idx_group_coaches_group_status").on(t.groupId, t.status),
  ],
);
export const sessionReports = sqliteTable("session_reports", {
  sessionId: text("session_id")
    .primaryKey()
    .references(() => sessions.id),
  facilitator: text("facilitator")
    .notNull()
    .references(() => users.id),
  notes: text("notes").notNull(),
  attendanceReconciled: integer("attendance_reconciled").notNull(),
  submittedAt: text("submitted_at").notNull(),
});
export const assessments = sqliteTable(
  "assessments",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id").references(() => groups.id),
    title: text("title").notNull(),
    type: text("type").notNull(),
    maxScore: real("max_score").notNull(),
    passScore: real("pass_score").notNull(),
    dueAt: text("due_at").notNull(),
    status: text("status").notNull().default("Open"),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("idx_assessments_group_due").on(t.groupId, t.dueAt)],
);
export const assessmentResults = sqliteTable(
  "assessment_results",
  {
    id: text("id").primaryKey(),
    assessmentId: text("assessment_id")
      .notNull()
      .references(() => assessments.id),
    studentId: text("student_id")
      .notNull()
      .references(() => students.id),
    score: real("score").notNull(),
    outcome: text("outcome").notNull(),
    evidenceId: text("evidence_id").references(() => attachments.id),
    notes: text("notes").notNull(),
    assessedBy: text("assessed_by")
      .notNull()
      .references(() => users.id),
    assessedAt: text("assessed_at").notNull(),
  },
  (t) => [
    uniqueIndex("assessment_student_once").on(t.assessmentId, t.studentId),
    index("idx_assessment_results_student").on(t.studentId),
  ],
);
export const certificates = sqliteTable(
  "certificates",
  {
    id: text("id").primaryKey(),
    studentId: text("student_id")
      .notNull()
      .references(() => students.id),
    type: text("type").notNull(),
    status: text("status").notNull(),
    externalRef: text("external_ref").unique(),
    issuedBy: text("issued_by")
      .notNull()
      .references(() => users.id),
    issuedAt: text("issued_at").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [uniqueIndex("certificate_student_type").on(t.studentId, t.type)],
);
export const postProgramOutcomes = sqliteTable(
  "post_program_outcomes",
  {
    id: text("id").primaryKey(),
    studentId: text("student_id")
      .notNull()
      .references(() => students.id),
    type: text("type").notNull(),
    organization: text("organization"),
    title: text("title").notNull(),
    value: real("value"),
    currency: text("currency"),
    status: text("status").notNull(),
    proofId: text("proof_id").references(() => attachments.id),
    followUpAt: text("follow_up_at").notNull(),
    owner: text("owner")
      .notNull()
      .references(() => users.id),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("idx_outcomes_student_followup").on(t.studentId, t.followUpAt)],
);
export const withdrawalDecisions = sqliteTable("withdrawal_decisions", {
  id: text("id").primaryKey(),
  studentId: text("student_id")
    .notNull()
    .unique()
    .references(() => students.id),
  ministryReference: text("ministry_reference").notNull().unique(),
  decision: text("decision").notNull(),
  reason: text("reason").notNull(),
  decidedAt: text("decided_at").notNull(),
  recordedBy: text("recorded_by")
    .notNull()
    .references(() => users.id),
  createdAt: text("created_at").notNull(),
});
export const groupClosures = sqliteTable(
  "group_closures",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id),
    action: text("action").notNull(),
    snapshot: text("snapshot").notNull(),
    reason: text("reason").notNull(),
    actor: text("actor")
      .notNull()
      .references(() => users.id),
    createdAt: text("created_at").notNull(),
  },
  (t) => [uniqueIndex("group_closure_action_once").on(t.groupId, t.action)],
);
export const accountReservations = sqliteTable("account_reservations", {
  accountId: text("account_id")
    .primaryKey()
    .references(() => accounts.id),
  id: text("id").notNull().unique(),
  requestId: text("request_id")
    .notNull()
    .references(() => requests.id),
  reservedBy: text("reserved_by")
    .notNull()
    .references(() => users.id),
  expiresAt: text("expires_at").notNull(),
  status: text("status").notNull(),
  createdAt: text("created_at").notNull(),
});
export const accountCreditLedger = sqliteTable(
  "account_credit_ledger",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id),
    assignmentId: text("assignment_id").references(() => assignments.id),
    gigId: text("gig_id").references(() => gigs.id),
    delta: real("delta").notNull(),
    balanceAfter: real("balance_after").notNull(),
    reason: text("reason").notNull(),
    actor: text("actor")
      .notNull()
      .references(() => users.id),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    index("idx_account_credit_ledger_account_date").on(
      t.accountId,
      t.createdAt,
    ),
  ],
);
export const evidencePackages = sqliteTable(
  "evidence_packages",
  {
    id: text("id").primaryKey(),
    evidenceId: text("evidence_id")
      .notNull()
      .references(() => evidence.id),
    revision: integer("revision").notNull(),
    status: text("status").notNull(),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("evidence_package_revision").on(t.evidenceId, t.revision),
  ],
);
export const evidencePackageItems = sqliteTable(
  "evidence_package_items",
  {
    id: text("id").primaryKey(),
    packageId: text("package_id")
      .notNull()
      .references(() => evidencePackages.id),
    itemType: text("item_type").notNull(),
    attachmentId: text("attachment_id")
      .notNull()
      .references(() => attachments.id),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("evidence_package_item_type").on(t.packageId, t.itemType),
  ],
);
export const reportDefinitions = sqliteTable("report_definitions", {
  id: text("id").primaryKey(),
  name: text("name").notNull().unique(),
  status: text("status").notNull(),
  columns: text("columns").notNull(),
  createdBy: text("created_by")
    .notNull()
    .references(() => users.id),
  createdAt: text("created_at").notNull(),
  approvedBy: text("approved_by").references(() => users.id),
  approvedAt: text("approved_at"),
  updatedAt: text("updated_at").notNull(),
});
export const reportRuns = sqliteTable("report_runs", {
  id: text("id").primaryKey(),
  definitionId: text("definition_id")
    .notNull()
    .references(() => reportDefinitions.id),
  actor: text("actor")
    .notNull()
    .references(() => users.id),
  filters: text("filters").notNull(),
  count: integer("count").notNull(),
  createdAt: text("created_at").notNull(),
});

export const serviceSubmissions = sqliteTable(
  "service_submissions",
  {
    id: text("id").primaryKey(),
    studentId: text("student_id")
      .notNull()
      .unique()
      .references(() => students.id),
    status: text("status").notNull().default("Pending QC"),
    submittedAt: text("submitted_at").notNull(),
    updatedAt: text("updated_at").notNull(),
    qcCompletedAt: text("qc_completed_at"),
  },
  (t) => [index("idx_service_submissions_status").on(t.status)],
);

export const serviceLinks = sqliteTable(
  "service_links",
  {
    id: text("id").primaryKey(),
    studentId: text("student_id")
      .notNull()
      .references(() => students.id),
    slot: integer("slot").notNull(),
    url: text("url").notNull(),
    normalizedUrl: text("normalized_url").notNull(),
    platform: text("platform").notNull(),
    autoStatus: text("auto_status").notNull().default("Needs Review"),
    autoResult: text("auto_result").notNull().default("{}"),
    autoCheckedAt: text("auto_checked_at"),
    qcStatus: text("qc_status").notNull().default("Pending"),
    qcComment: text("qc_comment"),
    qcActor: text("qc_actor").references(() => users.id),
    qcAt: text("qc_at"),
    revision: integer("revision").notNull().default(1),
    submittedAt: text("submitted_at").notNull(),
    updatedAt: text("updated_at").notNull(),
    // The controlled account this service was published from. Added later, so
    // it sits last for the same positional-insert reason as above.
    accountId: text("account_id").references(() => accounts.id),
  },
  (t) => [
    uniqueIndex("service_link_student_slot").on(t.studentId, t.slot),
    index("idx_service_links_qc_status").on(t.qcStatus, t.updatedAt),
    index("idx_service_links_student").on(t.studentId),
  ],
);

export const serviceLinkReviews = sqliteTable(
  "service_link_reviews",
  {
    id: text("id").primaryKey(),
    serviceLinkId: text("service_link_id")
      .notNull()
      .references(() => serviceLinks.id),
    revision: integer("revision").notNull(),
    decision: text("decision").notNull(),
    comment: text("comment").notNull(),
    reviewedBy: text("reviewed_by")
      .notNull()
      .references(() => users.id),
    reviewedAt: text("reviewed_at").notNull(),
  },
  (t) => [
    uniqueIndex("service_link_review_revision").on(t.serviceLinkId, t.revision),
    index("idx_service_link_reviews_link_date").on(
      t.serviceLinkId,
      t.reviewedAt,
    ),
  ],
);

export const importMappings = sqliteTable(
  "import_mappings",
  {
    id: text("id").primaryKey(),
    module: text("module").notNull(),
    name: text("name").notNull(),
    keyField: text("key_field").notNull(),
    mapping: text("mapping", { mode: "json" }).notNull().default("{}"),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("import_mapping_source").on(t.module, t.name),
    index("import_mappings_module_idx").on(t.module, t.name),
  ],
);
export const sessionChecks = sqliteTable(
  "session_checks",
  {
    id: text("id").primaryKey(),
    sessionId: text("session_id")
      .notNull()
      .references(() => sessions.id),
    item: text("item").notNull(),
    doneBy: text("done_by")
      .notNull()
      .references(() => users.id),
    doneAt: text("done_at").notNull(),
  },
  (t) => [
    uniqueIndex("session_check_item").on(t.sessionId, t.item),
    index("session_checks_session_idx").on(t.sessionId),
  ],
);
export const sessionFeedback = sqliteTable(
  "session_feedback",
  {
    id: text("id").primaryKey(),
    sessionId: text("session_id")
      .notNull()
      .references(() => sessions.id),
    studentId: text("student_id")
      .notNull()
      .references(() => students.id),
    satisfaction: integer("satisfaction").notNull(),
    clarity: integer("clarity").notNull(),
    searchedGig: integer("searched_gig", { mode: "boolean" }).notNull(),
    usefulness: integer("usefulness").notNull(),
    liked: text("liked"),
    comments: text("comments"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("session_feedback_student").on(t.sessionId, t.studentId),
    index("session_feedback_session_idx").on(t.sessionId),
  ],
);
// What a coordinator wrote about a session after it ended (4 Nov 2026).
export const sessionNotes = sqliteTable(
  "session_notes",
  {
    id: text("id").primaryKey(),
    sessionId: text("session_id")
      .notNull()
      .references(() => sessions.id),
    author: text("author")
      .notNull()
      .references(() => users.id),
    comments: text("comments").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [uniqueIndex("session_notes_author").on(t.sessionId, t.author)],
);
// Job postings Service Team coordinators share with a track. See migration 202610090031.
export const opportunities = sqliteTable(
  "opportunities",
  {
    id: text("id").primaryKey(),
    url: text("url").notNull(),
    title: text("title").notNull(),
    track: text("track").notNull(),
    platform: text("platform").notNull(),
    postedOn: text("posted_on").notNull(),
    status: text("status").notNull().default("Active"),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: text("created_at").notNull(),
    removedBy: text("removed_by").references(() => users.id),
    removedAt: text("removed_at"),
  },
  (t) => [index("opportunities_track_idx").on(t.track, t.status, t.postedOn)],
);
// Technical problems staff report from /support. See migration 202610070027.
export const supportReports = sqliteTable(
  "support_reports",
  {
    id: text("id").primaryKey(),
    reporter: text("reporter")
      .notNull()
      .references(() => users.id),
    reporterRoles: text("reporter_roles").notNull(),
    page: text("page").notNull(),
    url: text("url"),
    category: text("category").notNull(),
    severity: text("severity").notNull(),
    action: text("action").notNull(),
    happened: text("happened").notNull(),
    expected: text("expected"),
    occurredAt: text("occurred_at").notNull(),
    browser: text("browser"),
    screenshotKey: text("screenshot_key"),
    screenshotType: text("screenshot_type"),
    status: text("status").notNull().default("Open"),
    resolution: text("resolution"),
    handledBy: text("handled_by").references(() => users.id),
    handledAt: text("handled_at"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    index("support_reports_status_idx").on(t.status, t.createdAt),
    index("support_reports_reporter_idx").on(t.reporter, t.createdAt),
  ],
);
// How a session students rated below 3 of 5 was handled. See
// lib/domain/feedback.ts and migration 202610070025.
export const feedbackFlags = sqliteTable("feedback_flags", {
  sessionId: text("session_id")
    .primaryKey()
    .references(() => sessions.id),
  score: real("score").notNull(),
  note: text("note").notNull(),
  caseId: text("case_id").references(() => cases.id),
  handledBy: text("handled_by")
    .notNull()
    .references(() => users.id),
  handledAt: text("handled_at").notNull(),
});
// Which Quality Member reviews each session's student feedback. See migration 202610120035.
export const feedbackReviews = sqliteTable(
  "feedback_reviews",
  {
    sessionId: text("session_id")
      .primaryKey()
      .references(() => sessions.id),
    reviewer: text("reviewer")
      .notNull()
      .references(() => users.id),
    assignedBy: text("assigned_by").references(() => users.id),
    assignedAt: text("assigned_at").notNull(),
    status: text("status").notNull().default("Pending"),
    note: text("note"),
    reviewedAt: text("reviewed_at"),
  },
  (t) => [index("feedback_reviews_reviewer_idx").on(t.reviewer, t.status)],
);
// The hours of the week each coach can take a session. See migration 202610140036.
export const coachAvailability = sqliteTable("coach_availability", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id),
  slots: text("slots").notNull().default("[]"),
  note: text("note"),
  updatedBy: text("updated_by").references(() => users.id),
  updatedAt: text("updated_at").notNull(),
});
// Orders placed through a Service Team student's client account. See migration 202610220042.
export const accountOrders = sqliteTable(
  "account_orders",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull().references(() => accounts.id),
    studentId: text("student_id").notNull().references(() => students.id),
    serviceLinkId: text("service_link_id").references(() => serviceLinks.id),
    coordinator: text("coordinator").notNull().references(() => users.id),
    orderRef: text("order_ref"),
    amount: real("amount"),
    // Where the coordinator bought the service (2 Nov 2026).
    boughtOn: text("bought_on"),
    note: text("note"),
    status: text("status").notNull().default("In Progress"),
    proofId: text("proof_id").references(() => attachments.id),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
    doneAt: text("done_at"),
    proofAt: text("proof_at"),
    cancelledAt: text("cancelled_at"),
  },
  (t) => [
    index("account_orders_account_idx").on(t.accountId),
    index("account_orders_student_idx").on(t.studentId),
    index("account_orders_status_idx").on(t.status, t.updatedAt),
  ],
);
export const joinAccounts = sqliteTable("join_accounts", {
  id: text("id").primaryKey(),
  kind: text("kind").notNull(),
  provider: text("provider").notNull(),
  groupId: text("group_id").references(() => groups.id),
  username: text("username").notNull(),
  secret: text("secret").notNull(),
  iv: text("iv").notNull(),
  updatedBy: text("updated_by")
    .notNull()
    .references(() => users.id),
  updatedAt: text("updated_at").notNull(),
});
// The DEPI portal's two exports, uploaded by the leaders. See
// lib/domain/portal-sheets.ts and migration 202610040021.
export const portalUploads = sqliteTable(
  "portal_uploads",
  {
    id: text("id").primaryKey(),
    sheet: text("sheet").notNull(),
    batchId: text("batch_id").notNull(),
    status: text("status").notNull(),
    fileName: text("file_name"),
    rowsTotal: integer("rows_total").notNull().default(0),
    rowsLinked: integer("rows_linked").notNull().default(0),
    mapping: text("mapping").notNull().default("{}"),
    uploadedBy: text("uploaded_by")
      .notNull()
      .references(() => users.id),
    createdAt: text("created_at").notNull(),
    committedAt: text("committed_at"),
  },
  (t) => [uniqueIndex("portal_uploads_batch").on(t.batchId), index("portal_uploads_sheet_idx").on(t.sheet, t.status)],
);
// Portal students linked to ours by hand, through a national ID. See migration 202610280044.
export const portalLinks = sqliteTable(
  "portal_links",
  {
    portalId: text("portal_id").primaryKey(),
    email: text("email"),
    studentId: text("student_id")
      .notNull()
      .references(() => students.id),
    linkedBy: text("linked_by")
      .notNull()
      .references(() => users.id),
    linkedAt: text("linked_at").notNull(),
  },
  (t) => [index("portal_links_email_idx").on(t.email)],
);
// The ministry portal's coach for each group, from its Coaches sheet (3 Nov 2026).
export const portalCoaches = sqliteTable(
  "portal_coaches",
  {
    groupId: text("group_id")
      .primaryKey()
      .references(() => groups.id),
    coachName: text("coach_name"),
    coachEmail: text("coach_email"),
    coachUserId: text("coach_user_id").references(() => users.id),
    uploadedBy: text("uploaded_by")
      .notNull()
      .references(() => users.id),
    uploadedAt: text("uploaded_at").notNull(),
  },
  (t) => [index("portal_coaches_user_idx").on(t.coachUserId)],
);
export const portalStudents = sqliteTable(
  "portal_students",
  {
    id: text("id").primaryKey(),
    batchId: text("batch_id").notNull(),
    studentId: text("student_id"),
    portalId: text("portal_id"),
    email: text("email"),
    fullName: text("full_name"),
    phone: text("phone"),
    roundCode: text("round_code"),
    city: text("city"),
    provider: text("provider"),
    track: text("track"),
    profile: text("profile"),
    status: text("status"),
    finalStatus: text("final_status"),
    graduateType: text("graduate_type"),
    totalGigs: real("total_gigs"),
    approvedGigs: real("approved_gigs"),
    rejectedGigs: real("rejected_gigs"),
    totalRevenue: real("total_revenue"),
    proofLinks: text("proof_links").notNull().default("[]"),
  },
  (t) => [index("portal_students_batch_idx").on(t.batchId, t.portalId), index("portal_students_student_idx").on(t.studentId)],
);
export const portalGigs = sqliteTable(
  "portal_gigs",
  {
    id: text("id").primaryKey(),
    batchId: text("batch_id").notNull(),
    portalGigId: text("portal_gig_id"),
    portalStudentId: text("portal_student_id"),
    studentEmail: text("student_email"),
    studentName: text("student_name"),
    title: text("title"),
    url: text("url"),
    category: text("category"),
    task: text("task"),
    organization: text("organization"),
    clientName: text("client_name"),
    price: real("price"),
    createdOn: text("created_on"),
    updatedOn: text("updated_on"),
    status: text("status"),
    providerStatus: text("provider_status"),
    auditorStatus: text("auditor_status"),
    comment: text("comment"),
    actionBy: text("action_by"),
    proofUrl: text("proof_url"),
    // The coach's decision; Provider Status is the portal's own QC (7 Nov 2026).
    trainerStatus: text("trainer_status"),
    // The proof link without its host: the key of its quality review (12 Nov 2026).
    proofKey: text("proof_key"),
  },
  (t) => [index("portal_gigs_batch_idx").on(t.batchId, t.portalStudentId)],
);
// Our Quality Member's verdict on each ministry-portal gig before the coach
// approves it there. Found again in each new upload of the gigs sheet by the
// gig's proof link (proof_key), the one cell that never repeats; portal_gig_id
// is the row of the latest sheet that carries that proof.
export const portalGigReviews = sqliteTable(
  "portal_gig_reviews",
  {
    portalGigId: text("portal_gig_id").primaryKey(),
    portalStudentId: text("portal_student_id").notNull(),
    studentId: text("student_id").references(() => students.id),
    studentName: text("student_name"),
    title: text("title"),
    url: text("url"),
    reviewer: text("reviewer")
      .notNull()
      .references(() => users.id),
    assignedBy: text("assigned_by").references(() => users.id),
    assignedAt: text("assigned_at").notNull(),
    status: text("status").notNull().default("Pending"),
    comment: text("comment"),
    reviewedBy: text("reviewed_by").references(() => users.id),
    reviewedAt: text("reviewed_at"),
    proofKey: text("proof_key"),
  },
  (t) => [
    index("portal_gig_reviews_reviewer_idx").on(t.reviewer, t.status),
    index("portal_gig_reviews_student_idx").on(t.portalStudentId),
    uniqueIndex("portal_gig_reviews_proof_key").on(t.proofKey),
  ],
);
// The quality team's decisions and comments on each portal gig, in order, so
// earlier comments are read next to new ones. Kept under the review's proof
// key; a new proof from the student is an entry too.
export const portalGigReviewNotes = sqliteTable(
  "portal_gig_review_notes",
  {
    id: text("id").primaryKey(),
    proofKey: text("proof_key").notNull(),
    portalGigId: text("portal_gig_id"),
    kind: text("kind").notNull(),
    status: text("status"),
    comment: text("comment"),
    author: text("author").references(() => users.id),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("portal_gig_review_notes_key_idx").on(t.proofKey, t.createdAt)],
);
// Where a coordinator stands on an open task, such as having contacted the
// student about a service link the quality team sent back.
export const taskProgress = sqliteTable("task_progress", {
  taskId: text("task_id")
    .primaryKey()
    .references(() => tasks.id),
  status: text("status").notNull(),
  note: text("note"),
  updatedBy: text("updated_by")
    .notNull()
    .references(() => users.id),
  updatedAt: text("updated_at").notNull(),
});
// The quality team's check of a held session's attendance register.
export const attendanceChecks = sqliteTable(
  "attendance_checks",
  {
    sessionId: text("session_id")
      .primaryKey()
      .references(() => sessions.id),
    status: text("status").notNull(),
    note: text("note"),
    checkedBy: text("checked_by")
      .notNull()
      .references(() => users.id),
    checkedAt: text("checked_at").notNull(),
  },
  (t) => [index("attendance_checks_status_idx").on(t.status)],
);
// A problem the quality team reports about a group, sent to Coach Operations,
// Project Operations or both (20 October 2026).
export const qualityReports = sqliteTable(
  "quality_reports",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id),
    audience: text("audience").notNull(),
    description: text("description").notNull(),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: text("created_at").notNull(),
    status: text("status").notNull().default("Open"),
    handledBy: text("handled_by").references(() => users.id),
    handledAt: text("handled_at"),
    handledNote: text("handled_note"),
  },
  (t) => [index("quality_reports_status_idx").on(t.status, t.createdAt)],
);
export const proofImages = sqliteTable(
  "proof_images",
  {
    proofUrl: text("proof_url").primaryKey(),
    sha256: text("sha256"),
    dhash: text("dhash"),
    bytes: integer("bytes"),
    error: text("error"),
    checkedAt: text("checked_at").notNull(),
  },
  (t) => [index("proof_images_sha256_idx").on(t.sha256)],
);
// The staff evaluation at the end of the round (31 December 2026): the cycle,
// who rates whom, the answers, the numbers a manager entered by hand and the
// Quality Lead's decisions. See lib/domain/evaluation.
export const evaluationCycles = sqliteTable("evaluation_cycles", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  status: text("status").notNull().default("Draft"),
  config: text("config"),
  createdBy: text("created_by")
    .notNull()
    .references(() => users.id),
  createdAt: text("created_at").notNull(),
  openedAt: text("opened_at"),
  closedAt: text("closed_at"),
  results: text("results"),
});
export const evaluationAssignments = sqliteTable(
  "evaluation_assignments",
  {
    id: text("id").primaryKey(),
    cycleId: text("cycle_id")
      .notNull()
      .references(() => evaluationCycles.id),
    rateeId: text("ratee_id")
      .notNull()
      .references(() => users.id),
    raterId: text("rater_id")
      .notNull()
      .references(() => users.id),
    relation: text("relation").notNull(),
    rateeClass: text("ratee_class").notNull(),
    overallComment: text("overall_comment"),
    submittedAt: text("submitted_at"),
    updatedAt: text("updated_at"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("evaluation_assignments_pair").on(t.cycleId, t.rateeId, t.raterId),
    index("evaluation_assignments_rater_idx").on(t.raterId, t.cycleId),
    index("evaluation_assignments_ratee_idx").on(t.cycleId, t.rateeId),
  ],
);
export const evaluationAnswers = sqliteTable(
  "evaluation_answers",
  {
    id: text("id").primaryKey(),
    assignmentId: text("assignment_id")
      .notNull()
      .references(() => evaluationAssignments.id),
    questionKey: text("question_key").notNull(),
    rating: integer("rating"),
    comment: text("comment"),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [uniqueIndex("evaluation_answers_question").on(t.assignmentId, t.questionKey)],
);
export const evaluationNumbers = sqliteTable(
  "evaluation_numbers",
  {
    id: text("id").primaryKey(),
    cycleId: text("cycle_id")
      .notNull()
      .references(() => evaluationCycles.id),
    rateeId: text("ratee_id")
      .notNull()
      .references(() => users.id),
    metricKey: text("metric_key").notNull(),
    value: real("value").notNull(),
    note: text("note"),
    enteredBy: text("entered_by")
      .notNull()
      .references(() => users.id),
    enteredAt: text("entered_at").notNull(),
  },
  (t) => [uniqueIndex("evaluation_numbers_metric").on(t.cycleId, t.rateeId, t.metricKey)],
);
export const evaluationDecisions = sqliteTable(
  "evaluation_decisions",
  {
    id: text("id").primaryKey(),
    cycleId: text("cycle_id")
      .notNull()
      .references(() => evaluationCycles.id),
    rateeId: text("ratee_id")
      .notNull()
      .references(() => users.id),
    decision: text("decision").notNull(),
    note: text("note"),
    decidedBy: text("decided_by")
      .notNull()
      .references(() => users.id),
    decidedAt: text("decided_at").notNull(),
  },
  (t) => [uniqueIndex("evaluation_decisions_person").on(t.cycleId, t.rateeId)],
);
