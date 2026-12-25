/**
 * The audit history's action names, as a person reads them (25 December 2026,
 * UI wave, slice "ui-followup").
 *
 * The stored action is what the server wrote and never changes: the
 * operations and program routes write their action code ("session_confirm"),
 * the other routes a phrase ("Join login shown"). The Dashboard's activity log
 * turned the codes into words with its own short list, and the Administration
 * audit list showed the raw code. Both read this list now. A phrase is shown
 * as it is; a code nobody has named yet is shown as words ("session_confirm"
 * would read "Session confirm"), never as the raw code.
 */
export const actionNames: Record<string, string> = {
  // app/api/operations
  contact: "Contact logged",
  group_contact: "Group message logged",
  task: "Action created",
  complete_task: "Action completed",
  task_progress: "Action progress updated",
  engagement: "Risk reviewed",
  lifecycle: "Lifecycle changed",
  student: "Student added",
  student_signin_reset: "Student sign-in reset",
  student_revoke: "Student revoked",
  transfer: "Student transferred",
  group: "Group created",
  group_whatsapp: "Group WhatsApp link saved",
  group_gate: "Weekly group check recorded",
  group_close: "Group closed",
  group_archive: "Group archived",
  session: "Session scheduled",
  session_confirm: "Session confirmed",
  session_unconfirm: "Session confirmation undone",
  session_unavailable: "Marked unavailable",
  session_reschedule: "Group rescheduled",
  session_cancel: "Session cancelled",
  session_check: "Checklist step ticked",
  session_coach: "Coach changed",
  session_done: "Session marked done",
  session_note: "Session feedback written",
  session_attendance: "Attendance taken",
  milestone: "Milestone updated",
  task_bank: "Approved task saved",
  account: "Account added",
  account_request: "Account requested",
  reserve_account: "Account reserved",
  allocate: "Account allocated",
  account_coordinator: "Account assigned",
  account_coordinators: "Accounts handed to coordinators",
  account_students: "Account students changed",
  account_assign: "Account given to a student by hand",
  account_unlock: "Account released",
  account_topup: "Account topped up",
  account_credit_change: "Account credit corrected",
  account_status: "Account state changed",
  account_state: "Account use reported",
  account_problem: "Account problem reported",
  account_order: "Order recorded",
  account_order_status: "Order status changed",
  account_order_cost: "Order cost recorded",
  account_service_status: "Service status changed",
  account_link_sweep: "Accounts linked to eligible students",
  account_repeat_purchases: "Places used for repeat purchases",
  refund_credit: "Credit refunded",
  gig: "Paid service recorded",
  gig_transition: "Service step recorded",
  evidence: "Proof submitted",
  review: "Proof reviewed",
  fx_rate: "Exchange rate drafted",
  fx_rate_approve: "Exchange rate approved",
  fx_apply: "Exchange rate applied",
  case: "Case opened",
  case_transition: "Case updated",
  saved_view: "View saved",
  staff: "Staff record saved",
  policy: "Policy draft created",
  policy_edit: "Policy draft edited",
  policy_transition: "Policy reviewed",
  policy_check: "Policy check run",
  service_qc_review: "Service link decided",
  service_qc_assign: "Reviews assigned",
  evidence_qc_assign: "Proof reviews assigned",
  load_demo_data: "Synthetic pilot loaded",
  demo_refresh: "Demo data refreshed",
  setup: "Workspace set up",
  // app/api/program
  application: "Application registered",
  screen_application: "Application screened",
  admit_application: "Application admitted",
  assign_coach: "Coach assigned",
  assessment: "Assessment created",
  assessment_result: "Assessment result recorded",
  issue_certificate: "Certificate issued",
  post_program_outcome: "Outcome recorded",
  withdrawal_decision: "Withdrawal decision recorded",
  complete_session: "Session completed",
  bulk_classification: "Students reclassified in bulk",
  bulk_group_owner: "Group handed over",
  bulk_tasks: "Actions created in bulk",
  track: "Track saved",
  report_definition: "Ministry report format drafted",
  approve_report_definition: "Ministry report format approved",
  // Written by the system or by an upload
  portal_coaches_upload: "Portal coaches sheet uploaded",
  account_link: "Account linked to a student",
  account_freed_graduated: "Account place freed: the student graduated",
  account_place_released_unused: "Unused account place released",
};

/** The English words for a stored action: its name, the phrase as stored, or the code as words. */
export function actionName(action: unknown): string {
  const code = String(action ?? "").trim();
  if (!code) return "—";
  if (actionNames[code]) return actionNames[code];
  if (!/^[a-z0-9_]+$/.test(code)) return code;
  const words = code.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}
