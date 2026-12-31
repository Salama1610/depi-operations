"use client";
import { LanguageToggle, useDir, useLocale, useT } from "@/lib/i18n/context";
import { riskReasonText, storedTitle } from "@/lib/i18n/stored-title";
import {
  ControlCenter,
  ReportsPanel,
  NotificationCenter,
  GlobalSearch,
  RetentionPanel,
} from "./control-center";
import { ProgramFlow } from "./program-flow";
import { WeeklyProgress } from "./weekly-progress";
import { CasesRegister, FollowupState, LocalSearch, openModuleEvent } from "./followup-ui";
import { caseIsOverdue, failureText } from "@/lib/domain/followup-lists";
import { actionName } from "@/lib/domain/action-names";
import { acceptedServicePlatforms, buysServices } from "@/lib/domain/service-links";
import { accountPlaces } from "@/lib/domain/account-places";
import { filterServiceRows, followsServiceRow, rowCoordinator, rowSupervisor, seesEveryServiceRow } from "@/lib/domain/service-rows";
import { NONE, accountNeeds, dialogBody, fromPick, moneySubmitLabel, orderCostBody, shareOutReviewers, signedUsd, toPick, unlinkedAccounts, waitingWithoutReviewer } from "@/lib/domain/money-actions";
import { AccountSignIn, AccountTabs, LinkSweep, MoneySubmit, Phrase, RefundSummary, RepeatPurchases, ShareOutEvenly, SignedAmount } from "./money-actions";
import { RowActions, type RowAction } from "@/components/row-actions";
import { accountReviewRows, reviewColumns, reviewDropdowns, reviewHowTo, reviewInputColumns, studentColumns, studentServiceRows } from "@/lib/domain/account-review";
import { PortalView } from "./portal-view";
// The dashboard and its charts load only when someone opens it.
const Dashboard = lazy(() => import("./dashboard").then((m) => ({ default: m.Dashboard })));
const RoundReport = lazy(() => import("./round-report").then((m) => ({ default: m.RoundReport })));
const RoundPayments = lazy(() => import("./round-payments").then((m) => ({ default: m.RoundPayments })));
const TeamActivity = lazy(() => import("./team-activity").then((m) => ({ default: m.TeamActivity })));
const FeedbackReview = lazy(() => import("./feedback-review").then((m) => ({ default: m.FeedbackReview })));
const QualityReports = lazy(() => import("./quality-reports").then((m) => ({ default: m.QualityReports })));
const AttendanceCheck = lazy(() => import("./attendance-check").then((m) => ({ default: m.AttendanceCheck })));
const PortalQc = lazy(() => import("./portal-qc").then((m) => ({ default: m.PortalQc })));
const CoachAvailability = lazy(() => import("./coach-availability").then((m) => ({ default: m.CoachAvailability })));
import { SearchableSelect } from "@/components/searchable-select";
import { Progress } from "@/components/ui/progress";
import { GraduationDots } from "./today";
import { FeedbackAlertCard, FeedbackScore, FeedbackView } from "./feedback-view";
import { CoachProgress } from "./coach-progress";
import { CoachGigs, CoachGigsNotice } from "./coach-gigs";
import { QualityTabs } from "./quality-tabs";
// The review lanes and the Lead desk strip (31 December 2026, the private version).
import { QualityLanes } from "./quality-lanes";
import { laneTabs, seesCoachStanding, serviceLaneStats } from "@/lib/domain/quality-lanes";
import { oldProofsToAct, qualityTabs } from "@/lib/domain/quality-view";
import { AccountsSheetUpload } from "./accounts-sheet";
import { PortalCoaches } from "./portal-coaches";
import { PortalFreshness } from "./data-freshness";
import { BuyNext } from "./buy-next";
import { OrderBoard, ServiceViews } from "./order-board";
import { releaseForm } from "@/lib/domain/order-board";
import { Opportunities } from "./opportunities";
import { Inbox } from "./inbox";
import { HomeSwitch, type HomesContext } from "./homes/index";
import { AttendanceToggle, FilteredEmpty, GroupsEmpty, HomeContactButtons, SessionFigureButton, SortedGroups, StudentExtras, TaskFlags, WorkQueue } from "./people-ui";
import { figureIsOn, figureTarget, listedTotals, primaryStep, servicesSummary, studentFilterOptions, taskIsLate } from "@/lib/domain/people-ui";
import { scoreOf } from "@/lib/domain/feedback";
import { badgeColour, cueTone, percentLevel, statusLevel } from "@/lib/domain/levels";
import { holdsPrivateAccess, PRIVATE_SITE } from "@/lib/private-version";
import { contactShares, type ContactShares } from "@/lib/domain/weekly-contact";
import { coachPayout, coachRates } from "@/lib/domain/payouts";
import { isOnlyCoach, isQualityOnly, keepsAccounts as keepsClientAccounts, sectionsFor, seesServiceQueue, tabsFor } from "@/lib/domain/access";
import { checklistState, confirmOpensAt, confirmWindowOpen, sessionChecklist, type ChecklistItem } from "@/lib/domain/session-checklist";
import { Suspense, lazy, startTransition, useDeferredValue, useMemo, useRef, useState, useEffect } from "react";
import { safeHref } from "@/lib/safe-href";
import { ShellNav, SkipLink, useTabChange } from "./shell-nav";
import { WhyChip } from "./why-chip";
import { WhoSeesWhat } from "./who-sees-what";
import { exportModuleFor, mainContentId, showsPageToolbar, toastPosition } from "@/lib/ui/shell";
import { StateView } from "@/components/state-view";
import { FilePicker } from "@/components/file-picker";
import {
  Home,
  CheckCheck,
  Users,
  Layers,
  CalendarDays,
  CalendarClock,
  BriefcaseBusiness,
  Banknote,
  Activity,
  FileText,
  Files,
  ShieldCheck,
  ClipboardCheck,
  ClipboardList,
  TriangleAlert,
  Lock,
  Unlock,
  Link2,
  Flag,
  ChartNoAxesCombined,
  Settings2,
  Search,
  Bell,
  LogOut,
  Plus,
  ArrowUpRight,
  ArrowRight,
  ChevronRight,
  ChevronLeft,
  Phone,
  Mail,
  MessageCircle,
  CalendarRange,
  WalletCards,
  GraduationCap,
  Clock3,
  Copy,
  Eye,
  EyeOff,
  CheckCircle2,
  XCircle,
  X,
  AlertTriangle,
  Upload,
  Download,
  Filter,
  MessageSquare,
  Paperclip,
  ExternalLink,
  RefreshCw,
  LockKeyhole,
  Check,
  LayoutDashboard,
  MessageSquareText,
  ShoppingCart,
  CreditCard,
} from "lucide-react";
import {
  SidebarProvider,
  Sidebar,
  SidebarHeader,
  SidebarFooter,
  SidebarInset,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { Toaster } from "@/components/ui/sonner";
import { toast } from "sonner";
import {
  roles,
  rejectionCodes,
  can,
  policy as baselinePolicy,
  controlledPlatforms,
  dataTransferRoles,
} from "@/lib/domain/rules";
import { readSheet, toCSV, toWorkbook, toXLSX } from "@/lib/spreadsheet";
import { useLiveReload } from "@/lib/use-live-reload";
import { buildWorkspaceIndex, rememberDates } from "@/lib/workspace-index";
import { guessKeyColumn, guessMapping, normalizePhone } from "@/lib/domain/sheet-mapping";
import { whatsappInvite } from "@/lib/domain/whatsapp";
import { sessionEnded } from "@/lib/domain/session-time";
import { matchTeamsAttendance } from "@/lib/domain/teams-attendance";
import { creatableImportKinds, importKindFor } from "@/lib/domain/import-kinds";
import { sumPortalFigures, graduateSplit } from "@/lib/domain/portal-figures";
import { groupsHeldBy, studentTotals, studentsOfGroups } from "@/lib/domain/assigned-students";
import { submissionComplete } from "@/lib/domain/service-links";
import { GroupId, groupLabel } from "./group-tag";

/** Runs a job now, or once more after the run in progress: many asks while one runs become a single further run. */
function coalesced() {
  let running = false;
  let again = false;
  return async function run(job: () => Promise<void>) {
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      do {
        again = false;
        await job();
      } while (again);
    } finally {
      running = false;
    }
  };
}
type Row = Record<string, any>;
// Actions on a session or a group's staff: the page shows their result from a
// small read of those lists; the whole workspace follows a little later, once.
const sessionActions = new Set([
  "session",
  "session_confirm",
  "session_unavailable",
  "session_unconfirm",
  "session_reschedule",
  "session_cancel",
  "session_check",
  "session_coach",
  "session_done",
  "session_note",
  "session_attendance",
  "group_whatsapp",
  "group_coach",
  "group_coach_remove",
  "bulk_group_owner",
]);
const nav = [
  ["home", "Overview", Home],
  ["dashboard", "Dashboard", LayoutDashboard],
  ["round-report", "Post-round report", FileText],
  ["round-payments", "Round payments", Banknote],
  ["team-activity", "Team activity", Activity],
  ["program", "Program flow", Flag],
  ["work", "My work", CheckCheck],
  ["weekly", "Weekly progress", CalendarRange],
  ["students", "Students", Users],
  ["progress", "Student progress", GraduationCap],
  ["groups", "Groups", Layers],
  ["sessions", "Sessions", CalendarDays],
  ["coaches", "Coach availability", CalendarClock],
  ["accounts", "Accounts", WalletCards],
  ["service-operations", "Service operations", ShoppingCart],
  ["gigs", "Services", BriefcaseBusiness],
  ["opportunities", "Opportunities", ExternalLink],
  ["portal", "Gigs portal view", Files],
  ["portal-qc", "Portal gigs QC", ClipboardCheck],
  ["coach-gigs", "Gigs", ClipboardList],
  ["quality", "Quality review", ShieldCheck],
  ["feedback-review", "Feedback review", MessageSquareText],
  ["attendance-check", "Attendance check", ClipboardList],
  ["quality-reports", "Problem reports", TriangleAlert],
  ["cases", "Cases", Flag],
  ["reports", "Reports", ChartNoAxesCombined],
  ["administration", "Administration", Settings2],
] as const;
/** Where students take paid work. One spelling each, so an order number is unique per platform. */
const gigPlatforms = ["Khamsat", "Mostaql", "Kafeel", "Nafezly", "Upwork", "Fiverr", "Freelancer", "Freelance Yard", "Other"];
// Recording gigs and their screenshots ended on 12 November 2026: gigs and
// graduation come from the portal sheets, and the only upload left is an
// order's POH. Gigs already recorded stay readable, and their reviews open.
const retiredGigActions = new Set(["gig", "evidence", "gig_transition"]);
/** What can be wrong with a client account (16 November 2026). */
const accountProblems = ["Not working", "Revoked by the marketplace", "Other problem"];
/** How money is paid into a client account. */
const paymentMethods = ["Card", "Bank transfer", "InstaPay", "Vodafone Cash", "Other"];
const moduleAction: Row = {
  students: "student",
  groups: "group",
  sessions: "session",
  gigs: "gig",
  cases: "case",
  work: "task",
  administration: "staff",
};
const titles: Row = {
  contact: "Log student contact",
  task: "Create next action",
  student: "Add student",
  group: "Create group",
  session: "Schedule session",
  session_reschedule: "Reschedule session",
  session_cancel: "Cancel session",
  session_unavailable: "I can't attend this session",
  session_note: "Your feedback on this session",
  account_request: "Request a client account",
  account: "Add client account",
  reserve_account: "Reserve eligible account",
  allocate: "Allocate account",
  gig: "Record a paid service",
  gig_transition: "Record client activity",
  evidence: "Submit evidence",
  review: "Review evidence",
  case: "Open a case",
  case_transition: "Update case",
  engagement: "Review engagement status",
  lifecycle: "Update lifecycle status",
  student_revoke: "Revoke or restore a student",
  student_signin_reset: "Reset the student's sign-in",
  account_order_status: "Update the order",
  account_service_status: "Service status",
  student_services_submit: "Submit service links for this student",
  staff: "Manage staff access",
  account_topup: "Record a top-up or payment",
  account_credit_change: "Change the amount in the account",
  account_problem: "Report a problem with the account",
  account_students: "Change the account's students",
  account_coordinators: "Change the account's coordinators",
  account_coordinator: "Assign to a coordinator",
  session_coach: "Change the coach for one session",
  group_contact: "Log a group message",
  session_attendance: "Take attendance",
  milestone: "Update coaching milestone",
  transfer: "Transfer student",
  task_bank: "Add approved controlled task",
  group_gate: "Record weekly group gate",
  fx_rate: "Create FX rate draft",
  fx_rate_approve: "Approve FX rate",
  fx_apply: "Apply approved FX conversion",
  policy: "Create policy draft",
  policy_edit: "Edit policy draft",
  account_status: "Change account status",
  account_signin: "Sign-in details",
  account_state: "Update the account's status",
  account_unlock: "Remove the assignment",
  account_assign: "Change the assignment",
  refund_credit: "Refund account credit",
  policy_transition: "Progress policy review",
  group_close: "Close group",
  service_qc_review: "Review student service link",
  bulk_group_owner: "Change coordinator",
  group_coach: "Change the group's coach",
  group_coach_remove: "Remove the group's coach",
  group_whatsapp: "WhatsApp group link",
};
const actionCopy: Row = {
  contact: "Record a conversation that already happened this week: a short comment, its outcome and the next step. No screenshot needed.",
  task: "A follow-up step you commit to do for this student, with an owner and a due date. Nothing has happened yet.",
  allocate: "Eligibility and account reuse are checked before allocation. Once assigned, the group's coordinator gets a task to place the order within two days, and the student's page shows that a client will order the service.",
  task_bank: "An approved task is a ready-made service order (platform, what to order and its value) that coordinators pick when they request a client account, so every request matches something Project Operations approved.",
  review: "Record a decision and clear correction guidance.",
  gig_transition:
    "Attach a screenshot of this activity before progressing the service.",
  staff: "Access changes take effect immediately and are audited.",
  evidence: "Only completed, paid services can enter the review pipeline.",
  gig: "Record the service once it is paid. Its delivery and payment screenshots go straight into review.",
  session:
    "Sessions follow the group delivery model, approved duration and coach-assignment controls.",
  session_reschedule:
    "Rescheduling moves the whole group from this session on. It needs a reason, and the coordinator and coach confirm the new times again.",
  session_cancel:
    "Cancelled sessions remain in the operational history and require a reason.",
  session_note:
    "Coach Operations and Project Operations read this, with your name. Coaches and students do not see it.",
  session_unavailable:
    "Project Operations, Coach Operations and the group's supervisor are notified at once so the session can be covered or moved.",
  service_qc_review:
    "One link at a time. Approve a correct link, or reject it with a clear comment for the student.",
  bulk_group_owner:
    "The group and its students move to the coordinator you choose. The change is audited.",
  group_coach_remove:
    "From the day you choose, the group's sessions have no coach until you name one. Sessions before it keep the coach who held them, and the coach stops seeing the group's students once they have no session left in it.",
  group_coach:
    "Every session from the day you choose to the end moves to the new coach. Sessions before it keep the coach who held them. You can still change one session's coach on its own from Sessions.",
  group_whatsapp:
    "Paste the group's WhatsApp invite link (in WhatsApp: group info → Invite via link → Copy link). It opens in one tap from the group's card.",
};
const formatDay = rememberDates((v: string, locale: string) =>
  new Date(v).toLocaleDateString(locale === "ar" ? "ar-EG-u-nu-latn" : "en-GB", {
    day: "numeric",
    month: "short",
  }),
);
const today = () => new Date().toISOString().slice(0, 10);
/**
 * An Egyptian mobile as "01xxxxxxxxx", whether it was stored with the leading
 * zero, without it (Excel drops it) or in the +20 form; the first number when
 * a cell holds two. Null for anything that is not a mobile.
 */
const mobileOf = (phone: unknown) => {
  const first = String(normalizePhone(phone)).split("/")[0].trim();
  return /^01\d{9}$/.test(first) ? first : null;
};
const moneyFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const programDayFormat = new Intl.DateTimeFormat("en", {
  timeZone: "Africa/Cairo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const programDay = (value: Date = new Date()) => {
  const parts = programDayFormat.formatToParts(value);
  const part = (type: string) =>
    parts.find((item) => item.type === type)?.value || "";
  return `${part("year")}-${part("month")}-${part("day")}`;
};
const cairoWeekday = rememberDates((iso: string) => new Date(iso).toLocaleDateString("en-US", { weekday: "long", timeZone: "Africa/Cairo" }));
const cairoTime = rememberDates((iso: string, locale: string) =>
  new Date(iso).toLocaleTimeString(locale === "ar" ? "ar-EG-u-nu-latn" : "en-GB", { hour: "numeric", hour12: true, minute: "2-digit", timeZone: "Africa/Cairo" }),
);
const cairoClock = rememberDates((iso: string) => {
  const d = new Date(new Date(iso).toLocaleString("en-US", { timeZone: "Africa/Cairo" }));
  return d.getHours() * 60 + d.getMinutes();
});
const cairoDayOf = rememberDates((iso: string) => programDay(new Date(iso)));
/** The end of the programme week (Friday to Thursday, Cairo): the coming Thursday, end of day. */
/** An instant as the browser's wall time, which is what a datetime-local field shows and sends back. */
const localInput = (value?: string | number | Date) => {
  const d = value ? new Date(value) : new Date();
  if (Number.isNaN(d.getTime())) return "";
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const weekDue = () => {
  const day = new Date(programDay() + "T12:00:00Z");
  day.setUTCDate(day.getUTCDate() + ((4 - day.getUTCDay() + 7) % 7));
  return day.toISOString().slice(0, 10) + "T23:59";
};
const weeklyGateChecks = [
  "Current statuses recorded",
  "Next action and due date",
  "Contacted this week",
  "Account duplicate controls passed",
  "Rejected evidence has correction owner",
  "At Risk and Critical intervention owner",
  "Supervisor exception review complete",
];
// Stored review states keep their names; people always read Approved or Rejected.
const shownStatus: Record<string, string> = { Locked: "Approved", Lock: "Approved", "Needs Correction": "Rejected", "Coordinator L1": "Coordinator check" };

/**
 * A coloured status pill, all the same size: green when good, amber to watch,
 * red when something is wrong, grey for no data. Confirmations, attendance and
 * feedback all use it, so the same colour means the same thing everywhere.
 */
function Cue({ tone, children, title }: { tone: "ok" | "warn" | "bad" | "info"; children: React.ReactNode; title?: string }) {
  return <span className={"cue is-" + tone} title={title}>{children}</span>;
}
/**
 * A percentage: 80% and up is good, 60-79% to watch, below 60% a problem.
 * The cut-offs are the app's one pair (lib/domain/levels.ts, 25 December 2026).
 */
const rateTone = (pct: number | null) => cueTone[percentLevel(pct)];
const pctOf = (a: number, b: number) => (b ? Math.round((100 * a) / b) : null);

// The colour comes from the app's one table of statuses (lib/domain/levels.ts,
// 25 December 2026), by the stored value. It used to come from English words
// found inside the value, which made "Non-Graduate Closed" green.
function Badge({ value }: { value: any }) {
  const t = useT();
  return (
    <span className={"badge " + badgeColour[statusLevel(value)]}>
      {typeof value === "string" ? t(shownStatus[value] || value) : value}
    </span>
  );
}
// Filters on the Services page. "Uploaded" is when the student last sent the
// link (a corrected link counts from its new upload).
const serviceFilterDefaults: Row = { state: "Pending", student: "All", platform: "All", track: "All", group: "All", coordinator: "All", supervisor: "All", reviewer: "All", age: "All", automatic: "All", corrections: "All", uploaded: "All", from: "", to: "", sort: "waiting" };
const submissionFilterDefaults: Row = { state: "All", track: "All", group: "All", coordinator: "All", supervisor: "All", approved: "All", platform: "All", lifecycle: "All", uploaded: "All", from: "", to: "", sort: "follow-up" };
/** How many filters narrow the list, for the "Clear filters" button. */
const narrowing = (value: Row, defaults: Row) =>
  Object.keys(defaults).filter((k) => !["sort", "from", "to"].includes(k) && value[k] !== defaults[k]).length;
/** The viewer's calendar day for a time, as YYYY-MM-DD. */
const localDay = (at: string | number) => {
  const d = new Date(at);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
/** Whether an upload falls in the chosen period. Nothing uploaded never matches a period. */
function uploadedIn(at: string | undefined, f: Row) {
  if (f.uploaded === "All") return true;
  if (!at || Number.isNaN(Date.parse(at))) return false;
  const day = localDay(at);
  if (f.uploaded === "custom") return (!f.from || day >= f.from) && (!f.to || day <= f.to);
  return day >= localDay(Date.now() - Number(f.uploaded) * 86400000);
}
const uploadedOptions = [
  { value: "All", label: "Any time" },
  { value: "0", label: "Today" },
  { value: "6", label: "Last 7 days" },
  { value: "29", label: "Last 30 days" },
  { value: "custom", label: "Choose dates" },
];
function Pick({
  value,
  onChange,
  options,
  label,
  bare = false,
  disabled = false,
}: {
  value: string;
  onChange: (s: string) => void;
  options: (string | { value: string; label: string })[];
  label: string;
  /** Inside a form field that already shows the label. */
  bare?: boolean;
  disabled?: boolean;
}) {
  const t = useT();
  // The name of the filter is always visible. With only the chosen value
  // shown, a row of filters all read "All" and nobody could tell which was
  // which. A form field has its own label, so it shows none here.
  return (
    <span className="pick-field">
      {!bare && <span className="pick-label">{label}</span>}
      <SearchableSelect
        value={value}
        onChange={onChange}
        disabled={disabled}
        label={label}
        placeholder={bare ? t("Choose") : label}
        className="pick"
        options={options.map((o) => {
          const a = typeof o === "string" ? { value: o, label: o } : o;
          return { value: a.value, label: t(a.label) };
        })}
      />
    </span>
  );
}
function Empty({
  title = "Nothing waiting here",
  text = "Records will appear as your team progresses through the workflow.",
}) {
  const t = useT();
  return (
    <div className="empty">
      <CheckCircle2 size={30} />
      <h3>{t(title)}</h3>
      <p>{t(text)}</p>
    </div>
  );
}
function saveBlob(bytes: any, name: string, type: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([bytes], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
/** The module a path points at: "/" is the overview, "/students" is students. */
/** Pages that were folded into another: evidence now lives on each gig. */
const movedModules: Record<string, string> = { evidence: "gigs" };
function moduleFromPath(pathname: string) {
  const raw = pathname.replace(/^\/+|\/+$/g, "").split("/")[0];
  const segment = movedModules[raw] || raw;
  return segment && nav.some(([id]) => id === segment) ? segment : "home";
}

/** Readable names for the policy settings. */
const policyLabels: Record<string, string> = {
  contactDays: "Contact interval (days)",
  coachHours: "Coach review SLA (hours)",
  l1Hours: "Coordinator L1 SLA (hours)",
  qualityHours: "Quality review SLA (hours)",
  correctionDays: "Correction window (days)",
  failedAttempts: "Failed contact attempts",
  failedWindowDays: "Attempt window (days)",
  target: "Graduation target (%)",
  minGig: "Minimum service value (USD)",
  gigCount: "Qualifying service count",
  minTotal: "Minimum total (USD)",
  largeGig: "Large-service threshold (USD)",
  riskAttendance: "At Risk attendance (%)",
  criticalAttendance: "Critical attendance (%)",
  journeyDelayedLag: "Delayed journey lag",
  journeyCriticalLag: "Critical journey lag",
  milestoneWeek1: "Week 1 milestone",
  milestoneWeek2: "Week 2 milestone",
  milestoneWeek3: "Week 3 milestone",
  milestoneWeek4: "Week 4 milestone",
  milestoneWeek5: "Week 5 milestone",
  milestoneWeek6: "Week 6 milestone",
  milestoneWeek7: "Week 7 milestone",
  milestoneWeek8: "Week 8 milestone",
  regularSessionCount:
  "Regular session count",
  industrySessionCount:
  "Industry session count",
  sessionMinutes:
  "Session duration (minutes)",
};
/** Modules whose existing records a spreadsheet may modify (see /api/import). */
const updatableModules = ["students", "groups", "accounts"];
/** The sheets the import takes, by name a person reads. */
const importKinds: Record<string, string> = {
  staff: "Staff", students: "Students", groups: "Groups", contacts: "Contacts", tasks: "Tasks", sessions: "Sessions",
  attendance: "Attendance", task_bank: "Approved tasks", accounts: "Client accounts", requests: "Client account requests",
  gigs: "Paid services", evidence: "Service proof", cases: "Cases", applications: "Applications", assessments: "Assessments",
  assessment_results: "Assessment results", withdrawals: "Withdrawals", post_program_outcomes: "Post-programme outcomes",
};

export default function Operations({ module: initialModule }: { module: string }) {
  const t = useT();
  const locale = useLocale();
  const dir = useDir();
  const fmt = (v: string) => (v ? formatDay(v, locale) : t("Not recorded"));
  // A day and time in the reader's language, Cairo time, 12-hour.
  const moment = (v?: string) =>
    v ? new Date(v).toLocaleString(locale === "ar" ? "ar-EG-u-nu-latn" : "en-GB", { timeZone: "Africa/Cairo", day: "numeric", month: "short", year: "numeric", hour: "numeric", hour12: true, minute: "2-digit" }) : "";
  // Which module is showing is client state, not a route. The sidebar used to
  // be plain links, so every click reloaded the page and re-fetched the whole
  // workspace. Now a click changes the address bar and this state; the data
  // already in memory is reused, and a fresh load happens only on a real
  // reload. Back and forward still work through popstate.
  const [module, setModule] = useState(movedModules[initialModule] || initialModule);
  useEffect(() => {
    const onPop = () => setModule(moduleFromPath(window.location.pathname));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  function goTo(id: string, event?: React.MouseEvent) {
    if (event && (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0)) return;
    event?.preventDefault();
    const href = id === "home" ? "/" : "/" + id;
    if (window.location.pathname !== href) window.history.pushState(null, "", href);
    setModule(id);
    // A filter or search belongs to the page it was set on.
    setFilter("All");
    setSearch("");
    window.scrollTo({ top: 0 });
  }
  const [data, setData] = useState<Row | null>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [search, setSearch] = useState(""),
    [filter, setFilter] = useState("All"),
    [page, setPage] = useState(1),
    // The Service links page's second list (each student's status) pages on its own.
    [statusPage, setStatusPage] = useState(1),
    [registersPage, setRegistersPage] = useState(1),
    [svcPage, setSvcPage] = useState(1),
    [svcGigPage, setSvcGigPage] = useState(1),
    [attendancePage, setAttendancePage] = useState(1),
    [selected, setSelected] = useState<Row | null>(null),
    [modal, setModal] = useState<Row | null>(null),
    [form, setForm] = useState<Row>({}),
    [busy, setBusy] = useState(false),
    [formError, setFormError] = useState(""),
    [notifications, setNotifications] = useState(false),
    [importOpen, setImportOpen] = useState(false),
    [importModule, setImportModule] = useState("students"),
    [importMode, setImportMode] = useState<"create" | "update">("create"),
    [sheetHeaders, setSheetHeaders] = useState<string[]>([]),
    [importMapping, setImportMapping] = useState<Row>({}),
    [importKey, setImportKey] = useState("national_id"),
    [mappingFields, setMappingFields] = useState<string[]>([]),
    [mappingKeys, setMappingKeys] = useState<string[]>([]),
    [savedMappings, setSavedMappings] = useState<Row[]>([]),
    [mappingName, setMappingName] = useState(""),
    [importRows, setImportRows] = useState<Row[]>([]),
    [preview, setPreview] = useState<Row | null>(null),
    [importId, setImportId] = useState(""),
    [serviceFilters, setServiceFilters] = useState<Row>(serviceFilterDefaults),
    [submissionFilters, setSubmissionFilters] = useState<Row>(submissionFilterDefaults),
    // The Students list by services: how many uploaded, approved, rejected.
    [studentServices, setStudentServices] = useState<Row>({ uploaded: "All", approved: "All", rejected: "All" }),
    [moreFilters, setMoreFilters] = useState<Row>({}),
    [saved, setSaved] = useState<string[]>([]),
    [checklistFor, setChecklistFor] = useState<string | null>(null),
    // The passwords this person may see on the Accounts list, by account id.
    [accountSecrets, setAccountSecrets] = useState<Record<string, { username: string; password: string }> | null>(null),
    // A ready message for the group's WhatsApp: the session confirmation or
    // the feedback request. The app cannot post to WhatsApp, so the
    // coordinator copies it and opens the group.
    [groupMessage, setGroupMessage] = useState<Row | null>(null),
    [feedbackFor, setFeedbackFor] = useState<string | null>(null),
    [sessionNotesPage, setSessionNotesPage] = useState(1),
    [sessionTab, setSessionTab] = useState("schedule"),
    [svcFilters, setSvcFilters] = useState<Row>({ q: "", status: "All", coordinator: "All", supervisor: "All", group: "All", platform: "All" }),
    [boughtFilters, setBoughtFilters] = useState<Row>({ q: "", status: "All", coordinator: "All", where: "All" }),
    [accountFilters, setAccountFilters] = useState<Row>({ platform: "All", status: "All", request: "Open", ledger: "All", coordinator: "All", owner: "All", linked: "All", word: "All", sort: "platform" }),
    [insightFilters, setInsightFilters] = useState<Row>({
      group: "All", coach: "All", from: "", to: "", absentOnly: false,
      month: new Date().toISOString().slice(0, 7), payee: "Coaches",
    }),
    [sessionFilters, setSessionFilters] = useState<Row>({ day: "All", time: "All" }),
    // The training provider (YAT, HRV, EUI…) shown on Students, Groups and
    // Sessions; one choice carries across the three pages.
    [providerFilter, setProviderFilter] = useState("All"),
    // The schedule shows one programme week at a time: 0 is this week.
    [sessionWeek, setSessionWeek] = useState(0),
    [joinLogin, setJoinLogin] = useState<Row | null>(null),
    [joinLeft, setJoinLeft] = useState(0),
    [joinShowPassword, setJoinShowPassword] = useState(false),
    [joinEdit, setJoinEdit] = useState<Row | null>(null);
  // A join login is shown for a minute, then forgotten.
  useEffect(() => {
    if (!joinLogin) return;
    setJoinLeft(60);
    setJoinShowPassword(false);
    const tick = setInterval(() => setJoinLeft((n) => Math.max(0, n - 1)), 1000);
    const timer = setTimeout(() => setJoinLogin(null), 60000);
    return () => {
      clearTimeout(timer);
      clearInterval(tick);
    };
  }, [joinLogin]);
  async function showJoinLogin(r: Row, kind: "coach" | "coordinator") {
    setBusy(true);
    try {
      const res = await fetch("/api/join-accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reveal", kind, group_id: r.group_id }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || t("Request failed"));
      setJoinLogin({ ...body, kind, group_id: r.group_id, provider: groups.find((g) => g.id === r.group_id)?.provider, link: groups.find((g) => g.id === r.group_id)?.session_link, title: r.title, starts_at: r.starts_at });
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  }
  // After an action the workspace reloads in the background: the action is
  // done once the server has saved it, so the buttons free up at once instead
  // of waiting for the whole workspace (megabytes for programme-wide staff).
  // Reloads asked for while one runs become one more reload after it, so the
  // page ends on the latest data without loading it once per click.
  const [reloadQueue] = useState(coalesced);
  const refreshSoon = () => void reloadQueue(refresh);
  // After a session or group action only what it changed is read, at once;
  // other tabs catch up with one whole reload 20 seconds after the last such
  // action, so marking several sessions does not reload the workspace each
  // time (4 November 2026).
  const [sessionsQueue] = useState(coalesced);
  const [fullReload] = useState(() => ({ timer: undefined as ReturnType<typeof setTimeout> | undefined }));
  const latestRefreshSoon = useRef(refreshSoon);
  useEffect(() => {
    latestRefreshSoon.current = refreshSoon;
  });
  async function refreshSessions() {
    try {
      const v = await (await fetch("/api/operations?part=sessions")).json();
      if (v.error) return;
      const { groupRows, ...lists } = v;
      const fresh = new Map<string, Row>((groupRows || []).map((g: Row) => [g.id, g]));
      startTransition(() => {
        setData((current: Row | null) =>
          current ? { ...current, ...lists, groups: (current.groups || []).map((g: Row) => ({ ...g, ...fresh.get(g.id) })) } : current,
        );
      });
    } catch {
      // The whole reload below brings them.
    }
  }
  const afterAction = (action?: string) => {
    if (!action || !sessionActions.has(action)) {
      refreshSoon();
      return;
    }
    void sessionsQueue(refreshSessions);
    clearTimeout(fullReload.timer);
    fullReload.timer = setTimeout(() => latestRefreshSoon.current(), 20000);
  };
  // The workspace opens without every contact and without the service links,
  // which only some pages show (see GET /api/operations): the Quality page
  // and the account form load the service links when they open, and a
  // student's sheet loads that student's own. Lists already loaded are read
  // again with each refresh, so they never fall behind the rest.
  const [serviceParts, setServiceParts] = useState<Row | null>(null);
  const [studentParts, setStudentParts] = useState<Row | null>(null);
  const [weeklyParts, setWeeklyParts] = useState<Row | null>(null);
  async function loadWeekly() {
    try {
      const v = await (await fetch("/api/operations?part=weekly")).json();
      if (v.error) throw new Error(v.error);
      setWeeklyParts(v);
    } catch (e: any) {
      // Weekly progress says it could not load, with a retry, instead of
      // "Loading…" until the next refresh (25 December 2026). Parts already
      // loaded stay on screen; the next refresh tries again either way. The
      // server's sentence is shown as it is; a broken answer gets a plain one.
      setWeeklyParts((current) => (current && !current.loadError ? current : { loadError: failureText(e) }));
    }
  }
  // A link inside a tab (openModule in app/followup-ui.tsx) opens another tab
  // through goTo, so the search and filter are reset as from the sidebar.
  useEffect(() => {
    const onOpen = (e: Event) => {
      e.preventDefault();
      goTo(String((e as CustomEvent).detail));
    };
    window.addEventListener(openModuleEvent, onOpen);
    return () => window.removeEventListener(openModuleEvent, onOpen);
  }, []);
  async function loadServiceLinks() {
    try {
      const v = await (await fetch("/api/operations?part=service-links")).json();
      if (!v.error) setServiceParts(v);
    } catch {
      // The page keeps showing that the links are loading; the next refresh tries again.
    }
  }
  async function loadStudentParts(id: string) {
    try {
      const v = await (await fetch("/api/operations?student=" + encodeURIComponent(id))).json();
      if (!v.error) setStudentParts(v);
    } catch {
      // As above.
    }
  }
  async function refresh() {
    try {
      setError("");
      const r = await fetch("/api/operations?lite=1");
      const d = await r.json();
      if (d.error) throw Error(d.error);
      // New data redraws the page; a reload in the background gives way to
      // whatever the person is doing. The first load shows at once.
      if (data) startTransition(() => setData(d));
      else setData(d);
      if (serviceParts) void loadServiceLinks();
      if (weeklyParts) void loadWeekly();
      if (selected?.id) void loadStudentParts(selected.id);
    } catch (e: any) {
      // A reload that fails while the page already shows the workspace keeps
      // the page as it is and says so, rather than wiping it (12 November
      // 2026): a laptop waking from sleep often drops the first request.
      if (data) toast.error(t("Could not refresh. What you see may be a few minutes old."), { id: "refresh-failed" });
      else setError(e.message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    refresh();
    setSaved(JSON.parse(localStorage.getItem("depi-saved-filters") || "[]"));
  }, []);
  // A page left open keeps up with everyone's work, not only the user's own:
  // every tab and the overview reload on return to the page and every five
  // minutes while it is in view (2 November 2026). The latest refreshSoon is
  // called each time, so loaded service links and the open student reload too.
  useLiveReload(refreshSoon);
  useEffect(() => setPage(1), [search, filter, module]);
  // The box shows each letter at once; the page's lists follow a moment later,
  // without redrawing the whole page on every keystroke (12 November 2026).
  const searchQuery = useDeferredValue(search);
  const needsServiceLinks = module === "quality" || modal?.action === "account_assign";
  useEffect(() => {
    if (needsServiceLinks && data?.lite && !serviceParts) void loadServiceLinks();
  }, [needsServiceLinks, data?.lite, serviceParts]);
  useEffect(() => {
    if (module === "weekly" && data?.lite && !weeklyParts) void loadWeekly();
  }, [module, data?.lite, weeklyParts]);
  useEffect(() => {
    if (selected?.id && data?.lite) void loadStudentParts(selected.id);
  }, [selected?.id, data?.lite]);
  const d = data || {};
  // Lookups over the lists, built once each time the data arrives.
  const index = useMemo(() => buildWorkspaceIndex(data || {}), [data]);
  const marksOf = (sessionId: string): Row[] => index.marksBySession.get(sessionId) || [];
  const staff = d.staff || [];
  const user = d.user || { roles: [], name: "Staff member" };
  const students: Row[] = d.students || [];
  const groups: Row[] = d.groups || [];
  const tasks: Row[] = d.tasks || [];
  const evidence: Row[] = d.evidence || [];
  const gigs: Row[] = d.gigs || [];
  const sessions: Row[] = d.sessions || [];
  const attendance: Row[] = d.attendance || [];
  const groupCoaches: Row[] = d.groupCoaches || [];
  const serviceLinks: Row[] = serviceParts?.serviceLinks || d.serviceLinks || [];
  // Whether the service links are in yet; until then the Quality page says it is loading them, not that there are none.
  const serviceListsReady = !d.lite || Boolean(serviceParts);
  // Orders placed through client accounts (lib/server.ts accountOrdersFor).
  const accountOrders: Row[] = d.accountOrders || [];
  const serviceLinkReviews: Row[] = serviceParts?.serviceLinkReviews || d.serviceLinkReviews || [];
  // The open sheet's student: their contacts and service links, once loaded.
  const sheetParts = selected && studentParts?.student_id === selected.id ? studentParts : null;
  const sheetReady = !d.lite || Boolean(sheetParts);
  const sheetContacts: Row[] = sheetParts?.contacts || d.contacts || [];
  const sheetLinks: Row[] = sheetParts?.serviceLinks || serviceLinks;
  const sheetLinkReviews: Row[] = sheetParts?.serviceLinkReviews || serviceLinkReviews;
  // The server sends only per-student counts; identity fields come from the
  // student list already in memory, so the same facts are not shipped twice.
  const studentsById = new Map<string, Row>((d.students || []).map((s: Row) => [s.id, s]));
  const serviceSubmissionStatus: Row[] = (d.serviceSubmissionStatus || []).map((r: Row) => {
    const s = studentsById.get(r.student_id) || {};
    return { ...r, student_name: s.name, group_id: s.group_id, lifecycle: s.lifecycle, track: s.track, coordinator: s.coordinator, coordinator_name: s.coordinator_name, supervisor: s.supervisor };
  });
  const openTasks = tasks.filter((t) => t.status === "Open");
  const nowIso = new Date().toISOString();
  const overdue = openTasks.filter((t) => t.due < nowIso);
  const dueToday = openTasks.filter((t) => t.due.slice(0, 10) === nowIso.slice(0, 10));
  const noContact = students.filter((s) => s.contact_due);
  const critical = students.filter((s) => s.risk.status === "Critical");
  const atRisk = students.filter((s) => s.risk.status === "At Risk");
  const graduates = students.filter((s) => s.graduation.includes("Graduate"));
  // Graduation and gigs on the Overview come from the portal's latest sheets
  // (lib/domain/portal-figures), so they change with each upload; the
  // graduation ledger above stays for reports and payouts.
  const portalGraduates = students.filter((s) => s.lifecycle === "Active" && s.portal?.graduated);
  const portalTotals = sumPortalFigures(students.filter((s) => s.lifecycle === "Active").map((s) => s.portal));
  const portalSplit = graduateSplit(t, portalTotals.graduated, portalTotals.by_track);
  // A graduate figure's small print, followed by where the graduates come from.
  const withSplit = (detail: string, total: { graduated: number; by_track: number }) =>
    [detail, graduateSplit(t, total.graduated, total.by_track)].filter(Boolean).join(" · ");
  const accepted = evidence.filter((e) => e.status === "Accepted");
  const reviews = evidence.filter((e) =>
    ["Coordinator L1", "Quality Review", "L3 Review"].includes(
      e.status,
    ),
  );
  const rejected = evidence.filter((e) => e.status === "Rejected");
  const activeCount = students.filter((s) => s.lifecycle === "Active").length;
  const compliance = activeCount
    ? Math.round(((activeCount - noContact.length) / activeCount) * 100)
    : 0;
  const name = (id: string) =>
    index.studentsById.get(id)?.name || id || "—";
  const owner = (id: string) =>
    index.staffById.get(id)?.name || t("Unassigned");
  // Published services are reviewed by the quality team. Everyone else with a
  // stake — the coordinator of the group, their supervisor, Project Operations
  // — watches the queue and the coverage without deciding on it.
  const canSeeServiceQueue = seesServiceQueue(user);
  const isQualityLead = can(user.roles, ["Quality Lead", "Operations Systems / Admin"]);
  // A reviewer whose only authority is quality review acts on what is assigned to them.
  const assignedOnly =
    can(user.roles, ["Quality Member"]) &&
    !can(user.roles, ["Quality Lead", "Operations Systems / Admin", "Project Operations", "Operations Coordinator", "Team Supervisor", "Coach", "Coach Operations", "Higher Board"]);
  const canDecideServiceLinks = can(user.roles, ["Quality Member", "Quality Lead", "Operations Systems / Admin"]);
  const heldRoles = (s: Row) => {
    try { return (Array.isArray(s.roles) ? s.roles : JSON.parse(s.roles || "[]")) as string[]; } catch { return []; }
  };
  // The reviewing team: the leader hands the work out and carries none of it,
  // so they are not in the pool a student can be assigned to.
  const qualityReviewers: Row[] = staff.filter(
    (s: Row) =>
      !(s.active === 0 || s.active === false) &&
      heldRoles(s).includes("Quality Member") &&
      !heldRoles(s).includes("Quality Lead"),
  );
  // The quality team is here to review published services and nothing else, so
  // that is the whole of their workspace. Anyone who also holds an operations
  // role keeps the rest of it.
  // A demo sign-in (see lib/demo.ts) works on made-up groups and can reset them.
  const demoAccount = String(user.id || "").startsWith("DEMO-");
  const qualityOnly = isQualityOnly(user);
  // Spreadsheets in and out are for leaders, supervisors and administrators;
  // the server refuses everyone else, so the buttons are not offered either.
  const canTransfer = can(user.roles, dataTransferRoles);
  // Coach Operations follows every student, group and coach, but not how the
  // coordinators, supervisors or quality reviewers themselves are performing.
  // Someone whose only role is Coach: services are not theirs to see.
  const onlyCoach = isOnlyCoach(user);
  // Students' feedback after their sessions: Coach Operations follows it and
  // handles the red flags; the group's coordinator, its supervisor and Project
  // Operations read their own groups'. Coaches and the quality team do not see
  // it (the server applies the same list in /api/feedback and loadData).
  const readsFeedback = can(user.roles, ["Coach Operations", "Operations Coordinator", "Team Supervisor", "Project Operations", "Operations Systems / Admin"]);
  const coachesOnly =
    can(user.roles, ["Coach Operations"]) &&
    !can(user.roles, ["Project Operations", "Operations Systems / Admin", "Higher Board", "Team Supervisor"]);
  // The people who keep the client accounts (top-ups and status changes): the
  // Service Team's supervisor, Project Operations, Higher Board and
  // administrators. One rule, shared with the server (lib/domain/access).
  const keepsAccounts = keepsClientAccounts(user);
  // Revoking a student (they vanish for everyone else): administrators and the
  // account-owner keeper, as the server checks in revokesStudents.
  const revokes =
    !demoAccount &&
    (can(user.roles, ["Operations Systems / Admin"]) ||
      (Array.isArray(user.scopes) && (user.scopes.includes("account-owner") || user.scopes.includes("revoke-students"))));
  // Which tabs this person sees is decided in lib/domain/access (tabsFor), the
  // one place the server's gates read too. Until 25 December 2026 it was a
  // hundred-line condition here; tests/access.test.mjs keeps that condition
  // and proves the answer is the same for every combination of roles.
  const shownTabs = tabsFor(user, { accounts: d.accounts, groups });
  const shownNav = nav.filter(([m]) => shownTabs.includes(m));
  // The sidebar lists the tabs under eight headings (six until 31 December
  // 2026); one with nothing in it for this person is left out.
  const shownSections = sectionsFor(shownTabs).map((section) => ({
    ...section,
    items: section.tabs.flatMap((tab) => nav.filter(([m]) => m === tab)),
  }));
  // The service-link list lives on the quality page. Its reviewers call it
  // Quality review; for everyone else following their students' links
  // (coordinators, supervisors, Project Operations) it is "Service links".
  const reviewsQuality = can(user.roles, ["Quality Member", "Quality Lead"]);
  const pageName = (id: string) =>
    id === "quality" && !reviewsQuality
      ? "Service links"
      : id === "feedback-review" && !reviewsQuality && !can(user.roles, ["Operations Systems / Admin"])
        ? "My session feedback"
        : String(nav.find((n) => n[0] === id)?.[1] || "");
  // The Accounts list shows each password beside its email: load the ones
  // this person may see when the tab opens, and again after a dialog closes
  // (a keeper may just have saved a new password). It depends on whether
  // someone is signed in, not on the user object: the page data reloads about
  // every minute with a new copy of it, and each reload fetched the whole list
  // again and wrote a log row (13,077 of 54,711 rows, 28 December 2026).
  const signedIn = Boolean(data?.user);
  useEffect(() => {
    if ((module !== "accounts" && module !== "service-operations") || !signedIn || demoAccount || modal) return;
    let live = true;
    fetch("/api/credentials", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "list" }) })
      .then((r) => r.json())
      .then((x) => live && setAccountSecrets(x.credentials || {}))
      .catch(() => live && setAccountSecrets({}));
    return () => {
      live = false;
    };
  }, [module, signedIn, demoAccount, modal]);
  // A module nobody showed them is not a module they can open by typing its
  // address either.
  const allowedModules = shownNav.map(([m]) => String(m));
  useEffect(() => {
    // Only once the person is known: before that every role-limited page looks
    // forbidden, and a refresh or a shared link would bounce to Overview.
    // The quality team starts on their review queue.
    if (!data?.user) return;
    if (allowedModules.length && !allowedModules.includes(module)) goTo(qualityOnly ? "quality" : allowedModules[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [module, allowedModules.join(","), Boolean(data?.user)]);
  function open(action: string, row: Row = {}) {
    setModal({ action, ...row });
    setForm({
      ...row,
      student_id: row.student_id || selected?.id || "",
      owner: row.owner || user.id,
      due: row.due ? localInput(row.due) : weekDue(),
      occurred_at: localInput(),
      channel: "WhatsApp",
      outcome: "Responded",
      pathway: "Outcome",
      delivery_model: row.delivery_model || "Regular",
      currency: "USD",
      coach_id: row.coach_id || "",
      duration_minutes:
        row.duration_minutes || baselinePolicy.sessionMinutes,
      starts_at: row.starts_at ? localInput(row.starts_at) : "",
      reason: "",
      status: row.status || "",
      checklist: [],
      config: row.config ? JSON.parse(row.config) : { ...baselinePolicy },
    });
    setFormError("");
  }
  async function mutate(action: string, values: Row) {
    // Changing a group's coach is the same handover as its coordinator, on the program API.
    if (action === "group_coach" || action === "group_coach_remove") action = "bulk_group_owner";
    // An administrator sends a student's service links through the student page's own Send.
    const forStudent = action === "student_services_submit";
    const body = forStudent
      ? JSON.stringify({
          action: "submit_services",
          student_id: values.student_id,
          services: String(values.links || "").split(/\s+/).map((v) => v.trim()).filter(Boolean),
        })
      : JSON.stringify({ ...values, action, request_id: crypto.randomUUID() });
    const send = () =>
      fetch(forStudent ? "/api/student-services" : action === "bulk_group_owner" ? "/api/program" : "/api/operations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
      });
    // A dropped connection ("Failed to fetch") is tried once more with the same
    // request key: the server records each key once, so nothing is saved twice.
    let r: Response;
    try {
      r = await send();
    } catch {
      await new Promise((done) => setTimeout(done, 1500));
      try {
        r = await send();
      } catch {
        throw Error("The app could not reach the server. Check your internet connection, then try again.");
      }
    }
    const v = await r.json().catch(() => null);
    if (!v) throw Error("The server did not answer properly. Try again in a minute.");
    if (v.error) throw Error(v.error);
    // The record is saved before the sign-in is changed; say so if the sign-in part did not work.
    if (action === "student_signin_reset" && v.sign_in !== "reset" && v.sign_in !== "created")
      throw Error(v.notice || "The sign-in could not be reset. Try again in a minute.");
    return v;
  }
  async function submit(e: any) {
    e.preventDefault();
    setBusy(true);
    setFormError("");
    try {
      const f = { ...form };
      for (const k of ["due", "occurred_at", "starts_at"])
        if (f[k]) f[k] = new Date(f[k]).toISOString();
      // The service-status dialog sends only its own fields: the request becomes the audit row (25 December 2026).
      await mutate(modal!.action, dialogBody(modal!.action, f));
      toast.success(t("Saved to the activity history"));
      setModal(null);
      afterAction(modal!.action);
    } catch (e: any) {
      setFormError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function quick(action: string, row: Row) {
    setBusy(true);
    try {
      const result = await mutate(action, row);
      toast.success(
        action === "policy_check"
          ? result.summary.remaining
            ? t("{v0} policy actions processed · Run again for {v1} remaining", { v0: result.summary.processed, v1: result.summary.remaining })
            : t("{v0} policy actions processed", { v0: result.summary.processed })
          : action === "demo_refresh"
            ? t("The demo is back to its starting point, timed around now.")
          : action === "load_demo_data"
            ? t("Synthetic pilot loaded · {v0} students across {v1} groups", { v0: result.summary.students, v1: result.summary.groups })
          : t("Updated"),
      );
      afterAction(action);
      return true;
    } catch (e: any) {
      toast.error(e.message);
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function upload(file: File, target = "proof_id") {
    setBusy(true);
    setFormError("");
    try {
      if (!form.student_id)
        throw Error(t("Choose the student before uploading proof."));
      // The hosting refuses a request over 4.5 MB before the app sees it, so
      // the size is checked here, with a message, rather than failing oddly.
      if (file.size > 4 * 1024 * 1024) throw Error(t("This screenshot is over 4 MB. Crop it or save it as a JPEG, then upload it again."));
      const f = new FormData();
      f.append("file", file);
      f.append("purpose", "poh");
      f.append("student_id", form.student_id);
      f.append(
        "activity_type",
        modal?.action === "gig_transition"
          ? form.status || "Client activity"
          : modal?.action === "contact"
            ? "Student contact"
            : modal?.action === "evidence" || modal?.action === "gig"
              ? "Evidence submission"
              : "Supporting evidence",
      );
      f.append(
        "occurred_at",
        form.occurred_at
          ? new Date(form.occurred_at).toISOString()
          : new Date().toISOString(),
      );
      f.append(
        "source",
        form.channel || form.source || form.platform || "Staff upload",
      );
      f.append("performed_by_type", form.performed_by || "STUDENT");
      if (modal?.action === "gig_transition") {
        f.append("gig_id", modal.id);
        if (modal.account_id) f.append("account_id", modal.account_id);
        if (modal.platform) f.append("platform", modal.platform);
      } else if (form.gig_id) f.append("gig_id", form.gig_id);
      const r = await fetch("/api/files", { method: "POST", body: f });
      const x = await r.json().catch(() => ({ error: r.status === 413 ? t("This screenshot is over 4 MB. Crop it or save it as a JPEG, then upload it again.") : t("The upload did not go through. Try again.") }));
      if (x.error) throw Error(x.error);
      setForm((v) => ({
        ...v,
        [target]: x.id,
        [`${target}_name`]: x.name,
      }));
      toast.success(t("Screenshot uploaded securely"));
    } catch (e: any) {
      setFormError(e.message);
    } finally {
      setBusy(false);
    }
  }
  function field(key: string, label: string, type = "text", required = true) {
    return (
      <label className="field" key={key}>
        {t(label)}
        <input
          type={type}
          value={form[key] ?? ""}
          required={required}
          onChange={(e) => setForm({ ...form, [key]: e.target.value })}
        />
      </label>
    );
  }
  function choice(key: string, label: string, opts: any[], required = true) {
    return (
      <label className="field" key={key}>
        {t(label)}
        {required ? " *" : ""}
        <Pick
          bare
          label={t(label)}
          value={form[key] || ""}
          onChange={(v) => setForm({ ...form, [key]: v })}
          options={opts}
        />
      </label>
    );
  }
  // Coach Operations' option to put one coach on two groups at once, wherever a coach is chosen.
  const mergeCheck = () =>
    can(user.roles, ["Coach Operations", "Operations Systems / Admin"]) && (
      <label className="check" key="merge">
        <Checkbox checked={!!form.merge} onCheckedChange={(v) => setForm({ ...form, merge: v === true })} />
        {t("Merge: allow this coach to be on two groups at the same time")}
      </label>
    );
  const studentPick = () =>
    choice(
      "student_id",
      t("Student"),
      students.map((s) => ({ value: s.id, label: s.name + " · " + s.id })),
    );
  // The action owner is whoever records it; the server enforces the same.
  const ownerLine = () => (
    <label className="field">
      {t("Action owner")}
      <input value={t("You ({v0})", { v0: user.name || user.email })} readOnly />
    </label>
  );
  const staffPick = (key: string, label: string) =>
    choice(
      key,
      label,
      staff.map((s: Row) => ({ value: s.id, label: s.name })),
    );
  const proofField = (key = "proof_id", label = "Screenshot proof") => (
    <div
      className="proof-field"
      tabIndex={0}
      onPaste={(e) => {
        const file = Array.from(e.clipboardData.files || []).find((f) => f.type.startsWith("image/"));
        if (file) {
          e.preventDefault();
          upload(file, key);
        }
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const file = Array.from(e.dataTransfer.files || []).find((f) => f.type.startsWith("image/"));
        if (file) upload(file, key);
      }}
    >
      <label className="field">{t(label)} *</label>
      {form.student_id &&
        (d.attachments || []).filter(
          (a: Row) => a.student_id === form.student_id,
        ).length > 0 &&
        choice(
          key,
          t("Existing {v0}", { v0: t(label) }),
          (d.attachments || [])
            .filter((a: Row) => a.student_id === form.student_id)
            .map((a: Row) => ({ value: a.id, label: a.name })),
        )}
      <label className="upload">
        <Upload size={22} />
        <strong>
          {form[`${key}_name`] || t("Upload {v0}", { v0: t(label) })}
        </strong>
        <span>{t("PNG or JPEG · up to 4 MB · paste with Ctrl+V or drop it here")}</span>
        <input
          type="file"
          accept="image/png,image/jpeg"
          disabled={busy}
          onChange={(e) =>
            e.target.files?.[0] && upload(e.target.files[0], key)
          }
        />
      </label>
      <FilePicker className="small-btn camera-btn" accept="image/jpeg,image/png" capture="environment" disabled={busy} onFile={(file) => upload(file, key)}>
        <Upload size={15} /> {t("Take a photo")}
      </FilePicker>
      {form[key] && (
        <span className="proof-ready">
          <CheckCircle2 size={15} /> {t("Screenshot linked to this student")}
        </span>
      )}
    </div>
  );
  function routeQueue(q: string) {
    // Same in-page switch as the sidebar, carrying the queue as state.
    window.history.pushState(null, "", "/work?queue=" + encodeURIComponent(q));
    setFilter(q);
    setSearch("");
    setModule("work");
    window.scrollTo({ top: 0 });
  }
  useEffect(() => {
    const p = new URLSearchParams(window.location.search),
      q = p.get("queue"),
      s = p.get("q");
    if (q) setFilter(q);
    if (s) setSearch(s);
  }, []);
  const qMatch = (r: Row) =>
    JSON.stringify(r).toLowerCase().includes(searchQuery.toLowerCase());
  const selectedStudent = selected
    ? students.find((s) => s.id === selected.id) || selected
    : null;
  // `extras` draws a further line under a student (the Students page adds last contact and service links).
  function studentRows(rows: Row[], extras?: (s: Row) => any) {
    return (
      <div className="student-list">
        {rows.map((s) => (
          <button
            className="student-row"
            key={s.id}
            onClick={() => setSelected(s)}
          >
            <span
              className={
                "avatar " + (s.risk.status === "Critical" ? "rose" : "")
              }
            >
              {s.name
                .split(" ")
                .slice(0, 2)
                .map((v: string) => v[0])
                .join("")}
            </span>
            <span className="student-identity">
              <strong>{s.name}</strong>
              <small>
                {s.id} <span>·</span> {s.track}
                {s.provider ? <> <span>·</span> {s.provider}</> : null}
                {s.national_id ? <> <span>·</span> {t("National ID")} <bdi dir="ltr">{s.national_id}</bdi></> : null}
                {s.round_1 && s.round_1 !== "Current Round" ? (
                  <> <span className="badge muted">{t(s.round_1)}</span></>
                ) : null}
              </small>
              {extras?.(s)}
            </span>
            <span className="student-next">
              <span>{s.next_task ? storedTitle(t, s.next_task.title) : t("No next action")}</span>
              <small>
                {s.coordinator_name} ·{" "}
                {s.next_task ? fmt(s.next_task.due) : t("Assign an action")}
              </small>
            </span>
            <Badge value={s.risk.status} />
            <ChevronRight size={17} />
          </button>
        ))}
      </div>
    );
  }
  function taskRows(rows: Row[]) {
    return rows.length ? (
      <div className="task-list">
        {rows.map((task) => {
          // A service link the quality team sent back: the coordinator records
          // contacting the student; the task closes when the link is approved.
          const serviceFix = task.category === "Service correction";
          const fixComment = serviceFix ? String(task.title).split(" — ").slice(1).join(" — ") : "";
          return (
          <article className={"task-row" + (serviceFix ? " is-service-fix" : "")} key={task.id}>
            {serviceFix ? (
              <span className="complete is-waiting" title={t("Closes when the quality team approves the corrected link")}>
                <ShieldCheck size={17} />
              </span>
            ) : (
              <button
                className="complete"
                aria-label={t("Complete {v0}", { v0: task.title })}
                disabled={busy}
                onClick={() => quick("complete_task", { id: task.id })}
              >
                <CheckCheck size={17} />
              </button>
            )}
            <div className="task-main">
              {serviceFix ? (
                <>
                  <strong>{t("Service link sent back by quality: contact the student")}</strong>
                  {fixComment && <small className="wrap-text task-comment">“{fixComment}”</small>}
                  {task.progress && (
                    <small className="task-progress">
                      <Badge value={task.progress.status} /> {task.progress.updated_by_name} · {fmt(task.progress.updated_at)}
                    </small>
                  )}
                </>
              ) : (
                <strong>{storedTitle(t, task.title)}</strong>
              )}
              <TaskFlags priority={task.priority} late={taskIsLate(task, new Date().toISOString())} />
              <button
                className="text-link muted"
                onClick={() =>
                  setSelected(
                    students.find((s) => s.id === task.student_id) || null,
                  )
                }
              >
                {name(task.student_id)} <span>· {t(task.category)}</span>
              </button>
            </div>
            <span className="task-owner">{owner(task.owner)}</span>
            <span
              className={task.due < new Date().toISOString() ? "due late" : "due"}
            >
              <Clock3 size={14} />
              {fmt(task.due)}
            </span>
            {serviceFix && (task.owner === user.id || can(user.roles, ["Project Operations", "Team Supervisor"])) ? (
              <Pick
                bare
                label={t("Where you are")}
                value={task.progress?.status || ""}
                onChange={(status) => status && !busy && quick("task_progress", { id: task.id, status })}
                options={[
                  { value: "", label: t("Set where you are…") },
                  { value: "Contacted the student", label: t("Contacted the student") },
                  { value: "Could not reach the student", label: t("Could not reach the student") },
                  { value: "Student is fixing it", label: t("Student is fixing it") },
                ]}
              />
            ) : task.category === "Contact" && may("contact") ? (
              <button
                className="small-btn"
                onClick={() => open("contact", { student_id: task.student_id })}
              >
                {t("Log contact")}
              </button>
            ) : (
              <button
                className="icon-btn"
                aria-label={t("Open student")}
                onClick={() =>
                  setSelected(
                    students.find((s) => s.id === task.student_id) || null,
                  )
                }
              >
                <ArrowUpRight size={17} />
              </button>
            )}
          </article>
          );
        })}
      </div>
    ) : (
      <Empty />
    );
  }
  function panel(title: string, content: any, extra?: any) {
    return (
      <section className="panel">
        <div className="panel-heading">
          <h2>{t(title)}</h2>
          {extra}
        </div>
        {content}
      </section>
    );
  }
  // 25 rows a page. A page with two lists passes each its own page number;
  // a page past the end (after a filter shrank the list) shows the last one.
  function paginate(rows: Row[], render: (r: Row[]) => any, pager: [number, (n: number) => void] = [page, setPage]) {
    const [asked, setAsked] = pager;
    const at = Math.max(1, Math.min(asked, Math.ceil(rows.length / 25) || 1));
    return (
      <>
        {render(rows.slice((at - 1) * 25, at * 25))}
        <div className="pagination">
          <span>
            {t("{v0} of {v1} records", {
              v0: rows.length ? `${(at - 1) * 25 + 1}–${Math.min(at * 25, rows.length)}` : "0",
              v1: rows.length,
            })}
          </span>
          <div>
            <button disabled={at === 1} onClick={() => setAsked(at - 1)}>
              {t("Previous")}
            </button>
            <button
              disabled={at * 25 >= rows.length}
              onClick={() => setAsked(at + 1)}
            >
              {t("Next")}
            </button>
          </div>
        </div>
      </>
    );
  }
  function generic(
    rows: Row[],
    cols: { key: string; label: string; render?: (r: Row) => any }[],
    action?: (r: Row) => any,
  ) {
    return rows.length ? (
      <Table>
        <TableHeader>
          <TableRow>
            {cols.map((c) => (
              <TableHead key={c.key}>{t(c.label)}</TableHead>
            ))}
            {action && (
              <TableHead className="row-actions">
                <span className="sr-only">{t("Actions")}</span>
              </TableHead>
            )}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r, i) => (
            <TableRow key={r.rowKey || r.id || i}>
              {cols.map((c) => (
                <TableCell key={c.key}>
                  {c.render ? c.render(r) : String(r[c.key] ?? "—")}
                </TableCell>
              ))}
              {action && <TableCell className="row-actions">{action(r)}</TableCell>}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    ) : (
      <Empty />
    );
  }
  const studentCol = {
    key: "student_id",
    label: t("Student"),
    render: (r: Row) => (
      <button
        className="table-name"
        onClick={() =>
          setSelected(students.find((s) => s.id === r.student_id) || null)
        }
      >
        {name(r.student_id)}
        <small>{r.student_id}</small>
      </button>
    ),
  };
  const sessionGroupOf = (r: Row) => index.groupsById.get(r.group_id);
  // The page's main "add" button is offered only to people the server lets
  // add that kind of record: supervisors add no students, sessions or groups.
  // The roles the server accepts for each action a button opens, so nobody is
  // offered a button that would be refused. Administrators pass every permit.
  const opsRoles = ["Project Operations", "Operations Coordinator"];
  const actionRoles: Record<string, string[]> = {
    contact: opsRoles,
    engagement: ["Team Supervisor", "Project Operations"],
    milestone: ["Coach"],
    lifecycle: ["Project Operations"],
    transfer: ["Project Operations", "Team Supervisor"],
    gig_transition: opsRoles,
    evidence: opsRoles,
    task: [...opsRoles, "Team Supervisor", "Coach", "Coach Operations"],
  };
  // The risk reasons and group trajectory sentences the server writes in English.
  const riskReason = (text: string) => riskReasonText(t, text);
  const trajectoryReason = (text: any) => {
    const s = String(text || "");
    let m = s.match(/^([\d.]+) milestones behind the Week (\d+) expectation$/);
    if (m) return t("{v0} milestones behind the Week {v1} expectation", { v0: m[1], v1: m[2] });
    m = s.match(/^([\d.]+) milestones ahead of expectation$/);
    if (m) return t("{v0} milestones ahead of expectation", { v0: m[1] });
    m = s.match(/^At the Week (\d+) expected milestone$/);
    if (m) return t("At the Week {v0} expected milestone", { v0: m[1] });
    return t(s);
  };
  // "Session 2 of 8", in the reader's language.
  const sessionName = (title: any) => {
    const m = String(title || "").match(/^Session (\d+) of (\d+)$/);
    return m ? t("Session {v0} of {v1}", { v0: m[1], v1: m[2] }) : String(title || "");
  };
  // The automatic link check's sentences, in the reader's language.
  const checkText = (text: any) => {
    const s = String(text || "");
    let m = s.match(/^Numeric service ID (\d+) and slug detected$/);
    if (m) return t("Numeric service ID {v0} and slug detected", { v0: m[1] });
    m = s.match(/^(\w+) is accepted$/);
    if (m) return t("{v0} is accepted", { v0: t(m[1]) });
    m = s.match(/^Only (.+) service links are accepted$/);
    if (m) return t("Only {v0} service links are accepted", { v0: m[1] });
    return t(s);
  };
  const may = (action: string) => !retiredGigActions.has(action) && can(user.roles, ["Operations Systems / Admin", ...(actionRoles[action] || [])]);
  // A service's proof, at its current step: the coordinator check for the
  // group's coordinator, supervisor or Project Operations (never whoever
  // recorded it); the Quality decision for the assigned reviewer or the Quality
  // Lead; the final review for Project Operations or the Quality Lead.
  const mayReviewEvidence = (e: Row) => {
    if (!e) return false;
    if (can(user.roles, ["Operations Systems / Admin"])) return true;
    if (e.recorder === user.id && e.status !== "Rejected") return false;
    const g = groups.find((x) => x.id === students.find((s) => s.id === e.student_id)?.group_id);
    if (e.status === "Coordinator L1") return g?.coordinator === user.id || g?.supervisor === user.id || can(user.roles, ["Project Operations"]);
    if (e.status === "Quality Review") return can(user.roles, ["Quality Lead"]) || (can(user.roles, ["Quality Member"]) && e.qc_actor === user.id);
    if (e.status === "L3 Review" || e.status === "Accepted") return can(user.roles, ["Project Operations", "Quality Lead"]);
    if (e.status === "Rejected") return can(user.roles, opsRoles);
    return false;
  };
  const createRoles: Record<string, string[]> = {
    students: ["Project Operations", "Operations Coordinator", "Operations Systems / Admin"],
    sessions: ["Coach Operations", "Project Operations", "Operations Systems / Admin"],
    groups: ["Operations Systems / Admin"],
    work: ["Operations Systems / Admin", ...actionRoles.task],
    accounts: ["Operations Systems / Admin", ...opsRoles],
  };
  // Services are recorded by the coordinators of the Service Team's groups,
  // and by Project Operations and administrators.
  const recordsServices =
    can(user.roles, ["Project Operations", "Operations Systems / Admin"]) ||
    (can(user.roles, ["Operations Coordinator"]) &&
      groups.some((g) => g.coordinator === user.id && g.supervisor_team === "Service Team"));
  const canCreate = (m: string) =>
    m === "gigs" ? recordsServices : !createRoles[m] || can(user.roles, createRoles[m]);
  // Only the leaders set the schedule; the row argument is kept for callers.
  const plansSession = (_r: Row) =>
    can(user.roles, ["Coach Operations", "Project Operations", "Operations Systems / Admin"]);
  // The two people who answer for a session: its coach and the group's coordinator.
  // Who may see a session's join logins: the coach's is the group's coach's and
  // Coach Operations'; the coordinators' is the coordinator's, their
  // supervisor's and Project Operations'. The server checks the same.
  const seesCoachLogin = (r: Row) =>
    sessionGroupOf(r)?.provider === "YAT" &&
    (can(user.roles, ["Coach Operations", "Operations Systems / Admin"]) ||
      (can(user.roles, ["Coach"]) &&
        (sessionGroupOf(r)?.coach === user.id ||
          (d.groupCoaches || []).some(
            (c: Row) => c.group_id === r.group_id && c.user_id === user.id && c.status === "Active",
          ))));
  // Which logins are stored, so a button says "missing" instead of failing.
  const storedLogin = (kind: "coach" | "coordinator", r: Row) => {
    const g = sessionGroupOf(r);
    const id = kind === "coach" ? `coach:${r.group_id}` : `coordinator:${g?.provider || ""}`;
    return (d.joinLogins || []).some((x: Row) => x.id === id);
  };
  // The coach's side of a session on a provider where coaches use their own email.
  const coachOfSession = (r: Row) =>
    can(user.roles, ["Coach Operations", "Operations Systems / Admin"]) ||
    (can(user.roles, ["Coach"]) &&
      (sessionGroupOf(r)?.coach === user.id ||
        (d.groupCoaches || []).some((c: Row) => c.group_id === r.group_id && c.user_id === user.id && c.status === "Active")));
  const seesCoordinatorLogin = (r: Row) => {
    const g = sessionGroupOf(r);
    return (
      can(user.roles, ["Project Operations", "Operations Systems / Admin"]) ||
      (can(user.roles, ["Operations Coordinator"]) && g?.coordinator === user.id) ||
      (can(user.roles, ["Team Supervisor"]) && g?.supervisor === user.id)
    );
  };
  const answersAsCoach = (r: Row) =>
    can(user.roles, ["Coach"]) &&
    (r.coach_id
      ? r.coach_id === user.id
      : (d.groupCoaches || []).some(
          (c: Row) => c.group_id === r.group_id && c.user_id === user.id && c.status === "Active",
        ));
  const answersAsCoordinator = (r: Row) =>
    can(user.roles, ["Operations Coordinator"]) && sessionGroupOf(r)?.coordinator === user.id;
  // What a credit change was, from its sign and how it was recorded.
  const creditKind = (e: Row) =>
    /^Refund/.test(e.reason || "")
      ? "Refund"
      : /^Payment/.test(e.reason || "")
      ? "Payment"
      : /^Top-up/.test(e.reason || "")
      ? "Top-up"
      : /^Correction/.test(e.reason || "")
        ? "Correction"
      : /^Opening/.test(e.reason || "")
        ? "Opening balance"
        : Number(e.delta) < 0
          ? "Service charged"
          : e.gig_id
            ? "Refund"
            : "Top-up";
  // A staff member's phone as a call link and a WhatsApp link (Egyptian
  // mobile numbers; anything else is offered as a call only).
  const reachOf = (personId?: string | null) => {
    const raw = String(staff.find((s: Row) => s.id === personId)?.phone || "").split("/")[0].trim();
    if (!raw.replace(/\D/g, "")) return null;
    const local = mobileOf(raw);
    return { shown: local || raw, tel: "tel:" + (local || raw.replace(/[^\d+]/g, "")), wa: local ? "https://wa.me/2" + local : null };
  };
  // Ready messages for a session's WhatsApp group, in the reader's language.
  const sessionWhen = (r: Row) =>
    new Date(r.starts_at).toLocaleString(locale === "ar" ? "ar-EG-u-nu-latn" : "en-GB", {
      timeZone: "Africa/Cairo", weekday: "long", day: "numeric", month: "long", hour: "numeric", hour12: true, minute: "2-digit",
    });
  const confirmMessage = (r: Row): Row => {
    const g = sessionGroupOf(r);
    const name = sessionName(r.title);
    const link = g?.session_link || "";
    return {
      kind: "confirm",
      session: r,
      link: g?.whatsapp_link || "",
      text:
        locale === "ar"
          ? `أهلاً بالجميع 👋
نؤكد جلسة ${name} يوم ${sessionWhen(r)} (بتوقيت القاهرة).${link ? `
رابط الدخول: ${link}` : ""}
نراكم هناك!`
          : `Hello everyone 👋
Confirming ${name} on ${sessionWhen(r)} (Cairo time).${link ? `
Join here: ${link}` : ""}
See you there!`,
    };
  };
  // A WhatsApp link to a student with a ready message, in the reader's language.
  const whatsapp = (phone: string, template: "reminder" | "absence" | "congratulations" | "chat", v: Row) => {
    const digits = mobileOf(phone);
    if (!digits) return null;
    // A plain chat with the student, with nothing typed for them.
    if (template === "chat") return `https://wa.me/2${digits}`;
    const first = String(v.name || "").split(" ")[0];
    const text =
      locale === "ar"
        ? template === "reminder"
          ? `أهلًا ${first}، تذكير بجلسة ديبي ${v.title || ""} ${v.when || ""}. رابط الدخول: ${v.link || ""}`
          : template === "absence"
            ? `أهلًا ${first}، افتقدناك في الجلسة الأخيرة. هل كل شيء على ما يرام؟ نحن هنا للمساعدة.`
            : `مبروك يا ${first} على أول عمل لك! خطوة رائعة، استمر.`
        : template === "reminder"
          ? `Hi ${first}, a reminder of your DEPI session ${v.title || ""} ${v.when || ""}. Join: ${v.link || ""}`
          : template === "absence"
            ? `Hi ${first}, we missed you at the last session. Is everything all right? We're here to help.`
            : `Congratulations ${first} on your first gig! A great step, keep going.`;
    return `https://wa.me/2${digits}?text=${encodeURIComponent(text)}`;
  };
  // Students' feedback on a session, and an average of one of its ratings.
  const feedbackOf = (sessionId: string): any[] => index.feedbackBySession.get(sessionId) || [];
  const average = (rows: Row[], key: string) =>
    rows.length ? (rows.reduce((n, r) => n + Number(r[key] || 0), 0) / rows.length).toFixed(1) : "—";
  // A session's register: its group's active students, by name.
  const rosterOf = (r: Row): Row[] => index.activeByGroup.get(r.group_id) || [];
  // Attendance is taken from the session itself once it has started, by its
  // group's coordinator, its coach or a leader.
  // The coordinator and the coach take attendance until the end of the
  // session's day (Cairo); the session leaders can correct it later.
  const takesAttendance = (r: Row) =>
    r.status !== "Cancelled" &&
    Date.parse(r.starts_at) <= Date.now() &&
    (plansSession(r) || ((answersAsCoordinator(r) || answersAsCoach(r)) && programDay() <= programDay(new Date(r.starts_at))));
  // Everyone starts Present; the person taking the register taps the absent ones.
  const openAttendance = (r: Row) => {
    const marks: Row = {};
    for (const st of rosterOf(r)) marks[st.id] = "Present";
    for (const a of marksOf(r.id))
      marks[a.student_id] = a.status === "Absent" ? "Absent" : "Present";
    open("session_attendance", { ...r, marks, teams: "" });
  };
  // A Microsoft Teams attendance report: whoever appears in it attended.
  // Teams saves it as UTF-16 text with tabs, so the bytes are read directly;
  // students are matched by email, then by name (lib/domain/teams-attendance).
  // Who did not match, on either side, is kept here and not in the form: the
  // form is sent whole when attendance is saved, and names read from a file
  // have no place in that record (25 December 2026).
  const [teamsCheck, setTeamsCheck] = useState<{ session: string; unmatched: string[]; missing: string[]; ambiguous: string[] } | null>(null);
  const readTeamsFile = async (file: File, r: Row) => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const text =
      bytes[0] === 0xff && bytes[1] === 0xfe
        ? new TextDecoder("utf-16le").decode(bytes)
        : file.name.toLowerCase().endsWith(".xlsx")
          ? (await readSheet(file)).map((row: Row) => Object.values(row).join("\t")).join("\n")
          : new TextDecoder("utf-8").decode(bytes);
    const roster = rosterOf(r);
    const matched = matchTeamsAttendance(text, roster as { id: string; name?: string; email?: string }[]);
    const here = new Set(matched.present);
    const marks: Row = {};
    for (const st of roster) marks[st.id] = here.has(st.id) ? "Present" : "Absent";
    const found = here.size;
    setTeamsCheck({
      session: r.id,
      unmatched: matched.unmatched,
      missing: matched.missing.map((m) => m.name),
      ambiguous: matched.ambiguous.map((a) => t("{v0} (might be {v1})", { v0: a.name, v1: a.might_be.join(" / ") })),
    });
    setForm((current: Row) => ({
      ...current,
      marks,
      teams: t("Teams file: {v0} of {v1} students found and marked Present; the rest Absent. Check before saving.", { v0: found, v1: roster.length }),
    }));
  };
  // The coordinator's checklist: coach confirmed, coach entered, and
  // attendance taken, which the app works out from the register.
  const checklistOf = (r: Row) => {
    const active = rosterOf(r).map((s: Row) => s.id);
    const marked = new Set<string>(marksOf(r.id).map((a: Row) => a.student_id));
    return checklistState(r, (index.checksBySession.get(r.id) || []) as any[], active, marked);
  };
  const ticksStep = (r: Row, item: ChecklistItem) =>
    r.status !== "Cancelled" &&
    item.owner !== "auto" &&
    (plansSession(r) || (item.owner === "coordinator" ? answersAsCoordinator(r) : item.owner === "coach" ? answersAsCoach(r) : false));
  // Still to confirm by this person; confirming itself opens 48 hours before the session.
  const owesAnswer = (r: Row) =>
    r.status === "Scheduled" &&
    ((answersAsCoach(r) && !r.coach_confirmed_at) || (answersAsCoordinator(r) && !r.coordinator_confirmed_at));
  const canAttend = (r: Row) => owesAnswer(r) && confirmWindowOpen(r.starts_at);
  const confirmLater = (r: Row) =>
    owesAnswer(r) && !confirmWindowOpen(r.starts_at) ? (
      <small className="table-subline">
        {t("Confirming opens {v0}", {
          v0: confirmOpensAt(r.starts_at).toLocaleString(locale === "ar" ? "ar-EG-u-nu-latn" : "en-GB", {
            timeZone: "Africa/Cairo", weekday: "short", day: "numeric", month: "short", hour: "numeric", hour12: true, minute: "2-digit",
          }),
        })}
      </small>
    ) : null;
  const canDecline = (r: Row) =>
    ["Scheduled", "Confirmed"].includes(r.status) &&
    ((answersAsCoach(r) && !r.coach_unavailable) || (answersAsCoordinator(r) && !r.coordinator_unavailable));
  // One response pill per person, the same size for the coordinator and the
  // coach: green with a tick when attending, red with a cross when not, amber
  // with a clock while waiting.
  const answer = (who: string, confirmedAt: any, away: any) => {
    const [tone, Icon, word] = confirmedAt
      ? ["is-ok", CheckCircle2, t("Attending")]
      : away
        ? ["is-away", XCircle, t("Unavailable")]
        : ["is-wait", Clock3, t("Waiting")];
    return (
      <span className={"confirm-pill " + tone} title={away ? `${t("Unavailable")}: ${away}` : undefined}>
        <Icon size={15} aria-hidden />
        <b>{who}</b>
        <span>{word}</span>
      </span>
    );
  };
  // A service link's review, in the words QC decides in: approved or rejected.
  const qcState = (status?: string) =>
    status === "Locked" ? "Approved" : status === "Needs Correction" ? "Rejected" : status === "Pending" ? "Waiting for review" : status || "";
  // A service link named by the marketplace it is on.
  const serviceLabel = (platform?: string) =>
    !platform ? t("Service") : platform === "External service" ? t("Other site") : t("{v0} service", { v0: platform });
  const statusCol = {
    key: "status",
    label: t("Status"),
    render: (r: Row) => <Badge value={r.status} />,
  };
  const filterOpts =
    module === "students"
      ? // The same values in the same order; only the words people read changed (lib/domain/people-ui.ts).
        [...studentFilterOptions]
      : module === "work"
        ? [
            "All",
            "Due Today",
            "Overdue",
            "No Contact",
            "At Risk",
            "Critical",
            "Rejected Evidence",
            "Service corrections",
            "Evidence Blocker",
            "Account Requests Pending",
            "Open Escalations",
          ]
        : module === "quality" || module === "gigs"
          ? [
              "All",
              "Coordinator L1",
              "Quality Review",
              "Rejected",
              "L3 Review",
              "Accepted",
            ]
          : module === "sessions"
            ? ["All", "Scheduled", "Confirmed", "Completed", "Cancelled"]
          : ["All"];
  // Role dashboards (10 Oct 2026): in place of the Overview, Project
  // Operations, Coach Operations, the supervisors and the coaches each see what
  // they review every day and every week. Coordinators keep the Overview,
  // which is their daily work list. Weeks run Friday to Thursday in Cairo.
  type DashboardRole = "project" | "coachOps" | "supervisor" | "coach" | "coordinator" | "quality";
  // Each member's Overview counts the groups they are assigned to in that
  // role: a supervisor's the groups they supervise, a coordinator's the groups
  // they coordinate, a coach's the groups they coach. The programme-wide roles
  // see the whole programme; the quality team sees the students given to them.
  const dashboardRole: DashboardRole | null =
    can(user.roles, ["Project Operations", "Operations Systems / Admin", "Higher Board"])
      ? "project"
      : can(user.roles, ["Coach Operations"])
        ? "coachOps"
        : can(user.roles, ["Team Supervisor"])
          ? "supervisor"
          : can(user.roles, ["Coach"]) && !can(user.roles, ["Operations Coordinator"])
            ? "coach"
            : can(user.roles, ["Operations Coordinator"])
              ? "coordinator"
              : can(user.roles, ["Quality Member", "Quality Lead"])
                ? "quality"
                : null;
  function roleDashboard(role: DashboardRole) {
    const todayDay = programDay();
    const shift = (day: string, n: number) => {
      const x = new Date(day + "T12:00:00Z");
      x.setUTCDate(x.getUTCDate() + n);
      return x.toISOString().slice(0, 10);
    };
    const weekFrom = shift(todayDay, -((new Date(todayDay + "T12:00:00Z").getUTCDay() - 5 + 7) % 7));
    const weekTo = shift(weekFrom, 7);
    const dayOf = (iso: string) => programDay(new Date(iso));
    const live = sessions.filter((s) => s.status !== "Cancelled");
    const mine = (s: Row) => role !== "coach" || s.coach_id === user.id || sessionGroupOf(s)?.coach === user.id;
    const ended = (s: Row) => sessionEnded(s as any);
    const today = live.filter((s) => mine(s) && dayOf(s.starts_at) === todayDay).sort((a, b) => a.starts_at.localeCompare(b.starts_at));
    const week = live.filter((s) => mine(s) && dayOf(s.starts_at) >= weekFrom && dayOf(s.starts_at) < weekTo);
    const held = week.filter(ended);
    const soon = live.filter(
      (s) => mine(s) && s.status === "Scheduled" && !s.coach_confirmed_at && !s.coach_unavailable && Date.parse(s.starts_at) > Date.now() && Date.parse(s.starts_at) - Date.now() <= 27 * 3600000,
    );
    // Attendance of a set of held sessions: students marked present ÷ students on their registers.
    // Present out of the students marked, as on the Dashboard, the Sessions
    // page and Weekly progress; students not marked yet are shown beside it
    // instead of counting as absent (3 November 2026).
    const attendanceOf = (list: Row[]) => {
      let present = 0;
      let marked = 0;
      for (const s of list) {
        const marks = marksOf(s.id);
        marked += marks.length;
        present += marks.filter((a) => a.status === "Present").length;
      }
      return marked ? Math.round((100 * present) / marked) : null;
    };
    const unmarkedOf = (list: Row[]) =>
      list.reduce((n, s) => n + Math.max(0, rosterOf(s).length - marksOf(s.id).length), 0);
    const withUnmarked = (list: Row[], detail: string) => {
      const n = unmarkedOf(list);
      return n ? `${detail} · ${t("{v0} not marked", { v0: n })}` : detail;
    };
    const feedbackIn = (list: Row[]) => list.flatMap((s) => feedbackOf(s.id));
    const score = (rows: Row[]) => {
      const v = scoreOf(rows as any);
      return v === null ? "—" : v.toFixed(1);
    };
    const pct = (v: number | null) => (v === null ? "—" : v + "%");
    const share = (n: number, of: number) => (of ? Math.round((100 * n) / of) + "%" : "—");
    const active = students.filter((s) => s.lifecycle === "Active");
    const contactAll = contactShares(active);
    const submissions = serviceSubmissionStatus.filter((r) => r.lifecycle === "Active" || !r.lifecycle);
    const linksIn = submissions.filter((r) => Number(r.links_submitted) > 0).length;
    // Complete as everywhere else: three approved Kafiil or Nafezly links, none waiting (and both marketplaces in a service group).
    const linksDone = submissions.filter((r) => submissionComplete(r)).length;
    const openCases = (d.cases || []).filter((c: Row) => !["Closed", "Resolved"].includes(c.status));
    const urgentCases = openCases.filter((c: Row) => /S1|S2/.test(String(c.severity)));
    // The figures of a set of groups: this week's sessions, the active
    // students, their contact, services and portal figures.
    const figuresOf = (gids: Set<string>) => {
      const st = studentsOfGroups(active, gids);
      const sub = submissions.filter((r) => gids.has(r.group_id));
      return {
        st,
        // Every student of these groups by status, so the total matches the roster (lib/domain/assigned-students).
        totals: studentTotals(studentsOfGroups(students, gids)),
        wk: week.filter((s) => gids.has(s.group_id)),
        hd: held.filter((s) => gids.has(s.group_id)),
        sub,
        contacted: st.filter((s) => !s.contact_due).length,
        contact: contactShares(st),
        linksIn: sub.filter((r) => Number(r.links_submitted) > 0).length,
        linksDone: sub.filter((r) => submissionComplete(r)).length,
        portal: sumPortalFigures(st.map((s) => s.portal)),
      };
    };
    // This week's contact, told apart (25 December 2026, lib/domain/weekly-contact.ts):
    // Reached carries the colour. Messaged, and the share no longer due for
    // contact that these screens called "Contacted this week" until now, stay beside it.
    const contactCells = (c: ContactShares) => ({ messaged: pct(c.messagedPct), reachedPct: c.reachedPct });
    const contactColumns: { key: string; label: string; render?: (r: Row) => any }[] = [
      { key: "reached", label: "Reached this week", render: (r) => <Cue tone={rateTone(r.reachedPct)}>{pct(r.reachedPct)}</Cue> },
      { key: "messaged", label: "Messaged this week", render: (r) => <span>{r.messaged}<small className="table-subline">{t("Not due for contact: {v0}", { v0: r.contacted })}</small></span> },
    ];
    // "N groups", and how many of those groups' students are not active (withdrawn, removed, closed), so the figures add up to the roster.
    const groupsDetail = (n: number, totals: { inactive: number }) =>
      totals.inactive ? t("{v0} groups · {v1} not active", { v0: n, v1: totals.inactive }) : t("{v0} groups", { v0: n });
    // One row per group, for a coordinator's own groups.
    const perGroup = (ids: string[]) =>
      generic(
        ids
          .map((id) => {
            const f = figuresOf(new Set([id]));
            return {
              id,
              group: id,
              students: f.st.length,
              contacted: share(f.contacted, f.st.length),
              ...contactCells(f.contact),
              sessions: `${f.hd.length}/${f.wk.length}`,
              attendance: pct(attendanceOf(f.hd)),
              links: share(f.linksIn, f.sub.length),
              gigs: f.portal.approved,
              graduated: f.portal.graduated,
            };
          })
          .sort((a, b) => a.group.localeCompare(b.group)),
        [
          { key: "group", label: "Group", render: (r) => <strong><GroupId id={r.group} /></strong> },
          { key: "students", label: "Students" },
          ...contactColumns,
          { key: "sessions", label: "Sessions held this week" },
          { key: "attendance", label: "Attendance this week" },
          { key: "links", label: "Service links submitted" },
          { key: "gigs", label: "Gigs approved on the portal" },
          { key: "graduated", label: "Graduated" },
        ],
      );
    const time = (iso: string) =>
      new Date(iso).toLocaleTimeString(locale === "ar" ? "ar-EG-u-nu-latn" : "en-GB", { hour: "numeric", hour12: true, minute: "2-digit", timeZone: "Africa/Cairo" });
    const weekLabel = `${formatDay(weekFrom + "T12:00:00Z", locale)} – ${formatDay(shift(weekTo, -1) + "T12:00:00Z", locale)}`;
    const tile = (label: string, value: any, detail: string) => (
      <div className="stat" key={label}>
        <span>{t(label)}</span>
        <strong>{value}</strong>
        <small>{detail}</small>
      </div>
    );
    const contactTiles = (c: ContactShares) => (
      <>
        {tile("Reached this week", <Cue tone={rateTone(c.reachedPct)}>{pct(c.reachedPct)}</Cue>, t("{v0} of {v1} students answered a one-to-one contact", { v0: c.reached, v1: c.students }))}
        {tile("Messaged this week", pct(c.messagedPct), t("{v0} of {v1} students · not due for contact: {v2}", { v0: c.messaged, v1: c.students, v2: pct(c.notDuePct) }))}
      </>
    );
    // Orders placed through the Service Team's client accounts, by where they stand.
    const ordersRow = () => {
      const count = (status: string) => accountOrders.filter((o) => o.status === status).length;
      const thisWeek = accountOrders.filter((o) => programDay(new Date(o.created_at)) >= weekFrom).length;
      return (
        <>
          <h2 className="dash-section-title">{t("Orders on client accounts")}</h2>
          <div className="stats">
            {tile("Bought", count("Buy"), t("Bought, the student has not started"))}
            {tile("Orders in progress", count("In Progress"), t("{v0} placed this week", { v0: thisWeek }))}
            {tile("Done, proof still to upload", count("Done"), t("Waiting for the coordinator's proof"))}
            {tile("Proof uploaded", count("Proof Uploaded"), t("Finished orders with their proof"))}
            {tile("Cancelled orders", count("Cancelled"), t("{v0} orders in all", { v0: accountOrders.length }))}
          </div>
        </>
      );
    };
    const sessionList = (list: Row[], empty: string, extra?: (s: Row) => any) =>
      list.length ? (
        generic(
          list,
          [
            { key: "starts_at", label: "Time", render: (s) => <span><strong>{time(s.starts_at)}</strong><small className="table-subline">{fmt(s.starts_at)}</small></span> },
            { key: "group_id", label: "Group", render: (s) => <span><GroupId id={s.group_id} /><small className="table-subline">{t("Week {v0}", { v0: s.week })}</small></span> },
            // Coordinator and coach in one narrow column, so the actions stay on screen.
            {
              key: "people",
              label: role === "coach" ? "Coordinator" : "Coordinator / coach",
              render: (s) => (
                <span className="dash-people">
                  <span>{owner(s.coordinator_id || sessionGroupOf(s)?.coordinator)}</span>
                  {role !== "coach" && <small className="table-subline">{owner(s.coach_id || sessionGroupOf(s)?.coach)}</small>}
                </span>
              ),
            },
            {
              key: "confirm",
              label: "Responses",
              render: (s) => (
                <span className="confirm-pills">
                  {answer(t("Coordinator"), s.coordinator_confirmed_at, s.coordinator_unavailable)}
                  {answer(t("Coach"), s.coach_confirmed_at, s.coach_unavailable)}
                </span>
              ),
            },
            {
              key: "attendance",
              label: "Attendance",
              render: (s) => (ended(s) || Date.parse(s.starts_at) <= Date.now() ? `${marksOf(s.id).length}/${rosterOf(s).length}` : "—"),
            },
          ],
          extra,
        )
      ) : (
        <Empty title={t(empty)} text={t("Nothing needs your attention here right now.")} />
      );
    // One row per person who is responsible for some groups: their students,
    // this week's contact, attendance and feedback, and their links.
    const perPerson = (people: string[], groupsOf: (id: string) => Set<string>, label: string, withContact: boolean) =>
      generic(
        people
          .map((id) => {
            const gs = groupsOf(id);
            const st = active.filter((s) => gs.has(s.group_id));
            const ws = held.filter((s) => gs.has(s.group_id));
            const sub = submissions.filter((r) => gs.has(r.group_id));
            const portal = sumPortalFigures(st.map((s) => s.portal));
            return {
              id,
              name: owner(id),
              students: st.length,
              gigs: portal.approved,
              graduated: portal.graduated,
              contacted: share(st.filter((s) => !s.contact_due).length, st.length),
              ...contactCells(contactShares(st)),
              sessions: `${ws.length}/${week.filter((s) => gs.has(s.group_id)).length}`,
              attendance: pct(attendanceOf(ws)),
              feedback: score(feedbackIn(ws)),
              links: share(sub.filter((r) => Number(r.links_submitted) > 0).length, sub.length),
              overdue: overdue.filter((x) => x.owner === id).length,
            };
          })
          .sort((a, b) => b.students - a.students),
        [
          { key: "name", label, render: (r) => <strong>{r.name}</strong> },
          { key: "students", label: "Students" },
          ...(withContact ? contactColumns : []),
          { key: "sessions", label: "Sessions held this week" },
          { key: "attendance", label: "Attendance this week" },
          ...(readsFeedback ? [{ key: "feedback", label: "Feedback this week" }] : []),
          { key: "links", label: "Service links submitted" },
          { key: "gigs", label: "Gigs approved on the portal" },
          { key: "graduated", label: "Graduated" },
          ...(withContact ? [{ key: "overdue", label: "Overdue actions" }] : []),
        ],
      );
    const pageHeading = (
      <div className="page-heading">
        <div>
          <div className="eyebrow">{t("YOUR DASHBOARD")}</div>
          <h1>{t(role === "project" ? "Programme today and this week" : role === "coachOps" ? "Coaching today and this week" : role === "supervisor" ? "Your team today and this week" : role === "coordinator" ? "Your groups today and this week" : role === "quality" ? "Your review work" : "Your sessions and students")}</h1>
          <p>{t("This week: {v0}", { v0: weekLabel })}</p>
        </div>
        {/* Contact is the coordinators' weekly job, and it had no button on their own page: the people the
            server lets log a contact (the same check as the dialog) get both ways to log it here (25 December 2026). */}
        {may("contact") && <HomeContactButtons onContact={() => open("contact")} onGroup={() => open("group_contact", { channel: "WhatsApp", outcome: "Responded" })} />}
      </div>
    );
    // The title first, then what is waiting on this person: the list sat above the title until now.
    const heading = (
      <>
        {pageHeading}
        <PortalFreshness compact />
        {inboxPanel}
      </>
    );
    if (role === "coach") {
      const myGroups = new Set(groups.filter((g) => g.coach === user.id || groupCoaches.some((c) => c.group_id === g.id && c.user_id === user.id && c.status === "Active")).map((g) => g.id));
      const myStudents = active.filter((s) => myGroups.has(s.group_id));
      return (
        <>
          {heading}
          {/* Gigs our quality team checked, waiting for the coach on the portal: a way to the Gigs tab. */}
          <CoachGigsNotice onOpen={() => goTo("coach-gigs")} />
          <div className="stats">
            {tile("Sessions this week", week.length, t("{v0} held so far", { v0: held.length }))}
            {tile("Waiting for your confirmation", week.filter((s) => s.status === "Scheduled" && !s.coach_confirmed_at && Date.parse(s.starts_at) > Date.now()).length, t("Confirm at least 27 hours before"))}
            {tile("Attendance this week", pct(attendanceOf(held)), withUnmarked(held, t("Students present at your sessions")))}
            {tile("Your students", myStudents.length, withSplit(t("{v0} graduated", { v0: myStudents.filter((s) => s.portal?.graduated).length }), sumPortalFigures(myStudents.map((s) => s.portal))))}
          </div>
          {panel(t("Today"), sessionList(today, "No session today"))}
          {panel(t("This week"), sessionList(week.sort((a, b) => a.starts_at.localeCompare(b.starts_at)), "No session this week", (s) => (
            <div className="detail-actions">
              {canAttend(s) && (
                <button className="small-btn" disabled={busy} onClick={() => quick("session_confirm", { id: s.id })}>{t("Attending")}</button>
              )}
              {confirmLater(s)}
              {takesAttendance(s) && (
                <button className="small-btn" onClick={() => openAttendance(s)}>{t("Take attendance")}</button>
              )}
            </div>
          )))}
        </>
      );
    }
    if (role === "coachOps") {
      const coaches = [...new Set(week.map((s) => s.coach_id || sessionGroupOf(s)?.coach).filter(Boolean))] as string[];
      const lowFeedback = held.filter((s) => {
        const v = scoreOf(feedbackOf(s.id) as any);
        return v !== null && v < 3;
      });
      const away = week.filter((s) => s.coach_unavailable);
      return (
        <>
          {heading}
          <div className="stats">
            {tile("Sessions today", today.length, t("{v0} checked this morning", { v0: today.filter((s) => checklistOf(s).coach_ops_checked?.done).length }))}
            {tile("Coach not confirmed (27 hours)", soon.length, t("Coach Operations is notified"))}
            {tile("Attendance this week", pct(attendanceOf(held)), withUnmarked(held, t("{v0} sessions held", { v0: held.length })))}
            {tile("Feedback this week", score(feedbackIn(held)), t("{v0} sessions under 3", { v0: lowFeedback.length }))}
          </div>
          {panel(t("Today's sessions to check"), sessionList(today, "No session today", (s) =>
            checklistOf(s).coach_ops_checked?.done ? (
              <Badge value={t("Checked")} />
            ) : (
              <button className="small-btn" disabled={busy} onClick={() => quick("session_check", { id: s.id, item: "coach_ops_checked", done: true })}>{t("Mark checked")}</button>
            ),
          ))}
          {panel(t("Coach not confirmed within 27 hours"), sessionList(soon, "Every coach has confirmed"))}
          {away.length > 0 && panel(t("Coaches who cannot attend this week"), sessionList(away, "Nobody reported"))}
          {lowFeedback.length > 0 && panel(t("Sessions with low feedback this week"), sessionList(lowFeedback, "No low scores", (s) => (
            <button className="text-link" onClick={() => setFeedbackFor(s.id)}><FeedbackScore score={scoreOf(feedbackOf(s.id) as any)} responses={feedbackOf(s.id).length} /></button>
          )))}
          {panel(
            t("Coaches this week"),
            coaches.length
              ? generic(
                  coaches.map((id) => {
                    const theirs = week.filter((s) => (s.coach_id || sessionGroupOf(s)?.coach) === id);
                    const done = theirs.filter(ended);
                    return {
                      id,
                      name: owner(id),
                      sessions: `${done.length}/${theirs.length}`,
                      confirmed: share(theirs.filter((s) => s.coach_confirmed_at).length, theirs.length),
                      attendance: pct(attendanceOf(done)),
                      feedback: score(feedbackIn(done)),
                    };
                  }),
                  [
                    { key: "name", label: "Coach", render: (r) => <strong>{r.name}</strong> },
                    { key: "sessions", label: "Sessions held this week" },
                    { key: "confirmed", label: "Confirmed" },
                    { key: "attendance", label: "Attendance this week" },
                    { key: "feedback", label: "Feedback this week" },
                  ],
                )
              : <Empty title={t("No session this week")} text={t("Nothing needs your attention here right now.")} />,
          )}
        </>
      );
    }
    if (role === "supervisor") {
      const own = groups.filter((g) => g.supervisor === user.id);
      const gids = new Set((own.length ? own : groups).map((g) => g.id));
      const f = figuresOf(gids);
      const coordinators = [...new Set(groups.filter((g) => gids.has(g.id)).map((g) => g.coordinator).filter(Boolean))] as string[];
      return (
        <>
          {heading}
          <div className="stats">
            {tile("Your students", f.st.length, groupsDetail(gids.size, f.totals))}
            {contactTiles(f.contact)}
            {tile("Attendance this week", pct(attendanceOf(f.hd)), withUnmarked(f.hd, t("{v0} sessions held", { v0: f.hd.length })))}
            {readsFeedback ? tile("Feedback this week", score(feedbackIn(f.hd)), t("Average of the three ratings")) : null}
            {tile("Service links submitted", share(f.linksIn, f.sub.length), t("{v0} students with 3 approved", { v0: f.linksDone }))}
            {tile("Gigs approved on the portal", f.portal.approved, t("{v0} with the coach · {v1} with the auditor", { v0: f.portal.coach, v1: f.portal.auditor }))}
            {tile("Graduated", f.portal.graduated, withSplit(t("{v0}% of your students, from the portal", { v0: f.st.length ? Math.round((100 * f.portal.graduated) / f.st.length) : 0 }), f.portal))}
          </div>
          {user.team === "Service Team" && ordersRow()}
          {panel(t("Today's sessions"), sessionList(today.filter((s) => gids.has(s.group_id)), "No session today"))}
          {soon.some((s) => gids.has(s.group_id)) && panel(t("Coach not confirmed within 27 hours"), sessionList(soon.filter((s) => gids.has(s.group_id)), "Every coach has confirmed"))}
          {panel(t("Your coordinators this week"), perPerson(coordinators, (id) => new Set(groups.filter((g) => g.coordinator === id && gids.has(g.id)).map((g) => g.id)), "Coordinator", true))}
          {openCases.length > 0 &&
            panel(
              t("Open cases in your groups"),
              generic(openCases.slice(0, 15), [
                { key: "title", label: "Case", render: (c) => <span><strong>{c.title}</strong><small className="table-subline">{c.group_id || c.student_id || ""}</small></span> },
                { key: "severity", label: "Severity", render: (c) => <Badge value={c.severity} /> },
                { key: "owner", label: "Owner", render: (c) => owner(c.owner) },
                { key: "due", label: "Due", render: (c) => fmt(c.due) },
              ]),
            )}
        </>
      );
    }
    if (role === "coordinator") {
      const own = groups.filter((g) => g.coordinator === user.id);
      const gids = new Set((own.length ? own : groups).map((g) => g.id));
      const f = figuresOf(gids);
      const mineOverdue = overdue.filter((x) => x.owner === user.id);
      const mineToday = dueToday.filter((x) => x.owner === user.id);
      return (
        <>
          {heading}
          <div className="stats">
            {tile("Your students", f.st.length, groupsDetail(gids.size, f.totals))}
            {contactTiles(f.contact)}
            {tile("Attendance this week", pct(attendanceOf(f.hd)), withUnmarked(f.hd, t("{v0} of {v1} sessions held", { v0: f.hd.length, v1: f.wk.length })))}
            {readsFeedback ? tile("Feedback this week", score(feedbackIn(f.hd)), t("Average of the three ratings")) : null}
            {tile("Service links submitted", share(f.linksIn, f.sub.length), t("{v0} students with 3 approved", { v0: f.linksDone }))}
            {tile("Gigs approved on the portal", f.portal.approved, t("{v0} with the coach · {v1} with the auditor", { v0: f.portal.coach, v1: f.portal.auditor }))}
            {tile("Graduated", f.portal.graduated, withSplit(t("{v0}% of your students, from the portal", { v0: f.st.length ? Math.round((100 * f.portal.graduated) / f.st.length) : 0 }), f.portal))}
            {tile("Overdue actions", mineOverdue.length, t("{v0} due today", { v0: mineToday.length }))}
          </div>
          {panel(t("Today's sessions"), sessionList(today.filter((s) => gids.has(s.group_id)), "No session today"))}
          {soon.some((s) => gids.has(s.group_id)) && panel(t("Coach not confirmed within 27 hours"), sessionList(soon.filter((s) => gids.has(s.group_id)), "Every coach has confirmed"))}
          {panel(t("Your groups this week"), perGroup([...gids]))}
          {(() => {
            const needing = critical.filter((s) => gids.has(s.group_id));
            return needing.length > 0 && panel(t("Students needing intervention"), studentRows(needing.slice(0, 6)), <span className="count">{needing.length}</span>);
          })()}
          {panel(
            t("Next actions"),
            taskRows([...mineOverdue, ...mineToday].slice(0, 5)),
            // Opens My work in the page, not a reload; the arrow points the way the text reads.
            <a href="/work" className="text-link" onClick={(event) => goTo("work", event)}>
              {t("View all")}{" "}{dir === "rtl" ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}
            </a>,
          )}
        </>
      );
    }
    if (role === "quality") {
      // The students whose services or gigs are this reviewer's to check;
      // everyone, for the Quality Lead.
      const total = (key: string) => submissions.reduce((n, r) => n + Number(r[key] || 0), 0);
      const done = submissions.filter((r) => submissionComplete(r)).length;
      const portal = sumPortalFigures(active.map((s) => s.portal));
      return (
        <>
          {heading}
          <div className="stats">
            {tile(isQualityLead ? "Active students" : "Your students", active.length, t("Whose services or gigs are checked by our quality team"))}
            {tile("Service links waiting for review", total("links_pending"), t("{v0} sent back to the student", { v0: total("links_need_correction") }))}
            {tile("Students with services complete", done, t("{v0} of {v1} students", { v0: done, v1: submissions.length }))}
            {tile("Gigs waiting for the coach", portal.coach, t("Our QC: {v0} approved · {v1} rejected · {v2} not checked yet", { v0: portal.waiting_qc_approved, v1: portal.waiting_qc_rejected, v2: Math.max(0, portal.coach - portal.waiting_qc_approved - portal.waiting_qc_rejected) }))}
            {tile("Gigs waiting for the auditor", portal.auditor, t("Approved by the coach on the portal"))}
            {tile("Gigs approved on the portal", portal.approved, t("{v0} rejected", { v0: portal.rejected }))}
            {tile("Graduated", portal.graduated, withSplit(t("{v0}% of these students, from the portal", { v0: active.length ? Math.round((100 * portal.graduated) / active.length) : 0 }), portal))}
          </div>
          {panel(
            t("Your queues"),
            <div className="detail-actions">
              <button className="small-btn" onClick={() => goTo("quality")}>{t("Open the review queue")}</button>
              <button className="small-btn" onClick={() => goTo("portal-qc")}>{t("Open Portal gigs QC")}</button>
            </div>,
          )}
        </>
      );
    }
    // Project Operations: the whole programme.
    const supervisors = [...new Set(groups.map((g) => g.supervisor).filter(Boolean))] as string[];
    return (
      <>
        {heading}
        <div className="stats">
          {tile("Active students", active.length, t("{v0} groups", { v0: groups.length }))}
          {contactTiles(contactAll)}
          {tile("Attendance this week", pct(attendanceOf(held)), withUnmarked(held, t("{v0} of {v1} sessions held", { v0: held.length, v1: week.length })))}
          {tile("Feedback this week", score(feedbackIn(held)), t("Average of the three ratings"))}
          {tile("Service links submitted", share(linksIn, submissions.length), t("{v0} students with 3 approved", { v0: linksDone }))}
          {tile("Graduated", portalTotals.graduated, withSplit(t("{v0} gigs approved · {v1} waiting on the portal", { v0: portalTotals.approved, v1: portalTotals.coach + portalTotals.auditor }), portalTotals))}
          {tile("Coach not confirmed (27 hours)", soon.length, t("Sessions starting soon"))}
          {tile("Urgent open cases", urgentCases.length, t("{v0} open in all", { v0: openCases.length }))}
        </div>
        {ordersRow()}
        {panel(t("Today's sessions"), sessionList(today, "No session today"))}
        {soon.length > 0 && panel(t("Coach not confirmed within 27 hours"), sessionList(soon, "Every coach has confirmed"))}
        {panel(t("Teams this week"), perPerson(supervisors, (id) => new Set(groups.filter((g) => g.supervisor === id).map((g) => g.id)), "Supervisor", true))}
        {urgentCases.length > 0 &&
          panel(
            t("Urgent open cases"),
            generic(urgentCases.slice(0, 15), [
              { key: "title", label: "Case", render: (c) => <span><strong>{c.title}</strong><small className="table-subline">{c.group_id || c.student_id || ""}</small></span> },
              { key: "severity", label: "Severity", render: (c) => <Badge value={c.severity} /> },
              { key: "owner", label: "Owner", render: (c) => owner(c.owner) },
              { key: "due", label: "Due", render: (c) => fmt(c.due) },
            ]),
          )}
      </>
    );
  }
  // The provider filter, shared by Students, Groups and Sessions.
  const providers = Array.from(new Set(groups.map((g) => g.provider).filter(Boolean))).sort() as string[];
  const providerOfGroup = new Map(groups.map((g) => [g.id, g.provider]));
  const inProvider = (groupId: string) => providerFilter === "All" || providerOfGroup.get(groupId) === providerFilter;
  const providerPick = (
    <Pick
      label={t("Provider")}
      value={providerFilter}
      onChange={(v) => {
        setProviderFilter(v);
        setPage(1);
      }}
      options={[{ value: "All", label: t("Every provider") }, ...providers.map((v) => ({ value: v, label: v }))]}
    />
  );
  // "Needs attention" at the top of Home for every role (25 December 2026,
  // app/inbox.tsx): each row opens where it is handled, as Home's own links do.
  const inboxPanel = (
    <Inbox
      data={d}
      bellOpen={notifications}
      nav={{
        goTo: (id) => goTo(id),
        search: setSearch,
        student: (id) => setSelected(students.find((s) => s.id === id) || null),
        bell: () => setNotifications(true),
        feedback: () => {
          setSessionTab("feedback");
          goTo("sessions");
        },
      }}
    />
  );
  // The role homes of the private version (31 December 2026, app/homes): the
  // same actions and the same checks as the classic screens, handed over.
  const homeContext = (): HomesContext => ({
    data: d,
    tabs: allowedModules,
    owner: (id) => owner(String(id || "")),
    goTo: (id) => goTo(id),
    search: setSearch,
    openStudent: (id) => setSelected(students.find((s) => s.id === id) || null),
    open,
    quick,
    busy,
    may,
    checklistOf,
    takesAttendance,
    canAttend,
    canReassign: can(user.roles, ["Coach Operations", "Operations Systems / Admin"]),
    joinKind: (r) => (demoAccount ? null : seesCoachLogin(r) && storedLogin("coach", r) ? "coach" : seesCoordinatorLogin(r) && storedLogin("coordinator", r) ? "coordinator" : null),
    showJoinLogin: (r, kind) => void showJoinLogin(r, kind),
    openAttendance,
    inbox: inboxPanel,
    demo: demoAccount,
  });
  // The page under any open form. Typing in a form, marking a register or
  // opening and closing a dialog changes only the form, and nothing here reads
  // it, so the page is not worked out and drawn again for each of them: at the
  // programme's size that took seconds per letter on a staff laptop (measured
  // 4 November 2026). Every other piece of state is listed; a test holds this
  // list to the states declared above.
  const content: any = useMemo(() => {
  let content: any;
  if (module === "home" && dashboardRole) {
    content = roleDashboard(dashboardRole);
  } else if (module === "home") {
    const stats = [
      {
        label: t("Active students"),
        value: students.filter((s) => s.lifecycle === "Active").length,
        detail: t("{v0} assigned groups", { v0: groups.length }),
        icon: Users,
        q: "All",
        go: "",
      },
      {
        label: t("Contact compliance"),
        value: compliance + "%",
        detail: t("{v0} students need contact", { v0: noContact.length }),
        icon: MessageSquare,
        q: "No Contact",
        go: "",
      },
      {
        label: t("Gigs waiting on the portal"),
        value: portalTotals.coach + portalTotals.auditor,
        detail: t("{v0} with the coach · {v1} with the auditor", { v0: portalTotals.coach, v1: portalTotals.auditor }),
        icon: Files,
        q: "All",
        go: "portal",
      },
      {
        label: t("Graduation progress"),
        value: portalGraduates.length,
        detail: withSplit(t("{v0}% achieved · 85% target", { v0: activeCount ? Math.round((portalGraduates.length / activeCount) * 100) : 0 }), portalTotals),
        icon: GraduationCap,
        q: "All",
        go: "portal",
      },
    ];
    content = (
      <>
        {inboxPanel}
        {/* Sessions students rated below 3 of 5, until someone handles each one. */}
        {can(user.roles, ["Coach Operations"]) && (
          <FeedbackAlertCard
            onOpen={() => {
              setSessionTab("feedback");
              goTo("sessions");
            }}
          />
        )}
        <div className="greeting">
          <div>
            <div className="eyebrow">{t("ROUND 5 / OPERATIONS OVERVIEW")}</div>
            <h1>{t("Keep every student moving.")}</h1>
            <p>{t("Your team’s priorities, progress and exceptions in one place.")}</p>
          </div>
          {may("contact") && (
            <button className="primary" onClick={() => open("contact")}>
              <Plus size={18} /> {t("Log contact")}
            </button>
          )}
        </div>
        <div className="stats">
          {stats.map((s) => (
            <button
              className="stat"
              key={s.label}
              onClick={() => (s.go ? goTo(s.go) : routeQueue(s.q))}
            >
              <div>
                <span>{t(s.label)}</span>
                <s.icon size={19} />
              </div>
              <strong>{s.value}</strong>
              <small>{s.detail}</small>
            </button>
          ))}
        </div>
        <div className="home-grid">
          <div className="main-column">
            <section className="priorities">
              <div className="panel-heading">
                <div>
                  <div className="eyebrow">{t("START HERE")}</div>
                  <h2>{t("Today needs your attention")}</h2>
                </div>
                <a className="text-link" href="/work">
                  {t("View my work")}{" "}<ArrowRight size={16} />
                </a>
              </div>
              <div className="priority-grid">
                {[
                  {
                    q: "Overdue",
                    n: overdue.length,
                    text: t("Overdue actions"),
                    icon: Clock3,
                    color: "red",
                  },
                  {
                    q: "Critical",
                    n: critical.length,
                    text: t("Critical students"),
                    icon: AlertTriangle,
                    color: "amber",
                  },
                  {
                    q: "Due Today",
                    n: dueToday.length,
                    text: t("Due today"),
                    icon: CheckCheck,
                    color: "blue",
                  },
                ].map((c) => (
                  <button
                    key={c.q}
                    className={"priority " + c.color}
                    onClick={() => routeQueue(c.q)}
                  >
                    <c.icon size={19} />
                    <strong>{c.n}</strong>
                    <span>{c.text}</span>
                    <ArrowUpRight size={16} />
                  </button>
                ))}
              </div>
            </section>
            {(() => {
              // Coach Operations checks the day's sessions in the morning.
              const morningChecks = can(user.roles, ["Coach Operations"])
                ? sessions
                    .filter((s) => s.status !== "Cancelled" && programDay(new Date(s.starts_at)) === programDay() && !checklistOf(s).coach_ops_checked?.done)
                    .sort((a, b) => a.starts_at.localeCompare(b.starts_at))
                : [];
              if (!morningChecks.length) return null;
              const line = (s: Row) => `${s.group_id} · ${t("Week {v0}", { v0: s.week })} · ${new Date(s.starts_at).toLocaleTimeString(locale === "ar" ? "ar-EG-u-nu-latn" : "en-GB", { hour: "numeric", hour12: true, minute: "2-digit", timeZone: "Africa/Cairo" })}`;
              return panel(
                t("Session follow-ups"),
                <div className="followup-list">
                  {morningChecks.map((s) => (
                    <div className="task-row" key={"co-" + s.id}>
                      <CheckCheck size={16} />
                      <div className="task-main">
                        <strong>{t("Check today's session")}</strong>
                        <small>{line(s)} · {owner(s.coach_id)}</small>
                      </div>
                      <button className="small-btn" disabled={busy} onClick={() => quick("session_check", { id: s.id, item: "coach_ops_checked", done: true })}>{t("Mark done")}</button>
                    </div>
                  ))}
                </div>,
                <span className="count">{morningChecks.length}</span>,
              );
            })()}
            {panel(
              t("Next actions"),
              taskRows([...overdue, ...dueToday].slice(0, 5)),
              <a href="/work" className="text-link">
                {t("View all")}{" "}<ChevronRight size={16} />
              </a>,
            )}
            {panel(
              t("Students needing intervention"),
              studentRows(critical.slice(0, 4)),
              <span className="count">{critical.length}</span>,
            )}
          </div>
          <div className="side-column">
            <section className="journey-card">
              <div className="eyebrow">{t("COHORT JOURNEY")}</div>
              <h2>{t("Progress on the portal.")}</h2>
              <p>{t("From the portal's latest students and gigs sheets.")}</p>
              <div className="journey-total">
                <strong>{portalGraduates.length}</strong>
                <span>
                  {t("of {v0} students", { v0: activeCount })}
                  <br />
                  {t("graduated")}
                </span>
              </div>
              {portalSplit && <p className="footnote">{portalSplit}</p>}
              <Progress
                value={
                  activeCount
                    ? (portalGraduates.length / activeCount) * 100
                    : 0
                }
              />
              <div className="target-line">
                <span>{t("Current progress")}</span>
                <span>{t("Target 85%")}</span>
              </div>
              <div className="journey-stages">
                {(
                  [
                    ["No approved gig yet", (s: Row) => !s.portal?.graduated && !(Number(s.portal?.approved) > 0)],
                    ["1 approved gig", (s: Row) => !s.portal?.graduated && Number(s.portal?.approved) === 1],
                    ["2 approved gigs", (s: Row) => !s.portal?.graduated && Number(s.portal?.approved) === 2],
                    ["3 or more, not graduated yet", (s: Row) => !s.portal?.graduated && Number(s.portal?.approved) >= 3],
                    ["Graduated", (s: Row) => Boolean(s.portal?.graduated)],
                  ] as [string, (s: Row) => boolean][]
                ).map(([label, test], i) => (
                  <div key={label}>
                    <span>
                      <i className={"stage-dot dot-" + Math.min(i, 3)} />
                      {t(label)}
                    </span>
                    <strong>{students.filter((s) => s.lifecycle === "Active" && test(s)).length}</strong>
                  </div>
                ))}
              </div>
              <a href="/portal" onClick={(event) => goTo("portal", event)}>
                {t("Open the Gigs portal view")}{" "}<ArrowRight size={16} />
              </a>
            </section>
            {panel(
              t("Upcoming sessions"),
              <div className="session-mini">
                {(d.sessions || []).slice(0, 3).map((s: Row) => (
                  <a key={s.id} href="/sessions">
                    <span className="calendar-stamp">
                      <strong>{new Date(s.starts_at).getDate()}</strong>
                      <small>
                        {new Date(s.starts_at).toLocaleDateString("en", {
                          month: "short",
                        })}
                      </small>
                    </span>
                    <span>
                      <strong><GroupId id={s.group_id} /> {t("· Delivery clinic")}</strong>
                      <small>
                        {new Date(s.starts_at).toLocaleTimeString("en", {
                          hour: "numeric", hour12: true,
                          minute: "2-digit",
                        })}{" "}
                        {t("· Week")}{" "}{s.week}
                      </small>
                    </span>
                  </a>
                ))}
              </div>,
            )}
            <div className="policy-note">
              <ShieldCheck size={20} />
              <div>
                <strong>{t("Every action has a trail")}</strong>
                <p>{t("Round 5 policy v1 · Staff access only")}</p>
              </div>
            </div>
          </div>
        </div>
      </>
    );
  } else if (module === "program") {
    content = <ProgramFlow />;
  } else if (module === "students" && onlyCoach) {
    // A coach's student table: graduation, the portal's accepted and rejected
    // gigs, and each week's attendance. Contact follow-up is the coordinators'.
    content = <CoachProgress />;
  } else if (module === "students") {
    // Counts of each student's service links, for the services filters.
    const servicesOf = new Map<string, Row>(serviceSubmissionStatus.map((r: Row) => [r.student_id, r]));
    const countIs = (n: number, pick: string) => pick === "All" || (pick === "3+" ? n >= 3 : n === Number(pick));
    const rows = students
      .filter(qMatch)
      .filter((s) => inProvider(s.group_id))
      .filter((s) => {
        const c = servicesOf.get(s.id) || {};
        return (
          countIs(Number(c.links_submitted) || 0, studentServices.uploaded) &&
          countIs(Number(c.links_locked) || 0, studentServices.approved) &&
          (studentServices.rejected === "All" ||
            (studentServices.rejected === "Yes" ? Number(c.links_need_correction) > 0 : !Number(c.links_need_correction)))
        );
      })
      .filter(
        (s) =>
          filter === "All" ||
          (filter === "At risk in my groups" && ["At Risk", "Critical"].includes(s.risk.status)) ||
          (filter === "No contact this week" && s.contact_due) ||
          (filter === "No Contact" && noContact.includes(s)) ||
          (filter === "Graduated" && s.graduation.includes("Graduate")) ||
          s.risk.status === filter,
      );
    // A coordinator's or supervisor's number is their own groups' students, counted once, as on the Overview. Students of other
    // groups that they can reach through a client account or a coach role stay in the list for the work but are shown apart.
    const ownGroupIds = dashboardRole === "coordinator" ? groupsHeldBy(groups, user.id, ["coordinator"]) : dashboardRole === "supervisor" ? groupsHeldBy(groups, user.id, ["supervisor"]) : new Set<string>();
    const ownRows = ownGroupIds.size ? rows.filter((s) => ownGroupIds.has(s.group_id)) : rows;
    // The split behind the note under the filters (25 December 2026): how many are listed, how many are the person's own and
    // how many belong to other groups. The number in the panel heading is still the person's own students, as it always was.
    const total = listedTotals(rows.length, ownRows.length);
    content = (
      <>
        <PortalFreshness compact />
        <div className="filter-row">
          {providerPick}
          {serviceSubmissionStatus.length > 0 && (
            <>
              <Pick label={t("Service links submitted")} value={studentServices.uploaded} onChange={(uploaded) => setStudentServices({ ...studentServices, uploaded })} options={[{ value: "All", label: t("Any number") }, { value: "0", label: t("None") }, "1", "2", "3+"]} />
              <Pick label={t("Service links approved")} value={studentServices.approved} onChange={(approved) => setStudentServices({ ...studentServices, approved })} options={[{ value: "All", label: t("Any number") }, { value: "0", label: t("None") }, "1", "2", "3+"]} />
              <Pick label={t("Sent back by quality")} value={studentServices.rejected} onChange={(rejected) => setStudentServices({ ...studentServices, rejected })} options={[{ value: "All", label: t("Either") }, { value: "Yes", label: t("Has a link to correct") }, { value: "No", label: t("Nothing to correct") }]} />
            </>
          )}
        </div>
        {total.others > 0 && (
          <p className="table-subline">{t("{v0} listed: {v1} are your students and {v2} are students of other groups, shown because you reach them through your client accounts or coach roles.", { v0: total.listed, v1: total.own, v2: total.others })}</p>
        )}
        {panel(
          t("Student directory"),
          rows.length ? (
            paginate(rows, (pageRows) =>
              studentRows(pageRows, (s) => (
                <StudentExtras lastContact={s.last_contact} services={serviceSubmissionStatus.length ? servicesSummary(servicesOf.get(s.id)) : null} day={fmt} />
              )),
            )
          ) : students.length ? (
            <FilteredEmpty
              title={t("No student matches these filters")}
              text={t("Clear the search or a filter to see more students.")}
              clearLabel={t("Clear filters")}
              onClear={() => {
                setSearch("");
                setFilter("All");
                setProviderFilter("All");
                setStudentServices({ uploaded: "All", approved: "All", rejected: "All" });
              }}
            />
          ) : (
            <FilteredEmpty filtered={false} title={t("There are no students in your workspace yet")} />
          ),
          <span className="count">{ownRows.length}</span>,
        )}
      </>
    );
  } else if (module === "work") {
    let rows = openTasks.filter(qMatch);
    if (filter === "Overdue")
      rows = rows.filter((t) => t.due < new Date().toISOString());
    if (filter === "Due Today")
      rows = rows.filter((t) => t.due.slice(0, 10) === today());
    if (["No Contact", "At Risk", "Critical"].includes(filter)) {
      const ids = new Set(
        (filter === "No Contact"
          ? noContact
          : filter === "Critical"
            ? critical
            : atRisk
        ).map((s) => s.id),
      );
      rows = rows.filter((t) => ids.has(t.student_id));
    }
    if (filter === "Rejected Evidence")
      rows = rows.filter((t) => t.category === "Correction");
    if (filter === "Service corrections")
      rows = rows.filter((t) => t.category === "Service correction");
    if (filter === "Evidence Blocker")
      rows = rows.filter((t) =>
        evidence.some(
          (e) =>
            e.student_id === t.student_id &&
            !["Accepted", "Closed L3"].includes(e.status),
        ),
      );
    if (filter === "Account Requests Pending")
      rows = rows.filter((t) =>
        (d.requests || []).some(
          (r: Row) => r.student_id === t.student_id && r.status === "Submitted",
        ),
      );
    if (filter === "Open Escalations")
      rows = rows.filter((t) =>
        (d.cases || []).some(
          (c: Row) => c.student_id === t.student_id && c.status !== "Closed",
        ),
      );
    // The queue tabs, a My actions / Everyone switch and the list are app/people-ui.tsx (25 December 2026).
    // It opens on Everyone, as the page always did; the switch keeps the person's own actions.
    content = (
      <WorkQueue
        rows={rows}
        open={openTasks}
        userId={user.id}
        filter={filter}
        onFilter={setFilter}
        everyone={{ all: openTasks.length, overdue: overdue.length, dueToday: dueToday.length, noContact: noContact.length }}
        noContactIds={new Set(noContact.map((s) => String(s.id)))}
        nowIso={nowIso}
        searching={searchQuery.trim() !== ""}
        render={(shown) => paginate([...shown].sort((a, b) => a.due.localeCompare(b.due)), taskRows)}
        onClear={() => {
          setFilter("All");
          setSearch("");
        }}
      />
    );
  } else if (module === "groups") {
    // The cards come from app/people-ui.tsx, which adds the sort and the empty block (25 December 2026).
    content = (
      <SortedGroups
        groups={groups.filter(qMatch).filter((g) => inProvider(g.id))}
        before={providerPick}
        measure={(g) => {
          const ss = students.filter((s) => s.group_id === g.id);
          return { critical: ss.filter((s) => s.risk.status === "Critical").length, students: ss.length };
        }}
        empty={
          <GroupsEmpty
            hasGroups={groups.length > 0}
            onClear={() => {
              setSearch("");
              setProviderFilter("All");
            }}
          />
        }
        render={(g) => {
          const ss = students.filter((s) => s.group_id === g.id);
          const cc = ss.filter((s) => s.risk.status === "Critical").length;
          // The group's job profile: the one most of its students are enrolled on.
          const profiles = ss.reduce((out: Row, s) => (s.job_profile ? ((out[s.job_profile] = (out[s.job_profile] || 0) + 1), out) : out), {} as Row);
          const jobProfile = Object.entries(profiles).sort((a: any, b: any) => b[1] - a[1])[0]?.[0];
          // The changes people make now and then sit behind one Manage button, each with the same
          // check it had as a button on the card; the links people use every day stay in view
          // (25 December 2026).
          const peopleGroup = t("People");
          const manage: RowAction[] = [
            ...(can(user.roles, ["Project Operations", "Operations Systems / Admin"]) || (can(user.roles, ["Team Supervisor"]) && g.supervisor === user.id)
              ? [
                  {
                    key: "coordinator",
                    group: peopleGroup,
                    label: t("Change coordinator"),
                    onClick: () => open("bulk_group_owner", { group_ids: [g.id], owner_type: "Coordinator", owner: g.coordinator }),
                  },
                ]
              : []),
            ...(can(user.roles, ["Coach Operations"]) && g.status !== "Archived"
              ? [
                  {
                    key: "coach",
                    group: peopleGroup,
                    label: t("Change coach"),
                    onClick: () =>
                      open("group_coach", {
                        group_ids: [g.id],
                        owner_type: "Coach",
                        owner: g.coach && g.coach !== "system-unassigned-coach" ? g.coach : "",
                        from: new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" }),
                      }),
                  },
                ]
              : []),
            ...(can(user.roles, ["Coach Operations"]) && g.status !== "Archived" && g.coach && g.coach !== "system-unassigned-coach"
              ? [
                  {
                    key: "remove-coach",
                    group: peopleGroup,
                    label: t("Remove coach"),
                    onClick: () =>
                      open("group_coach_remove", {
                        group_ids: [g.id],
                        owner_type: "Coach",
                        remove: true,
                        coach_name: g.coach_name,
                        from: new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" }),
                      }),
                  },
                ]
              : []),
            ...(can(user.roles, ["Project Operations", "Operations Systems / Admin"]) || g.coordinator === user.id || g.supervisor === user.id
              ? [
                  {
                    key: "whatsapp",
                    group: t("Links"),
                    label: g.whatsapp_link ? t("Change WhatsApp link") : t("Add WhatsApp group link"),
                    onClick: () => open("group_whatsapp", { id: g.id, whatsapp_link: g.whatsapp_link || "" }),
                  },
                ]
              : []),
            ...(can(user.roles, ["Operations Systems / Admin"])
              ? [{ key: "gate", group: t("Administration"), label: t("Weekly gate"), onClick: () => open("group_gate", { group_id: g.id, week: g.week }) }]
              : []),
          ];
          return (
            <section className="panel group-card" key={g.id}>
              <div className="group-top">
                <span className="group-icon">
                  <Layers size={22} />
                </span>
                <Badge value={g.trajectory} />
              </div>
              <small>
                <GroupId id={g.id} /> · {g.provider}
              </small>
              <h2>{g.name}</h2>
              {jobProfile && (
                <p className="group-profile">
                  <BriefcaseBusiness size={13} /> <bdi>{jobProfile}</bdi>
                </p>
              )}
              <p>
                {t("{v0} pathway · Week {v1}", { v0: t(g.pathway), v1: g.week })}
              </p>
              <p className="footnote">{trajectoryReason(g.trajectory_reason)}</p>
              <div className="group-metrics">
                <span>
                  <strong>{ss.length}</strong> {t("Students")}
                </span>
                <span>
                  <strong>{cc}</strong> {t("Critical")}
                </span>
                <span>
                  <strong>
                    {ss.filter((s) => s.graduation.includes("Graduate")).length}
                  </strong>{" "}
                  {t("Graduated")}
                </span>
              </div>
              <div className="group-owners">
                <span>
                  {t("Coordinator")}{" "}<strong>{g.coordinator_name}</strong>
                </span>
                <span>
                  {t("Coach")}{" "}<strong>{g.coach_name}</strong>
                </span>
              </div>
              <div className="detail-actions">
                {g.session_link && (
                  <a className="small-btn" href={safeHref(g.session_link)} target="_blank" rel="noreferrer">
                    <ExternalLink size={14} /> {t("Session link")}
                  </a>
                )}
                {g.whatsapp_link && (
                  <a className="small-btn wa-btn" href={safeHref(g.whatsapp_link)} target="_blank" rel="noreferrer">
                    <MessageCircle size={14} /> {t("WhatsApp group")}
                  </a>
                )}
                <RowActions actions={manage} label={t("Manage")} />
                <button
                  className="group-link"
                  onClick={() => {
                    window.history.pushState(null, "", "/students?queue=All");
                    setFilter("All");
                    setSearch(g.id);
                    setModule("students");
                    window.scrollTo({ top: 0 });
                  }}
                >
                  {t("Open student group")}{" "}<ArrowRight size={16} />
                </button>
              </div>
            </section>
          );
        }}
      />
    );
  } else if (module === "sessions") {
    const activeSessions = sessions.filter((s) => s.status !== "Cancelled");
    const missingAttendance = activeSessions.filter((session) => {
      if (Date.parse(session.starts_at) > Date.now()) return false;
      const expected = rosterOf(session).length;
      const recorded = new Set(marksOf(session.id).map((row) => row.student_id)).size;
      return expected > recorded;
    });
    const coverageGaps = groups.filter(
      (group) =>
        group.status === "Active" &&
        !groupCoaches.some(
          (coach) =>
            coach.group_id === group.id &&
            coach.status === "Active" &&
            coach.onboarding_status === "Complete",
        ),
    );
    // Day of the week and start time, in Cairo, for the filters.
    const sessionDay = (s: Row) => cairoWeekday(s.starts_at);
    const sessionTime = (s: Row) => cairoTime(s.starts_at, locale);
    const weekdays = ["Saturday", "Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];
    // Start times in clock order (the labels are 12-hour, so they cannot sort as text).
    const clock = (s: Row) => cairoClock(s.starts_at);
    const times = Array.from(new Map([...sessions].sort((a, b) => clock(a) - clock(b)).map((s) => [sessionTime(s), true])).keys());
    // One week at a time, Friday to Thursday in Cairo (the programme's week),
    // with arrows to step back and forward.
    const weekStart = (() => {
      const today = new Date(programDay() + "T00:00:00Z");
      const back = (today.getUTCDay() + 2) % 7; // days since Friday
      return new Date(today.getTime() - back * 86400000 + sessionWeek * 7 * 86400000);
    })();
    const weekEnd = new Date(weekStart.getTime() + 7 * 86400000);
    const inShownWeek = (s: Row) => {
      const day = cairoDayOf(s.starts_at);
      return day >= weekStart.toISOString().slice(0, 10) && day < weekEnd.toISOString().slice(0, 10);
    };
    const weekLabel = (() => {
      const f = (d: Date) => d.toLocaleDateString(locale === "ar" ? "ar-EG-u-nu-latn" : "en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
      return `${f(weekStart)} – ${f(new Date(weekEnd.getTime() - 86400000))}`;
    })();
    const sessionRows = sessions
      .filter(qMatch)
      .filter((s) => inProvider(s.group_id))
      .filter(inShownWeek)
      .filter((session) => filter === "All" || session.status === filter)
      .filter((session) => sessionFilters.day === "All" || sessionDay(session) === sessionFilters.day)
      .filter((session) => sessionFilters.time === "All" || sessionTime(session) === sessionFilters.time)
      .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
    // What coordinators wrote after their sessions; the server sends only what this person may read.
    const sessionNotes: Row[] = d.sessionNotes || [];
    const myNotes = new Map<string, Row>(sessionNotes.filter((n) => n.author === user.id).map((n) => [n.session_id, n]));
    const readsSessionNotes = sessionNotes.length > 0 || (can(user.roles, ["Coach Operations", "Project Operations", "Operations Systems / Admin"]) && !can(user.roles, ["Coach"]));
    // What happened in the sessions: attendance, feedback and who held them.
    const ended = (x: Row) => x.status !== "Cancelled" && sessionEnded(x as any);
    const inRange = (iso: string) =>
      (!insightFilters.from || iso.slice(0, 10) >= insightFilters.from) && (!insightFilters.to || iso.slice(0, 10) <= insightFilters.to);
    const insightSessions = sessions
      .filter((x) => inProvider(x.group_id))
      .filter((x) => insightFilters.group === "All" || x.group_id === insightFilters.group)
      .filter((x) => insightFilters.coach === "All" || x.coach_id === insightFilters.coach)
      .filter((x) => inRange(x.starts_at));
    const coachesSeen = Array.from(new Set(sessions.map((x) => x.coach_id).filter(Boolean))) as string[];
    // The provider chosen on the Schedule also narrows the registers, so the control is here too (25 December 2026).
    const insightFilterRow = (
      <div className="filter-row">
        {providerPick}
        <Pick label={t("Group")} value={insightFilters.group} onChange={(group) => setInsightFilters({ ...insightFilters, group })} options={[{ value: "All", label: t("Every group") }, ...groups.map((g) => ({ value: g.id, label: groupLabel(g.id, t) }))]} />
        <Pick label={t("Coach")} value={insightFilters.coach} onChange={(coach) => setInsightFilters({ ...insightFilters, coach })} options={[{ value: "All", label: t("Every coach") }, ...coachesSeen.map((id) => ({ value: id, label: owner(id) }))]} />
        <label className="field date-filter">{t("From")}<input type="date" value={insightFilters.from} onChange={(e) => setInsightFilters({ ...insightFilters, from: e.target.value })} /></label>
        <label className="field date-filter">{t("To")}<input type="date" value={insightFilters.to} onChange={(e) => setInsightFilters({ ...insightFilters, to: e.target.value })} /></label>
      </div>
    );

    // Attendance: each held session's register, and the students missing sessions.
    const heldSessions = insightSessions.filter(ended).sort((a, b) => b.starts_at.localeCompare(a.starts_at));
    const registerOf = (x: Row) => {
      const roster = rosterOf(x);
      const marks = marksOf(x.id);
      const present = marks.filter((a) => a.status !== "Absent").length;
      return { roster: roster.length, present, absent: marks.length - present, unmarked: Math.max(0, roster.length - marks.length) };
    };
    const registers = heldSessions.map((x) => ({ ...x, register: registerOf(x) }));
    const marked = registers.reduce((n, x) => n + x.register.present + x.register.absent, 0);
    const presentTotal = registers.reduce((n, x) => n + x.register.present, 0);
    const studentAttendance = (() => {
      const byStudent = new Map<string, Row>();
      for (const x of heldSessions)
        for (const st of rosterOf(x)) {
          const row = byStudent.get(st.id) || { id: st.id, name: st.name, group_id: st.group_id, held: 0, present: 0, absent: 0, last: "" };
          row.held += 1;
          const mark = index.markOf(x.id, st.id);
          if (mark?.status === "Absent") row.absent += 1;
          else if (mark) {
            row.present += 1;
            if (x.starts_at > row.last) row.last = x.starts_at;
          }
          byStudent.set(st.id, row);
        }
      return Array.from(byStudent.values())
        .filter((r) => !insightFilters.absentOnly || r.absent > 0)
        .sort((a, b) => b.absent - a.absent || a.name.localeCompare(b.name));
    })();

    // Sessions held, for paying coaches and coordinators: each session counts
    // for the coach and coordinator it had when it was held.
    const payMonth = insightFilters.month;
    const paySessions = sessions.filter(ended).filter((x) => payMonth === "All" || x.starts_at.slice(0, 7) === payMonth);
    const verified = (x: Row) => {
      const st = checklistOf(x);
      return Boolean(st.attendance_taken?.done || st.instructor_entered?.done);
    };
    // Coach payout: an Outcome coach is paid 300 a session and 250 for each of
    // their graduates who did not use a purchased service; a Support coach 500
    // a session. A session is paid at the coach's type in that group; a
    // backup coach at their own title.
    const coachTypeFor = (coachId: string, groupId: string) => {
      const row = groupCoaches.find((c) => c.user_id === coachId && c.group_id === groupId && ["Outcome Coach", "Support Coach"].includes(c.coach_type));
      if (row) return row.coach_type;
      const title = staff.find((x: Row) => x.id === coachId)?.title || "";
      if (["Outcome Coach", "Support Coach"].includes(title)) return title;
      // A coordinator or backup coach standing in is paid at the group's own coach type.
      const groupType = groupCoaches.find((c) => c.group_id === groupId && c.status === "Active" && ["Outcome Coach", "Support Coach"].includes(c.coach_type))?.coach_type;
      return groupType || title || "Coach";
    };
    const coachPay = (r: Row) => {
      const types = r.sessions.map((x: Row) => coachTypeFor(r.person, x.group_id));
      const type = types.includes("Outcome Coach") ? "Outcome Coach" : types.includes("Support Coach") ? "Support Coach" : types[0];

      const outcomeGroups = new Set(groupCoaches.filter((c) => c.user_id === r.person && c.coach_type === "Outcome Coach" && c.status === "Active").map((c) => c.group_id));
      // Purchased: a paid service recorded on a client account, or a service
      // bought through one on the Accounts tab (2 November 2026: these were missed).
      const purchased = new Set([...gigs.filter((g) => g.account_id).map((g) => g.student_id), ...(d.purchasedStudents || [])]);
      const graduates = students.filter((x) => outcomeGroups.has(x.group_id) && /Graduat/.test(x.graduation || "") && !purchased.has(x.id)).length;
      const pay = coachPayout(types, graduates);
      return { type, rate: (coachRates as Row)[type] || 0, graduates, ...pay };
    };
    // Coordinators and supervisors: the students of their groups and how many graduated.
    const peoplePay = (r: Row) => {
      const theirGroups = new Set(
        groups.filter((g) => (insightFilters.payee === "Supervisors" ? g.supervisor : g.coordinator) === r.person).map((g) => g.id),
      );
      const theirs = students.filter((x) => theirGroups.has(x.group_id));
      return { students: theirs.length, graduated: theirs.filter((x) => /Graduat/.test(x.graduation || "")).length };
    };
    // Supervisors are paid on the sessions of their groups.
    const supervisorOf = (x: Row) => groups.find((g) => g.id === x.group_id)?.supervisor;
    const payRows = Object.values(
      paySessions.reduce((out: Row, x: Row) => {
        const id =
          (insightFilters.payee === "Coordinators" ? x.coordinator_id : insightFilters.payee === "Supervisors" ? supervisorOf(x) : x.coach_id) || "none";
        const row = (out[id] ||= { person: id, sessions: [] as Row[] });
        row.sessions.push(x);
        return out;
      }, {} as Row),
    )
      .map((r: Row) => ({
        ...r,
        held: r.sessions.length,
        verified: r.sessions.filter(verified).length,
        hours: r.sessions.reduce((n: number, x: Row) => n + Number(x.duration_minutes || 180) / 60, 0),
        groups: new Set(r.sessions.map((x: Row) => x.group_id)).size,
      }))
      .map((r: Row) => (insightFilters.payee === "Coaches" ? { ...r, ...coachPay(r) } : { ...r, ...peoplePay(r) }))
      .sort((a: Row, b: Row) => b.held - a.held) as Row[];
    const months = Array.from(new Set(sessions.filter(ended).map((x) => x.starts_at.slice(0, 7)))).sort().reverse();
    const downloadPay = () => {
      const coaches = insightFilters.payee === "Coaches";
      const lines = [
        ["Person", "Role", "Sessions held", "Verified", "Hours", "Groups", ...(coaches ? ["Coach type", "Rate (EGP)", "Sessions pay (EGP)", "Graduates without purchased services", "Graduate bonus (EGP)", "Payout (EGP)"] : ["Students", "Graduated"]), "Session dates"].join(","),
      ];
      for (const r of payRows)
        lines.push(
          [
            owner(r.person),
            insightFilters.payee === "Coordinators" ? "Coordinator" : insightFilters.payee === "Supervisors" ? "Supervisor" : "Coach",
            r.held,
            r.verified,
            r.hours,
            r.groups,
            ...(coaches ? [r.type, r.rate, r.sessionsPay, r.graduates, r.bonus, r.total] : [r.students, r.graduated]),
            r.sessions.map((x: Row) => `${x.starts_at.slice(0, 10)} ${x.group_id} W${x.week}`).join("; "),
          ]
            .map((v) => `"${String(v).replace(/"/g, '""')}"`)
            .join(","),
        );
      const blob = new Blob(["\ufeff" + lines.join("\n")], { type: "text/csv;charset=utf-8" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `sessions-held-${insightFilters.payee.toLowerCase()}-${payMonth}.csv`;
      a.click();
    };
    // Payment calculations are Coach Operations' (and the administrators').
    const paysPeople = can(user.roles, ["Coach Operations", "Operations Systems / Admin"]);
    const egp = (v: number) => "EGP " + Math.round(v).toLocaleString("en-US");
    // Who marks a session done once it has started, so its feedback opens at once.
    const marksDone = (r: Row) =>
      r.status !== "Cancelled" &&
      (can(user.roles, ["Coach Operations", "Project Operations", "Operations Systems / Admin"]) || sessionGroupOf(r)?.coordinator === user.id || r.coordinator_id === user.id);

    content = (
      <Tabs value={sessionTab} onValueChange={setSessionTab}>
        <TabsList>
          <TabsTrigger value="schedule">{t("Schedule")}</TabsTrigger>
          <TabsTrigger value="attendance">{t("Attendance")}</TabsTrigger>
          {readsFeedback && <TabsTrigger value="feedback">{t("Feedback")} <span className="count">{(d.sessionFeedback || []).length}</span></TabsTrigger>}
          {readsSessionNotes && <TabsTrigger value="notes">{t("Coordinators' feedback")} <span className="count">{sessionNotes.length}</span></TabsTrigger>}
          {paysPeople && <TabsTrigger value="pay">{t("Sessions held")}</TabsTrigger>}
        </TabsList>
        <TabsContent value="schedule">
        {/* The figures count every week, not the week below. Four are buttons: three filter the week shown (on top of
            the other filters, so a figure can read more than the schedule then lists) and Missing attendance opens the
            Attendance tab. A figure with no filter of its own stays plain. Same numbers as before (25 December 2026). */}
        <div className="mini-stats session-stats">
          {(() => {
            const view = { filter, week: sessionWeek, day: sessionFilters.day };
            const todayName = new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "Africa/Cairo" }).format(new Date());
            const allWeeks = t("all weeks");
            const press = (figure: "today" | "unconfirmed" | "attendance" | "cancelled") => () => {
              const to = figureTarget(figure, view, todayName);
              if ("tab" in to) setSessionTab(to.tab);
              else {
                setFilter(to.view.filter);
                setSessionWeek(to.view.week);
                setSessionFilters({ ...sessionFilters, day: to.view.day });
              }
            };
            return (
              <>
                <SessionFigureButton
                  value={
                    activeSessions.filter(
                      (session) =>
                        (session.session_day ||
                          programDay(new Date(session.starts_at))) === programDay(),
                    ).length
                  }
                  label={t("Sessions today")}
                  title={t("Today's sessions that are not cancelled. Pressing it shows today and keeps your other filters, the status filter included.")}
                  pressed={figureIsOn("today", view, todayName)}
                  onPress={press("today")}
                />
                <SessionFigureButton
                  value={sessions.filter((session) => session.status === "Scheduled").length}
                  label={t("Unconfirmed coaches")}
                  scope={allWeeks}
                  pressed={figureIsOn("unconfirmed", view, todayName)}
                  onPress={press("unconfirmed")}
                />
                <SessionFigureButton value={missingAttendance.length} label={t("Missing attendance")} scope={allWeeks} onPress={press("attendance")} />
                <SessionFigureButton
                  value={sessions.filter((session) => session.status === "Cancelled").length}
                  label={t("Cancelled sessions")}
                  scope={allWeeks}
                  pressed={figureIsOn("cancelled", view, todayName)}
                  onPress={press("cancelled")}
                />
                <SessionFigureButton
                  value={
                    evidence.filter(
                      (item) =>
                        item.status === "Coordinator L1" &&
                        Date.now() - Date.parse(item.stage_at) > 24 * 3600000,
                    ).length
                  }
                  label={t("Coordinator checks >24h")}
                  scope={allWeeks}
                />
                <SessionFigureButton value={coverageGaps.length} label={t("Coverage gaps")} />
              </>
            );
          })()}
        </div>
        <p className="footnote">{t("Pressing a figure filters the week shown and keeps your other filters.")}</p>
        <div className="filter-row">
          <div className="week-nav" role="group" aria-label={t("Week")}>
            <button type="button" className="small-btn" onClick={() => setSessionWeek(sessionWeek - 1)} aria-label={t("Previous week")}>
              {dir === "rtl" ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
            </button>
            <span className="week-nav-label">
              <strong>{weekLabel}</strong>
              <small>{sessionWeek === 0 ? t("This week") : sessionWeek === -1 ? t("Last week") : sessionWeek === 1 ? t("Next week") : sessionWeek > 0 ? t("In {v0} weeks", { v0: sessionWeek }) : t("{v0} weeks ago", { v0: -sessionWeek })}</small>
            </span>
            <button type="button" className="small-btn" onClick={() => setSessionWeek(sessionWeek + 1)} aria-label={t("Next week")}>
              {dir === "rtl" ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}
            </button>
            {sessionWeek !== 0 && (
              <button type="button" className="small-btn" onClick={() => setSessionWeek(0)}>{t("This week")}</button>
            )}
          </div>
          {providerPick}
          <Pick
            label={t("Day")}
            value={sessionFilters.day}
            onChange={(day) => setSessionFilters({ ...sessionFilters, day })}
            options={[{ value: "All", label: t("Every day") }, ...weekdays.map((d) => ({ value: d, label: t(d) }))]}
          />
          <Pick
            label={t("Time")}
            value={sessionFilters.time}
            onChange={(time) => setSessionFilters({ ...sessionFilters, time })}
            options={[{ value: "All", label: t("Any time") }, ...times.map((v) => ({ value: v, label: v }))]}
          />
        </div>
        {panel(
          t("Session schedule"),
          generic(
            sessionRows,
        [
          // Week and duration sit under the time, and the group under the session's name, so the
          // table has fewer columns and the buttons stay on screen (25 December 2026). The time
          // reads in the page's language; it was always English ("5:00 PM" on the Arabic page).
          {
            key: "starts_at",
            label: t("Date & time"),
            render: (r) => (
              <>
                <strong>{fmt(r.starts_at)}</strong>
                <small className="block">
                  {new Date(r.starts_at).toLocaleTimeString(locale === "ar" ? "ar-EG-u-nu-latn" : "en", {
                    hour: "numeric", hour12: true,
                    minute: "2-digit",
                    timeZone: "Africa/Cairo",
                  })}
                </small>
                <small className="table-subline">{t("Week {v0}", { v0: r.week })} · {t("{v0} min", { v0: r.duration_minutes || 180 })}</small>
              </>
            ),
          },
          {
            key: "title",
            label: t("Session"),
            render: (r) =>
              takesAttendance(r) ? (
                <>
                  <button className="text-link session-open" onClick={() => openAttendance(r)} title={t("Take attendance")}>
                    <strong>{sessionName(r.title)}</strong>
                    <small className="table-subline">{t("Attendance: {v0}/{v1}", { v0: marksOf(r.id).length, v1: rosterOf(r).length })}</small>
                  </button>
                  <small className="table-subline"><GroupId id={r.group_id} /></small>
                </>
              ) : (
                <>
                  <strong>{sessionName(r.title)}</strong>
                  <small className="table-subline"><GroupId id={r.group_id} /></small>
                </>
              ),
          },
          // Supervisors and the leaders follow up with the coordinator directly.
          ...(can(user.roles, ["Team Supervisor", "Project Operations", "Coach Operations", "Operations Systems / Admin", "Higher Board"])
            ? [
                {
                  key: "coordinator_id",
                  label: t("Coordinator"),
                  render: (r: Row) => {
                    const id = r.coordinator_id || groups.find((g) => g.id === r.group_id)?.coordinator;
                    const reach = reachOf(id);
                    return (
                      <span>
                        {owner(id)}
                        {reach && (
                          <small className="table-subline reach-links">
                            <a href={reach.tel} dir="ltr" title={t("Call")}><Phone size={12} /> {reach.shown}</a>
                            {reach.wa && <a href={reach.wa} target="_blank" rel="noreferrer" title="WhatsApp"><MessageCircle size={12} /></a>}
                          </small>
                        )}
                      </span>
                    );
                  },
                },
              ]
            : []),
          {
            key: "coach_id",
            label: t("Coach"),
            // The coach's phone and WhatsApp, to reach them fast before or during the session.
            render: (r) => {
              const id = r.coach_id || groups.find((g) => g.id === r.group_id)?.coach;
              const reach = id && id !== user.id ? reachOf(id) : null;
              const merged = r.merge_key
                ? sessions
                    .filter((o) => o.merge_key === r.merge_key && o.id !== r.id && o.status !== "Cancelled")
                    .map((o) => (o.starts_at === r.starts_at ? o.group_id : `${o.group_id} (${cairoTime(o.starts_at, locale)})`))
                : [];
              return (
                <span>
                  {owner(r.coach_id || id)}
                  {r.merge_key && (
                    <small className="table-subline">
                      <Cue tone="info" title={t("One coach is on these groups at once")}>{t("Merge")}</Cue>
                      {merged.length > 0 && <> {t("with {v0}", { v0: merged.join(", ") })}</>}
                    </small>
                  )}
                  {reach && (
                    <small className="table-subline reach-links">
                      <a href={reach.tel} dir="ltr" title={t("Call the coach")}><Phone size={12} /> {reach.shown}</a>
                      {reach.wa && <a href={reach.wa} target="_blank" rel="noreferrer" title={t("WhatsApp the coach")}><MessageCircle size={12} /></a>}
                    </small>
                  )}
                </span>
              );
            },
          },
          // The status and the two answers (coordinator, coach) are one column; "Marked done" moved here from the buttons.
          {
            key: "status",
            label: t("Status"),
            render: (r) => (
              <>
                <Badge value={r.status} />
                {r.ended_at && marksDone(r) && <small className="table-subline">{t("Marked done {v0}", { v0: fmt(r.ended_at) })}</small>}
                {r.status !== "Cancelled" && (
                  <span className="confirm-pills">
                    {answer(t("Coordinator"), r.coordinator_confirmed_at, r.coordinator_unavailable)}
                    {answer(t("Coach"), r.coach_confirmed_at, r.coach_unavailable)}
                  </span>
                )}
              </>
            ),
          },
          {
            key: "checklist",
            label: t("Checklist"),
            render: (r) => {
              if (r.status === "Cancelled") return "—";
              const state = checklistOf(r);
              const next = sessionChecklist.find((item) => state[item.key] && !state[item.key].done);
              return (
                <button className="checklist-track" onClick={() => setChecklistFor(r.id)} title={t("Open the checklist")}>
                  <span className="checklist-dots">
                    {sessionChecklist.filter((item) => state[item.key]).map((item) => {
                      const st = state[item.key];
                      return (
                        <i key={item.key} className={st.flagged ? "is-flagged" : st.done ? "is-done" : ""} title={`${t(item.stage === "Before" ? "Before" : item.stage === "During" ? "During" : "After")} · ${t(item.label)}`}>
                          {st.flagged ? "!" : st.done ? <Check size={11} /> : null}
                        </i>
                      );
                    })}
                  </span>
                  <small>{next ? t(next.label) : t("All done")}</small>
                </button>
              );
            },
          },
          ...(readsFeedback
            ? [
                {
                  key: "feedback",
                  label: t("Feedback"),
                  render: (r: Row) => {
                    const given = feedbackOf(r.id);
                    if (!given.length) return Date.parse(r.starts_at) <= Date.now() && r.status !== "Cancelled" ? <small>{t("None yet")}</small> : "—";
                    return (
                      <button className="text-link" onClick={() => setFeedbackFor(r.id)}>
                        <FeedbackScore score={scoreOf(given)} responses={given.length} />
                        <small className="table-subline">{t("{v0} responses", { v0: given.length })}</small>
                      </button>
                    );
                  },
                },
              ]
            : []),
          {
            key: "link",
            label: t("Link"),
            render: (r) => {
              const link = groups.find((g) => g.id === r.group_id)?.session_link;
              return (
                <span className="join-cell session-access">
                  {link ? (
                    <a className="access-btn is-join" href={safeHref(link)} target="_blank" rel="noreferrer">
                      <ExternalLink size={14} /> {t("Join")}
                    </a>
                  ) : (
                    <span className="access-btn is-missing">{t("No link yet")}</span>
                  )}
                  {!demoAccount && seesCoachLogin(r) &&
                    (storedLogin("coach", r) ? (
                      <button type="button" className="access-btn is-coach" disabled={busy} onClick={() => showJoinLogin(r, "coach")}>
                        <LockKeyhole size={14} /> {t("Coach login")}
                      </button>
                    ) : (
                      <span className="access-btn is-missing-login" title={t("Ask an administrator to add it under Administration → Session logins.")}>
                        <AlertTriangle size={14} /> {t("No coach login yet")}
                      </span>
                    ))}
                  {!demoAccount && !seesCoachLogin(r) && coachOfSession(r) && (
                    <span className="access-btn is-missing">{t("Coach joins with their own email")}</span>
                  )}
                  {!demoAccount && seesCoordinatorLogin(r) &&
                    (storedLogin("coordinator", r) ? (
                      <button type="button" className="access-btn is-coordinator" disabled={busy} onClick={() => showJoinLogin(r, "coordinator")}>
                        <LockKeyhole size={14} /> {t("Coordinator login")}
                      </button>
                    ) : (
                      <span className="access-btn is-missing-login" title={t("Ask an administrator to add it under Administration → Session logins.")}>
                        <AlertTriangle size={14} /> {t("No coordinator login yet")}
                      </span>
                    ))}
                </span>
              );
            },
          },
        ],
            (r) => {
              // One button in front, the step this person is on: confirm before the session, take
              // attendance once it has started, write feedback after it. Every other action is still
              // here, behind "More", in the order of the session's life (25 December 2026).
              const asCoordinator = answersAsCoordinator(r) && !r.coordinator_confirmed_at;
              const reply = t("Your answer");
              const session = t("This session");
              const plan = t("Change the schedule");
              // While a save is running the steps that save, and Unavailable, are switched off, as their buttons were.
              const steps: RowAction[] = [];
              if (canAttend(r))
                steps.push({
                  key: "confirm",
                  group: reply,
                  icon: <Check size={14} />,
                  disabled: busy,
                  label: asCoordinator ? t("Confirm · then message the group") : t("Attending"),
                  title: asCoordinator
                    ? t("Recorded in the app. You then get a ready message to paste in the group's WhatsApp.")
                    : t("Recorded in the app for the coordinator and Coach Operations. Nobody is messaged."),
                  onClick: async () => {
                    if ((await quick("session_confirm", { id: r.id })) && asCoordinator) setGroupMessage(confirmMessage(r));
                  },
                });
              // The coordinator can send the group its confirmation again.
              if (answersAsCoordinator(r) && r.status === "Confirmed" && Date.parse(r.starts_at) > Date.now())
                steps.push({ key: "message", group: reply, icon: <MessageCircle size={14} />, label: t("Message the group"), onClick: () => setGroupMessage(confirmMessage(r)) });
              if (canDecline(r)) steps.push({ key: "unavailable", group: reply, label: t("Unavailable"), disabled: busy, onClick: () => open("session_unavailable", r) });
              if (takesAttendance(r)) steps.push({ key: "attendance", group: session, label: t("Take attendance"), onClick: () => openAttendance(r) });
              if (r.status !== "Cancelled" && sessionEnded(r as any) && (sessionGroupOf(r)?.coordinator === user.id || r.coordinator_id === user.id || myNotes.has(r.id)))
                steps.push({
                  key: "feedback",
                  group: session,
                  icon: <MessageSquareText size={14} />,
                  label: myNotes.has(r.id) ? t("Edit your feedback") : t("Write feedback"),
                  onClick: () => open("session_note", { id: r.id, title: r.title, group_id: r.group_id, starts_at: r.starts_at, comments: myNotes.get(r.id)?.comments || "", written: myNotes.has(r.id) }),
                });
              if (marksDone(r)) {
                if (r.ended_at)
                  steps.push({ key: "undo-done", group: session, label: t("Undo marking the session done"), disabled: busy, onClick: () => quick("session_done", { id: r.id, undo: true }) });
                else if (Date.parse(r.starts_at) <= Date.now() && Date.parse(r.starts_at) + Number(r.duration_minutes || 180) * 60000 > Date.now())
                  steps.push({ key: "done", group: session, icon: <Check size={14} />, label: t("Mark session done"), title: t("Ends the session now so students can give their feedback straight away."), disabled: busy, onClick: () => quick("session_done", { id: r.id }) });
              }
              if (can(user.roles, ["Coach Operations", "Operations Systems / Admin"]) && r.status !== "Cancelled")
                steps.push({ key: "coach", group: session, label: Date.parse(r.starts_at) > Date.now() ? t("Change coach") : t("Who held it"), onClick: () => open("session_coach", { ...r, mode: "existing", coach_id: "" }) });
              if (["Scheduled", "Confirmed"].includes(r.status) && plansSession(r)) {
                if (can(user.roles, ["Coach Operations", "Operations Systems / Admin"])) steps.push({ key: "reschedule", group: plan, label: t("Reschedule"), onClick: () => open("session_reschedule", r) });
                steps.push({ key: "cancel", group: plan, label: t("Cancel"), onClick: () => open("session_cancel", r) });
              }
              const first = steps.find((x) => x.key === primaryStep(steps.map((y) => y.key)));
              const later: RowAction[] = steps.filter((x) => x !== first);
              return (
                <div className="detail-actions">
                  {first && (
                    <button type="button" className="small-btn step-primary" disabled={first.disabled} title={first.title} onClick={first.onClick}>
                      {first.icon} {first.label}
                    </button>
                  )}
                  <RowActions actions={later} label={t("More")} />
                  {confirmLater(r)}
                </div>
              );
            },
          ),
        )}
        </TabsContent>
        <TabsContent value="attendance">
          {insightFilterRow}
          <div className="filter-row">
            <label className="check"><Checkbox checked={insightFilters.absentOnly} onCheckedChange={(v) => setInsightFilters({ ...insightFilters, absentOnly: v === true })} />{t("Only students who missed a session")}</label>
          </div>
          <div className="mini-stats">
            <span className={"cue-stat is-" + rateTone(pctOf(presentTotal, marked))}><strong>{marked ? Math.round((100 * presentTotal) / marked) : 0}%</strong>{t("Attendance rate")}</span>
            <span><strong>{heldSessions.length}</strong>{t("Sessions held")}</span>
            <span className={registers.some((x) => x.register.unmarked > 0) ? "is-warning" : ""}><strong>{registers.filter((x) => x.register.unmarked > 0).length}</strong>{t("Registers not complete")}</span>
            <span><strong>{studentAttendance.filter((r) => r.absent >= 2).length}</strong>{t("Students absent twice or more")}</span>
          </div>
          {panel(
            t("Session registers"),
            registers.length
              ? paginate(registers, (pageRows) => generic(
                  pageRows,
                  [
                    { key: "starts_at", label: t("Date"), render: (x) => <span>{fmt(x.starts_at)}<small className="table-subline">{t("Week {v0}", { v0: x.week })}</small></span> },
                    { key: "group_id", label: t("Group"), render: (r: Row) => <GroupId id={r.group_id} /> },
                    { key: "coach_id", label: t("Coach"), render: (x) => owner(x.coach_id) },
                    { key: "present", label: t("Attended"), render: (x) => <Cue tone="ok">{x.register.present}</Cue> },
                    { key: "absent", label: t("Absent"), render: (x) => <Cue tone={x.register.absent ? "bad" : "info"}>{x.register.absent}</Cue> },
                    { key: "unmarked", label: t("Not marked"), render: (x) => <Cue tone={x.register.unmarked ? "warn" : "ok"}>{x.register.unmarked}</Cue> },
                    { key: "rate", label: t("Rate"), render: (x) => { const pct = pctOf(x.register.present, x.register.present + x.register.absent); return <Cue tone={rateTone(pct)}>{pct === null ? "—" : pct + "%"}</Cue>; } },
                  ],
                  (x) => (takesAttendance(x) ? <button className="small-btn" onClick={() => openAttendance(x)}>{x.register.unmarked ? t("Take attendance") : t("Edit")}</button> : null),
                ), [registersPage, setRegistersPage])
              : <Empty title={t("No session has been held in this period")} />,
          )}
          {panel(
            t("Students' attendance"),
            studentAttendance.length
              ? paginate(studentAttendance, (pageRows) => generic(
                  pageRows,
                  [
                    { key: "name", label: t("Student"), render: (r) => <span><strong>{r.name}</strong><small className="table-subline"><GroupId id={r.group_id} /></small></span> },
                    { key: "present", label: t("Attended"), render: (r) => <Cue tone="ok">{`${r.present}/${r.held}`}</Cue> },
                    { key: "absent", label: t("Absent"), render: (r) => <Cue tone={r.absent >= 2 ? "bad" : r.absent ? "warn" : "info"} title={r.absent >= 2 ? t("{v0} absences", { v0: r.absent }) : undefined}>{r.absent}</Cue> },
                    { key: "rate", label: t("Rate"), render: (r) => { const pct = pctOf(r.present, r.present + r.absent); return <Cue tone={rateTone(pct)}>{pct === null ? "—" : pct + "%"}</Cue>; } },
                    { key: "last", label: t("Last attended"), render: (r) => (r.last ? fmt(r.last) : "—") },
                  ],
                  (r) => <button className="small-btn" onClick={() => setSelected(students.find((x) => x.id === r.id) || null)}>{t("Open student")}</button>,
                ), [attendancePage, setAttendancePage])
              : <Empty title={t("No attendance to show")} />,
          )}
        </TabsContent>
        {readsFeedback && (
          <TabsContent value="feedback">
            <FeedbackView />
          </TabsContent>
        )}
        {readsSessionNotes && (
          <TabsContent value="notes">
            {(() => {
              const shown = sessionNotes.filter(qMatch).filter((n) => inProvider(n.group_id));
              return (<>
                <div className="filter-row">{providerPick}</div>
                {panel(
                t("Coordinators' feedback"),
                shown.length
                  ? paginate(shown, (pageRows) => generic(pageRows, [
                      { key: "starts_at", label: t("Date"), render: (n) => <span>{fmt(n.starts_at)}<small className="table-subline">{t("Week {v0}", { v0: n.week })}</small></span> },
                      { key: "group_id", label: t("Group"), render: (r: Row) => <GroupId id={r.group_id} /> },
                      { key: "coach_id", label: t("Coach"), render: (n) => owner(n.coach_id) },
                      { key: "author_name", label: t("Written by") },
                      { key: "comments", label: t("Comment"), render: (n) => <span className="session-note" dir="auto">{n.comments}</span> },
                    ]), [sessionNotesPage, setSessionNotesPage])
                  : <Empty title={t("No coordinator feedback to show")} />,
              )}</>);
            })()}
          </TabsContent>
        )}
        {paysPeople && (
          <TabsContent value="pay">
            <div className="filter-row">
              <Pick label={t("Month")} value={payMonth} onChange={(month) => setInsightFilters({ ...insightFilters, month })} options={[{ value: "All", label: t("All time") }, ...months.map((m) => ({ value: m, label: m }))]} />
              <Pick label={t("Paying")} value={insightFilters.payee} onChange={(payee) => setInsightFilters({ ...insightFilters, payee })} options={[{ value: "Coaches", label: t("Coaches") }, { value: "Coordinators", label: t("Coordinators") }, { value: "Supervisors", label: t("Supervisors") }]} />
              <button className="small-btn" disabled={!payRows.length} onClick={downloadPay}>{t("Download CSV")}</button>
            </div>
            <p className="footnote">
              {t("A session counts once it has ended and was not cancelled, for the coach and coordinator it had at the time; changing a group's coach or coordinator later does not move it. Verified means its attendance was taken or the instructor was marked as entered.")}
            </p>
            <div className="mini-stats">
              <span><strong>{paySessions.length}</strong>{t("Sessions held")}</span>
              <span><strong>{paySessions.filter(verified).length}</strong>{t("Verified")}</span>
              <span><strong>{payRows.length}</strong>{insightFilters.payee === "Coordinators" ? t("Coordinators") : insightFilters.payee === "Supervisors" ? t("Supervisors") : t("Coaches")}</span>
              {insightFilters.payee === "Coaches" && <span><strong>{egp(payRows.reduce((n, r) => n + (r.total || 0), 0))}</strong>{t("Total payout")}</span>}
            </div>
            {panel(
              insightFilters.payee === "Coordinators" ? t("Sessions held per coordinator") : insightFilters.payee === "Supervisors" ? t("Sessions held per supervisor") : t("Sessions held per coach"),
              payRows.length
                ? generic(
                    payRows,
                    [
                      { key: "person", label: insightFilters.payee === "Coordinators" ? t("Coordinator") : insightFilters.payee === "Supervisors" ? t("Supervisor") : t("Coach"), render: (r) => <strong>{r.person === "none" ? t("Not assigned") : owner(r.person)}</strong> },
                      { key: "held", label: t("Sessions held"), render: (r) => <strong>{r.held}</strong> },
                      { key: "verified", label: t("Verified"), render: (r) => (r.verified < r.held ? <span>{r.verified}<small className="table-subline credit-out">{t("{v0} not verified", { v0: r.held - r.verified })}</small></span> : r.verified) },
                      { key: "hours", label: t("Hours"), render: (r) => r.hours },
                      { key: "groups", label: t("Groups"), render: (r) => r.groups },
                      ...(insightFilters.payee === "Coaches"
                        ? [
                            { key: "type", label: t("Coach type"), render: (r: Row) => (r.rate ? t(r.type) : <span className="credit-out">{t(r.type || "Coach")} · {t("No rate")}</span>) },
                            { key: "sessionsPay", label: t("Sessions pay"), render: (r: Row) => <span className="money">{egp(r.sessionsPay)}<small className="table-subline">{r.held} × {r.rate}</small></span> },
                            { key: "bonus", label: t("Graduate bonus"), render: (r: Row) => (r.type === "Outcome Coach" ? <span className="money">{egp(r.bonus)}<small className="table-subline">{t("{v0} graduates without purchased services", { v0: r.graduates })}</small></span> : "—") },
                            { key: "total", label: t("Payout"), render: (r: Row) => <strong className="money">{egp(r.total)}</strong> },
                          ]
                        : [
                            { key: "students", label: t("Students"), render: (r: Row) => r.students },
                            { key: "graduated", label: t("Graduated"), render: (r: Row) => r.graduated },
                            { key: "commission", label: t("Commission"), render: () => <small>{t("Commission rules are not set yet")}</small> },
                          ]),
                      {
                        key: "dates",
                        label: t("Sessions"),
                        render: (r) => (
                          <details className="pay-sessions">
                            <summary>{t("{v0} sessions", { v0: r.held })}</summary>
                            <ul>
                              {r.sessions
                                .sort((a: Row, b: Row) => a.starts_at.localeCompare(b.starts_at))
                                .map((x: Row) => (
                                  <li key={x.id}>{fmt(x.starts_at)} · {x.group_id} · {t("Week {v0}", { v0: x.week })}{verified(x) ? " ✓" : ""}</li>
                                ))}
                            </ul>
                          </details>
                        ),
                      },
                    ],
                  )
                : <Empty title={t("No session has been held in this period")} />,
            )}
          </TabsContent>
        )}
      </Tabs>
    );
  } else if (module === "feedback-review") {
    content = (
      <Suspense fallback={<div className="dash-loading">{t("Loading…")}</div>}>
        <FeedbackReview />
      </Suspense>
    );
  } else if (module === "quality-reports") {
    content = (
      <Suspense fallback={<div className="dash-loading">{t("Loading…")}</div>}>
        <QualityReports />
      </Suspense>
    );
  } else if (module === "attendance-check") {
    content = (
      <Suspense fallback={<div className="dash-loading">{t("Loading…")}</div>}>
        <AttendanceCheck />
      </Suspense>
    );
  } else if (module === "coach-gigs") {
    content = <CoachGigs />;
  } else if (module === "portal-qc") {
    content = (
      <Suspense fallback={<div className="dash-loading">{t("Loading…")}</div>}>
        <PortalQc students={students} lanes={{ tabs: laneTabs(allowedModules), links: serviceLaneStats(null, serviceSubmissionStatus), open: goTo, standing: seesCoachStanding(user.roles, allowedModules) }} />
      </Suspense>
    );
  } else if (module === "coaches") {
    content = (
      <>
        {/* Each group's coach on the ministry portal, who carries out its QC-checked gigs (3 November 2026). */}
        {!demoAccount && can(user.roles, ["Operations Systems / Admin", "Coach Operations"]) && <PortalCoaches />}
        <Suspense fallback={<div className="dash-loading">{t("Loading the coaches…")}</div>}>
          <CoachAvailability />
        </Suspense>
      </>
    );
  } else if (module === "round-payments") {
    content = (
      <Suspense fallback={<div className="dash-loading">{t("Loading…")}</div>}>
        <RoundPayments />
      </Suspense>
    );
  } else if (module === "round-report") {
    content = (
      <Suspense fallback={<div className="dash-loading">{t("Loading…")}</div>}>
        <RoundReport />
      </Suspense>
    );
  } else if (module === "team-activity") {
    content = (
      <Suspense fallback={<div className="dash-loading">{t("Loading…")}</div>}>
        <TeamActivity />
      </Suspense>
    );
  } else if (module === "dashboard") {
    content = (
      <Suspense fallback={<div className="dash-loading">{t("Loading the dashboard…")}</div>}>
        <Dashboard />
      </Suspense>
    );
  } else if (module === "opportunities") {
    content = <Opportunities />;
  } else if (module === "progress") {
    content = <CoachProgress />;
  } else if (module === "portal") {
    content = <PortalView staffName={owner} />;
  } else if (module === "accounts" || module === "service-operations") {
    // Accounts keeps the pool, the requests and the credit; Service operations
    // (16 November 2026) is the buying of the gigs, by gig and by student.
    const serviceOps = module === "service-operations";
    const accounts: Row[] = d.accounts || [];
    const requests: Row[] = d.requests || [];
    const money = (v: any) => "$" + moneyFormat.format(Number(v || 0));
    const attention = ["Blocked", "Access Issue", "Funding Block", "Under Review", "Locked"];
    // The student an account is the key for (linked automatically after two
    // approved services); locked until Taha or Abdelrahman Salama release it.
    const keyStudent = (r: Row) => (r.student_id ? name(r.student_id) : "");
    const text = (v: any) => String(v ?? "");
    const accountSorts: Record<string, (x: Row, y: Row) => number> = {
      platform: (x, y) => text(x.platform).localeCompare(text(y.platform)) || Number(y.credits) - Number(x.credits),
      "credit-high": (x, y) => Number(y.credits) - Number(x.credits),
      "credit-low": (x, y) => Number(x.credits) - Number(y.credits),
      email: (x, y) => text(x.label).localeCompare(text(y.label)),
      coordinator: (x, y) => text(x.coordinator_id ? owner(x.coordinator_id) : "~").localeCompare(text(y.coordinator_id ? owner(y.coordinator_id) : "~")),
      state: (x, y) => text(x.status).localeCompare(text(y.status)),
      student: (x, y) => text(keyStudent(x) || "~").localeCompare(text(keyStudent(y) || "~")),
      linked: (x, y) => text(y.linked_at).localeCompare(text(x.linked_at)),
      word: (x, y) => text(y.coordinator_state_at).localeCompare(text(x.coordinator_state_at)),
    };
    const unlocks = Array.isArray(user.scopes) && user.scopes.includes("account-unlock");
    // The status picker on each service row: where the service's order stands.
    // An account's orders for the student it is linked to now; one placed for
    // an earlier student is theirs, not the new student's (2 November 2026).
    const ordersOf = (a: Row) => accountOrders.filter((o) => o.account_id === a.id && o.student_id === a.student_id);
    // A row is one of the account's students: its first, or a second whose service it buys.
    const latestOrderOf = (r: Row) => ordersOf(r).sort((x, y) => String(y.updated_at).localeCompare(String(x.updated_at)))[0] || null;
    const secondRow = (a: Row) => (a.second ? { ...a, ...a.second, linked_at: null, linked_by: null, use: 2 } : null);
    const setsServiceStatus = (r: Row) => followsServiceRow(user, r, (id) => groups.find((g) => g.id === id));
    const servicePicker = (r: Row) => {
      const latest = latestOrderOf(r);
      const choose = (choice: string) => {
        // "No order yet" carries a stand-in value so the keyboard reaches it (25 December 2026); it changes nothing.
        const status = fromPick(choice);
        if (!status || status === latest?.status) return;
        // After the POH the order is finished (17 November 2026): Done is not a step for it.
        if (status === "Done" && latest?.status === "Proof Uploaded") {
          toast.error(t("This order is finished. To buy this service again choose Buy or In progress: that starts a new order with its own price."));
          return;
        }
        // Done and the POH need the price paid first (16 November 2026).
        if ((status === "Done" || status === "Proof Uploaded") && (latest?.amount === null || latest?.amount === undefined || latest?.amount === "")) {
          toast.error(t("Choose the price paid before marking the order Done or uploading the POH."));
          return;
        }
        // Cancelling needs a reason (12 November 2026). The POH finishes the
        // order and only the keepers can take it back, so it asks first, in the
        // same dialog, with the optional screenshot (25 December 2026); every
        // other status is set at once.
        if (status === "Cancelled" || status === "Proof Uploaded")
          open("account_service_status", { account_id: r.id, status, student_id: r.student_id, student_name: r.student_name || name(r.student_id), account_label: r.label, note: "", proof_id: "" });
        else quick("account_service_status", { account_id: r.id, student_id: r.student_id, status });
      };
      return (
        <span className="service-status-pick">
          <Pick
            bare
            label={t("Service status")}
            value={toPick(latest?.status)}
            onChange={choose}
            options={[
              { value: NONE, label: t("No order yet") },
              { value: "Buy", label: t("Buy") },
              { value: "In Progress", label: t("In progress") },
              { value: "Done", label: t("Done") },
              { value: "Proof Uploaded", label: latest?.status === "Proof Uploaded" ? t("POH uploaded") : t("POH uploaded (finishes the order)") },
              { value: "Cancelled", label: t("Canceled") },
            ]}
          />
          {latest?.proof_id && (
            <a className="table-subline text-link" href={"/api/files?id=" + latest.proof_id} target="_blank" rel="noreferrer">
              {t("Open the proof")} <ExternalLink size={11} />
            </a>
          )}
          {/* The people who keep the accounts take a POH marked by mistake back to Done (17 November 2026). */}
          {keepsAccounts && latest?.status === "Proof Uploaded" && (
            <button type="button" className="student-link-btn" disabled={busy} title={t("Puts this order back to Done, with its price; the POH is taken off it")} onClick={() => quick("account_order_status", { id: latest.id, status: "Done" })}>
              {t("Take the POH back")}
            </button>
          )}
        </span>
      );
    };
    // An account's second student, under its first (10 November 2026).
    // The student's gigs on the portal, next to them on the account (13 November
    // 2026): approved, pending (with the coach or the auditor) and rejected, and
    // whether another service is worth buying. Three approved, or graduated, is
    // the goal: the account can then go to someone else.
    const gigGoal = 3;
    const gigsDone = (p: Row | null | undefined) => Boolean(p && (p.graduated || Number(p.approved) >= gigGoal));
    const gigTracker = (p: Row | null | undefined) => {
      if (!p) return <small className="table-subline gig-tracker">{t("No gigs on the portal yet")}</small>;
      const approved = Number(p.approved) || 0;
      const pending = Number(p.pending) || 0;
      const verdict = p.graduated
        ? { tone: "ok", text: t("Graduated: no more buying needed") }
        : approved >= gigGoal
          ? { tone: "ok", text: t("3 gigs approved: no more buying needed") }
          : approved + pending >= gigGoal
            ? { tone: "warn", text: t("3 gigs on the portal: wait for the pending ones before buying") }
            : { tone: "info", text: t("{v0} more approved gigs needed", { v0: gigGoal - approved - pending }) };
      return (
        <span className={"gig-tracker is-" + verdict.tone}>
          <span className="gig-tracker-counts">
            <span title={t("Approved on the portal")}>✓ <bdi dir="ltr">{approved}</bdi></span>
            <span title={t("Pending on the portal")}>⏳ <bdi dir="ltr">{pending}</bdi></span>
            {Number(p.rejected) > 0 && <span title={t("Rejected on the portal")}>✗ <bdi dir="ltr">{p.rejected}</bdi></span>}
          </span>
          <small>{verdict.text}</small>
        </span>
      );
    };
    const secondStudent = (a: Row) => {
      const r = secondRow(a);
      if (!r) return null;
      return (
        <span className="account-key account-key-second">
          <strong><Lock size={13} /> {r.student_name || name(r.student_id)}</strong>
          <small className="table-subline"><bdi>{r.student_id}{r.student_group ? " · " + r.student_group : ""}</bdi> · {t("Second student")}</small>
          {gigTracker(r.portal)}
          {r.student_coordinator_name && <small className="table-subline">{t("Student's coordinator: {v0}", { v0: r.student_coordinator_name })}</small>}
          {r.service_url && (
            <a className="table-subline text-link service-open" href={safeHref(r.service_url)} target="_blank" rel="noreferrer" title={r.service_url}>
              <span>{t("For their {v0} service {v1}", { v0: r.service_platform, v1: r.service_slot })} <ExternalLink size={11} /></span>
              <small className="service-url" dir="ltr">{r.service_url}</small>
            </a>
          )}
          {/* The price first: Done and the POH need it (25 December 2026). */}
          {setsServiceStatus(r) && costCell([r])}
          {setsServiceStatus(r) && servicePicker(r)}
        </span>
      );
    };
    // Service status (supervisors and Project Operations): one row per service
    // that has a client account, with where its latest order stands.
    const leadsAll = can(user.roles, ["Project Operations", "Operations Systems / Admin"]);
    const groupOfRow = (id: string) => groups.find((g) => g.id === id);
    // Each person follows their own students (16 November 2026): a coordinator
    // their groups' students, whoever is written on the account; a supervisor
    // their groups'; the keepers and leaders every one. One rule, so the
    // coordinators' rows add up to Abdullah Waheed's and Taha's (lib/domain/service-rows).
    const followsRow = (a: Row) => followsServiceRow(user, a, groupOfRow);
    const followsServices = seesEveryServiceRow(user) || accounts.some((a) => [a.student_id ? a : null, secondRow(a)].some((r) => r && followsRow(r)));
    // One row per student an account buys from: up to two per account (10 November 2026).
    const serviceRows: Row[] = accounts
      .flatMap((a) => [a.student_id ? a : null, secondRow(a)].filter(Boolean) as Row[])
      .filter(followsRow)
      .map((a) => {
        const orders = ordersOf(a).sort((x, y) => String(y.updated_at).localeCompare(String(x.updated_at)));
        return {
          ...a,
          orders,
          latest: orders[0] || null,
          state: orders[0]?.status || "No order yet",
          supervisor: rowSupervisor(a, groupOfRow),
        };
      });
    // The rows the other filters leave, which the state tiles count; then the order state on top (17 November 2026).
    const svcBase = filterServiceRows(serviceRows, svcFilters, groupOfRow, "status");
    const svcShown = svcFilters.status === "All" ? svcBase : svcBase.filter((r) => r.state === svcFilters.status);
    const stateWord = (state: string) => (state === "No order yet" ? t("No order yet") : orderWord(state));
    // Bought services: every order done or with its proof uploaded, newest first.
    const boughtAll = accountOrders
      .filter((o) => o.status === "Done" || o.status === "Proof Uploaded")
      .sort((x, y) => String(y.proof_at || y.done_at || y.updated_at).localeCompare(String(x.proof_at || x.done_at || x.updated_at)));
    const boughtRows = boughtAll.filter((o) => {
      const q = String(boughtFilters.q || "").trim().toLowerCase();
      return (
        (!q || [o.student_name, o.student_id, o.account_label, o.service_url, o.bought_on].some((v) => String(v || "").toLowerCase().includes(q))) &&
        (boughtFilters.status === "All" || o.status === boughtFilters.status) &&
        (boughtFilters.coordinator === "All" || o.coordinator === boughtFilters.coordinator) &&
        (boughtFilters.where === "All" || o.bought_on === boughtFilters.where)
      );
    });
    const downloadSheet = (rows: Row[], file: string, shape: (r: Row) => Row) => {
      const data = toWorkbook([{ name: "Service status", rows: rows.map(shape) }]);
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([data as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      link.download = `${file}-${today()}.xlsx`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    };
    // The review sheet (16 November 2026): the rows on screen, one per account and
    // student, with drop-downs for Project Operations and Abdullah Waheed to say
    // whether the account buys that service or should be cancelled.
    const downloadReview = () => {
      const lookups = {
        owner: (id: unknown) => owner(id as string),
        provider: (g: unknown) => groupOfRow(g as string)?.provider || "",
        inService: (g: unknown) => buysServices(g),
        contact: (id: unknown) => {
          const s = index.studentsById.get(id as string) || {};
          return { phone: s.phone, email: s.email };
        },
      };
      const rows = accountReviewRows(svcShown, lookups);
      const data = toWorkbook([
        { name: "Account review", rows, columns: Object.values(reviewColumns), dropdowns: reviewDropdowns, inputColumns: reviewInputColumns, filter: true },
        { name: "Student per row", rows: studentServiceRows(svcShown, lookups), columns: studentColumns, filter: true },
        { name: "How to fill in", rows: reviewHowTo },
      ]);
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([data as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      link.download = `account-review-${today()}.xlsx`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    };
    const sendsReview = can(user.roles, ["Project Operations", "Operations Systems / Admin", "Team Supervisor", "Higher Board"]);
    // The status words of the team's sheet, for the download.
    const orderSheetWord = (state: string) =>
      ({ Buy: "Buy", "In Progress": "In Progress", Done: "Done", "Proof Uploaded": "Upload POH", Cancelled: "Canceled" } as Record<string, string>)[state] || "";
    const stateTone = (state: string) =>
      state === "Proof Uploaded" ? "ok" : state === "Cancelled" ? "bad" : state === "Done" ? "warn" : "info";
    const orderWord = (status: string) =>
      status === "Buy"
        ? t("Buy")
        : status === "In Progress"
          ? t("In progress")
          : status === "Done"
            ? t("Done, POH still to upload")
            : status === "Proof Uploaded"
              ? t("POH uploaded")
              : t("Canceled");
    // The team's service-status sheet (System.xlsx, 23 October 2026): one row per
    // student with their Kafiil and Nafezly services, accounts and passwords,
    // and where each service's order stands.
    const svcMatched = new Set(svcShown.map((r) => r.student_id));
    const studentLines = [...svcMatched].map((id) => {
      const s = index.studentsById.get(id as string) || {};
      const rows = serviceRows
        .filter((r) => r.student_id === id)
        .sort((x, y) => String(x.linked_at || "").localeCompare(String(y.linked_at || "")) || String(x.id).localeCompare(String(y.id)));
      const first = rows[0] || {};
      return {
        id,
        name: s.name || first.student_name || name(id),
        phone: s.phone || "",
        email: s.email || "",
        group: s.group_id || first.student_group || "",
        provider: groupOfRow(s.group_id || first.student_group)?.provider || "",
        coordinator: s.coordinator_name || first.student_coordinator_name || (first.coordinator_id ? owner(first.coordinator_id) : ""),
        rows,
        portal: rows.find((r) => r.portal)?.portal || null,
        kafeel: rows.filter((r) => r.platform === "Kafeel"),
        nafezly: rows.filter((r) => r.platform === "Nafezly"),
      };
    }).sort((a, b) => String(a.coordinator).localeCompare(String(b.coordinator)) || String(a.name).localeCompare(String(b.name)));
    const copyValue = async (value: string, done: string) => {
      try {
        await navigator.clipboard.writeText(value);
        toast.success(done);
      } catch {
        toast.error(t("Copy did not work. Select the text and copy it."));
      }
    };
    const serviceLinksCell = (rows: Row[]) =>
      rows.length ? (
        <span className="svc-cell">
          {rows.map((r) =>
            r.service_url ? (
              <a key={r.id} className="text-link svc-link" href={safeHref(r.service_url)} target="_blank" rel="noreferrer" title={r.service_url}>
                {t("Service {v0}", { v0: r.service_slot })} <ExternalLink size={11} />
              </a>
            ) : (
              <small key={r.id} className="table-subline">{t("Not tied to one service")}</small>
            ),
          )}
        </span>
      ) : (
        "—"
      );
    const accountsCell = (rows: Row[]) =>
      rows.length ? (
        <span className="svc-cell">
          {rows.map((r) => (
            <span key={r.id} className="account-login-line">
              <bdi dir="ltr">{r.label}</bdi>
              <button type="button" className="icon-btn" title={t("Copy the email")} aria-label={t("Copy the email")} onClick={() => copyValue(r.label, t("Email copied"))}><Copy size={12} /></button>
            </span>
          ))}
        </span>
      ) : (
        "—"
      );
    const passwordsCell = (rows: Row[]) =>
      rows.length ? (
        <span className="svc-cell">
          {rows.map((r) => {
            const secret = accountSecrets?.[r.id];
            return secret ? (
              <span key={r.id} className="account-login-line">
                <code dir="ltr">{secret.password}</code>
                <button type="button" className="icon-btn" title={t("Copy the password")} aria-label={t("Copy the password")} onClick={() => copyValue(secret.password, t("Password copied"))}><Copy size={12} /></button>
              </span>
            ) : (
              <small key={r.id} className="table-subline">{accountSecrets ? "—" : t("Loading passwords…")}</small>
            );
          })}
        </span>
      ) : (
        "—"
      );
    const serviceStateCell = (r?: Row) =>
      r ? (
        <span className="svc-cell">
          <small className="svc-platform">{r.service_platform || (r.platform === "Kafeel" ? "Kafiil" : r.platform)}</small>
          {setsServiceStatus(r) ? servicePicker(r) : <Cue tone={stateTone(r.state)}>{stateWord(r.state)}</Cue>}
          {r.latest?.note && r.latest?.status === "Cancelled" && <small className="table-subline wrap-text">{r.latest.note}</small>}
        </span>
      ) : (
        "—"
      );
    // What the coordinator paid for each service (Taha, 2 November 2026),
    // picked from 1 to 20 USD (16 November 2026) and saved on the service's
    // order as soon as it is chosen. A price saved earlier outside that range
    // still shows as it is. The picker is the order state's (25 December
    // 2026): a native select saved, and spent credit, on the first arrow key
    // pressed over it; this one saves only on a click or Enter on a price,
    // and cannot be opened while another change is being saved.
    const prices = Array.from({ length: 20 }, (_, i) => String(i + 1));
    const costCell = (rows: Row[]) =>
      rows.length ? (
        <span className="svc-cell">
          {rows.map((r) => {
            const latest = r.latest ?? latestOrderOf(r);
            const value = latest?.amount === null || latest?.amount === undefined ? "" : String(Number(latest.amount));
            const label = t("Price paid for service {v0}", { v0: r.service_slot || 1 });
            return setsServiceStatus(r) ? (
              <span key={r.id + ":" + r.student_id + ":" + value} className="svc-cost-field service-status-pick">
                {rows.length > 1 && <small className="svc-platform">{t("Service {v0}", { v0: r.service_slot || 1 })}</small>}
                <Pick
                  bare
                  label={label}
                  disabled={busy}
                  value={toPick(value)}
                  onChange={(choice) => {
                    if (fromPick(choice) !== value) quick("account_order_cost", orderCostBody(r, choice));
                  }}
                  options={[
                    { value: NONE, label: t("No price yet") },
                    ...(value && !prices.includes(value) ? [{ value, label: "$" + value }] : []),
                    ...prices.map((p) => ({ value: p, label: "$" + p })),
                  ]}
                />
              </span>
            ) : (
              <span key={r.id + ":" + r.student_id}>{value === "" ? "—" : "$" + value}</span>
            );
          })}
        </span>
      ) : (
        "—"
      );
    const wordOn = (r: Row) => r.coordinator_id === user.id || r.coordinator_2_id === user.id || keepsAccounts;
    // Status changes, unblocking included, belong to the people who keep the accounts.
    const managesAccounts = keepsAccounts;
    // Supervisors (Taha among them) assign accounts to coordinators.
    const assignsAccounts = can(user.roles, ["Team Supervisor", "Operations Systems / Admin"]);
    // The owner written in the accounts sheet reaches only its keeper and administrators.
    const seesOwner = accounts.some((a) => "owner_name" in a);
    const ownerNames = [...new Set(accounts.map((a) => a.owner_name).filter(Boolean))].sort();
    // Every change to an account's credit, newest first: opening balances,
    // top-ups, services charged and refunds.
    const ledger: Row[] = (d.creditLedger || [])
      .filter((e: Row) => accountFilters.platform === "All" || accounts.find((a) => a.id === e.account_id)?.platform === accountFilters.platform)
      .filter((e: Row) => accountFilters.ledger === "All" || creditKind(e) === accountFilters.ledger);
    const thisMonth = new Date().toISOString().slice(0, 7);
    const toppedUp = (d.creditLedger || []).filter((e: Row) => ["Top-up", "Payment"].includes(creditKind(e)) && String(e.created_at).startsWith(thisMonth));
    const spent = (d.creditLedger || []).filter((e: Row) => creditKind(e) === "Service charged" && String(e.created_at).startsWith(thisMonth));
    const pool = accounts
      .filter(qMatch)
      .filter((r) => accountFilters.platform === "All" || r.platform === accountFilters.platform)
      .filter((r) =>
        accountFilters.coordinator === "All"
          ? true
          : accountFilters.coordinator === "None"
            ? !r.coordinator_id
            : r.coordinator_id === accountFilters.coordinator || r.coordinator_2_id === accountFilters.coordinator,
      )
      .filter((r) => !seesOwner || accountFilters.owner === "All" || (accountFilters.owner === "None" ? !r.owner_name : r.owner_name === accountFilters.owner))
      .filter((r) =>
        accountFilters.status === "All"
          ? true
          : accountFilters.status === "Attention"
            ? attention.includes(r.status)
            : r.status === accountFilters.status,
      )
      .filter((r) => accountFilters.linked === "All" || (accountFilters.linked === "Linked" ? Boolean(r.student_id) : !r.student_id))
      .filter((r) => accountFilters.word === "All" || (accountFilters.word === "None" ? !r.coordinator_state : r.coordinator_state === accountFilters.word))
      .sort(accountSorts[accountFilters.sort] || accountSorts.platform);
    const openRequests = requests.filter((r) => r.status === "Submitted");
    // The filters and the state tiles of Service operations, the same in both views (one copy, 17 November 2026).
    const svcControls = (
      <>
              <div className="filter-row">
                <label className="search-box">
                  <Search size={15} />
                  <input value={svcFilters.q} placeholder={t("Student, ID, account or link")} onChange={(e) => setSvcFilters({ ...svcFilters, q: e.target.value })} />
                </label>
                <Pick
                  label={t("Order state")}
                  value={svcFilters.status}
                  onChange={(status) => setSvcFilters({ ...svcFilters, status })}
                  options={[
                    { value: "All", label: t("Every state") },
                    { value: "No order yet", label: t("No order yet") },
                    { value: "Buy", label: t("Buy") },
                    { value: "In Progress", label: t("In progress") },
                    { value: "Done", label: t("Done, POH still to upload") },
                    { value: "Proof Uploaded", label: t("POH uploaded") },
                    { value: "Cancelled", label: t("Canceled") },
                  ]}
                />
                <Pick
                  label={t("Coordinator")}
                  value={svcFilters.coordinator}
                  onChange={(coordinator) => setSvcFilters({ ...svcFilters, coordinator })}
                  options={[
                    { value: "All", label: t("Every coordinator") },
                    ...[...new Set(serviceRows.map((r) => rowCoordinator(r, groupOfRow)).filter(Boolean))]
                      .map((id) => ({ value: String(id), label: owner(String(id)) }))
                      .sort((a, b) => a.label.localeCompare(b.label)),
                  ]}
                />
                {leadsAll && (
                  <Pick
                    label={t("Supervisor")}
                    value={svcFilters.supervisor}
                    onChange={(supervisor) => setSvcFilters({ ...svcFilters, supervisor })}
                    options={[
                      { value: "All", label: t("All supervisors") },
                      ...[...new Set(serviceRows.map((r) => r.supervisor).filter(Boolean))].map((id) => ({ value: String(id), label: owner(String(id)) })),
                    ]}
                  />
                )}
                <Pick
                  label={t("Group")}
                  value={svcFilters.group}
                  onChange={(group) => setSvcFilters({ ...svcFilters, group })}
                  options={[{ value: "All", label: t("All groups") }, ...[...new Set(serviceRows.map((r) => r.student_group).filter(Boolean))].sort().map((g) => ({ value: String(g), label: groupLabel(g, t) }))]}
                />
                <Pick
                  label={t("Marketplace")}
                  value={svcFilters.platform}
                  onChange={(platform) => setSvcFilters({ ...svcFilters, platform })}
                  options={[{ value: "All", label: t("All") }, ...[...new Set(serviceRows.map((r) => r.platform).filter(Boolean))].map((v) => ({ value: String(v), label: String(v) }))]}
                />
                <button
                  type="button"
                  className="small-btn"
                  disabled={!studentLines.length}
                  onClick={() =>
                    // The sheet's layout, without the passwords.
                    downloadSheet(studentLines, "service-status", (s: Row) => ({
                      Coordinator: s.coordinator,
                      NameEn: s.name,
                      "Student ID": s.id,
                      Phone: s.phone,
                      Email: s.email,
                      "Current Group Code": s.group,
                      "Training Provider": s.provider,
                      "Kafiil Services URL": s.kafeel.map((r: Row) => r.service_url || "").join(" | "),
                      "Kafeel Account": s.kafeel.map((r: Row) => r.label).join(" | "),
                      "Nafezly Services URL": s.nafezly.map((r: Row) => r.service_url || "").join(" | "),
                      "Nafezly Account": s.nafezly.map((r: Row) => r.label).join(" | "),
                      "Service 1 Platform": s.rows[0]?.service_platform || s.rows[0]?.platform || "",
                      "Service 1 Status": s.rows[0] ? orderSheetWord(s.rows[0].state) : "",
                      "Service 2 Platform": s.rows[1]?.service_platform || s.rows[1]?.platform || "",
                      "Service 2 Status": s.rows[1] ? orderSheetWord(s.rows[1].state) : "",
                      "Service 3 Platform": s.rows[2]?.service_platform || s.rows[2]?.platform || "",
                      "Service 3 Status": s.rows[2] ? orderSheetWord(s.rows[2].state) : "",
                      "Price Paid": s.rows.map((r: Row) => r.latest?.amount ?? "").filter((v: any) => v !== "").join(" | "),
                    }))
                  }
                >
                  <Download size={14} /> {t("Download as Excel")}
                </button>
                {sendsReview && (
                  <button
                    type="button"
                    className="small-btn"
                    disabled={!svcShown.length}
                    title={t("One row per account and student, with drop-downs for Project Operations and Abdullah Waheed: the account buys this service, or cancel it. Follows the filters above.")}
                    onClick={downloadReview}
                  >
                    <Download size={14} /> {t("Download the review sheet")}
                  </button>
                )}
                {JSON.stringify(svcFilters) !== JSON.stringify({ q: "", status: "All", coordinator: "All", supervisor: "All", group: "All", platform: "All" }) && (
                  <button type="button" className="small-btn" onClick={() => setSvcFilters({ q: "", status: "All", coordinator: "All", supervisor: "All", group: "All", platform: "All" })}>
                    {t("Clear filters")}
                  </button>
                )}
              </div>
              <div className="mini-stats service-status-stats">
                {["No order yet", "Buy", "In Progress", "Done", "Proof Uploaded", "Cancelled"].map((state) => (
                  <button
                    key={state}
                    type="button"
                    className="mini-stat-btn"
                    aria-pressed={svcFilters.status === state}
                    onClick={() => setSvcFilters({ ...svcFilters, status: svcFilters.status === state ? "All" : state })}
                  >
                    <strong>{svcBase.filter((r) => r.state === state).length}</strong>
                    {stateWord(state)}
                  </button>
                ))}
              </div>
      </>
    );
    if (serviceOps) {
      content = !followsServices ? (
        <Empty title={t("No gigs to buy yet: your students have no client account.")} />
      ) : (
        // The Order board (31 December 2026, private version): the same rows and moves as the table below, which stays as it is.
        <ServiceViews
          board={
            <OrderBoard
              rows={svcShown}
              accounts={accounts}
              requests={requests}
              platforms={controlledPlatforms}
              controls={svcControls}
              canMove={setsServiceStatus}
              keepsAccounts={keepsAccounts}
              unlocks={unlocks}
              send={mutate}
              afterChange={afterAction}
              onStudent={(id) => setSelected(students.find((x) => x.id === id) || null)}
              onPohDialog={(r) => open("account_service_status", { account_id: r.id, status: "Proof Uploaded", student_id: r.student_id, student_name: r.student_name || name(r.student_id), account_label: r.label, note: "", proof_id: "" })}
              onRelease={(r) => open("account_unlock", releaseForm(r))}
            />
          }
        >
        <Tabs defaultValue="by-gig">
          <TabsList>
            <TabsTrigger value="by-gig">
              {t("One gig per row")}{" "}<span className="count">{svcShown.length}</span>
            </TabsTrigger>
            <TabsTrigger value="by-student">
              {t("One student per row")}{" "}<span className="count">{studentLines.length}</span>
            </TabsTrigger>
            <TabsTrigger value="bought">
              {t("Bought services")}{" "}<span className="count">{boughtRows.length}</span>
            </TabsTrigger>
          </TabsList>
          <TabsContent value="by-gig">
              {/* Every service with a client account, and where its coordinator's latest order stands. */}
              {svcControls}
              {panel(
                t("Gigs to buy · {v0}", { v0: svcShown.length }),
                svcShown.length
                  ? paginate(
                      svcShown.map((r) => ({ ...r, rowKey: r.id + ":" + r.student_id })),
                      (pageRows) =>
                        generic(pageRows, [
                          {
                            key: "student",
                            label: t("Student"),
                            render: (r) => (
                              <span>
                                <button type="button" className="text-link" onClick={() => setSelected(students.find((x) => x.id === r.student_id) || null)}>
                                  <strong>{r.student_name || name(r.student_id)}</strong>
                                </button>
                                <small className="table-subline"><bdi>{r.student_id}</bdi> · <GroupId id={r.student_group} /></small>
                                {gigTracker(r.portal)}
                              </span>
                            ),
                          },
                          { key: "coordinator", label: t("Coordinator"), render: (r) => r.student_coordinator_name || (r.coordinator_id ? owner(r.coordinator_id) : "—") },
                          { key: "service", label: t("Service"), render: (r) => serviceLinksCell([r]) },
                          { key: "account", label: t("Account"), render: (r) => <span>{accountsCell([r])}<small className="table-subline">{r.platform}</small></span> },
                          { key: "password", label: t("Password"), render: (r) => passwordsCell([r]) },
                          // The price before the state: Done and the POH need it first (25 December 2026).
                          { key: "amount", label: t("Price paid"), render: (r) => costCell([r]) },
                          { key: "state", label: t("Order state"), render: (r) => serviceStateCell(r) },
                        ]),
                      [svcGigPage, setSvcGigPage],
                    )
                  : <Empty title={serviceRows.length ? t("No service matches these filters") : t("No service has a client account yet.")} />,
              )}
          </TabsContent>
          <TabsContent value="by-student">
              {/* Every service with a client account, and where its coordinator's latest order stands. */}
              {svcControls}
              {panel(
                t("Students with a client account · {v0}", { v0: studentLines.length }),
                studentLines.length ? (
                  paginate(studentLines as Row[], (pageRows) => (
                  <div className="svc-sheet-wrap">
                    <table className="svc-sheet">
                      <thead>
                        <tr>
                          <th className="svc-fix svc-fix-1">{t("Coordinator")}</th>
                          <th className="svc-fix svc-fix-2">{t("Student")}</th>
                          <th>{t("Phone")}</th>
                          <th>{t("Email")}</th>
                          <th>{t("Group code")}</th>
                          <th>{t("Training provider")}</th>
                          <th className="svc-kafiil">{t("Kafiil service")}</th>
                          <th className="svc-kafiil">{t("Kafeel account")}</th>
                          <th className="svc-kafiil">{t("Password")}</th>
                          <th className="svc-nafezly">{t("Nafezly service")}</th>
                          <th className="svc-nafezly">{t("Nafezly account")}</th>
                          <th className="svc-nafezly">{t("Password")}</th>
                          <th className="svc-cost">{t("Price paid")}</th>
                          <th className="svc-state">{t("Service 1")}</th>
                          <th className="svc-state">{t("Service 2")}</th>
                          <th className="svc-state">{t("Service 3")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pageRows.map((s) => (
                          <tr key={s.id}>
                            <td className="svc-fix svc-fix-1">{s.coordinator || "—"}</td>
                            <td className="svc-fix svc-fix-2">
                              <button type="button" className="text-link" onClick={() => setSelected(students.find((x) => x.id === s.id) || null)}>
                                <strong>{s.name}</strong>
                              </button>
                              <small className="table-subline"><bdi>{s.id}</bdi></small>
                              {gigTracker(s.portal)}
                            </td>
                            <td><bdi dir="ltr">{s.phone || "—"}</bdi></td>
                            <td><bdi dir="ltr">{s.email || "—"}</bdi></td>
                            <td>{s.group ? <GroupId id={s.group} /> : "—"}</td>
                            <td>{s.provider || "—"}</td>
                            <td>{serviceLinksCell(s.kafeel)}</td>
                            <td>{accountsCell(s.kafeel)}</td>
                            <td>{passwordsCell(s.kafeel)}</td>
                            <td>{serviceLinksCell(s.nafezly)}</td>
                            <td>{accountsCell(s.nafezly)}</td>
                            <td>{passwordsCell(s.nafezly)}</td>
                            <td>{costCell(s.rows)}</td>
                            <td>{serviceStateCell(s.rows[0])}</td>
                            <td>{serviceStateCell(s.rows[1])}</td>
                            <td>{serviceStateCell(s.rows[2])}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  ), [svcPage, setSvcPage])
                ) : (
                  <Empty title={serviceRows.length ? t("No service matches these filters") : t("No service has a client account yet.")} />
                ),
              )}
          </TabsContent>
            <TabsContent value="bought">
              {/* The record of services bought through the client accounts: every
                  order done or with its proof uploaded, what it cost and where
                  it was bought (3 November 2026). */}
              <div className="filter-row">
                <label className="search-box">
                  <Search size={15} />
                  <input value={boughtFilters.q} placeholder={t("Student, ID, account or link")} onChange={(e) => setBoughtFilters({ ...boughtFilters, q: e.target.value })} />
                </label>
                <Pick
                  label={t("Order state")}
                  value={boughtFilters.status}
                  onChange={(status) => setBoughtFilters({ ...boughtFilters, status })}
                  options={[
                    { value: "All", label: t("Every state") },
                    { value: "Proof Uploaded", label: t("POH uploaded") },
                    { value: "Done", label: t("Done, POH still to upload") },
                  ]}
                />
                <Pick
                  label={t("Coordinator")}
                  value={boughtFilters.coordinator}
                  onChange={(coordinator) => setBoughtFilters({ ...boughtFilters, coordinator })}
                  options={[
                    { value: "All", label: t("Every coordinator") },
                    ...[...new Set(boughtAll.map((o) => o.coordinator).filter(Boolean))]
                      .map((id) => ({ value: String(id), label: owner(String(id)) }))
                      .sort((a, b) => a.label.localeCompare(b.label)),
                  ]}
                />
                <button
                  type="button"
                  className="small-btn"
                  disabled={!boughtRows.length}
                  onClick={() =>
                    downloadSheet(boughtRows, "bought-services", (o: Row) => ({
                      "Bought at": o.proof_at || o.done_at || o.updated_at,
                      Student: o.student_name || name(o.student_id),
                      "Student ID": o.student_id,
                      Group: o.group_id,
                      Coordinator: owner(o.coordinator),
                      Account: o.account_label,
                      "Account platform": o.account_platform,
                      Service: o.service_url || "",
                      Price: o.amount ?? "",
                      Status: orderSheetWord(o.status),
                    }))
                  }
                >
                  <Download size={14} /> {t("Download as Excel")}
                </button>
              </div>
              <div className="mini-stats">
                <span><strong>{boughtRows.length}</strong>{t("Services bought")}</span>
                <span><strong>{boughtRows.filter((o) => o.status === "Proof Uploaded").length}</strong>{t("POH uploaded")}</span>
                <span><strong>{money(boughtRows.reduce((n, o) => n + Number(o.amount || 0), 0))}</strong>{t("Paid in all")}</span>
                <span><strong>{boughtRows.filter((o) => o.amount === null || o.amount === undefined || o.amount === "").length}</strong>{t("Without a price yet")}</span>
              </div>
              {panel(
                t("Services bought through client accounts · {v0}", { v0: boughtRows.length }),
                boughtRows.length
                  ? paginate(boughtRows, (pageRows) =>
                      generic(pageRows, [
                        { key: "at", label: t("Bought"), render: (o) => fmt(o.proof_at || o.done_at || o.updated_at) },
                        {
                          key: "student",
                          label: t("Student"),
                          render: (o) => {
                            const pupil = students.find((x) => x.id === o.student_id);
                            return (
                              <span>
                                {pupil ? <button type="button" className="text-link" onClick={() => setSelected(pupil)}><strong>{o.student_name || pupil.name}</strong></button> : <strong>{o.student_name || o.student_id}</strong>}
                                <small className="table-subline"><bdi>{o.student_id}</bdi> · <GroupId id={o.group_id} /></small>
                              </span>
                            );
                          },
                        },
                        { key: "coordinator", label: t("Coordinator"), render: (o) => owner(o.coordinator) },
                        { key: "account", label: t("Account"), render: (o) => <span><bdi dir="ltr">{o.account_label}</bdi><small className="table-subline">{o.account_platform}</small></span> },
                        {
                          key: "service",
                          label: t("Service"),
                          render: (o) =>
                            o.service_url ? (
                              <a className="text-link" href={safeHref(o.service_url)} target="_blank" rel="noreferrer">
                                {t("Service {v0}", { v0: o.service_slot || 1 })} <ExternalLink size={11} />
                              </a>
                            ) : (
                              "—"
                            ),
                        },
                        { key: "amount", label: t("Price paid"), render: (o) => (o.amount === null || o.amount === undefined || o.amount === "" ? "—" : money(o.amount)) },
                        {
                          key: "status",
                          label: t("Order state"),
                          render: (o) => (
                            <span>
                              <Cue tone={stateTone(o.status)}>{orderWord(o.status)}</Cue>
                              {o.proof_id && (
                                <a className="table-subline text-link" href={"/api/files?id=" + o.proof_id} target="_blank" rel="noreferrer">
                                  {t("Open the proof")} <ExternalLink size={11} />
                                </a>
                              )}
                            </span>
                          ),
                        },
                      ]),
                    )
                  : <Empty title={boughtAll.length ? t("No service matches these filters") : t("No service has been bought through a client account yet.")} />,
              )}
            </TabsContent>
        </Tabs>
        </ServiceViews>
      );
    } else
    // Sub-tabs (25 December 2026): the account pool, the table most people
    // come for, opens first; Buy next, the credit and the keepers' places and
    // bulk tools each have a tab, instead of five blocks above the pool.
    content = (
      <>
        <div className="mini-stats account-stats">
          <span><strong>{accounts.filter((a) => a.status === "Available").length}</strong>{t("Available accounts")}</span>
          <span><strong>{money(accounts.filter((a) => a.status === "Available").reduce((n, a) => n + Number(a.credits || 0), 0))}</strong>{t("Credit available")}</span>
          <span><strong>{accounts.filter((a) => a.status === "Assigned").length}</strong>{t("Assigned to students")}</span>
          <span className={accounts.some((a) => attention.includes(a.status)) ? "is-warning" : ""}><strong>{accounts.filter((a) => attention.includes(a.status)).length}</strong>{t("Need attention")}</span>
        </div>
        <div className="account-capacity">
          {controlledPlatforms.map((platform) => {
            const mine = accounts.filter((a) => a.platform === platform);
            const ready = mine.filter((a) => a.status === "Available");
            const credit = ready.reduce((n, a) => n + Number(a.credits || 0), 0);
            const waiting = openRequests.filter((r) => r.platform === platform);
            const needed = waiting.reduce((n, r) => n + Number(r.value || 0), 0);
            return (
              <button
                key={platform}
                className={"capacity-card" + (accountFilters.platform === platform ? " is-selected" : "") + (needed > credit ? " is-short" : "")}
                onClick={() => setAccountFilters({ ...accountFilters, platform: accountFilters.platform === platform ? "All" : platform })}
              >
                <strong>{platform}</strong>
                <span>{t("{v0} of {v1} accounts ready", { v0: ready.length, v1: mine.length })}</span>
                <span>{t("{v0} credit · {v1} needed by {v2} requests", { v0: money(credit), v1: money(needed), v2: waiting.length })}</span>
              </button>
            );
          })}
        </div>
        <AccountTabs>
          {(show) => (
        <>
          <TabsList aria-label={t("Account sections")}>
            <TabsTrigger value="pool">
              {t("Account pool")}{" "}<span className="count">{accounts.length}</span>
            </TabsTrigger>
            <TabsTrigger value="buy-next">{t("Buy next")}</TabsTrigger>
            {(keepsAccounts || can(user.roles, ["Project Operations"])) && (
              <TabsTrigger value="credit">
                {t("Credit tracker")}{" "}<span className="count">{(d.creditLedger || []).length}</span>
              </TabsTrigger>
            )}
            {keepsAccounts && <TabsTrigger value="tools">{t("Places and bulk tools")}</TabsTrigger>}
          </TabsList>
          <TabsContent value="buy-next">
            {/* "Record the order on this account" finds the account in the pool and shows it. */}
            <BuyNext onStudent={(id) => setSelected(students.find((x) => x.id === id) || null)} onAccount={(label) => { setSearch(label); show("pool"); }} nameOf={owner} refreshKey={[accountOrders.length, accountOrders[0]?.id, accountOrders[0]?.updated_at, accounts.reduce((n, a) => n + Number(a.credits || 0), 0), accounts.map((a) => [a.id, a.status, a.coordinator_state, a.student_id, a.second?.student_id].join(",")).join(";")].join("|")} />
          </TabsContent>
          <TabsContent value="credit">
            <div className="mini-stats">
              <span><strong>{money(toppedUp.reduce((n: number, e: Row) => n + Number(e.delta), 0))}</strong>{t("Topped up this month")}</span>
              <span><strong>{money(-spent.reduce((n: number, e: Row) => n + Number(e.delta), 0))}</strong>{t("Spent on services this month")}</span>
              <span><strong>{money(accounts.reduce((n, a) => n + Number(a.credits || 0), 0))}</strong>{t("Credit left in all accounts")}</span>
            </div>
            <div className="filter-row">
              <Pick label={t("Marketplace")} value={accountFilters.platform} onChange={(platform) => setAccountFilters({ ...accountFilters, platform })} options={["All", ...controlledPlatforms]} />
              <Pick
                label={t("Showing")}
                value={accountFilters.ledger}
                onChange={(ledger) => setAccountFilters({ ...accountFilters, ledger })}
                options={[
                  { value: "All", label: t("Every change") },
                  { value: "Top-up", label: t("Top-ups") },
                  { value: "Payment", label: t("Payments") },
                  { value: "Service charged", label: t("Services charged") },
                  { value: "Refund", label: t("Refunds") },
                  { value: "Opening balance", label: t("Opening balances") },
                  { value: "Correction", label: t("Corrections") },
                ]}
              />
            </div>
            {panel(
              t("Credit history"),
              ledger.length ? (
                generic(
                  ledger,
                  [
                    {
                      key: "created_at",
                      label: t("Date"),
                      render: (e) => <span>{fmt(e.created_at)}<small className="table-subline">{new Date(e.created_at).toLocaleTimeString(locale === "ar" ? "ar-EG-u-nu-latn" : "en-GB", { hour: "numeric", hour12: true, minute: "2-digit", timeZone: "Africa/Cairo" })}</small></span>,
                    },
                    {
                      key: "account_id",
                      label: t("Account"),
                      render: (e) => {
                        const acc = accounts.find((a) => a.id === e.account_id);
                        return <span><strong>{acc?.label || e.account_id}</strong><small className="table-subline">{acc?.platform}</small></span>;
                      },
                    },
                    { key: "kind", label: t("Change"), render: (e) => <Badge value={creditKind(e)} /> },
                    {
                      key: "delta",
                      label: t("Amount"),
                      // The sign stays with the number in Arabic too (25 December 2026).
                      render: (e) => <strong className={Number(e.delta) >= 0 ? "credit-in" : "credit-out"}><SignedAmount value={signedUsd(Number(e.delta))} /></strong>,
                    },
                    { key: "balance_after", label: t("Balance after"), render: (e) => money(e.balance_after) },
                    { key: "actor", label: t("Recorded by"), render: (e) => owner(e.actor) },
                    {
                      key: "reason",
                      label: t("Details"),
                      render: (e) => {
                        const gig = e.gig_id ? (d.gigs || []).find((g: Row) => g.id === e.gig_id) : null;
                        const detail = String(e.reason || "").replace(/^(Top-up|Service charged) · /, "");
                        return <span>{detail}{gig ? <small className="table-subline">{name(gig.student_id)}</small> : null}</span>;
                      },
                    },
                  ],
                )
              ) : (
                <Empty title={(d.creditLedger || []).length ? t("No credit change matches these filters") : t("No credit recorded yet. Add the client accounts with their opening credit, then record top-ups here.")} />
              ),
              keepsAccounts && accounts.length ? (
                <div className="detail-actions">
                  <button className="primary small" onClick={() => open("account_topup", { id: "" })}>
                    <Plus size={15} /> {t("Record a top-up")}
                  </button>
                </div>
              ) : null,
            )}
          </TabsContent>
          <TabsContent value="pool">
            <div className="filter-row">
              <Pick label={t("Marketplace")} value={accountFilters.platform} onChange={(platform) => setAccountFilters({ ...accountFilters, platform })} options={["All", ...controlledPlatforms]} />
              <Pick
                label={t("State")}
                value={accountFilters.status}
                onChange={(status) => setAccountFilters({ ...accountFilters, status })}
                options={[
                  { value: "All", label: t("Every state") },
                  { value: "Available", label: t("Available") },
                  { value: "Assigned", label: t("Assigned") },
                  { value: "Attention", label: t("Need attention") },
                  { value: "Cooldown", label: t("Cooldown") },
                  { value: "Retired", label: t("Retired") },
                  { value: "Locked", label: t("Locked: not given out again") },
                ]}
              />
              <Pick
                label={t("Coordinator")}
                value={accountFilters.coordinator}
                onChange={(coordinator) => setAccountFilters({ ...accountFilters, coordinator })}
                options={[
                  { value: "All", label: t("Every coordinator") },
                  { value: "None", label: t("Not assigned yet") },
                  ...[...new Set(accounts.flatMap((a) => [a.coordinator_id, a.coordinator_2_id]).filter(Boolean))].map((id) => ({ value: String(id), label: owner(String(id)) })),
                ]}
              />
              {seesOwner && (
                <Pick
                  label={t("Owner")}
                  value={accountFilters.owner}
                  onChange={(o) => setAccountFilters({ ...accountFilters, owner: o })}
                  options={[{ value: "All", label: t("Every owner") }, { value: "None", label: t("No owner") }, ...ownerNames.map((n) => ({ value: String(n), label: String(n) }))]}
                />
              )}
              <Pick
                label={t("Student")}
                value={accountFilters.linked}
                onChange={(linked) => setAccountFilters({ ...accountFilters, linked })}
                options={[{ value: "All", label: t("Linked or free") }, { value: "Linked", label: t("Linked to a student") }, { value: "Free", label: t("Not linked") }]}
              />
              <Pick
                label={t("Coordinator's status")}
                value={accountFilters.word}
                onChange={(word) => setAccountFilters({ ...accountFilters, word })}
                options={[
                  { value: "All", label: t("Any") },
                  { value: "None", label: t("Not given yet") },
                  ...["In use", "Not used yet", "Needs a new account", "Does not work"].map((v) => ({ value: v, label: t(v) })),
                ]}
              />
              <Pick
                label={t("Sort by")}
                value={accountFilters.sort}
                onChange={(sort) => setAccountFilters({ ...accountFilters, sort })}
                options={[
                  { value: "platform", label: t("Marketplace, then credit") },
                  { value: "credit-high", label: t("Most credit first") },
                  { value: "credit-low", label: t("Least credit first") },
                  { value: "email", label: t("Email A–Z") },
                  { value: "coordinator", label: t("Coordinator") },
                  { value: "state", label: t("State") },
                  { value: "student", label: t("Student") },
                  { value: "linked", label: t("Latest linked first") },
                  { value: "word", label: t("Latest coordinator status first") },
                ]}
              />
              {/* "Link accounts to eligible students" moved to Places and bulk tools (25 December 2026). */}
              {/* Only the accounts with no first student are sent, so that is the number on the button (25 December 2026). */}
              {assignsAccounts && unlinkedAccounts(pool).length > 0 && (
                <button
                  className="small-btn"
                  onClick={() => {
                    open("account_coordinator", { id: "", account_ids: unlinkedAccounts(pool).map((a) => a.id), coordinator_id: "" });
                    // How many were shown is for the dialog's footnote only: kept off the form, so it is not sent.
                    setModal((m) => (m ? { ...m, shown: pool.length } : m));
                  }}
                >
                  {t("Assign {v0} of the {v1} accounts shown…", { v0: unlinkedAccounts(pool).length, v1: pool.length })}
                </button>
              )}
            </div>
            {panel(
              t("Controlled client accounts"),
              pool.length ? (
                paginate(pool, (pageRows) => generic(
                  pageRows,
                  [
                    {
                      key: "label",
                      label: t("Account"),
                      // The email with its password beside it, each with a copy button.
                      render: (r) => {
                        const secret = accountSecrets?.[r.id];
                        const copy = async (value: string, done: string) => {
                          try {
                            await navigator.clipboard.writeText(value);
                            toast.success(done);
                          } catch {
                            toast.error(t("Copy did not work. Select the text and copy it."));
                          }
                        };
                        return (
                          <span className="account-login">
                            <span className="account-login-line">
                              <strong dir="ltr">{r.label}</strong>
                              <button type="button" className="icon-btn" title={t("Copy the email")} aria-label={t("Copy the email")} onClick={() => copy(r.label, t("Email copied"))}><Copy size={13} /></button>
                            </span>
                            {secret ? (
                              <span className="account-login-line">
                                <code dir="ltr">{secret.password}</code>
                                <button type="button" className="icon-btn" title={t("Copy the password")} aria-label={t("Copy the password")} onClick={() => copy(secret.password, t("Password copied"))}><Copy size={13} /></button>
                              </span>
                            ) : (
                              <small className="table-subline">{accountSecrets ? t("No password you can see") : t("Loading passwords…")}</small>
                            )}
                            {r.comments && <small className="table-subline">{r.comments}</small>}
                          </span>
                        );
                      },
                    },
                    { key: "platform", label: t("Marketplace") },
                    {
                      key: "coordinator_id",
                      label: t("Coordinator"),
                      render: (r) =>
                        r.coordinator_id ? (
                          <span>{owner(r.coordinator_id)}{r.coordinator_2_id && <small className="table-subline">{t("with {v0}", { v0: owner(r.coordinator_2_id) })}</small>}</span>
                        ) : (
                          <Cue tone="info">{t("Not assigned yet")}</Cue>
                        ),
                    },
                    ...(seesOwner ? [{ key: "owner_name", label: t("Owner"), render: (r: Row) => r.owner_name || "—" }] : []),
                    // "Locked" reads as approved elsewhere (service links), so a locked account says what it means.
                    { key: "status", label: t("State"), render: (r) => <Badge value={r.status === "Locked" ? t("Locked: not given out again") : r.status} /> },
                    {
                      key: "credits",
                      label: t("Available credit"),
                      render: (r) => (
                        <span>
                          <strong className={Number(r.credits) <= 0 ? "credit-empty" : ""}>{money(r.credits)}</strong>
                          {Number(r.pending_credits) > 0 && <small className="table-subline">{t("{v0} pending", { v0: money(r.pending_credits) })}</small>}
                        </span>
                      ),
                    },
                    // What the account needs next, in words, from what this row already shows (25 December 2026).
                    {
                      key: "needs",
                      label: t("Needs"),
                      render: (r) => {
                        const needs = accountNeeds(r, attention);
                        return needs.length ? (
                          <span className="svc-cell">
                            {needs.includes("attention") && <Cue tone="bad">{t("Needs attention")}</Cue>}
                            {needs.includes("no-credit") && <Cue tone="warn">{t("No credit left")}</Cue>}
                            {needs.includes("no-coordinator") && <Cue tone="info">{t("No coordinator yet")}</Cue>}
                          </span>
                        ) : (
                          "—"
                        );
                      },
                    },
                    {
                      key: "student_id",
                      label: t("Student"),
                      render: (r) => {
                        if (r.student_id)
                          return (
                            <span className="account-key">
                              <strong><Lock size={13} /> {r.student_name || name(r.student_id)}</strong>
                              {r.student_group && <small className="table-subline"><bdi>{r.student_id}</bdi> · <GroupId id={r.student_group} /></small>}
                              {gigTracker(r.portal)}
                              {r.student_coordinator_name && (
                                <small className="table-subline">{t("Student's coordinator: {v0}", { v0: r.student_coordinator_name })}</small>
                              )}
                              {/* The service this account orders for, so the coordinator opens the right one. */}
                              {r.service_url ? (
                                <a className="table-subline text-link service-open" href={safeHref(r.service_url)} target="_blank" rel="noreferrer" title={r.service_url}>
                                  <span>{t("For their {v0} service {v1}", { v0: r.service_platform, v1: r.service_slot })} <ExternalLink size={11} /></span>
                                  <small className="service-url" dir="ltr">{r.service_url}</small>
                                </a>
                              ) : r.service_link_id ? null : (
                                <small className="table-subline">{t("Not tied to one service")}</small>
                              )}
                              {/* The price first: Done and the POH need it (25 December 2026). */}
                              {setsServiceStatus(r) && costCell([r])}
                              {setsServiceStatus(r) && servicePicker(r)}
                              <small className="table-subline">{r.linked_by ? t("Linked by {v0}", { v0: owner(r.linked_by) }) : t("Linked automatically")}{r.linked_at ? " · " + fmt(r.linked_at) : ""}</small>
                              {secondStudent(r)}
                            </span>
                          );
                        if (r.second) return <span className="account-key">{secondStudent(r)}</span>;
                        if (r.other_half) return <small className="table-subline">{t("In use for the other coordinator's student")}</small>;
                        const request = r.active_assignment ? requests.find((q) => q.status === "Assigned" && (d.reservations || []).some((z: Row) => z.account_id === r.id && z.request_id === q.id)) : null;
                        return request ? <span>{name(request.student_id)}<small className="table-subline">{request.task}</small></span> : "—";
                      },
                    },
                    {
                      key: "coordinator_state",
                      label: t("Coordinator's status"),
                      render: (r) =>
                        r.coordinator_state ? (
                          <span>
                            <Badge value={r.coordinator_state} />
                            {r.coordinator_note && <small className="table-subline wrap-text">{r.coordinator_note}</small>}
                            <small className="table-subline">{owner(r.coordinator_state_by)} · {fmt(r.coordinator_state_at)}</small>
                          </span>
                        ) : (
                          "—"
                        ),
                    },
                  ],
                  (r) => {
                    if (r.status === "Retired") return null;
                    // One Actions menu per account (16 November 2026): the buttons side
                    // by side pushed the table's columns off the screen. Only the
                    // releases a finished student asks for stay in sight.
                    const go = (action: string, form: Row) => () => open(action, form);
                    // Students and coordinators change only while nothing was ordered through the account.
                    const orderedOn = (a: Row) => accountOrders.some((o) => o.account_id === a.id && o.status !== "Cancelled");
                    const base = { id: r.id, label: r.label, platform: r.platform };
                    const money = t("Money"), state = t("Status and problems"), people = t("Students and coordinators");
                    const actions: RowAction[] = [
                      ...(keepsAccounts
                        ? [
                            { key: "topup", group: money, label: t("Top up"), icon: <Plus size={14} />, onClick: go("account_topup", { id: r.id, kind: "Top-up" }) },
                            { key: "payment", group: money, label: t("Record a payment"), icon: <CreditCard size={14} />, onClick: go("account_topup", { id: r.id, kind: "Payment", paid_on: today() }) },
                            { key: "amount", group: money, label: t("Change the amount"), icon: <Settings2 size={14} />, onClick: go("account_credit_change", { id: r.id, amount: String(Number(r.credits || 0)) }) },
                          ]
                        : []),
                      ...(wordOn(r)
                        ? [
                            { key: "problem", group: state, label: t("Report a problem"), icon: <TriangleAlert size={14} />, onClick: go("account_problem", { ...base, status: r.status, problem: "", note: "" }) },
                            { key: "state", group: state, label: t("Update status"), icon: <CheckCheck size={14} />, onClick: go("account_state", { ...base, state: r.coordinator_state || "", note: r.coordinator_note || "", student_id: "" }) },
                          ]
                        : []),
                      // "Manage" split in two (25 December 2026): the state change asks
                      // for a reason, and someone after the sign-in had to go past it.
                      ...(managesAccounts
                        ? [
                            { key: "manage", group: state, label: t("Change account status"), icon: <Settings2 size={14} />, onClick: () => open("account_status", r) },
                            { key: "signin", group: state, label: t("Sign-in details"), icon: <LockKeyhole size={14} />, onClick: () => open("account_signin", r) },
                          ]
                        : []),
                      // Project Operations and Abdullah Waheed (the keepers) change them even after an order (16 November 2026).
                      ...((assignsAccounts || unlocks || keepsAccounts) && (!orderedOn(r) || keepsAccounts)
                        ? [
                            ...(unlocks || keepsAccounts
                              ? [{ key: "students", group: people, label: t("Change the students"), icon: <Users size={14} />, onClick: go("account_students", { ...base, student_id: r.student_id || "", service_link_id: r.service_link_id || "", student_2_id: r.second?.student_id || "", service_2_id: r.second?.service_link_id || "" }) }]
                              : []),
                            ...(assignsAccounts
                              ? [{ key: "coordinators", group: people, label: t("Change the coordinators"), icon: <Link2 size={14} />, onClick: go("account_coordinators", { ...base, coordinator_id: r.coordinator_id || "", coordinator_2_id: r.coordinator_2_id || "" }) }]
                              : []),
                          ]
                        : []),
                    ];
                    return (
                      <div className="pool-actions">
                        {unlocks && r.student_id && gigsDone(r.portal) && (
                          <button className="small-btn release-done" onClick={go("account_unlock", { ...base, key_student: r.student_id, reason: r.portal?.graduated ? "Graduated on the portal" : "3 gigs approved on the portal", student_id: "" })}>
                            <Unlock size={14} /> {t("Gigs done: give the account to someone else")}
                          </button>
                        )}
                        {unlocks && r.second && gigsDone(r.second.portal) && (
                          <button className="small-btn release-done" onClick={go("account_unlock", { ...base, key_student: r.second.student_id, reason: r.second.portal?.graduated ? "Graduated on the portal" : "3 gigs approved on the portal", student_id: r.second.student_id })}>
                            <Unlock size={14} /> {t("Second student's gigs done: free their place")}
                          </button>
                        )}
                        <RowActions actions={actions} label={t("Actions")} />
                      </div>
                    );
                  },
                ))
              ) : (
                <Empty title={accounts.length ? t("No account matches these filters") : t("No client accounts yet. The people who keep the accounts add them one at a time or upload the accounts sheet; top-ups are then recorded on the Credit tracker.")} />
              ),
              <div className="detail-actions">
                {keepsAccounts && (
                  <button className="primary small" onClick={() => open("account")}>
                    <Plus size={15} /> {t("Add account")}
                  </button>
                )}
                {/* The team uploads its own accounts sheet, passwords included. */}
                {keepsAccounts && !demoAccount && <AccountsSheetUpload onDone={refresh} />}
                {can(user.roles, ["Project Operations", "Operations Systems / Admin"]) && (
                  <button className="small-btn" onClick={() => open("task_bank")} title={t("A ready-made service order coordinators pick when they request a client account")}>{t("Add approved task")}</button>
                )}
              </div>,
            )}
          </TabsContent>
          {/* The places left and the two sweeps that spend them, for the people who keep the accounts. Each sweep asks first, with its numbers (25 December 2026). */}
          {keepsAccounts && (
            <TabsContent value="tools">
              {panel(
                t("Accounts left to use"),
                <>
                  {generic(accountPlaces(accounts, ["Kafeel", "Nafezly"]) as Row[], [
                    { key: "platform", label: t("Marketplace"), render: (r) => <strong>{r.platform}</strong> },
                    { key: "places", label: t("Places left"), render: (r) => <Cue tone={r.places ? "ok" : "bad"}>{r.places}</Cue> },
                    { key: "withPlace", label: t("Accounts with a free place"), render: (r) => r.withPlace },
                    { key: "empty", label: t("Empty"), render: (r) => r.empty },
                    { key: "oneStudent", label: t("One student"), render: (r) => r.oneStudent },
                    { key: "full", label: t("Full"), render: (r) => r.full },
                    { key: "notUsable", label: t("Not usable now"), render: (r) => (r.notUsable ? <Cue tone="warn">{r.notUsable}</Cue> : 0) },
                    { key: "retired", label: t("Retired"), render: (r) => r.retired },
                  ])}
                  <div style={{ padding: "12px 16px 0", display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <RepeatPurchases busy={busy} send={mutate} done={afterAction} />
                    <LinkSweep busy={busy} send={mutate} done={afterAction} />
                  </div>
                  <p className="footnote" style={{ padding: "0 16px 12px" }}>
                    {t("A place is one student on an account: an account takes two students with different job profiles. Only accounts that are Available take a new student; access issues, blocked and under-review accounts are counted apart.")}
                  </p>
                </>,
              )}
            </TabsContent>
          )}
        </>
          )}
        </AccountTabs>
      </>
    );
  } else if (module === "gigs") {
    // One row per gig: the paid job and the review of its proof together.
    const latestEvidence = new Map<string, Row>();
    for (const e of evidence)
      if (!latestEvidence.has(e.gig_id) || String(e.created_at) > String(latestEvidence.get(e.gig_id)!.created_at))
        latestEvidence.set(e.gig_id, e);
    const latestPackage = new Map<string, Row>();
    for (const p of d.evidencePackages || [])
      if (!latestPackage.has(p.evidence_id) || Number(p.revision) > Number(latestPackage.get(p.evidence_id)!.revision))
        latestPackage.set(p.evidence_id, p);
    const proofOf = (ev: Row | undefined, type: string) => {
      const pkg = ev && latestPackage.get(ev.id);
      const item = pkg && (d.evidencePackageItems || []).find((i: Row) => i.package_id === pkg.id && i.item_type === type);
      return item?.attachment_id || (type === "Delivery" ? ev?.proof_id : null);
    };
    const rows = gigs
      .map((g): Row => {
        const ev = latestEvidence.get(g.id);
        return { ...g, evidence: ev, stage: ev ? ev.status : g.status, stage_at: ev ? ev.stage_at : g.created_at };
      })
      .filter(qMatch)
      .filter((r) => filter === "All" || r.stage === filter)
      .sort((a, b) => String(a.stage_at).localeCompare(String(b.stage_at)));
    content = panel(
      t("Services and their review"),
      // A read-only archive (25 December 2026): nothing new is recorded here,
      // so an empty list says so instead of promising records to come.
      !rows.length ? (
        <Empty
          title={gigs.length ? t("No service matches these filters") : t("No service was recorded here before gigs moved to the portal sheets.")}
          text={t("This list is an archive of the services recorded before 12 November 2026. New gigs come from the portal sheets.")}
        />
      ) : generic(
        rows,
        [
          studentCol,
          // A long title or a pasted link wraps inside its column.
          { key: "title", label: t("Service"), render: (r) => <span className="wrap-text">{r.title}</span> },
          { key: "platform", label: t("Platform") },
          {
            key: "value",
            label: t("Value"),
            render: (r) => {
              const fx = (d.fxApplications || []).find(
                (x: Row) => x.gig_id === r.id,
              );
              return (
                <>
                  {r.currency + " " + r.value}
                  {fx && (
                    <small className="block">{t("Approved USD")}{" "}{fx.usd_value}</small>
                  )}
                  {r.paid_on && (
                    <small className="block">{t("Paid {v0}", { v0: fmt(r.paid_on) })}</small>
                  )}
                </>
              );
            },
          },
          {
            key: "stage",
            label: t("Review stage"),
            render: (r) => (
              <span>
                <Badge value={r.stage} />
                <small className="table-subline">{t("since {v0}", { v0: fmt(r.stage_at) })}</small>
              </span>
            ),
          },
          {
            key: "proof",
            label: t("Proof"),
            render: (r) => {
              const delivery = proofOf(r.evidence, "Delivery"), payment = proofOf(r.evidence, "Payment");
              return delivery || payment ? (
                <span className="detail-actions">
                  {delivery && (
                    <a className="text-link" target="_blank" rel="noreferrer" href={"/api/files?id=" + delivery}>
                      <Paperclip size={15} /> {t("Delivery")}
                    </a>
                  )}
                  {payment && (
                    <a className="text-link" target="_blank" rel="noreferrer" href={"/api/files?id=" + payment}>
                      <Paperclip size={15} /> {t("Payment")}
                    </a>
                  )}
                </span>
              ) : (
                <span className="badge amber">{t("No proof yet")}</span>
              );
            },
          },
        ],
        (r) => (
          <div className="detail-actions">
            {r.evidence && mayReviewEvidence(r.evidence) && (
              <button className="small-btn" onClick={() => open("review", r.evidence)}>
                {t("Open review")}
              </button>
            )}
            {/* A controlled-account gig still moves step by step until it is paid. */}
            {!r.evidence && !["Paid", "Cancelled", "Failed"].includes(r.status) && may("gig_transition") && (
              <button
                className="small-btn"
                onClick={() =>
                  open("gig_transition", { ...r, student_id: r.student_id })
                }
              >
                {t("Record activity")}
              </button>
            )}
            {!r.evidence && r.status === "Paid" && may("evidence") && (
              <button
                className="small-btn"
                onClick={() => open("evidence", { student_id: r.student_id, gig_id: r.id })}
              >
                {t("Add proof")}
              </button>
            )}
            {r.currency !== "USD" &&
              can(user.roles, ["Project Operations"]) && (
                <button
                  className="small-btn"
                  onClick={() =>
                    open("fx_apply", { gig_id: r.id, currency: r.currency })
                  }
                >
                  {t("Apply FX")}
                </button>
              )}
            {["Cancelled", "Failed"].includes(r.status) &&
              r.account_id &&
              can(user.roles, ["Higher Board"]) &&
              !(d.creditLedger || []).some(
                (x: Row) => x.gig_id === r.id && Number(x.delta) > 0,
              ) && (
                <button
                  className="small-btn"
                  onClick={() => open("refund_credit", r)}
                >
                  {t("Refund credit")}
                </button>
              )}
          </div>
        ),
      ),
    );
  } else if (module === "quality") {
    const rows = evidence
      .filter(qMatch)
      .filter((e) => filter === "All" || e.status === filter)
      .sort((a, b) => a.stage_at.localeCompare(b.stage_at));
    // "All" is everything still open; "Every" adds the approved links, so the
    // people following a group can also see what has already passed.
    // The quality team's latest comment on a link: on the link itself while it
    // waits on the student, otherwise from its review history.
    const lastComment = (r: Row) =>
      r.qc_comment ||
      (serviceLinkReviews.find((v: Row) => v.service_link_id === r.id && v.comment && !/^Verified in (coordinator|quality) review\.$/.test(v.comment))?.comment ?? "");
    const serviceQueue = serviceLinks
      .filter((r) =>
        serviceFilters.state === "Every"
          ? true
          : serviceFilters.state === "All"
            ? r.qc_status !== "Locked"
            : r.qc_status === serviceFilters.state,
      )
      .filter(qMatch)
      .filter((r) => serviceFilters.student === "All" || r.student_id === serviceFilters.student)
      .filter((r) => serviceFilters.platform === "All" || r.platform === serviceFilters.platform)
      .filter((r) => serviceFilters.track === "All" || r.track === serviceFilters.track)
      .filter((r) => serviceFilters.group === "All" || r.group_id === serviceFilters.group)
      .filter((r) => serviceFilters.coordinator === "All" || r.coordinator === serviceFilters.coordinator)
      .filter((r) => serviceFilters.supervisor === "All" || r.supervisor === serviceFilters.supervisor)
      .filter((r) => uploadedIn(r.submitted_at, serviceFilters))
      .filter((r) =>
        serviceFilters.reviewer === "All"
          ? true
          : serviceFilters.reviewer === "None"
            ? !r.qc_actor
            : r.qc_actor === serviceFilters.reviewer,
      )
      .filter((r) => serviceFilters.automatic === "All" || r.auto_status === serviceFilters.automatic)
      .filter((r) => serviceFilters.corrections === "All" || (serviceFilters.corrections === "Repeated" ? Number(r.correction_count) > 1 : Number(r.correction_count) === Number(serviceFilters.corrections)))
      .filter((r) => serviceFilters.age === "All" || Date.now() - Date.parse(r.updated_at) >= Number(serviceFilters.age) * 3600000);
    // One student at a time: a student's links stay together and in slot order,
    // and the student waiting longest comes first so the SLA still drives the
    // queue. Each link keeps its own decision.
    const waitingSince = serviceQueue.reduce((out: Row, r: Row) => {
      const current = out[r.student_id];
      out[r.student_id] = !current || r.updated_at < current ? r.updated_at : current;
      return out;
    }, {} as Row);
    // A link the student corrected is new work for its reviewer, so it comes first.
    const resubmitted = (r: Row) => r.qc_status === "Pending" && Number(r.revision) > 1;
    const studentResubmitted = new Set(serviceQueue.filter(resubmitted).map((r) => r.student_id));
    // Other orders keep a student's links together too.
    const bySlot = (a: Row, b: Row) => String(a.student_id).localeCompare(String(b.student_id)) || Number(a.slot) - Number(b.slot);
    const latestUpload = serviceQueue.reduce((out: Row, r: Row) => {
      out[r.student_id] = String(r.submitted_at) > String(out[r.student_id] || "") ? r.submitted_at : out[r.student_id];
      return out;
    }, {} as Row);
    if (serviceFilters.sort === "newest" || serviceFilters.sort === "oldest")
      serviceQueue.sort((a, b) => (serviceFilters.sort === "newest" ? -1 : 1) * String(latestUpload[a.student_id]).localeCompare(String(latestUpload[b.student_id])) || bySlot(a, b));
    else if (serviceFilters.sort === "name")
      serviceQueue.sort((a, b) => String(a.student_name).localeCompare(String(b.student_name)) || bySlot(a, b));
    else if (serviceFilters.sort === "group")
      serviceQueue.sort((a, b) => String(a.group_id).localeCompare(String(b.group_id)) || String(a.student_name).localeCompare(String(b.student_name)) || bySlot(a, b));
    else serviceQueue.sort(
      (a, b) =>
        Number(studentResubmitted.has(b.student_id)) - Number(studentResubmitted.has(a.student_id)) ||
        String(waitingSince[a.student_id]).localeCompare(String(waitingSince[b.student_id])) ||
        String(a.student_id).localeCompare(String(b.student_id)) ||
        Number(a.slot) - Number(b.slot),
    );
    const reviewerStudents = new Map<string, number>();
    for (const [actor, students] of Object.entries(
      serviceLinks.reduce((out: Record<string, Set<string>>, link: Row) => {
        if (!link.qc_actor || link.qc_status === "Locked") return out;
        (out[link.qc_actor] ||= new Set()).add(link.student_id);
        return out;
      }, {}),
    ))
      reviewerStudents.set(actor, (students as Set<string>).size);
    const reviewerWorkload = Object.entries(serviceLinkReviews.reduce((out: Row, review: Row) => {
      const key = review.reviewer_name || owner(review.reviewed_by);
      out[key] = (out[key] || 0) + 1;
      return out;
    }, {})).sort((a: any, b: any) => b[1] - a[1]);
    // One plain follow-up state per student, so a coordinator can see who has
    // not submitted at all and who is waiting on the student rather than on QC.
    const submissionState = (r: Row) =>
      Number(r.links_submitted) === 0
        ? "Not submitted"
        : Number(r.links_need_correction) > 0
          ? "Rejected, waiting on the student"
          : Number(r.links_pending) > 0
            ? "Awaiting QC"
            : Number(r.links_kafiil) + Number(r.links_nafezly) >= 3
              ? "Complete"
              : "Incomplete";
    const submissionRows = serviceSubmissionStatus
      .map((r): Row => ({ ...r, follow_up: submissionState(r) }))
      .filter(qMatch)
      .filter((r) => submissionFilters.state === "All" || r.follow_up === submissionFilters.state)
      .filter((r) => submissionFilters.track === "All" || r.track === submissionFilters.track)
      .filter((r) => submissionFilters.group === "All" || r.group_id === submissionFilters.group)
      .filter((r) => submissionFilters.coordinator === "All" || r.coordinator === submissionFilters.coordinator)
      .filter((r) => submissionFilters.supervisor === "All" || r.supervisor === submissionFilters.supervisor)
      .filter((r) => submissionFilters.lifecycle === "All" || r.lifecycle === submissionFilters.lifecycle)
      .filter((r) => submissionFilters.approved === "All" || Math.min(3, Number(r.links_locked)) === Number(submissionFilters.approved))
      .filter((r) => submissionFilters.platform === "All" || Number(r["links_" + submissionFilters.platform.toLowerCase()]) > 0)
      .filter((r) => uploadedIn(r.submitted_at, submissionFilters))
      .sort((a, b) => {
        const byName = String(a.student_name).localeCompare(String(b.student_name));
        const order = ["Not submitted", "Incomplete", "Rejected, waiting on the student", "Awaiting QC", "Complete"];
        // Students who never uploaded have no date and go last in a date order.
        const when = (r: Row) => String(r.submitted_at || "");
        switch (submissionFilters.sort) {
          case "newest": return (when(a) ? 0 : 1) - (when(b) ? 0 : 1) || when(b).localeCompare(when(a)) || byName;
          case "oldest": return (when(a) ? 0 : 1) - (when(b) ? 0 : 1) || when(a).localeCompare(when(b)) || byName;
          case "name": return byName;
          case "group": return String(a.group_id).localeCompare(String(b.group_id)) || byName;
          default: return order.indexOf(a.follow_up) - order.indexOf(b.follow_up) || byName;
        }
      });
    const exportRows = (rows: Row[], file: string, shape: (r: Row) => Row) => {
      const data = toWorkbook([{ name: "Services", rows: rows.length ? rows.map(shape) : [{ Note: "Nothing matches these filters" }] }]);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([data as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      a.download = `${file}-${today()}.xlsx`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    };
    // The period filter offers two dates when "Choose dates" is picked.
    const periodFields = (f: Row, set: (f: Row) => void) =>
      f.uploaded === "custom" && (
        <>
          <label className="pick-field">
            <span className="pick-label">{t("From")}</span>
            <input type="date" className="filter-date" value={f.from} max={f.to || undefined} onChange={(e) => set({ ...f, from: e.target.value })} />
          </label>
          <label className="pick-field">
            <span className="pick-label">{t("To")}</span>
            <input type="date" className="filter-date" value={f.to} min={f.from || undefined} onChange={(e) => set({ ...f, to: e.target.value })} />
          </label>
        </>
      );
    // A filter that is set always stays visible, even with the extra filters folded away.
    const filterTools = (key: string, f: Row, defaults: Row, set: (f: Row) => void, download?: () => void) => {
      const count = narrowing(f, defaults);
      return (
        <div className="filter-tools">
          <button type="button" className="small-btn" aria-expanded={!!moreFilters[key]} onClick={() => setMoreFilters((m) => ({ ...m, [key]: !m[key] }))}>
            <Filter size={14} /> {moreFilters[key] ? t("Fewer filters") : t("More filters")}
          </button>
          {count > 0 && (
            <button type="button" className="small-btn" onClick={() => { set({ ...defaults }); setPage(1); }}>
              <X size={14} /> {t("Clear filters ({v0})", { v0: count })}
            </button>
          )}
          {download && canTransfer && (
            <button type="button" className="small-btn" onClick={download}>
              <Download size={14} /> {t("Download this list (Excel)")}
            </button>
          )}
        </div>
      );
    };
    const setService = (f: Row) => { setServiceFilters(f); setPage(1); };
    const setSubmission = (f: Row) => { setSubmissionFilters(f); setStatusPage(1); };
    const supervisorOptions = (rows: Row[]) => [{ value: "All", label: t("All supervisors") }, ...Array.from(new Set(rows.map((r) => r.supervisor).filter(Boolean))).map((id) => ({ value: id, label: owner(id) })).sort((a, b) => a.label.localeCompare(b.label))];
    const submissionCount = (state: string) =>
      serviceSubmissionStatus.filter((r) => submissionState(r) === state).length;
    const submissionPanel = serviceSubmissionStatus.length > 0 && (
      <>
        <div className="mini-stats service-qc-stats">
          {["Not submitted", "Awaiting QC", "Rejected, waiting on the student", "Incomplete", "Complete"].map((state) => (
            <button
              key={state}
              type="button"
              className="mini-stat-btn"
              aria-pressed={submissionFilters.state === state}
              title={t("Show only these students")}
              onClick={() => setSubmission({ ...submissionFilters, state: submissionFilters.state === state ? "All" : state })}
            >
              <strong>{submissionCount(state)}</strong>{t(state)}
            </button>
          ))}
        </div>
        <div className="filter-row service-qc-filters">
          <Pick label={t("Follow-up")} value={submissionFilters.state} onChange={(state) => setSubmission({ ...submissionFilters, state })} options={["All", "Not submitted", "Incomplete", "Rejected, waiting on the student", "Awaiting QC", "Complete"]} />
          <Pick label={t("Track")} value={submissionFilters.track} onChange={(track) => setSubmission({ ...submissionFilters, track })} options={["All", ...Array.from(new Set(serviceSubmissionStatus.map((r) => r.track).filter(Boolean)))]} />
          <Pick label={t("Group")} value={submissionFilters.group} onChange={(group) => setSubmission({ ...submissionFilters, group })} options={["All", ...Array.from(new Set(serviceSubmissionStatus.map((r) => r.group_id).filter(Boolean))).sort()]} />
          <Pick label={t("Coordinator")} value={submissionFilters.coordinator} onChange={(coordinator) => setSubmission({ ...submissionFilters, coordinator })} options={[{ value: "All", label: t("All coordinators") }, ...Array.from(new Set(serviceSubmissionStatus.map((r) => r.coordinator).filter(Boolean))).map((id) => ({ value: id, label: owner(id) }))]} />
          <Pick label={t("Uploaded")} value={submissionFilters.uploaded} onChange={(uploaded) => setSubmission({ ...submissionFilters, uploaded })} options={uploadedOptions} />
          {periodFields(submissionFilters, setSubmission)}
          <Pick label={t("Sort by")} value={submissionFilters.sort} onChange={(sort) => setSubmission({ ...submissionFilters, sort })} options={[{ value: "follow-up", label: "Who needs follow-up first" }, { value: "newest", label: "Latest upload first" }, { value: "oldest", label: "Earliest upload first" }, { value: "name", label: "Student name" }, { value: "group", label: "Group" }]} />
          {(moreFilters.submission || submissionFilters.supervisor !== "All") && <Pick label={t("Supervisor")} value={submissionFilters.supervisor} onChange={(supervisor) => setSubmission({ ...submissionFilters, supervisor })} options={supervisorOptions(serviceSubmissionStatus)} />}
          {(moreFilters.submission || submissionFilters.approved !== "All") && <Pick label={t("Approved links")} value={submissionFilters.approved} onChange={(approved) => setSubmission({ ...submissionFilters, approved })} options={[{ value: "All", label: "Any number" }, { value: "0", label: "None approved" }, { value: "1", label: "1 of 3" }, { value: "2", label: "2 of 3" }, { value: "3", label: "All 3" }]} />}
          {(moreFilters.submission || submissionFilters.platform !== "All") && <Pick label={t("Has a link on")} value={submissionFilters.platform} onChange={(platform) => setSubmission({ ...submissionFilters, platform })} options={[{ value: "All", label: "Any platform" }, ...acceptedServicePlatforms.map((p) => ({ value: p, label: p }))]} />}
          {(moreFilters.submission || submissionFilters.lifecycle !== "All") && <Pick label={t("Student status")} value={submissionFilters.lifecycle} onChange={(lifecycle) => setSubmission({ ...submissionFilters, lifecycle })} options={["All", ...Array.from(new Set(serviceSubmissionStatus.map((r) => r.lifecycle).filter(Boolean))).sort()]} />}
          {filterTools("submission", submissionFilters, submissionFilterDefaults, setSubmission, () =>
            exportRows(submissionRows, "service-uploads-by-student", (r) => ({
              Student: r.student_name,
              "Student ID": r.student_id,
              Group: r.group_id,
              Track: r.track,
              Coordinator: owner(r.coordinator),
              Supervisor: r.supervisor ? owner(r.supervisor) : "",
              "Student status": r.lifecycle,
              "Follow-up": r.follow_up,
              "Links uploaded": Number(r.links_submitted),
              Approved: Number(r.links_locked),
              "Awaiting QC": Number(r.links_pending),
              Rejected: Number(r.links_need_correction),
              Khamsat: Number(r.links_khamsat),
              Kafiil: Number(r.links_kafiil),
              Nafezly: Number(r.links_nafezly),
              "Last upload": r.submitted_at || "",
            })),
          )}
        </div>
        {panel(
          t("Service-link submission status · {v0} matching", { v0: submissionRows.length }),
          paginate(submissionRows, (pageRows) => generic(
            pageRows,
            [
              { key: "student_name", label: t("Student"), render: (r) => <span><strong>{r.student_name}</strong><small className="table-subline">{r.student_id}</small></span> },
              { key: "group_id", label: t("Group"), render: (r) => <span><GroupId id={r.group_id} /><small className="table-subline">{r.track}</small></span> },
              { key: "coordinator", label: t("Coordinator"), render: (r) => owner(r.coordinator) },
              { key: "follow_up", label: t("Follow-up"), render: (r) => <Badge value={r.follow_up} /> },
              { key: "links_submitted", label: t("Approved"), render: (r) => <span>{r.links_locked}/3<small className="table-subline">{r.submitted_at ? t("{v0} submitted {v1}", { v0: r.links_submitted, v1: fmt(r.submitted_at) }) : t("never submitted")}</small></span> },
            ],
            (r) => <div className="detail-actions"><button className="small-btn" onClick={() => setSelected(students.find((x) => x.id === r.student_id) || null)}>{t("Open student")}</button></div>,
          ), [statusPage, setStatusPage]),
        )}
      </>
    );
    // The page is three sections (25 December 2026), so the first thing a person
    // sees is their own job and not four tables and three filter bars at once:
    // reviewers open on the queue, everyone else on which of their students
    // have not submitted or were rejected. Every control that was on the page is
    // still in one of the three.
    content = (
      <>
        <QualityLanes
          current="quality"
          lanes={laneTabs(allowedModules)}
          stats={{ quality: serviceLaneStats(serviceListsReady ? serviceLinks : null, serviceSubmissionStatus, isQualityLead ? qualityReviewers : []) }}
          lead={isQualityLead}
          open={goTo}
          standing={seesCoachStanding(user.roles, allowedModules)}
        />
        <QualityTabs
          plan={qualityTabs({ seesQueue: canSeeServiceQueue, decides: canDecideServiceLinks })}
          labels={{ review: t("To review"), status: t("Students' status"), older: t("Older proofs") }}
          counts={{
            review: canSeeServiceQueue && serviceListsReady ? serviceLinks.filter((r) => r.qc_status === "Pending").length : undefined,
            // The older proofs this person may act on, by the queue's own button test; hidden at 0 (25 December 2026).
            older: oldProofsToAct(evidence, { assignedOnly, userId: user.id, mayReview: mayReviewEvidence }) || undefined,
          }}
        >
          <TabsContent value="review">
            {canSeeServiceQueue && !serviceListsReady && panel(t("Student service-link verification"), <p className="footnote">{t("Loading the service links…")}</p>)}
            {canSeeServiceQueue && serviceListsReady && (
            <>
            <div className="mini-stats service-qc-stats">
              <button type="button" className="mini-stat-btn" aria-pressed={serviceFilters.state === "Pending"} title={t("Show only these links")} onClick={() => setService({ ...serviceFilters, state: "Pending" })}><strong>{serviceLinks.filter((r) => r.qc_status === "Pending").length}</strong>{t("Awaiting review")}</button>
              <button type="button" className="mini-stat-btn" aria-pressed={serviceFilters.state === "Needs Correction"} title={t("Show only these links")} onClick={() => setService({ ...serviceFilters, state: "Needs Correction" })}><strong>{serviceLinks.filter((r) => r.qc_status === "Needs Correction").length}</strong>{t("Rejected, waiting on the student")}</button>
              <button type="button" className="mini-stat-btn" aria-pressed={serviceFilters.state === "Locked"} title={t("Show only these links")} onClick={() => setService({ ...serviceFilters, state: "Locked" })}><strong>{serviceLinks.filter((r) => r.qc_status === "Locked").length}</strong>{t("Approved")}</button>
              <span><strong>{serviceLinks.filter((r) => r.auto_status === "Failed").length}</strong>{t("Automatic check failed")}</span>
              <span><strong>{serviceLinks.filter((r) => r.qc_status === "Pending" && Date.now() - Date.parse(r.updated_at) > 48 * 3600000).length}</strong>{t("Past 48-hour SLA")}</span>
            </div>
            <div className="filter-row service-qc-filters">
              <Pick
                label={t("Showing")}
                value={serviceFilters.state}
                onChange={(state) => setService({ ...serviceFilters, state })}
                options={[
                  { value: "Pending", label: t("Waiting for review") },
                  { value: "Needs Correction", label: t("Rejected, waiting on the student") },
                  { value: "All", label: t("Both") },
                  { value: "Locked", label: t("Approved") },
                  { value: "Every", label: t("Every upload") },
                ]}
              />
              <SearchableSelect
                label={t("Student")}
                value={serviceFilters.student}
                onChange={(student) => setService({ ...serviceFilters, student: student || "All" })}
                options={[
                  { value: "All", label: t("Every student") },
                  ...Array.from(new Map(serviceLinks.map((r) => [r.student_id, r.student_name])).entries())
                    .sort((a, b) => String(a[1]).localeCompare(String(b[1])))
                    .map(([value, name]) => ({ value, label: `${name} · ${value}` })),
                ]}
              />
              <Pick label={t("Track")} value={serviceFilters.track} onChange={(track) => setService({ ...serviceFilters, track })} options={["All", ...Array.from(new Set(serviceLinks.map((r) => r.track).filter(Boolean)))]} />
              <Pick label={t("Group")} value={serviceFilters.group} onChange={(group) => setService({ ...serviceFilters, group })} options={["All", ...Array.from(new Set(serviceLinks.map((r) => r.group_id).filter(Boolean))).sort()]} />
              <Pick label={t("Coordinator")} value={serviceFilters.coordinator} onChange={(coordinator) => setService({ ...serviceFilters, coordinator })} options={[{ value: "All", label: t("All coordinators") }, ...Array.from(new Set(serviceLinks.map((r) => r.coordinator).filter(Boolean))).map((id) => ({ value: id, label: owner(id) }))]} />
              {canDecideServiceLinks && (
                <Pick
                  label={t("Assigned to")}
                  value={serviceFilters.reviewer}
                  onChange={(reviewer) => setService({ ...serviceFilters, reviewer })}
                  options={[
                    { value: "All", label: t("Anyone") },
                    { value: user.id, label: t("Me") },
                    { value: "None", label: t("Waiting for a reviewer") },
                    ...qualityReviewers.filter((q) => q.id !== user.id).map((q) => ({ value: q.id, label: q.name })),
                  ]}
                />
              )}
              <Pick label={t("Uploaded")} value={serviceFilters.uploaded} onChange={(uploaded) => setService({ ...serviceFilters, uploaded })} options={uploadedOptions} />
              {periodFields(serviceFilters, setService)}
              <Pick label={t("Sort by")} value={serviceFilters.sort} onChange={(sort) => setService({ ...serviceFilters, sort })} options={[{ value: "waiting", label: "Waiting longest first" }, { value: "newest", label: "Latest upload first" }, { value: "oldest", label: "Earliest upload first" }, { value: "name", label: "Student name" }, { value: "group", label: "Group" }]} />
              {(moreFilters.service || serviceFilters.platform !== "All") && <Pick label={t("Platform")} value={serviceFilters.platform} onChange={(platform) => setService({ ...serviceFilters, platform })} options={["All", ...acceptedServicePlatforms, "External service"]} />}
              {(moreFilters.service || serviceFilters.supervisor !== "All") && <Pick label={t("Supervisor")} value={serviceFilters.supervisor} onChange={(supervisor) => setService({ ...serviceFilters, supervisor })} options={supervisorOptions(serviceLinks)} />}
              {(moreFilters.service || serviceFilters.age !== "All") && <Pick label={t("Submission age")} value={serviceFilters.age} onChange={(age) => setService({ ...serviceFilters, age })} options={[{ value: "All", label: t("Any age") }, { value: "24", label: t("24+ hours") }, { value: "48", label: t("48+ hours") }, { value: "168", label: t("7+ days") }]} />}
              {(moreFilters.service || serviceFilters.automatic !== "All") && <Pick label={t("Automatic check")} value={serviceFilters.automatic} onChange={(automatic) => setService({ ...serviceFilters, automatic })} options={["All", "Needs Review", "Failed"]} />}
              {(moreFilters.service || serviceFilters.corrections !== "All") && <Pick label={t("Corrections")} value={serviceFilters.corrections} onChange={(corrections) => setService({ ...serviceFilters, corrections })} options={[{ value: "All", label: t("Any revision") }, { value: "0", label: t("No prior review") }, { value: "1", label: t("One review") }, { value: "Repeated", label: t("Repeated corrections") }]} />}
              {filterTools("service", serviceFilters, serviceFilterDefaults, setService, () =>
                exportRows(serviceQueue, "service-uploads", (r) => ({
                  Student: r.student_name,
                  "Student ID": r.student_id,
                  Group: r.group_id,
                  Track: r.track,
                  Coordinator: owner(r.coordinator),
                  Supervisor: r.supervisor ? owner(r.supervisor) : "",
                  Platform: r.platform,
                  Link: r.url,
                  "Uploaded at": r.submitted_at,
                  Revision: Number(r.revision),
                  "Review state": r.qc_status === "Locked" ? "Approved" : r.qc_status === "Needs Correction" ? "Rejected" : "Waiting for review",
                  Reviewer: r.qc_actor ? owner(r.qc_actor) : "",
                  "Automatic check": r.auto_status,
                })),
              )}
            </div>
            {isQualityLead && (
              <div className="detail-actions qc-lead-actions">
                {/* Asks first, with the students and reviewers it counts on this page (25 December 2026). */}
                <ShareOutEvenly
                  busy={busy}
                  waiting={waitingWithoutReviewer(serviceLinks, { demo: demoAccount, revoked: (id) => index.studentsById.get(id)?.lifecycle === "Revoked" })}
                  reviewers={shareOutReviewers(qualityReviewers, demoAccount).length}
                  send={mutate}
                  done={afterAction}
                />
                <button
                  className="small-btn"
                  onClick={() => {
                    const linkOf = (id: string) => serviceLinks.find((l) => l.id === id) || {};
                    const serviceRows = serviceLinkReviews.map((r: Row) => {
                      const l: Row = linkOf(r.service_link_id);
                      return {
                        "Reviewed at": r.reviewed_at,
                        Reviewer: r.reviewer_name || owner(r.reviewed_by),
                        Student: l.student_name || name(l.student_id),
                        "Student ID": l.student_id,
                        Group: l.group_id,
                        Platform: l.platform,
                        Link: l.url,
                        Revision: r.revision,
                        Decision: r.decision === "Lock" || r.decision === "Locked" ? "Approved" : r.decision === "Needs Correction" ? "Rejected" : r.decision,
                        Comment: r.comment,
                      };
                    });
                    const evidenceRows = (d.reviews || []).map((r: Row) => {
                      const e: Row = evidence.find((x) => x.id === r.evidence_id) || {};
                      return {
                        "Reviewed at": r.created_at,
                        Reviewer: owner(r.actor),
                        Student: name(e.student_id),
                        "Student ID": e.student_id,
                        Service: e.gig_id,
                        Decision: r.decision,
                        Code: r.code,
                        Notes: r.notes,
                      };
                    });
                    const file = toWorkbook([
                      { name: "Service link decisions", rows: serviceRows.length ? serviceRows : [{ Note: "No decisions yet" }] },
                      { name: "Service review decisions", rows: evidenceRows.length ? evidenceRows : [{ Note: "No decisions yet" }] },
                    ]);
                    const a = document.createElement("a");
                    a.href = URL.createObjectURL(new Blob([file as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
                    a.download = `review-decisions-${new Date().toISOString().slice(0, 10)}.xlsx`;
                    a.click();
                  }}
                >
                  <Download size={15} /> {t("Export review decisions (Excel)")}
                </button>
                <button className="small-btn" disabled={busy} onClick={() => quick("evidence_qc_assign", {})}>
                  <Files size={15} /> {t("Distribute service evidence evenly")}
                </button>
                <small className="qc-lead-note">
                  {t("A student’s services stay together with one reviewer, and a student waiting for review goes to whoever currently holds the fewest. Reviewers:")}{" "}{qualityReviewers.map((r) => `${r.name} (${reviewerStudents.get(r.id) || 0})`).join(", ") || t("none active")}.
                </small>
              </div>
            )}
            {panel(
              t("Student service-link verification · {v0} matching", { v0: serviceQueue.length }),
              paginate(serviceQueue, (pageRows) => generic(
                pageRows,
                [
                  { key: "student_name", label: t("Student"), render: (r) => { const own = serviceLinks.filter((l) => l.student_id === r.student_id); const decided = own.filter((l) => l.qc_status !== "Pending").length; const pupil = students.find((x) => x.id === r.student_id); return <span>{pupil ? <button type="button" className="text-link" title={t("Open the student's details")} onClick={() => setSelected(pupil)}><strong>{r.student_name}</strong></button> : <strong>{r.student_name}</strong>}<small className="table-subline">{r.student_id} · <bdi>{r.group_id}</bdi> · {decided}/{own.length} {t("reviewed")}</small></span>; } },
                  { key: "slot", label: t("Service"), render: (r) => (
                      <a className="text-link service-open" href={safeHref(r.url)} target="_blank" rel="noreferrer" title={t("Open the student's service")}>
                        <strong className="service-open-name">{serviceLabel(r.platform)} <ExternalLink size={14} /></strong>
                        <small className="table-subline service-url" title={r.url}>{r.url}</small>
                        {r.submitted_at && <small className="table-subline">{t("Uploaded {v0}", { v0: new Date(r.submitted_at).toLocaleString(locale === "ar" ? "ar-EG-u-nu-latn" : "en-GB", { day: "numeric", month: "short", hour: "numeric", hour12: true, minute: "2-digit" }) })}</small>}
                      </a>
                    ) },
                  { key: "auto_status", label: t("Automatic check"), render: (r) => <Badge value={r.auto_status} /> },
                  { key: "reviewer_name", label: t("Reviewer"), render: (r) => isQualityLead && r.qc_status !== "Locked"
                      ? <SearchableSelect className="pick-inline" label={t("Assign this student to a reviewer")} placeholder={t("Waiting for a reviewer")} value={r.qc_actor || ""} onChange={(v) => !busy && v && quick("service_qc_assign", { student_id: r.student_id, reviewer_id: v })} options={qualityReviewers.map((q) => ({ value: q.id, label: `${q.name} (${reviewerStudents.get(q.id) || 0})` }))} />
                      : <span className="dash-people">{!r.qc_actor || !staff.some((s: Row) => s.id === r.qc_actor) ? t("Waiting for a reviewer") : owner(r.qc_actor)}<small className="table-subline">{owner(r.coordinator)}</small></span> },
                  { key: "qc_status", label: t("Review state"), render: (r) => <span><Badge value={qcState(r.qc_status)} />{resubmitted(r) && <Badge value={t("Resubmitted")} />}<small className="table-subline">{Math.round((Date.now() - Date.parse(r.updated_at)) / 3600000)}{t("h · revision")}{" "}{r.revision}</small>{lastComment(r) && <small className="table-subline wrap-text qc-comment" title={t("Quality comment")}>“{lastComment(r)}”</small>}</span> },
                ],
                (r) => <div className="detail-actions">{canDecideServiceLinks && r.qc_status !== "Locked" && (r.qc_actor === user.id || isQualityLead) && <button className="small-btn" onClick={() => open("service_qc_review", { ...r, service_id: r.id, student_id: r.student_id, decision: "" })}>{t("Review")}</button>}</div>,
              )),
            )}
            {panel(t("Reviewer activity"), reviewerWorkload.length ? <div className="mini-stats">{reviewerWorkload.map(([reviewer, count]: any) => <span key={reviewer}><strong>{count}</strong>{reviewer}</span>)}</div> : <Empty title={t("No service-link reviews yet")} />)}
            </>
            )}
          </TabsContent>
          <TabsContent value="status">
            {submissionPanel || panel(t("Students' status"), <p className="footnote">{t("There are no students to follow up here yet.")}</p>)}
          </TabsContent>
          <TabsContent value="older">
        <p className="footnote">{t("Recording services and their proofs ended on 12 November 2026. These are the ones recorded before then: they stay readable and can still be reviewed.")}</p>
        {filterOpts.length > 1 && (
          <div className="filter-row">
            <Pick label={t("Filter records")} value={filter} onChange={setFilter} options={filterOpts} />
          </div>
        )}
        <div className="mini-stats">
          <span>
            <strong>{reviews.length}</strong> {t("Awaiting review")}
          </span>
          <span>
            <strong>{rejected.length}</strong> {t("Rejected")}
          </span>
          <span>
            <strong>{accepted.length}</strong> {t("Accepted")}
          </span>
          <span>
            <strong>
              {
                reviews.filter(
                  (e) =>
                    Date.now() - Date.parse(e.stage_at) >
                    (e.status === "Quality Review" ? 48 : 24) * 3600000,
                ).length
              }
            </strong>{" "}
            {t("Past review SLA")}
          </span>
        </div>
        {panel(
          t("Quality review queue · oldest first"),
          generic(
            rows,
            [
              studentCol,
              { key: "gig_id", label: t("Service") },
              { key: "source", label: t("External source") },
              statusCol,
              {
                key: "stage_at",
                label: t("In stage since"),
                render: (r) => fmt(r.stage_at),
              },
              {
                key: "proof_id",
                label: t("Proof"),
                render: (r) => (
                  <a
                    className="text-link"
                    target="_blank"
                    rel="noreferrer"
                    href={"/api/files?id=" + r.proof_id}
                  >
                    <Paperclip size={15} /> {t("Screenshot")}
                  </a>
                ),
              },
            ],
            (r) =>
              (!assignedOnly || r.qc_actor === user.id) && mayReviewEvidence(r) && (
                <button className="small-btn" onClick={() => open("review", r)}>
                  {t("Open review")}
                </button>
              ),
          ),
        )}
          </TabsContent>
        </QualityTabs>
      </>
    );
  } else if (module === "cases") {
    // The register opens on the open cases, most severe and soonest due first,
    // 25 to a page, with status, severity and owner filters; the search also
    // finds a case by the student's name (25 December 2026, app/followup-ui.tsx).
    const caseGroup = (r: Row) => r.group_id || index.studentsById.get(r.student_id)?.group_id || "";
    content = (
      <CasesRegister
        cases={d.cases || []}
        query={searchQuery}
        userId={user.id}
        ownerName={owner}
        describe={(r) => [r.student_id ? name(r.student_id) : "", owner(r.owner), caseGroup(r)].join(" ")}
      >
        {(rows, pager, now) =>
          paginate(
            rows,
            (pageRows) =>
              generic(
                pageRows,
                [
                  { key: "title", label: t("Case") },
                  {
                    key: "severity",
                    label: t("Severity"),
                    render: (r) => <Badge value={r.severity} />,
                  },
                  {
                    key: "due",
                    label: t("Due"),
                    render: (r) => (
                      <span className="case-due">
                        {fmt(r.due)}
                        {/* The same time the register's Overdue count used. */}
                        {caseIsOverdue(r, now) && <span className="badge red">{t("Overdue")}</span>}
                      </span>
                    ),
                  },
                  // A case about a whole group has no student: a dash, not a button that opens nothing.
                  { ...studentCol, render: (r: Row) => (r.student_id ? studentCol.render(r) : "—") },
                  { key: "group_id", label: t("Group"), render: (r) => (caseGroup(r) ? <GroupId id={caseGroup(r)} /> : "—") },
                  { key: "type", label: t("Type"), render: (r) => t(r.type || "—") },
                  statusCol,
                  { key: "owner", label: t("Owner"), render: (r) => owner(r.owner) },
                ],
                (r) =>
                  // The server lets the owner or a leader move a case; a quality case only the Quality Lead.
                  (r.type === "Quality"
                    ? can(user.roles, ["Quality Lead", "Operations Systems / Admin"])
                    : r.owner === user.id || can(user.roles, ["Project Operations", "Team Supervisor", "Quality Lead", "Operations Systems / Admin"])) && (
                    <button
                      className="small-btn"
                      aria-label={t("Update case: {v0}", { v0: r.title })}
                      onClick={() => open("case_transition", r)}
                    >
                      {t("Update")}
                    </button>
                  ),
              ),
            pager,
          )
        }
      </CasesRegister>
    );
  } else if (module === "weekly") {
    // Weekly progress counts contacts and service links, which the light
    // workspace leaves out: it gets their few fields it reads, once loaded.
    content =
      d.lite && (!weeklyParts || weeklyParts.loadError) ? (
        panel(
          t("Weekly progress"),
          weeklyParts?.loadError ? (
            // Clearing the parts loads them again (the effect that loads them on this tab).
            <FollowupState kind="error" title={t("This week's figures could not be loaded.")} text={t(weeklyParts.loadError)} onRetry={() => setWeeklyParts(null)} />
          ) : (
            <FollowupState kind="loading" title={t("Loading this week's figures…")} />
          ),
        )
      ) : (
        <WeeklyProgress
          data={d.lite ? { ...d, ...weeklyParts } : d}
          onStudent={(id) => setSelected(students.find((s) => s.id === id) || null)}
        />
      );
  } else if (module === "reports") {
    // Messaged and Reached this week beside Contact compliance (25 December 2026, lib/domain/weekly-contact.ts).
    const weekContact = contactShares(students);
    const shareText = (v: number | null) => (v === null ? "—" : v + "%");
    // The page reads from the current position down (25 December 2026): this
    // week's contact and graduation first, then the coordinators, service-link
    // quality and capacity, then a chosen period, then the proof reviews of the
    // service-recording process that stopped on 12 November 2026, labelled as
    // such. Graduation is the portal's (lib/server.ts), so it is current. Every
    // figure is worked out exactly as before; only the order and labels changed.
    content = (
      <ReportsPanel
        canExport={canTransfer}
        showStaff={!coachesOnly}
        current={[
          { label: t("Contact compliance"), value: compliance + "%" },
          { label: t("Reached this week"), value: <Cue tone={rateTone(weekContact.reachedPct)}>{shareText(weekContact.reachedPct)}</Cue> },
          { label: t("Messaged this week"), value: shareText(weekContact.messagedPct) },
          {
            label: t("Graduation rate"),
            value:
              (students.length
                ? Math.round((graduates.length / students.length) * 100)
                : 0) + "%",
          },
          { label: t("Open actions"), value: openTasks.length },
        ]}
        retired={[{ label: t("Quality backlog"), value: reviews.length, detail: t("Proofs still in the old review stages") }]}
        coordinators={!coachesOnly && generic(
          staff
            .filter((u: Row) => u.roles.includes("Operations Coordinator"))
            // A supervisor's report covers their own groups, so only the
            // coordinators of those groups; the programme-wide roles see all.
            .filter(
              (u: Row) =>
                can(user.roles, ["Project Operations", "Operations Systems / Admin", "Higher Board"]) ||
                groups.some((g) => g.coordinator === u.id),
            )
            .map((u: Row) => {
              const s = students.filter((s) => s.coordinator === u.id);
              return {
                id: u.id,
                name: u.name,
                title: u.title || "",
                students: s.length,
                contact: s.length
                  ? Math.round(
                      (s.filter((s) => s.last_contact && !s.contact_due)
                        .length /
                        s.length) *
                        100,
                    ) + "%"
                  : "—",
                week: contactShares(s),
                overdue: overdue.filter((t) => t.owner === u.id).length,
                critical: s.filter((s) => s.risk.status === "Critical")
                  .length,
                graduates: s.filter((s) => s.graduation.includes("Graduate"))
                  .length,
              };
            }),
          [
            { key: "name", label: t("Coordinator"), render: (r: Row) => <span className="table-name">{r.name}{r.title && <small>{t(r.title)}</small>}</span> },
            { key: "students", label: t("Students") },
            // Not the tile's figure: this one counts every student of the
            // coordinator, whatever their status (see the definitions).
            { key: "contact", label: t("Contact compliance, any status") },
            { key: "reached", label: t("Reached this week"), render: (r: Row) => <Cue tone={rateTone(r.week.reachedPct)}>{shareText(r.week.reachedPct)}</Cue> },
            { key: "messaged", label: t("Messaged this week"), render: (r: Row) => shareText(r.week.messagedPct) },
            { key: "overdue", label: t("Overdue") },
            { key: "critical", label: t("Critical") },
            { key: "graduates", label: t("Graduated") },
          ],
        )}
      />
    );
  } else if (module === "administration") {
    content = (
      <Tabs defaultValue="staff">
        <TabsList>
          <TabsTrigger value="staff">{t("Staff & access")}</TabsTrigger>
          <TabsTrigger value="who-sees-what">{t("Who sees what")}</TabsTrigger>
          <TabsTrigger value="logins">{t("Session logins")}</TabsTrigger>
          <TabsTrigger value="policy">{t("Policy versions")}</TabsTrigger>
          <TabsTrigger value="fx">{t("FX rates")}</TabsTrigger>
          <TabsTrigger value="retention">{t("Retention")}</TabsTrigger>
          <TabsTrigger value="audit">{t("Audit history")}</TabsTrigger>
          <TabsTrigger value="imports">{t("Data transfer")}</TabsTrigger>
          <TabsTrigger value="connections">{t("Connections & recovery")}</TabsTrigger>
        </TabsList>
        <TabsContent value="staff">
          {panel(
            t("Staff directory"),
            // A search over name, email, title and roles (25 December 2026); the table is as before.
            <LocalSearch
              rows={staff}
              label={t("Search staff")}
              placeholder={t("Name, email or role")}
              empty={t("Nobody on the staff list matches this search.")}
              match={(r: Row, q) => [r.name, r.email, r.phone, r.title, r.roles].join(" ").toLowerCase().includes(q)}
            >
            {(shownStaff) => generic(
              shownStaff,
              [
                { key: "name", label: t("Staff member"), render: (r) => <span>{r.name}{r.title && <small className="table-subline">{t(r.title)}</small>}{(r.active === 0 || r.active === false) && <small className="table-subline"><span className="badge muted">{String(r.id).startsWith("system-unassigned") ? t("Placeholder · cannot sign in") : t("Inactive")}</span></small>}</span> },
                { key: "email", label: t("Email"), render: (r) => <span>{r.email}<small className="table-subline">{r.phone || t("no phone number")}</small></span> },
                {
                  key: "national_id",
                  label: t("Sign-in"),
                  render: (r) =>
                    // Only a 14-digit ID can be a first password; anything
                    // else is kept as recorded but cannot open a sign-in.
                    /^[23]\d{13}$/.test(String(r.national_id || "")) ? (
                      <span>{t("Ready")}<small className="table-subline">{t("national ID on record")}</small></span>
                    ) : r.national_id ? (
                      <span className="badge amber">{t("ID cannot be used to sign in")}</span>
                    ) : (
                      <span className="badge muted">{t("No national ID")}</span>
                    ),
                },
                {
                  key: "roles",
                  label: t("Roles"),
                  render: (r) => (
                    <div className="role-tags">
                      {JSON.parse(r.roles).map((v: string) => (
                        <Badge key={v} value={v} />
                      ))}
                    </div>
                  ),
                },
              ],
              (r) => (
                <button
                  className="small-btn"
                  aria-label={t("Edit access for {v0}", { v0: r.name })}
                  onClick={() =>
                    open("staff", {
                      ...r,
                      roles: JSON.parse(r.roles),
                      active: r.active === 0 || r.active === false ? "Withdrawn" : "Active",
                    })
                  }
                >
                  {t("Edit access")}
                </button>
              ),
            )}
            </LocalSearch>,
          )}
          <p className="footnote">
            {t("A person signs in with the email listed here and their national ID as the first password. Whole teams are added from a sheet: the import workspace has a staff template with name, email and roles. Groups are then handed over by naming the person — their email or their name is enough, and the coordinator of a group reviews that group’s students.")}
          </p>
        </TabsContent>
        <TabsContent value="who-sees-what">
          {/* Which role sees which tab, read from the same rule the sidebar uses (31 December 2026). */}
          <WhoSeesWhat tabLabel={(id) => String(nav.find(([m]) => m === id)?.[1] || id)} />
        </TabsContent>
        <TabsContent value="policy">
          {panel(
            t("Versioned business policy"),
            generic(
              d.policies || [],
              [
                { key: "name", label: t("Policy") },
                statusCol,
                {
                  key: "created_at",
                  label: t("Created"),
                  render: (r) => fmt(r.created_at),
                },
              ],
              (r) => (
                <div className="detail-actions">
                  {r.status === "Draft" && (
                    <button
                      className="small-btn"
                      onClick={() => open("policy_edit", r)}
                    >
                      {t("Edit draft")}
                    </button>
                  )}
                  <button
                    className="small-btn"
                    onClick={() => open("policy_transition", r)}
                  >
                    {t("Review")}
                  </button>
                </div>
              ),
            ),
            <button className="small-btn" onClick={() => open("policy")}>
              {t("New draft")}
            </button>,
          )}
          <div className="prose policy-values">
            {Object.entries(JSON.parse(d.policies?.[0]?.config || "{}")).map(
              ([k, v]) => (
                <span key={k}>
                  {t(policyLabels[k] || k)}
                  <strong>{String(v)}</strong>
                </span>
              ),
            )}
          </div>
        </TabsContent>
        <TabsContent value="fx">
          {panel(
            t("Approved currency conversion evidence"),
            generic(
              d.fxRates || [],
              [
                { key: "currency", label: t("Currency") },
                { key: "usd_rate", label: t("USD per unit") },
                { key: "effective_date", label: t("Effective date") },
                statusCol,
                { key: "source", label: t("Source") },
              ],
              (r) =>
                r.status === "Draft" &&
                can(user.roles, ["Project Operations"]) ? (
                  <button
                    className="small-btn"
                    onClick={() => open("fx_rate_approve", r)}
                  >
                    {t("Approve")}
                  </button>
                ) : null,
            ),
            can(user.roles, ["Operations Systems / Admin"]) && (
              <button className="small-btn" onClick={() => open("fx_rate")}>
                {t("New FX draft")}
              </button>
            ),
          )}
        </TabsContent>
        <TabsContent value="retention">
          <RetentionPanel />
        </TabsContent>
        <TabsContent value="audit">
          {panel(
            t("Immutable activity audit"),
            <>
              {/* The server sends the latest 200 actions (lib/server.ts); say so (25 December 2026). */}
              <p className="footnote audit-cap">
                {t("The latest {v0} actions, newest first. The list stops at 200; older actions are kept but not listed here.", { v0: (d.audit || []).length })}
              </p>
              {generic(d.audit || [], [
                {
                  key: "created_at",
                  label: t("When"),
                  render: (r) => new Date(r.created_at).toLocaleString(locale === "ar" ? "ar-EG-u-nu-latn" : "en-GB"),
                },
                { key: "actor", label: t("Actor"), render: (r) => owner(r.actor) },
                // The stored code in words (lib/domain/action-names.ts); the code itself stays in the database.
                { key: "action", label: t("Action"), render: (r) => <span title={r.action}>{t(actionName(r.action))}</span> },
                { key: "entity_id", label: t("Record") },
                { key: "reason", label: t("Reason") },
              ])}
            </>,
          )}
        </TabsContent>
        <TabsContent value="connections">
          <ControlCenter />
        </TabsContent>
        <TabsContent value="logins">
          {(() => {
            const stored = new Map((d.joinLogins || []).map((x: Row) => [x.id, x]));
            const active = groups.filter((g) => g.status !== "Archived" && g.status !== "Closed");
            const providers = [...new Set(active.map((g) => g.provider).filter(Boolean))].sort();
            const yat = active.filter((g) => g.provider === "YAT").sort((a, b) => a.id.localeCompare(b.id));
            const missingCoach = yat.filter((g) => !stored.has(`coach:${g.id}`)).length;
            const state = (id: string) => {
              const x: Row | undefined = stored.get(id) as Row | undefined;
              return x ? (
                <span><Cue tone="ok">{t("Stored")}</Cue><small className="table-subline">{fmt(x.updated_at)} · {owner(x.updated_by)}</small></span>
              ) : (
                <Cue tone="warn">{t("Missing")}</Cue>
              );
            };
            return (
              <>
                <p className="footnote">{t("Coordinators share one login per training provider. On YAT each group also has its own coach login; on other providers coaches join with their own email. Logins are stored encrypted and shown for one minute to the people of that group.")}</p>
                {panel(
                  t("Coordinator logins (one per provider)"),
                  generic(
                    providers.map((provider) => ({ id: `coordinator:${provider}`, provider })),
                    [
                      { key: "provider", label: t("Provider") },
                      { key: "state", label: t("Login"), render: (r) => state(r.id) },
                    ],
                    (r) => (
                      <button className="small-btn" onClick={() => setJoinEdit({ kind: "coordinator", provider: r.provider, username: "", password: "" })}>
                        {stored.has(r.id) ? t("Replace") : t("Add login")}
                      </button>
                    ),
                  ),
                )}
                {panel(
                  t("Coach logins on YAT ({v0} missing)", { v0: missingCoach }),
                  generic(
                    [...yat.filter((g) => !stored.has(`coach:${g.id}`)), ...yat.filter((g) => stored.has(`coach:${g.id}`))].map((g) => ({ id: `coach:${g.id}`, group_id: g.id, coach: g.coach })),
                    [
                      { key: "group_id", label: t("Group"), render: (r: Row) => <GroupId id={r.group_id} /> },
                      { key: "coach", label: t("Coach"), render: (r) => owner(r.coach) },
                      { key: "state", label: t("Login"), render: (r) => state(r.id) },
                    ],
                    (r) => (
                      <button className="small-btn" onClick={() => setJoinEdit({ kind: "coach", provider: "YAT", group_id: r.group_id, username: "", password: "" })}>
                        {stored.has(r.id) ? t("Replace") : t("Add login")}
                      </button>
                    ),
                  ),
                )}
              </>
            );
          })()}
        </TabsContent>
        <TabsContent value="imports">
          <div className="panel prose">
            <h2>{t("Move operational data safely")}</h2>
            <p>
              {t("Download a template, upload XLSX or CSV, review validation results, and confirm the import. Protected fields are rejected.")}
            </p>
            <div className="detail-actions">
              <button className="primary" onClick={() => setImportOpen(true)}>
                <Upload size={17} /> {t("Open import workspace")}
              </button>
              <a className="small-btn" href="/api/export?module=workbook">
                <Download size={16} /> {t("Download the whole workbook (Excel)")}
              </a>
            </div>
            <p className="footnote">
              {t("The workbook holds one tab per dataset. Edit a tab, then upload the file in update mode: the matching tab is read, only the columns present change, and empty cells keep the stored value.")}
            </p>
          </div>
        </TabsContent>
      </Tabs>
    );
  } else
    content = (
      <Empty
        title={t("Module not found")}
        text={t("Choose a workspace from the navigation.")}
      />
    );
  // The private version opens on the role home; the classic home above stays one link away (31 December 2026).
  if (module === "home") content = <HomeSwitch ctx={homeContext()} classic={content} />;
  return content;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locale, module, data, error, loading, searchQuery, filter, page, statusPage, registersPage, attendancePage, svcPage, svcGigPage, sessionNotesPage, selected, busy, notifications, importOpen, importModule, importMode, sheetHeaders, importMapping, importKey, mappingFields, mappingKeys, savedMappings, mappingName, importRows, preview, importId, serviceFilters, submissionFilters, studentServices, moreFilters, saved, checklistFor, accountSecrets, groupMessage, feedbackFor, sessionTab, svcFilters, boughtFilters, accountFilters, insightFilters, sessionFilters, providerFilter, sessionWeek, joinLogin, joinLeft, joinShowPassword, joinEdit, serviceParts, studentParts, weeklyParts, teamsCheck]);
  useEffect(() => {
    if (module === "students") {
      const g = sessionStorage.getItem("depi-group-search");
      if (g) {
        setSearch(g);
        sessionStorage.removeItem("depi-group-search");
      }
    }
  }, [module]);
  // The browser tab names the page, and focus goes to the new page's heading (app/shell-nav.tsx).
  useTabChange(module, t("{v0} · DEPI Operations", { v0: t(pageName(module) || "Overview") }));
  return (
    <SidebarProvider style={{ "--sidebar-width": "238px" } as any}>
      <SkipLink />
      <Sidebar className="app-sidebar" side={dir === "rtl" ? "right" : "left"}>
        <SidebarHeader>
          <a className="brand" href="/">
            {/* eslint-disable-next-line @next/next/no-img-element -- a static local logo; the Worker build does not run the image optimizer */}
            <img className="brand-mark-img" src="/brand/mark.png" alt="" width={38} height={38} />
            <div>
              <strong>
                {t("DEPI")}<span>{t("operations")}</span>
              </strong>
              <small>{t("CAREER180 × FREELANCE YARD")}</small>
            </div>
          </a>
          <div className="cohort-switch">
            <span className="cohort-icon">
              <Layers size={17} />
            </span>
            <div>
              <strong>{t("Round 5")}</strong>
              <small>{t("Coaching & freelancing")}</small>
            </div>
            <LockKeyhole size={14} />
          </div>
        </SidebarHeader>
        <ShellNav
          sections={shownSections}
          active={module}
          onGo={goTo}
          labelFor={(id, label) => t(id === "quality" || id === "feedback-review" ? pageName(id) : label)}
          badge={(id) => id === "work" && overdue.length > 0 && <b className="nav-count">{overdue.length}</b>}
        />
        <SidebarFooter>
          {/* Bugs, access problems and error messages; how-to questions go to the team leader. */}
          <a className="report-problem" href={"/support?from=" + encodeURIComponent(module)}>
            <AlertTriangle size={16} aria-hidden="true" />
            <span>{t("Report a technical problem")}</span>
          </a>
          {/* The owner's private version (25 December 2026): a second copy of the
              app with fixes under review, on the same records. The link shows only
              for the person whose record carries the mark; that copy refuses
              everybody else on its own, so the link is a shortcut, not the lock. */}
          {holdsPrivateAccess(user.scopes) && (
            <a className="report-problem" href={PRIVATE_SITE} target="_blank" rel="noreferrer">
              <ShieldCheck size={16} aria-hidden="true" />
              <span>{t("Open the private version")}</span>
            </a>
          )}
          <div className="staff-only">
            <ShieldCheck size={17} />
            <span>{t("Staff-only workspace")}</span>
          </div>
          <div className="profile">
            <span className="avatar navy">{user.name?.slice(0, 1) || "A"}</span>
            <div>
              <strong>{user.name}</strong>
              <small>{user.title ? String(user.title).split(" · ").map((part: string) => t(part)).join(" · ") : user.roles?.[0] ? t(user.roles[0]) : t("Workspace setup")}</small>
            </div>
            <a className="profile-signout" href="/api/auth/logout" title={t("Sign out")} aria-label={t("Sign out")}>
              <LogOut size={17} />
            </a>
          </div>
        </SidebarFooter>
      </Sidebar>
      <SidebarInset className="app-main">
        <header className="topbar">
          <div className="breadcrumb">
            <SidebarTrigger />
            <span>{t("Workspace")}</span>
            <ChevronRight size={14} />
            <strong>
              {t(pageName(module) || "Overview")}
            </strong>
          </div>
          <div className="header-actions">
            <span className="round-tag">{t("ROUND 5")}</span>
            <LanguageToggle className="icon-btn" />
            <GlobalSearch
              onStudent={(id) =>
                setSelected(students.find((s) => s.id === id) || null)
              }
            />
            <button
              className="icon-btn"
              aria-label={t("Refresh data")}
              onClick={refresh}
            >
              <RefreshCw size={18} />
            </button>
            <button
              className="icon-btn notification-btn"
              aria-label={t("Open notifications")}
              onClick={() => setNotifications(true)}
            >
              <Bell size={19} />
              {overdue.length > 0 && <i />}
            </button>
            <span className="avatar navy small">{user.name?.[0] || "A"}</span>
          </div>
        </header>
        <main className="workspace" id={mainContentId} tabIndex={-1}>
          {!d.setup && (
            <div className="demo-banner">
              <span className="demo-label">
                {demoAccount
                  ? t("DEMO ACCOUNT")
                  : d.workspaceMode === "demo"
                    ? t("PILOT WORKSPACE")
                    : t("PRODUCTION WORKSPACE")}
              </span>
              <span>
                {demoAccount
                  ? t("Made-up groups and students for trying things out. Nothing here touches real records.")
                  : d.workspaceMode === "demo"
                    ? t("Synthetic roster · No real student or client data")
                    : t("Live operational records · Staff access only")}
              </span>
              {demoAccount && (
                <button className="small-btn" disabled={busy} onClick={() => quick("demo_refresh", {})}>
                  <RefreshCw size={15} /> {t("Reset the demo")}
                </button>
              )}
              <span className="banner-date">
                {new Date().toLocaleDateString(locale === "ar" ? "ar-EG-u-nu-latn" : "en-GB", {
                  day: "numeric",
                  month: "long",
                  year: "numeric",
                })}
              </span>
            </div>
          )}
          {error ? (
            <StateView
              kind="error"
              heading="h2"
              className="workspace-state"
              title={t("Workspace unavailable")}
              text={error}
              retry={refresh}
              retryClassName="primary"
              action={<a className="text-link" href="/login">{t("Sign in")}</a>}
            />
          ) : loading ? (
            <StateView kind="loading" className="loading" title={t("Loading the workspace…")}>
              <Skeleton className="h-10 w-80" />
              <div className="stats">
                {[1, 2, 3, 4].map((i) => (
                  <Skeleton key={i} className="h-36" />
                ))}
              </div>
              <Skeleton className="h-96" />
            </StateView>
          ) : d.setup ? (
            <div className="setup panel">
              {/* eslint-disable-next-line @next/next/no-img-element -- a static local logo; the Worker build does not run the image optimizer */}
              <img className="brand-logo brand-logo-large" src="/brand/logo.png" alt={t("Freelance Yard")} width={232} height={80} />
              <h1>{t("Set up your operations workspace")}</h1>
              <p>
                {d.importedRoster
                  ? t("Initialize the imported Round 5 roster as the production workspace.")
                  : t("Choose a blank production workspace for real operations, or a separate synthetic pilot dataset for training and workflow testing.")}
              </p>
              <p>
                {t("You will receive Project Operations and Systems Admin access. Quality approval and account allocation remain separate, explicitly assigned roles.")}
              </p>
              <div className="detail-actions">
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() => quick("setup", { mode: "production" })}
                >
                  {busy
                    ? t("Preparing workspace…")
                    : d.importedRoster
                      ? t("Initialize imported production roster")
                      : t("Start blank production workspace")}
                </button>
                {!d.importedRoster && (
                  <button
                    className="small-btn"
                    disabled={busy}
                    onClick={() => quick("setup", { mode: "demo" })}
                  >
                    {t("Load synthetic pilot")}
                  </button>
                )}
              </div>
              <p className="footnote">
                {t("Initialization is permanent for this workspace. Production mode records your administrator account and preserves the imported roster and reconciliation history.")}
              </p>
            </div>
          ) : (
            <>
              {module !== "home" && (
                <>
                  <div className="page-heading">
                    <div>
                      <div className="eyebrow">
                        {t("ROUND 5 /")}{" "}
                        {module === "quality" ? t("ASSURANCE") : t("OPERATIONS")}
                      </div>
                      <h1>{t(pageName(module))}</h1>
                      <p>
                        {t(
                          (
                            {
                              work: "A clear next action for every student.",
                              weekly: "Coordinators and their students, Friday to Thursday.",
                              program:
                                "Registration through screening, delivery, graduation, outcomes and controlled closure.",
                              students:
                                "One student, one owner, a complete operational picture.",
                              groups: "Rolling journeys, accountable teams.",
                              sessions: "Coaching schedules and attendance.",
                              coaches: "Who is free, on which day and at what time.",
                              accounts:
                                "The client accounts: who works each one, its credit, its sign-in and the orders bought through it.",
                              gigs: "An archive of the services recorded before 12 November 2026, kept to read. New gigs come from the portal sheets.",
                              quality:
                                "Review the evidence. Protect the outcome.",
                              cases:
                                "Own the exception, record the resolution.",
                              reports:
                                "Progress grounded in operational records.",
                              administration:
                                "Staff access, versioned policies and audit history.",
                            } as Row
                          )[module] || "",
                        )}
                      </p>
                      {/* Why this person sees Accounts, Service operations or Opportunities, when it is not their role alone (31 December 2026). */}
                      <WhyChip tab={module} user={user} accounts={d.accounts} groups={groups} />
                    </div>
                    {module === "administration" && (
                      <div className="detail-actions">
                        {d.workspaceMode === "production" &&
                          students.length === 0 && (
                            <button
                              className="primary"
                              disabled={busy}
                              onClick={() => quick("load_demo_data", {})}
                            >
                              <Plus size={16} />
                              {t("Load synthetic pilot")}
                            </button>
                          )}
                        <button
                          className="small-btn"
                          disabled={busy}
                          onClick={() => quick("policy_check", {})}
                        >
                          <RefreshCw size={16} />
                          {t("Run policy checks")}
                        </button>
                      </div>
                    )}
                    {moduleAction[module] && !retiredGigActions.has(moduleAction[module]) && canCreate(module) && (
                      <button
                        className="primary"
                        onClick={() => open(moduleAction[module])}
                      >
                        <Plus size={17} />
                        {t(
                          (
                            {
                              students: "Add student",
                              groups: "Create group",
                              sessions: "Schedule session",
                              accounts: "Request account",
                              gigs: "Record a paid service",
                              cases: "Open case",
                              work: "Create action",
                              administration: "Add staff",
                            } as Row
                          )[module] || "",
                        )}
                      </button>
                    )}
                  </div>
                  {/* Only on the tabs whose lists read it (lib/ui/shell.ts, 25 December 2026). */}
                  {showsPageToolbar(module, onlyCoach) && (
                    <div className="toolbar">
                      <label className="search-box">
                        <Search size={17} />
                        <input
                          placeholder={t("Search {v0}…", {
                            v0: t(module === "work" ? "actions" : pageName(module) || module),
                          })}
                          value={search}
                          onChange={(e) => setSearch(e.target.value)}
                          aria-label={t("Search records")}
                        />
                      </label>
                      {/* On Quality the status filter narrows only the older proofs, so it sits in that section (25 December 2026). */}
                      {filterOpts.length > 1 && module !== "quality" && (
                        <Pick
                          label={t("Filter records")}
                          value={filter}
                          onChange={setFilter}
                          options={filterOpts}
                        />
                      )}{" "}
                      {(d.savedViews || []).some(
                        (v: Row) => v.module === module,
                      ) && (
                        <Pick
                          label={t("Saved views")}
                          value=""
                          options={(d.savedViews || [])
                            .filter((v: Row) => v.module === module)
                            .map((v: Row) => ({ value: v.id, label: v.name }))}
                          onChange={(id) => {
                            const v = (d.savedViews || []).find(
                              (x: Row) => x.id === id,
                            );
                            if (v) {
                              const f = JSON.parse(v.filters);
                              setFilter(f.filter || "All");
                              setSearch(f.search || "");
                            }
                          }}
                        />
                      )}
                      <div className="toolbar-right">
                        <button
                          className="small-btn"
                          onClick={async () => {
                            try {
                              await mutate("saved_view", {
                                module,
                                name:
                                  (filter === "All" ? "Custom" : filter) +
                                  " view",
                                filters: { filter, search },
                              });
                              setSaved([...new Set([...saved, filter])]);
                              toast.success(t("View saved to your staff profile"));
                            } catch (e: any) {
                              toast.error(e.message);
                            }
                          }}
                        >
                          <Filter size={15} /> {t("Save view")}
                        </button>
                        {canTransfer && (<>
                        {/* The portal view has its own two sheet uploads, and the Accounts tab
                            its accounts-sheet upload, so no general import there. */}
                        {/* Nor on a page whose kind the import no longer takes (Services: gigs
                            come from the portal sheets); a page with no kind of its own opens
                            the dialog on students (25 December 2026). */}
                        {module !== "portal" && module !== "accounts" && module !== "service-operations" && importKindFor(module) && <button
                          className="small-btn"
                          onClick={() => {
                            setImportModule(importKindFor(module) || "students");
                            setImportOpen(true);
                          }}
                        >
                          <Upload size={15} /> {t("Import")}
                        </button>}
                        <Pick
                          label={t("Export")}
                          value=""
                          options={["CSV", "XLSX", "Workbook (all)"]}
                          onChange={(v) => {
                            const m = exportModuleFor(module);
                            window.location.href = v.startsWith("Workbook")
                              ? "/api/export?module=workbook"
                              : "/api/export?module=" +
                                m +
                                "&format=" +
                                v.toLowerCase() +
                                "&search=" +
                                encodeURIComponent(search);
                          }}
                        />
                        </>)}
                      </div>
                    </div>
                  )}
                </>
              )}
              {content}
            </>
          )}
        </main>
        <footer className="app-footer">
          <span>{t("DEPI Round 5 · Coaching & Freelancing Operations")}</span>
          <span>
            <LockKeyhole size={12} /> {t("Private staff workspace")}
          </span>
        </footer>
      </SidebarInset>
      {/* On the side away from the sidebar, which flips with the language; light like the
          rest of the app, which has no dark mode (25 December 2026). */}
      <Toaster richColors position={toastPosition(dir)} theme="light" containerAriaLabel={t("Notifications")} />
      <Sheet open={!!selected} onOpenChange={(v) => !v && setSelected(null)}>
        <SheetContent className="student-sheet sm:max-w-[800px] overflow-y-auto" side={dir === "rtl" ? "left" : "right"}>
          <SheetHeader>
            <SheetTitle>{t("Student 360")}</SheetTitle>
            <SheetDescription>
              {t("Operational record and evidence history")}
            </SheetDescription>
          </SheetHeader>
          {selectedStudent && (
            <div className="student-detail">
              <div className="detail-header">
                <span className="avatar large">
                  {selectedStudent.name
                    .split(" ")
                    .slice(0, 2)
                    .map((v: string) => v[0])
                    .join("")}
                </span>
                <div>
                  <h2>{selectedStudent.name} <GraduationDots graduation={selectedStudent.graduation} /></h2>
                  <p>
                    {selectedStudent.id} · <GroupId id={selectedStudent.group_id} /> ·{" "}
                    {selectedStudent.track}
                  </p>
                  {selectedStudent.national_id && (
                    <p className="contact-line">
                      <span>{t("National ID")}: <bdi dir="ltr">{selectedStudent.national_id}</bdi></span>
                    </p>
                  )}
                  {/* How to reach the student directly: their phone (tap to call) and email. */}
                  {/* Coaches see the phone too (decided 24 Oct 2026), not the email. */}
                  {(selectedStudent.phone || (!onlyCoach && selectedStudent.email)) && (
                    <p className="contact-line">
                      {String(selectedStudent.phone || "")
                        .split("/")
                        .map((n: string) => n.trim())
                        .filter(Boolean)
                        .map((n: string) => {
                          const mobile = mobileOf(n);
                          return (
                            <a key={n} className="text-link" href={`tel:${mobile || n.replace(/[^\d+]/g, "")}`} dir="ltr">
                              <Phone size={13} /> {mobile || n}
                            </a>
                          );
                        })}
                      {!onlyCoach && selectedStudent.email && (
                        <a className="text-link" href={`mailto:${selectedStudent.email}`} dir="ltr">
                          <Mail size={13} /> {selectedStudent.email}
                        </a>
                      )}
                    </p>
                  )}
                  <p className="next-action-line">
                    <strong>{t("Next action")}:</strong>{" "}
                    {selectedStudent.next_task
                      ? `${storedTitle(t, selectedStudent.next_task.title)} · ${fmt(selectedStudent.next_task.due)}`
                      : t("None yet")}
                  </p>
                </div>
              </div>
              <div className="status-strip">
                <div>
                  <small>{t("Lifecycle")}</small>
                  <Badge value={selectedStudent.lifecycle} />
                </div>
                <div>
                  <small>{t("Engagement")}</small>
                  <Badge value={selectedStudent.engagement} />
                  {/* Engagement and the risk status below use the same words; each says where it comes from (25 December 2026). */}
                  <small style={{ marginBlockStart: 6, marginBlockEnd: 0 }}>{t("Set by hand")}</small>
                </div>
                <div>
                  <small>{t("Coaching")}</small>
                  <Badge value={selectedStudent.coaching} />
                </div>
                <div>
                  <small>{t("Graduation")}</small>
                  <Badge value={selectedStudent.graduation} />
                </div>
              </div>
              <div className="detail-actions">
                {may("contact") && (
                  <button
                    className="primary"
                    title={t("Record a conversation that already happened, with a comment")}
                    onClick={() =>
                      open("contact", { student_id: selectedStudent.id })
                    }
                  >
                    <MessageSquare size={16} /> {t("Log contact")}
                  </button>
                )}
                <button
                  className="small-btn"
                  title={t("Plan the follow-up step you commit to do")}
                  onClick={() =>
                    open("task", { student_id: selectedStudent.id })
                  }
                >
                  {t("Next action")}
                </button>
                {(() => {
                  const next = sessions
                    .filter((x) => x.group_id === selectedStudent.group_id && x.status !== "Cancelled" && Date.parse(x.starts_at) > Date.now())
                    .sort((a, b) => a.starts_at.localeCompare(b.starts_at))[0];
                  const link = groups.find((g) => g.id === selectedStudent.group_id)?.session_link;
                  // The student's own WhatsApp: a plain chat, or a ready message.
                  // (The group's chat is on the Groups page.)
                  const options: [string, "chat" | "reminder" | "absence" | "congratulations", Row][] = [
                    [t("Open the chat"), "chat", {}],
                    [t("Session reminder"), "reminder", { name: selectedStudent.name, title: next?.title || "", when: next ? fmt(next.starts_at) + " " + new Date(next.starts_at).toLocaleTimeString(locale === "ar" ? "ar-EG-u-nu-latn" : "en-GB", { hour: "numeric", hour12: true, minute: "2-digit", timeZone: "Africa/Cairo" }) : "", link: link || "" }],
                    [t("Absence follow-up"), "absence", { name: selectedStudent.name }],
                    [t("First-service congratulations"), "congratulations", { name: selectedStudent.name }],
                  ];
                  const any = whatsapp(selectedStudent.phone, "absence", {});
                  return any ? (
                    <details className="wa-menu">
                      <summary className="small-btn wa-btn">WhatsApp</summary>
                      <div>
                        {options.map(([label, template, values]) => (
                          <a key={template} href={whatsapp(selectedStudent.phone, template, values) || "#"} target="_blank" rel="noreferrer">{label}</a>
                        ))}
                      </div>
                    </details>
                  ) : null;
                })()}
                {may("engagement") && (
                  <button
                    className="small-btn"
                    onClick={() =>
                      open("engagement", { student_id: selectedStudent.id })
                    }
                  >
                    {t("Review risk")}
                  </button>
                )}
              </div>
              {!onlyCoach && <p className="action-help">
                <strong>{t("Log contact")}</strong>: {t("a conversation that already happened, with a short comment. Once a week per student.")}{" "}
                <strong>{t("Next action")}</strong>: {t("the follow-up step you commit to do next, with a due date.")}
              </p>}
              <Tabs defaultValue="overview">
                <TabsList className="detail-tabs">
                  {[
                    "overview",
                    // Contact follow-up is the coordinators', not the coach's.
                    ...(onlyCoach ? [] : ["contacts"]),
                    "tasks",
                    "sessions",
                    // Services are not a coach's to see.
                    ...(onlyCoach ? [] : ["gigs", "services"]),
                    ...(!onlyCoach && groups.find((g) => g.id === selectedStudent.group_id)?.supervisor_team === "Service Team" ? ["accounts"] : []),
                    "cases",
                    "timeline",
                    "audit",
                  ].map((tab) => (
                    <TabsTrigger key={tab} value={tab}>
                      {t(({ gigs: "Paid services", services: "Service links" } as Row)[tab] || tab[0].toUpperCase() + tab.slice(1))}
                    </TabsTrigger>
                  ))}
                </TabsList>
                <TabsContent value="overview">
                  <div className="risk-box">
                    <AlertTriangle size={20} />
                    <div>
                      <strong>
                        {t("System recommendation:")}{" "}{t(selectedStudent.risk.status)}
                      </strong>
                      <small style={{ display: "block", marginBlockStart: 3 }}>{t("Worked out by the system from the student's records")}</small>
                      <p>
                        {selectedStudent.risk.reasons.map(riskReason).join(" · ") ||
                          t("No active risk triggers")}
                      </p>
                    </div>
                  </div>
                  <div className="detail-grid">
                    {[
                      ["Training provider", selectedStudent.provider || t("Not recorded")],
                      ["Round", selectedStudent.round_1 || t("Not recorded")],
                      ["Enrolment", selectedStudent.student_type || t("Not recorded")],
                      ["Coordinator", owner(selectedStudent.coordinator)],
                      ["Supervisor", owner(selectedStudent.supervisor)],
                      ["Coach", owner(selectedStudent.coach)],
                      ["Journey", t("Week {v0}", { v0: selectedStudent.week })],
                      ["Pathway", t(selectedStudent.pathway || "Not recorded")],
                      ...(onlyCoach ? [] : [["Last valid contact", fmt(selectedStudent.last_contact)]]),
                      [
                        "Attendance",
                        selectedStudent.attendance === null
                          ? t("Not recorded")
                          : selectedStudent.attendance + "%",
                      ],
                      ["Provider", selectedStudent.provider],
                    ].map(([k, v]) => (
                      <div key={k}>
                        <small>{t(k)}</small>
                        <strong>{v}</strong>
                      </div>
                    ))}
                  </div>
                  <div className="next-action-box">
                    <small>{t("NEXT ACTION")}</small>
                    <h3>
                      {selectedStudent.next_task ? storedTitle(t, selectedStudent.next_task.title) : t("No next action assigned")}
                    </h3>
                    <p>
                      {selectedStudent.next_task
                        ? owner(selectedStudent.next_task.owner) +
                          " · " +
                          t("Due {v0}", { v0: fmt(selectedStudent.next_task.due) })
                        : t("Create an action with an owner and due date.")}
                    </p>
                  </div>
                  <div className="detail-actions">
                    {may("milestone") && (
                      <button
                        className="small-btn"
                        onClick={() =>
                          open("milestone", { student_id: selectedStudent.id })
                        }
                      >
                        {t("Update milestone")}
                      </button>
                    )}
                    {may("lifecycle") && (
                      <button
                        className="small-btn"
                        onClick={() =>
                          open("lifecycle", { student_id: selectedStudent.id })
                        }
                      >
                        {t("Lifecycle")}
                      </button>
                    )}
                    {can(user.roles, ["Operations Systems / Admin"]) && !demoAccount && (
                      <button
                        className="small-btn"
                        onClick={() =>
                          open("student_services_submit", { student_id: selectedStudent.id, student_name: selectedStudent.name, links: "" })
                        }
                      >
                        {t("Submit service links for this student")}
                      </button>
                    )}
                    {/* A student who changed their password and cannot get in goes back to their national ID (4 November 2026). */}
                    {can(user.roles, ["Project Operations", "Operations Systems / Admin"]) && !demoAccount && selectedStudent.email && (
                      <button
                        className="small-btn"
                        onClick={() =>
                          open("student_signin_reset", { student_id: selectedStudent.id, student_name: selectedStudent.name, email: selectedStudent.email })
                        }
                      >
                        {t("Reset sign-in to national ID")}
                      </button>
                    )}
                    {revokes && (
                      <button
                        className="small-btn"
                        onClick={() =>
                          open("student_revoke", {
                            student_id: selectedStudent.id,
                            student_name: selectedStudent.name,
                            restore: selectedStudent.lifecycle === "Revoked",
                          })
                        }
                      >
                        {selectedStudent.lifecycle === "Revoked" ? t("Restore student") : t("Revoke student")}
                      </button>
                    )}
                    {may("transfer") && (
                      <button
                        className="small-btn"
                        onClick={() =>
                          open("transfer", { student_id: selectedStudent.id })
                        }
                      >
                        {t("Transfer student")}
                      </button>
                    )}
                    <button
                      className="small-btn"
                      onClick={() =>
                        open("case", { student_id: selectedStudent.id })
                      }
                    >
                      {t("Open case")}
                    </button>
                  </div>
                </TabsContent>
                {[
                  "contacts",
                  "tasks",
                  "sessions",
                  "gigs",
                  "services",
                  "accounts",
                  "cases",
                  "timeline",
                  "audit",
                ].map((tab) => (
                  <TabsContent key={tab} value={tab}>
                    {tab === "tasks" ? (
                      taskRows(
                        tasks.filter(
                          (t) => t.student_id === selectedStudent.id,
                        ),
                      )
                    ) : tab === "contacts" && !sheetReady ? (
                      <p className="footnote">{t("Loading…")}</p>
                    ) : tab === "contacts" ? (
                      <div className="history">
                        {sheetContacts.filter(
                          (c: Row) => c.student_id === selectedStudent.id,
                        ).length === 0 ? (
                          <Empty
                            title={t("No contacts recorded")}
                            text={t("Log a contact with its outcome and the next action.")}
                          />
                        ) : (
                          sheetContacts
                            .filter(
                              (c: Row) => c.student_id === selectedStudent.id,
                            )
                            .map((c: Row) => (
                              <article key={c.id}>
                                <Badge value={c.outcome} />
                                <h3>
                                  {c.channel} · {fmt(c.occurred_at)}
                                </h3>
                                {/* Project Operations follows contacts by their status only (Taha, 2 November 2026). */}
                                {c.notes && !can(user.roles, ["Project Operations"]) && <p className="wrap-text">{c.notes}</p>}
                                <p>{c.next_action}</p>
                                <small>{t("Recorded by")}{" "}{owner(c.recorder)}</small>
                                {/* A screenshot is optional since 10 October: the link only when one was uploaded. */}
                                {c.proof_id && (
                                  <a
                                    href={"/api/files?id=" + c.proof_id}
                                    target="_blank"
                                    rel="noreferrer"
                                  >
                                    {t("View screenshot")}{" "}<ExternalLink size={14} />
                                  </a>
                                )}
                              </article>
                            ))
                        )}
                      </div>
                    ) : tab === "services" && !sheetReady ? (
                      <p className="footnote">{t("Loading…")}</p>
                    ) : tab === "services" ? (
                      <div className="history">
                        {sheetLinks.filter((link) => link.student_id === selectedStudent.id).length === 0 ? (
                          <Empty title={t("No service links submitted")} text={t("The student has not submitted service links yet.")} />
                        ) : sheetLinks.filter((link) => link.student_id === selectedStudent.id).map((link) => (
                          <article key={link.id}>
                            <div className="detail-actions"><Badge value={serviceLabel(link.platform)} /><Badge value={qcState(link.qc_status)} /><Badge value={link.auto_status} /></div>
                            <h3><a className="text-link" href={safeHref(link.url)} target="_blank" rel="noreferrer">{serviceLabel(link.platform)} <ExternalLink size={14} /></a></h3>
                            <small className="service-link-url" dir="ltr">{link.url}</small>
                            <p>{(() => { try { return checkText(JSON.parse(link.auto_result || "{}").message); } catch { return t("Automatic details unavailable."); } })()}</p>
                            <small>{t("Revision")}{" "}{link.revision} {t("· submitted")}{" "}{moment(link.submitted_at)}{link.qc_at ? t(" · reviewed {v0} by {v1}", { v0: moment(link.qc_at), v1: link.reviewer_name || owner(link.qc_actor) }) : ""}</small>
                            {sheetLinkReviews.filter((review) => review.service_link_id === link.id).map((review) => (
                              <div className="info-box" key={review.id}><Badge value={review.decision} /><span>{review.comment}</span><small>{moment(review.reviewed_at)} · {review.reviewer_name}</small></div>
                            ))}
                          </article>
                        ))}
                      </div>

                    ) : tab === "gigs" ? (
                      generic(
                        gigs
                          .filter((g) => g.student_id === selectedStudent.id)
                          .map((g): Row => {
                            const review = evidence
                              .filter((e) => e.gig_id === g.id)
                              .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
                            return { ...g, review, stage: review ? review.status : g.status };
                          }),
                        [
                          { key: "title", label: t("Service"), render: (r) => <span className="wrap-text">{r.title}</span> },
                          { key: "value", label: t("Value"), render: (r) => r.currency + " " + r.value },
                          { key: "stage", label: t("Review stage"), render: (r) => <Badge value={r.stage} /> },
                        ],
                        (r) =>
                          r.review ? (
                            (!assignedOnly || r.review.qc_actor === user.id) && mayReviewEvidence(r.review) && (
                              <button className="small-btn" onClick={() => open("review", r.review)}>
                                {t("Review")}
                              </button>
                            )
                          ) : !["Paid", "Cancelled", "Failed"].includes(r.status) && may("gig_transition") ? (
                            <button className="small-btn" onClick={() => open("gig_transition", r)}>
                              {t("Activity")}
                            </button>
                          ) : null,
                      )
                    ) : tab === "cases" ? (
                      generic(
                        (d.cases || []).filter(
                          (c: Row) => c.student_id === selectedStudent.id,
                        ),
                        [{ key: "title", label: t("Case") }, statusCol],
                      )
                    ) : tab === "accounts" ? (
                      generic(
                        (d.requests || []).filter(
                          (c: Row) => c.student_id === selectedStudent.id,
                        ),
                        [{ key: "task", label: t("Request") }, statusCol],
                      )
                    ) : tab === "sessions" ? (
                      generic(
                        (d.attendance || []).filter(
                          (c: Row) => c.student_id === selectedStudent.id,
                        ),
                        [{ key: "session_id", label: t("Session") }, statusCol],
                      )
                    ) : (
                      generic(
                        (d.audit || []).filter(
                          (a: Row) =>
                            a.entity_id === selectedStudent.id ||
                            a.value.includes(selectedStudent.id),
                        ),
                        [
                          { key: "action", label: t("Action") },
                          {
                            key: "actor",
                            label: t("Staff recorder"),
                            render: (r) => owner(r.actor),
                          },
                          {
                            key: "created_at",
                            label: t("When"),
                            render: (r) => fmt(r.created_at),
                          },
                        ],
                      )
                    )}
                  </TabsContent>
                ))}
              </Tabs>
            </div>
          )}
        </SheetContent>
      </Sheet>
      <Dialog open={!!joinEdit} onOpenChange={(v) => !v && setJoinEdit(null)}>
        <DialogContent className="action-dialog sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle>{joinEdit?.kind === "coach" ? t("Coach login") : t("Coordinator login")}</DialogTitle>
            <DialogDescription>
              {joinEdit?.kind === "coach" ? joinEdit?.group_id : joinEdit?.provider} · {t("Stored encrypted. Replacing it takes effect at once.")}
            </DialogDescription>
          </DialogHeader>
          {joinEdit && (
            <form
              className="action-form"
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                try {
                  const res = await fetch("/api/join-accounts", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ action: "set", kind: joinEdit.kind, provider: joinEdit.provider, group_id: joinEdit.group_id, username: joinEdit.username, password: joinEdit.password }),
                  });
                  const body = await res.json();
                  if (!res.ok) throw new Error(body.error || t("Request failed"));
                  toast.success(t("Login saved"));
                  setJoinEdit(null);
                  refreshSoon();
                } catch (error: any) {
                  toast.error(error.message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              <label className="field">
                {t("Email or username")} *
                <input required autoComplete="off" value={joinEdit.username} onChange={(e) => setJoinEdit({ ...joinEdit, username: e.target.value })} />
              </label>
              <label className="field">
                {t("Password")} *
                <input required type="password" autoComplete="new-password" value={joinEdit.password} onChange={(e) => setJoinEdit({ ...joinEdit, password: e.target.value })} />
              </label>
              <div className="form-footer">
                <button type="submit" className="primary" disabled={busy}>{t("Save login")}</button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={!!joinLogin} onOpenChange={(v) => !v && setJoinLogin(null)}>
        <DialogContent className="action-dialog sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle>{joinLogin?.kind === "coach" ? t("Coach login") : t("Coordinator login")}</DialogTitle>
            <DialogDescription>
              {joinLogin?.group_id} · {t("Shown for one minute. Do not share it.")}
            </DialogDescription>
          </DialogHeader>
          {joinLogin && (
            <div className="join-login">
              <ol className="join-steps">
                <li>{t("Copy the email and the password below.")}</li>
                <li>{t("Open the session and sign in to {v0} with them.", { v0: joinLogin.provider || t("the platform") })}</li>
              </ol>
              <label>{t("Email or username")}</label>
              <div className="join-secret">
                <code>{joinLogin.username}</code>
                <button type="button" className="small-btn" onClick={() => { navigator.clipboard?.writeText(joinLogin.username); toast.success(t("Copied")); }}>
                  <Copy size={14} /> {t("Copy")}
                </button>
              </div>
              <label>{t("Password")}</label>
              <div className="join-secret">
                <code>{joinShowPassword ? joinLogin.password : "•".repeat(Math.min(12, String(joinLogin.password || "").length || 8))}</code>
                <button type="button" className="icon-btn" aria-label={joinShowPassword ? t("Hide password") : t("Show password")} onClick={() => setJoinShowPassword(!joinShowPassword)}>
                  {joinShowPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
                <button type="button" className="small-btn" onClick={() => { navigator.clipboard?.writeText(joinLogin.password); toast.success(t("Copied")); }}>
                  <Copy size={14} /> {t("Copy")}
                </button>
              </div>
              <div className="join-footer">
                <Cue tone={joinLeft > 15 ? "info" : "warn"}>{t("Hides in {v0}s", { v0: joinLeft })}</Cue>
                {joinLogin.link ? (
                  <a className="primary" href={safeHref(joinLogin.link)} target="_blank" rel="noreferrer">
                    <ExternalLink size={16} /> {t("Open the session")}
                  </a>
                ) : (
                  <span className="footnote">{t("This group has no meeting link yet.")}</span>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
      {/* A ready message for the group's WhatsApp chat: copy it, open the group, paste. */}
      <Dialog open={!!groupMessage} onOpenChange={(v) => !v && setGroupMessage(null)}>
        <DialogContent className="action-dialog sm:max-w-[560px] max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t("Tell the group the session is confirmed")}</DialogTitle>
            <DialogDescription>
              {t("Your confirmation is recorded in the app. The app cannot post into WhatsApp, so copy this message into the group's chat.")}
            </DialogDescription>
          </DialogHeader>
          {groupMessage && (
            <div className="group-message">
              <textarea
                rows={6}
                value={groupMessage.text}
                onChange={(e) => setGroupMessage({ ...groupMessage, text: e.target.value })}
                aria-label={t("Message")}
              />
              <div className="detail-actions">
                <button
                  type="button"
                  className="primary"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(groupMessage.text);
                      toast.success(t("Copied. Paste it in the group's chat."));
                    } catch {
                      toast.error(t("Copy did not work. Select the text and copy it."));
                    }
                  }}
                >
                  <Copy size={15} /> {t("Copy message")}
                </button>
                {groupMessage.link ? (
                  <a className="small-btn wa-btn" href={safeHref(groupMessage.link)} target="_blank" rel="noreferrer">
                    <MessageCircle size={15} /> {t("Open the WhatsApp group")}
                  </a>
                ) : (
                  <small className="footnote">{t("This group has no WhatsApp link yet. Add it from the Groups page so it opens in one tap.")}</small>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
      {(() => {
        const r = checklistFor ? (d.sessions || []).find((x: Row) => x.id === checklistFor) : null;
        const state = r ? checklistOf(r) : {};
        return (
          <Dialog open={!!r} onOpenChange={(v) => !v && setChecklistFor(null)}>
            <DialogContent className="action-dialog sm:max-w-[520px] max-h-[90vh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle>{t("Session checklist")}</DialogTitle>
                <DialogDescription>
                  {r ? `${r.group_id} · ${t("Week {v0}", { v0: r.week })} · ${new Date(r.starts_at).toLocaleString(locale === "ar" ? "ar-EG" : "en-GB", { timeZone: "Africa/Cairo", weekday: "short", day: "numeric", month: "short", hour: "numeric", hour12: true, minute: "2-digit" })}` : ""}
                </DialogDescription>
              </DialogHeader>
              {r && (() => {
                const steps = sessionChecklist.filter((item) => state[item.key]);
                const done = steps.filter((item) => state[item.key].done).length;
                const when = (at?: string | null) =>
                  at ? new Date(at).toLocaleString(locale === "ar" ? "ar-EG" : "en-GB", { timeZone: "Africa/Cairo", day: "numeric", month: "short", hour: "numeric", hour12: true, minute: "2-digit" }) : "";
                return (
                  <>
                    <div className="checklist-summary">
                      <span><strong>{done}/{steps.length}</strong> {t("steps done")}</span>
                      <span>{t("Coach")}: {owner(r.coach_id)}</span>
                    </div>
                    {r.status !== "Cancelled" && (
                      <div className="confirm-answers">
                        {/* Each person's answer, with what this viewer may do about it: the
                            person undoes their own; a session leader confirms or undoes either. */}
                        {(["coordinator", "coach"] as const).map((side) => {
                          const at = side === "coach" ? r.coach_confirmed_at : r.coordinator_confirmed_at;
                          const away = side === "coach" ? r.coach_unavailable : r.coordinator_unavailable;
                          const self = side === "coach" ? answersAsCoach(r) : answersAsCoordinator(r);
                          const upcoming = ["Scheduled", "Confirmed"].includes(r.status) && Date.parse(r.starts_at) > Date.now();
                          return (
                            <div className="confirm-answer" key={side}>
                              {answer(side === "coach" ? t("Coach") : t("Coordinator"), at, away)}
                              {upcoming && (at || away) && (self || plansSession(r)) && (
                                <button type="button" className="small-btn" disabled={busy} onClick={() => quick("session_unconfirm", { id: r.id, for: side })}>
                                  {t("Undo")}
                                </button>
                              )}
                              {upcoming && !at && !away && plansSession(r) && !self && (
                                <button type="button" className="small-btn" disabled={busy} onClick={() => quick("session_confirm", { id: r.id, for: side })}>
                                  {side === "coach" ? t("Confirm for the coach") : t("Confirm for the coordinator")}
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                    <div className="student-progress-bar checklist-progress"><span style={{ width: `${steps.length ? (100 * done) / steps.length : 0}%` }} /></div>
                    <ol className="checklist-stepper">
                      {steps.map((item, index) => {
                        const st = state[item.key];
                        const editable = ticksStep(r, item);
                        const stage = item.stage === "Before" ? t("Before the session") : item.stage === "During" ? t("During the session") : t("After the session");
                        // Whose step it is and when it comes, so each party sees what is theirs.
                        const whose = item.owner === "coach_ops" ? t("Coach Operations' step") : item.owner === "coordinator" ? t("Coordinator's step") : item.owner === "coach" ? t("Coach's step") : t("Automatic");
                        return (
                          <li key={item.key} className={st.flagged ? "is-flagged" : st.done ? "is-done" : ""}>
                            <span className="checklist-marker">{st.flagged ? "!" : st.done ? <Check size={14} /> : index + 1}</span>
                            <div className="checklist-body">
                              <small className="checklist-stage-name">{stage} · <span className={"checklist-owner is-" + item.owner}>{whose}</span>{item.when ? " · " + t(item.when) : ""}</small>
                              <strong>{t(item.label)}</strong>
                              <small className="table-subline">
                                {st.flagged
                                  ? `⚠ ${t("Unavailable")}: ${st.flagged}`
                                  : st.done
                                    ? item.owner === "auto"
                                      ? t("Done automatically from the register")
                                      : `${st.by ? owner(st.by) : t("The coach confirmed")}${st.at ? " · " + when(st.at) : ""}`
                                    : item.owner === "auto"
                                      ? t("Ticks itself once every student is marked")
                                      : item.owner === "coach_ops"
                                        ? t("Coach Operations ticks this after checking the day's sessions")
                                        : t("The group's coordinator ticks this")}
                              </small>
                            </div>
                            <div className="checklist-action">
                              {item.owner === "auto" ? (
                                takesAttendance(r) && !st.done ? (
                                  <button type="button" className="small-btn" onClick={() => { setChecklistFor(null); openAttendance(r); }}>{t("Take attendance")}</button>
                                ) : null
                              ) : editable ? (
                                <span className="checklist-buttons">
                                  <button
                                    type="button"
                                    className={st.done ? "small-btn" : "primary small"}
                                    disabled={busy}
                                    onClick={() => quick("session_check", { id: r.id, item: item.key, done: !st.done })}
                                  >
                                    {st.done ? t("Undo") : t("Mark done")}
                                  </button>
                                </span>
                              ) : null}
                            </div>
                          </li>
                        );
                      })}
                    </ol>
                  </>
                );
              })()}
            </DialogContent>
          </Dialog>
        );
      })()}
      {(() => {
        const r = feedbackFor ? (d.sessions || []).find((x: Row) => x.id === feedbackFor) : null;
        const rows: Row[] = r ? feedbackOf(r.id) : [];
        const searched = rows.filter((f) => Number(f.searched_gig) === 1 || f.searched_gig === true).length;
        return (
          <Dialog open={!!r} onOpenChange={(v) => !v && setFeedbackFor(null)}>
            <DialogContent className="action-dialog sm:max-w-[620px] max-h-[90vh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle>{t("Session feedback")}</DialogTitle>
                <DialogDescription>
                  {r ? `${sessionName(r.title)} · ${r.group_id} · ${owner(r.coach_id)} · ${t("{v0} responses", { v0: rows.length })}` : ""}
                </DialogDescription>
              </DialogHeader>
              {r && (
                <>
                  <div className="mini-stats">
                    <span><strong>{average(rows, "satisfaction")}</strong>{t("Satisfaction")}</span>
                    <span><strong>{average(rows, "clarity")}</strong>{t("Coach's clarity")}</span>
                    <span><strong>{average(rows, "usefulness")}</strong>{t("Mentorship usefulness")}</span>
                    <span><strong>{rows.length ? Math.round((100 * searched) / rows.length) : 0}%</strong>{t("Searched for work on the platforms")}</span>
                  </div>
                  <div className="feedback-comments">
                    {rows.filter((f) => f.liked || f.comments).map((f) => (
                      <div className="info-box" key={f.id}>
                        <strong>{name(f.student_id)}</strong>
                        {f.liked && <span><small>{t("Liked most:")}</small> {f.liked}</span>}
                        {f.comments && <span><small>{t("Comments or support needed:")}</small> {f.comments}</span>}
                      </div>
                    ))}
                    {!rows.some((f) => f.liked || f.comments) && <Empty title={t("No written comments")} />}
                  </div>
                </>
              )}
            </DialogContent>
          </Dialog>
        );
      })()}
      <Dialog open={!!modal} onOpenChange={(v) => !v && setModal(null)}>
        <DialogContent className="action-dialog sm:max-w-[620px] max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {t(titles[modal?.action || ""] || "Update record")}
            </DialogTitle>
            <DialogDescription>
              {t(actionCopy[modal?.action || ""] ||
                "Changes are validated and recorded in the audit history.")}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={submit} className="action-form">
            {(() => {
              const a = modal?.action;
              if (a === "contact")
                return (
                  <>
                    <button type="button" className="text-link group-message-link" onClick={() => open("group_contact", { channel: "WhatsApp", outcome: "Responded" })}>
                      {t("Messaged the whole group? Log one group message instead")}
                    </button>
                    {studentPick()}
                    <div className="form-grid">
                      {choice("channel", t("Channel"), [
                        "WhatsApp",
                        "Email",
                        "Phone",
                        "Form",
                        "Other",
                      ])}
                      {choice("outcome", t("Outcome"), [
                        "Responded",
                        "No Response",
                        "Follow-Up Required",
                        "Problem Identified",
                        "Escalated",
                      ])}
                      {field(
                        "occurred_at",
                        t("Contact date & time"),
                        "datetime-local",
                      )}
                    </div>
                    {field("notes", t("Comment (optional): what you talked about"), "text", false)}
                    {field("next_action", t("Next action"))}
                    {ownerLine()}
                    {field("due", t("Action due date"), "datetime-local")}
                  </>
                );
              if (a === "task")
                return (
                  <>
                    {studentPick()}
                    {field("title", t("Next action"))}
                    {ownerLine()}
                    {field("due", t("Due date"), "datetime-local")}
                    {choice("category", t("Category"), [
                      "Follow-up",
                      "Recovery",
                      "Contact",
                      "Evidence",
                      "Account",
                    ])}
                    {choice("priority", t("Priority"), [
                      "Normal",
                      "High",
                      "Urgent",
                    ])}
                  </>
                );
              if (a === "student")
                return (
                  <>
                    {field("id", t("Student ID (e.g. S20001)"))}
                    {field("name", t("Full name"))}
                    {choice(
                      "group_id",
                      t("Group"),
                      groups.map((g) => ({
                        value: g.id,
                        label: g.id + " · " + g.name,
                      })),
                    )}
                    {field("email", t("Supabase sign-in email"), "email")}
                    {field("phone", t("Phone"), "tel", false)}
                    {choice("lifecycle", t("Lifecycle"), ["Active", "Paused", "Transferred", "Withdrawn", "Removed", "Graduate Closed", "Non-Graduate Closed"], false)}
                    {choice("engagement", t("Engagement"), ["Active", "At Risk", "Critical", "Unresponsive"], false)}
                    {field("coaching", t("Coaching status"), "text", false)}
                  </>
                );
              if (a === "group")
                return (
                  <>
                    {field("id", t("Group ID"))}
                    {field("name", t("Group name"))}
                    {choice(
                      "track",
                      t("Track"),
                      (d.tracks || []).map((track: Row) => track.name),
                    )}
                    {choice("provider", t("Provider"), [
                      "Career180",
                      "Freelance Yard",
                    ])}
                    {staffPick("coordinator", t("Coordinator"))}
                    {staffPick("supervisor", t("Supervisor"))}
                    {staffPick("coach", t("Coach"))}
                    {choice("pathway", t("Pathway"), ["Outcome", "Support"])}
                    {field("start_date", t("Start date"), "date")}
                    {choice(
                      "policy_id",
                      t("Effective policy"),
                      (d.policies || [])
                        .filter((p: Row) => p.status === "Effective")
                        .map((p: Row) => ({ value: p.id, label: p.name })),
                    )}
                  </>
                );
              if (a === "session")
                return (
                  <>
                    {field("title", t("Session title"))}
                    {choice(
                      "group_id",
                      t("Group"),
                      groups
                        .filter((g) => g.status === "Active")
                        .map((g) => ({
                          value: g.id,
                          label: `${groupLabel(g.id, t)} · ${g.name}`,
                        })),
                    )}
                    {choice(
                      "coach_id",
                      t("Assigned coach"),
                      (d.groupCoaches || [])
                        .filter(
                          (coach: Row) =>
                            coach.group_id === form.group_id &&
                            coach.status === "Active" &&
                            coach.onboarding_status === "Complete",
                        )
                        .map((coach: Row) => ({
                          value: coach.user_id,
                          label: `${coach.coach_name} · ${coach.coach_type}`,
                        })),
                      false,
                    )}
                    {field("starts_at", t("Start date & time"), "datetime-local")}
                    {mergeCheck()}
                    {field("week", t("Journey week"), "number")}
                    {field(
                      "duration_minutes",
                      t("Duration in minutes"),
                      "number",
                    )}
                    <p className="footnote">
                      {t("Groups run 8 weekly sessions of 180 minutes.")}{" "}
                      {t("The group's coordinator and its coach both confirm the session; until they do it is followed as a case.")}
                    </p>
                  </>
                );
              if (a === "session_reschedule")
                return (
                  <>
                    {choice(
                      "coach_id",
                      t("Assigned coach"),
                      (d.groupCoaches || [])
                        .filter(
                          (coach: Row) =>
                            coach.group_id === form.group_id &&
                            coach.status === "Active" &&
                            coach.onboarding_status === "Complete",
                        )
                        .map((coach: Row) => ({
                          value: coach.user_id,
                          label: `${coach.coach_name} · ${coach.coach_type}`,
                        })),
                      false,
                    )}
                    {field("starts_at", t("New date & time"), "datetime-local")}
                    {mergeCheck()}
                    {field("reason", t("Reason for rescheduling"))}
                    {(() => {
                      const later = sessions.filter(
                        (s) => s.group_id === modal!.group_id && s.starts_at >= modal!.starts_at && ["Scheduled", "Confirmed"].includes(s.status),
                      ).length;
                      return (
                        <p className="footnote">
                          {t("This moves the group: this session and the {v0} later ones shift by the same amount. Earlier sessions stay as they were.", { v0: Math.max(0, later - 1) })}
                        </p>
                      );
                    })()}
                  </>
                );
              if (a === "session_unavailable")
                return (
                  <>
                    <div className="info-box">
                      <strong>{modal!.title}</strong> · <GroupId id={modal!.group_id} /> · {fmt(modal!.starts_at)}
                    </div>
                    {field("reason", t("Why you can't attend"))}
                  </>
                );
              if (a === "session_note")
                return (
                  <>
                    <div className="info-box">
                      <strong>{modal!.title}</strong> · <GroupId id={modal!.group_id} /> · {fmt(modal!.starts_at)}
                    </div>
                    <label className="field">
                      {t("Your feedback")}
                      <textarea rows={6} maxLength={2000} required={!modal!.written} value={form.comments ?? ""} onChange={(e) => setForm({ ...form, comments: e.target.value })} />
                    </label>
                    {modal!.written && <p className="footnote">{t("Clear the text and save to remove your feedback.")}</p>}
                  </>
                );
              if (a === "session_cancel")
                return <>{field("reason", t("Reason for cancellation"))}</>;
              if (a === "group_contact") {
                const mine = groups.filter((g) => can(user.roles, ["Project Operations", "Operations Systems / Admin"]) || g.coordinator === user.id);
                return (
                  <>
                    <p className="footnote">{t("One message sent to the whole group logs this week's contact for every active student in it.")}</p>
                    <label className="field">
                      {t("Group")} *
                      <SearchableSelect
                        className="pick-inline"
                        label={t("Group")}
                        placeholder={t("Choose a group")}
                        required
                        value={form.group_id || ""}
                        onChange={(groupId) => {
                          const anchor = students.find((x) => x.group_id === groupId && x.lifecycle === "Active");
                          setForm({ ...form, group_id: groupId, student_id: anchor?.id || "" });
                        }}
                        options={mine.map((g) => ({ value: g.id, label: `${groupLabel(g.id, t)} · ${students.filter((x) => x.group_id === g.id && x.lifecycle === "Active").length} ${t("students")}` }))}
                      />
                    </label>
                    <div className="form-grid">
                      {choice("channel", t("Channel"), ["WhatsApp", "Phone", "Email", "Teams", "In person"])}
                      {choice("outcome", t("Outcome"), ["Responded", "No response", "Wrong number", "Unreachable"])}
                    </div>
                    {field("occurred_at", t("Sent at"), "datetime-local")}
                    {field("notes", t("Comment: what the message was about"))}
                  </>
                );
              }
              if (a === "session_coach") {
                // Coaches, and coordinators who can stand in as the session's coach.
                const coaches = staff
                  .filter((u: Row) => {
                    const held = Array.isArray(u.roles) ? u.roles : JSON.parse(u.roles || "[]");
                    return (held.includes("Coach") || held.includes("Operations Coordinator")) && u.active !== false && u.active !== 0 && u.id !== modal!.coach_id;
                  })
                  .sort((a: Row, b: Row) => String(a.name).localeCompare(String(b.name)));
                const isCoordinator = (u: Row) => {
                  const held = Array.isArray(u.roles) ? u.roles : JSON.parse(u.roles || "[]");
                  return held.includes("Operations Coordinator") && !held.includes("Coach");
                };
                // Anyone else on the staff can stand in for one session too.
                const otherStaff = staff
                  .filter((u: Row) => u.active !== false && u.active !== 0 && u.id !== modal!.coach_id && !String(u.id).startsWith("system-") && !coaches.some((c: Row) => c.id === u.id))
                  .sort((a: Row, b: Row) => String(a.name).localeCompare(String(b.name)));
                const roleWords = (u: Row) => (Array.isArray(u.roles) ? u.roles : JSON.parse(u.roles || "[]")).map((r: string) => t(r)).join("، ");
                const alreadyHeld = Date.parse(modal!.starts_at) <= Date.now();
                return (
                  <>
                    <div className="info-box">
                      <strong>{modal!.title}</strong>
                      <small><GroupId id={modal!.group_id} /> · {fmt(modal!.starts_at)} · {t("now")}: {owner(modal!.coach_id)}</small>
                    </div>
                    <p className="footnote">
                      {alreadyHeld
                        ? t("This session has already taken place: choose who actually held it, such as the coordinator who stood in, so it is paid to them.")
                        : t("Only this session changes coach. The sessions before and after it keep theirs, so each session is paid to the coach who held it.")}
                    </p>
                    {choice("mode", t("Coach for this session"), [
                      { value: "existing", label: t("A coach already in the system") },
                      { value: "staff", label: t("Another member of staff") },
                      { value: "new", label: t("A new coach") },
                    ])}
                    {form.mode === "new" ? (
                      <>
                        {field("new_name", t("Full name"))}
                        {field("new_email", t("Email"), "email")}
                        <div className="form-grid">
                          {field("new_national_id", t("National ID (their first password)"))}
                          {field("new_phone", t("Phone"), "text", false)}
                        </div>
                      </>
                    ) : form.mode === "staff" ? (
                      choice("coach_id", t("Member of staff"), otherStaff.map((u: Row) => ({ value: u.id, label: `${u.name} · ${roleWords(u)}` })))
                    ) : (
                      choice("coach_id", t("Coach or coordinator"), coaches.map((c: Row) => ({ value: c.id, label: c.name + (isCoordinator(c) ? " · " + t("Coordinator") : c.title ? " · " + c.title : "") })))
                    )}
                    {mergeCheck()}
                    {field("reason", t("Why this session needs another coach"))}
                  </>
                );
              }
              if (a === "session_attendance") {
                const roster = rosterOf(modal!);
                const marks: Row = form.marks || {};
                const mark = (id: string, status: string) => setForm({ ...form, marks: { ...marks, [id]: status } });
                // Who the Teams file left unmatched, while its line is shown for this session.
                const teamsLeft = form.teams && teamsCheck && teamsCheck.session === modal!.id ? teamsCheck : null;
                return (
                  <>
                    <div className="info-box">
                      <strong>{modal!.title}</strong>
                      <small><GroupId id={modal!.group_id} /> · {fmt(modal!.starts_at)}</small>
                    </div>
                    {roster.length === 0 ? (
                      <Empty title={t("No active students in this group")} />
                    ) : (
                      <>
                        <div className="detail-actions">
                          <button type="button" className="small-btn" onClick={() => setForm({ ...form, marks: Object.fromEntries(roster.map((s: Row) => [s.id, "Present"])), teams: "" })}>
                            {t("Mark all present")}
                          </button>
                          <FilePicker className="small-btn attendance-upload" accept=".csv,.txt,.xlsx" onFile={(f) => readTeamsFile(f, modal!)}>
                            <Upload size={14} /> {t("Upload Teams attendance file")}
                          </FilePicker>
                          <small>{t("{v0} present · {v1} absent · {v2} not marked", {
                            v0: roster.filter((s: Row) => marks[s.id] === "Present").length,
                            v1: roster.filter((s: Row) => marks[s.id] === "Absent").length,
                            v2: roster.filter((s: Row) => !marks[s.id]).length,
                          })}</small>
                        </div>
                        {form.teams && <div className="info-box">{form.teams}</div>}
                        {teamsLeft && teamsLeft.ambiguous.length > 0 && (
                          <p className="footnote">
                            <strong>{t("In the file, names that may be a student's but marked nobody (the words in another order, or a name two students share): tick them by hand ({v0}):", { v0: teamsLeft.ambiguous.length })}</strong>{" "}
                            <bdi>{teamsLeft.ambiguous.slice(0, 20).join(" · ")}{teamsLeft.ambiguous.length > 20 ? " …" : ""}</bdi>
                          </p>
                        )}
                        {teamsLeft && teamsLeft.unmatched.length > 0 && (
                          <p className="footnote">
                            {t("In the file, matched to no student ({v0}; the coach and guests are among them):", { v0: teamsLeft.unmatched.length })}{" "}
                            <bdi>{teamsLeft.unmatched.slice(0, 20).join(" · ")}{teamsLeft.unmatched.length > 20 ? " …" : ""}</bdi>
                          </p>
                        )}
                        {teamsLeft && teamsLeft.missing.length > 0 && (
                          <p className="footnote">
                            {t("Students of the group not found in the file, marked Absent ({v0}):", { v0: teamsLeft.missing.length })}{" "}
                            <bdi>{teamsLeft.missing.slice(0, 20).join(" · ")}{teamsLeft.missing.length > 20 ? " …" : ""}</bdi>
                          </p>
                        )}
                        <p className="footnote">{t("Everyone starts as Present. Tap the students who were absent, then save. The group's coordinator has the final word: a coach cannot change a mark the coordinator saved.")}</p>
                        <div className="attendance-list">
                          {roster.map((s: Row) => (
                            <div className="attendance-row" key={s.id}>
                              <span><strong>{s.name}</strong><small>{s.id}</small></span>
                              <AttendanceToggle name={s.name} value={marks[s.id]} onChange={(status) => mark(s.id, status)} />
                            </div>
                          ))}
                        </div>
                      </>
                    )}
                  </>
                );
              }
              if (a === "account_request")
                return (
                  <>
                    {studentPick()}
                    {choice("platform", t("Marketplace"), controlledPlatforms)}
                    {field("title", t("Service the client account will order"))}
                    {field("value", t("Credit needed (USD)"), "number")}
                    {field("notes", t("Request notes"), "text", false)}
                    <p className="footnote">
                      {t("The programme's client account on this marketplace orders the student's service. Up to three requests per student.")}
                    </p>
                  </>
                );
              if (a === "account")
                return (
                  <>
                    {field("id", t("Account ID"))}
                    {field("label", t("Account label"))}
                    {choice(
                      "platform",
                      t("Controlled platform"),
                      controlledPlatforms,
                    )}
                    {field("credits", t("Available credit (USD)"), "number")}
                    <p className="footnote">
                      {t("Store credentials in your approved vault. Do not enter passwords here.")}
                    </p>
                  </>
                );
              if (a === "reserve_account")
                return (
                  <>
                    {choice(
                      "request",
                      t("Account request"),
                      (d.requests || [])
                        .filter((r: Row) => r.status === "Submitted")
                        .map((r: Row) => ({
                          value: r.id,
                          label: name(r.student_id) + " · " + r.task,
                        })),
                    )}
                    {(() => {
                      const request = (d.requests || []).find((r: Row) => r.id === form.request);
                      const fits = (d.accounts || []).filter(
                        (c: Row) =>
                          c.status === "Available" &&
                          !c.active_assignment &&
                          (!request || (c.platform === request.platform && Number(c.credits) >= Number(request.value))),
                      );
                      return (
                        <>
                          {request && (
                            <div className="info-box">
                              <strong>{name(request.student_id)}</strong>
                              <small>{request.task} · {request.platform} · {t("needs")} ${request.value}</small>
                            </div>
                          )}
                          {fits.length ? (
                            choice(
                              "account",
                              t("Account that fits"),
                              fits.map((c: Row) => ({ value: c.id, label: `${c.label} · $${c.credits}` })),
                            )
                          ) : (
                            <div className="form-error">{t("No available account on this marketplace has enough credit. Add or top up an account first.")}</div>
                          )}
                        </>
                      );
                    })()}
                    <p className="footnote">
                      {t("Reservations hold one eligible account for 15 minutes and prevent a concurrent allocation from using it.")}
                    </p>
                  </>
                );
              if (a === "allocate")
                return (
                  <>
                    <div className="info-box">
                      <strong>{name(form.student_id)}</strong>
                      <span>
                        {(d.requests || []).find((r: Row) => r.id === form.request)?.task} ·{" "}
                        {(d.accounts || []).find((c: Row) => c.id === form.account)?.label || form.account}
                      </span>
                      <small>
                        {t("Complete the independent fit check before the reservation expires.")}
                      </small>
                    </div>
                    <label className="check">
                      <Checkbox
                        checked={!!form.task_fit}
                        onCheckedChange={(v) =>
                          setForm({ ...form, task_fit: v === true })
                        }
                      />
                      {t("I have reviewed and approved the task fit.")}
                    </label>
                  </>
                );
              if (a === "refund_credit")
                return (
                  <>
                    <div className="info-box">
                      <strong>{modal!.title}</strong>
                      <Badge value={modal!.status} />
                      {/* The account and the amount, not the raw IDs (25 December 2026). */}
                      <RefundSummary gig={modal!} ledger={d.creditLedger || []} accounts={d.accounts || []} />
                    </div>
                    {field("reason", t("Approved refund reason"))}
                  </>
                );
              if (a === "bulk_group_owner")
                return (
                  <>
                    <div className="info-box">
                      <strong>{(form.group_ids || []).join(", ")}</strong>
                    </div>
                    {choice(
                      "owner",
                      t("New coordinator"),
                      staff
                        .filter((u: Row) => {
                          const held = Array.isArray(u.roles) ? u.roles : JSON.parse(u.roles || "[]");
                          // A supervisor chooses within their own team.
                          const team: string[] | null = d.teamCoordinators ?? null;
                          return u.active !== false && u.active !== 0 && held.includes("Operations Coordinator") && (!team || team.includes(u.id));
                        })
                        .map((u: Row) => ({ value: u.id, label: u.name + (u.title ? " · " + t(u.title) : "") })),
                    )}
                    {field("reason", t("Reason for the change"))}
                  </>
                );
              if (a === "group_coach_remove")
                return (
                  <>
                    <div className="info-box">
                      <strong>{(form.group_ids || []).join(", ")}</strong>
                      <span>{t("Coach")} {form.coach_name}</span>
                    </div>
                    <label className="field">
                      {t("Without a coach from")}
                      <input
                        type="date"
                        required
                        value={form.from || ""}
                        min={new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" })}
                        onChange={(e) => setForm({ ...form, from: e.target.value })}
                      />
                    </label>
                    {field("reason", t("Reason for the change"))}
                  </>
                );
              if (a === "group_coach")
                return (
                  <>
                    <div className="info-box">
                      <strong>{(form.group_ids || []).join(", ")}</strong>
                    </div>
                    {choice(
                      "owner",
                      t("New coach"),
                      staff
                        .filter((u: Row) => {
                          const held = Array.isArray(u.roles) ? u.roles : JSON.parse(u.roles || "[]");
                          return u.active !== false && u.active !== 0 && held.includes("Coach");
                        })
                        .map((u: Row) => ({ value: u.id, label: u.name + (u.title ? " · " + t(u.title) : "") })),
                    )}
                    <label className="field">
                      {t("Starts from")}
                      <input
                        type="date"
                        required
                        value={form.from || ""}
                        min={new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" })}
                        onChange={(e) => setForm({ ...form, from: e.target.value })}
                      />
                    </label>
                    {mergeCheck()}
                    {field("reason", t("Reason for the change"))}
                  </>
                );
              if (a === "gig")
                return (
                  <>
                    {studentPick()}
                    {field("paid_by_account", t("Account used to pay"))}
                    <div className="form-grid">
                      {choice("platform", t("Platform"), gigPlatforms)}
                      {field("order_ref", t("Order number"))}
                    </div>
                    <div className="form-grid">
                      {field("value", t("Value"), "number")}
                      {choice("currency", t("Currency"), [
                        "USD",
                        "EGP",
                        "EUR",
                        "GBP",
                      ])}
                    </div>
                    {field("paid_on", t("Paid on"), "date")}
                    {proofField("proof_id", t("Delivery proof"))}
                    {proofField("payment_proof_id", t("Payment proof"))}
                  </>
                );
              if (a === "fx_rate")
                return (
                  <>
                    {choice("currency", t("Currency"), ["EGP", "EUR", "GBP"])}
                    {field("usd_rate", t("USD per one currency unit"), "number")}
                    {field("effective_date", t("Effective date"), "date")}
                    {field("source", t("Approved reference / publication"))}
                    <p className="footnote">
                      {t("A separate Project Operations user must approve the rate before it can affect graduation.")}
                    </p>
                  </>
                );
              if (a === "fx_rate_approve")
                return (
                  <>
                    <div className="info-box">
                      <strong>{modal!.currency} {t("→ USD")}</strong>
                      <span>
                        {modal!.usd_rate} {t("· effective")}{" "}{modal!.effective_date}
                      </span>
                      <small>{modal!.source}</small>
                    </div>
                    {field("reason", t("Approval reason"))}
                  </>
                );
              if (a === "fx_apply")
                return (
                  <>
                    <div className="info-box">
                      <strong>{t("Service")}{" "}{form.gig_id}</strong>
                      <span>{t("Currency:")}{" "}{form.currency}</span>
                    </div>
                    {choice(
                      "fx_rate_id",
                      t("Approved FX rate"),
                      (d.fxRates || [])
                        .filter(
                          (r: Row) =>
                            r.currency === form.currency &&
                            r.status === "Approved",
                        )
                        .map((r: Row) => ({
                          value: r.id,
                          label:
                            r.usd_rate +
                            " USD · " +
                            r.effective_date +
                            " · " +
                            r.source,
                        })),
                    )}
                    <p className="footnote">
                      {t("The applied USD value is calculated once from the original service value and stored with the exact approved rate.")}
                    </p>
                  </>
                );
              if (a === "gig_transition")
                return (
                  <>
                    {studentPick()}
                    <div className="info-box">
                      {t("Current step:")}{" "}<Badge value={modal?.status} />
                    </div>
                    {choice("status", t("Record next step"), [
                      "Gig Opened",
                      "Work Submitted",
                      "Delivered",
                      "Paid",
                      "Cancelled",
                      "Failed",
                    ])}
                    {choice("performed_by", t("Who performed the activity?"), [
                      "STUDENT",
                      "CLIENT",
                      "STAFF",
                    ])}
                    {field(
                      "occurred_at",
                      t("Activity date & time"),
                      "datetime-local",
                    )}
                    {proofField()}
                  </>
                );
              if (a === "evidence")
                return (
                  <>
                    {studentPick()}
                    {choice(
                      "gig_id",
                      t("Paid service"),
                      gigs
                        .filter(
                          (g) =>
                            g.student_id === form.student_id &&
                            g.status === "Paid" &&
                            !evidence.some((e) => e.gig_id === g.id),
                        )
                        .map((g) => ({
                          value: g.id,
                          label: g.title + " · " + g.currency + " " + g.value,
                        })),
                    )}
                    {choice("source", t("External source"), [
                      "WhatsApp",
                      "Email",
                      "Freelancing platform",
                      "Form",
                    ])}
                    {proofField("proof_id", t("Delivery proof"))}
                    {proofField("payment_proof_id", t("Payment proof"))}
                  </>
                );
              if (a === "review")
                return (
                  <>
                    <div className="info-box">
                      <strong>{name(modal!.student_id)}</strong>
                      <Badge value={modal!.status} />
                      <a
                        className="text-link"
                        target="_blank"
                        rel="noreferrer"
                        href={"/api/files?id=" + modal!.proof_id}
                      >
                        {t("Open submitted screenshot")}{" "}<ExternalLink size={16} />
                      </a>
                    </div>
                    {modal!.code && (
                      <div className="risk-box">
                        <div>
                          <strong>{modal!.code}</strong>
                          <p>{modal!.requirements}</p>
                        </div>
                      </div>
                    )}
                    {["Quality Review", "L3 Review"].includes(
                      modal!.status,
                    ) && (
                      <>
                        {choice(
                          "decision",
                          t("Decision"),
                          modal!.status === "L3 Review"
                            ? ["Accept", "Reject", "Final resolution"]
                            : ["Accept", "Reject", "Escalate L3"],
                        )}
                        {form.decision === "Accept" && (
                          <div className="review-checks">
                            {[
                              "Completeness",
                              "Identity",
                              "Delivery",
                              "Payment/value",
                              "Authenticity",
                              "Source consistency",
                              "Duplicate checks",
                            ].map((c) => (
                              <label className="check" key={c}>
                                <Checkbox
                                  checked={form.checklist?.includes(c)}
                                  onCheckedChange={(v) =>
                                    setForm({
                                      ...form,
                                      checklist: v
                                        ? [...(form.checklist || []), c]
                                        : form.checklist.filter(
                                            (s: string) => s !== c,
                                          ),
                                    })
                                  }
                                />
                                {t(c)}
                              </label>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                    {form.decision === "Reject" &&
                      choice(
                        "code",
                        t("Rejection code"),
                        rejectionCodes.map((c) => ({
                          value: c.slice(0, 4),
                          label: c,
                        })),
                      )}
                    {modal!.status === "Accepted" &&
                      choice("decision", t("Controlled reopening"), ["Reopen"])}

                    {field("notes", t("Decision notes / correction requirements"))}
                  </>
                );
              if (a === "service_qc_review")
                return (
                  <>
                    <div className="info-box">
                      <strong>{modal!.student_name || name(modal!.student_id)}</strong>
                      <Badge value={serviceLabel(modal!.platform)} />
                      <a className="text-link" href={modal!.url} target="_blank" rel="noreferrer">
                        {t("Open submitted service")}{" "}<ExternalLink size={16} />
                      </a>
                    </div>
                    <div className="info-box">
                      <span>{t("Automatic check:")}{" "}<Badge value={modal!.auto_status} /></span>
                      <small>{modal!.platform} {t("· revision")}{" "}{modal!.revision}</small>
                    </div>
                    {(() => {
                      try {
                        const automatic = JSON.parse(modal!.auto_result || "{}");
                        return <div className="info-box"><strong>{checkText(automatic.message)}</strong>{(automatic.checks || []).map((check: string) => <small key={check}>{checkText(check)}</small>)}</div>;
                      } catch { return null; }
                    })()}
                    {/* Nothing is chosen for the reviewer (25 December 2026): an approval is final, so it is a deliberate pick. */}
                    {choice("decision", t("Review decision"), [
                      { value: "Lock", label: t("Approve (final)") },
                      { value: "Needs Correction", label: t("Reject and send back") },
                    ])}
                    {!form.decision && <p className="footnote">{t("Choose Approve (final) or Reject and send back first. Nothing is chosen for you.")}</p>}
                    {form.decision === "Needs Correction" && (
                      <Pick
                        label={t("Correction template")}
                        value=""
                        onChange={(comment) => setForm({ ...form, comment })}
                        options={[
                          { value: t("The link does not open the submitted service page. Send the direct public service URL."), label: t("Direct link required") },
                          { value: t("The service owner could not be matched to your student record. Confirm the seller profile and resubmit."), label: t("Owner mismatch") },
                          { value: t("The service is unavailable, paused or deleted. Submit an active public service."), label: t("Service unavailable") },
                          { value: t("The service category or title does not match your assigned track. Submit a track-relevant service."), label: t("Track mismatch") },
                          { value: t("The service price is outside the allowed range. Set the starting price between $3 and $7, then submit the link again."), label: t("Price mismatch ($3–$7)") },
                        ]}
                      />
                    )}
                    {field("comment", form.decision === "Needs Correction" ? t("Why it is rejected (the student sees this)") : t("Comment"), "text", form.decision === "Needs Correction")}
                    <p className="footnote">
                      {t("Approve only when the service page is active, correct, track-relevant and belongs to the student. An approved link is final. A rejected link goes back to the student with your comment, and the updated link returns to you for review.")}
                    </p>
                  </>
                );
              if (a === "case")
                return (
                  <>
                    {studentPick()}
                    {field("title", t("Case title"))}
                    {choice("type", t("Case type"), [
                      "Student",
                      "Account",
                      "Gig",
                      "Payment",
                      "Evidence",
                      "Quality",
                      "Technical",
                      "System",
                    ])}
                    {choice("severity", t("Severity"), [
                      "S1 Critical",
                      "S2 High",
                      "S3 Standard",
                      "S4 Low",
                    ])}
                    {field("notes", t("Comment: what happened"))}
                    {ownerLine()}
                    {field("due", t("Due date"), "datetime-local")}
                    <p className="footnote">{t("Coach Operations is notified of every new case.")}</p>
                  </>
                );
              if (a === "case_transition")
                return (
                  <>
                    <div className="info-box">
                      {modal!.title}
                      <Badge value={modal!.status} />
                    </div>
                    {choice("status", t("Next case stage"), [
                      "Triaged",
                      "Assigned",
                      "In Progress",
                      "Waiting",
                      "Resolved",
                      "Verified",
                      "Closed",
                    ])}
                    {field("resolution", t("Resolution"), "text", false)}
                    {field("root_cause", t("Root cause"), "text", false)}
                    {field("prevention", t("Preventive action"), "text", false)}
                  </>
                );
              if (a === "engagement")
                return (
                  <>
                    {studentPick()}
                    {choice("status", t("Operational engagement"), [
                      "Active",
                      "At Risk",
                      "Critical",
                      "Unresponsive",
                    ])}
                    {field("reason", t("Reason for confirmation or override"))}
                  </>
                );
              if (a === "student_services_submit")
                return (
                  <>
                    <div className="info-box">
                      <strong>{form.student_name}</strong>
                      <span>
                        {t("Paste the student's new links, one per line. The links they already sent stay as they are. The same checks as the student's own page apply, the links go to a quality reviewer, and you are recorded as the one who sent them.")}
                      </span>
                    </div>
                    <label className="field">
                      {t("Service links")}
                      <textarea
                        required
                        rows={5}
                        dir="ltr"
                        value={form.links || ""}
                        onChange={(e) => setForm({ ...form, links: e.target.value })}
                        style={{ border: "1px solid #dae2ef", borderRadius: 6, padding: "9px 11px", font: "inherit", fontSize: 13 }}
                      />
                    </label>
                  </>
                );
              if (a === "account_order_status" || a === "account_service_status")
                return (
                  <>
                    <div className="account-summary">
                      <div>
                        <strong>{form.student_name}</strong>
                        <small>{form.account_label}</small>
                      </div>
                    </div>
                    <p className="footnote">
                      {form.status === "Done"
                        ? t("The work is delivered. Upload the proof next.")
                        : form.status === "Proof Uploaded"
                          ? keepsAccounts
                            ? t("This finishes the order. You can put it back to Done afterwards with Take the POH back. A screenshot of the proof is optional.")
                            : t("This finishes the order. Only the people who keep the accounts can put it back to Done. A screenshot of the proof is optional.")
                          : form.status === "Cancelled"
                            ? t("The order is cancelled. Say why.")
                            : t("The order goes back to In progress.")}
                    </p>
                    {form.status === "Proof Uploaded" && proofField("proof_id", t("Proof"))}
                    {field("note", form.status === "Cancelled" ? t("Why it was cancelled") : t("Note"), "text", form.status === "Cancelled")}
                  </>
                );
              if (a === "student_signin_reset")
                return (
                  <p className="footnote">
                    {t("{v0} will sign in again with {v1} and their national ID as the password. Their current password stops working. Tell the student once it is done.", { v0: modal!.student_name, v1: modal!.email })}
                  </p>
                );
              if (a === "student_revoke")
                return (
                  <>
                    <div className="info-box">
                      <strong>{form.student_name}</strong>
                      <span>
                        {form.restore
                          ? t("The student comes back for everyone, in the state they were in before.")
                          : t("The student disappears for everyone except administrators and Taha: lists, quality review, feedback and search. Their reviews still to do go back to the pool. You can restore them later.")}
                      </span>
                    </div>
                    {field("reason", t("Reason"))}
                  </>
                );
              if (a === "lifecycle")
                return (
                  <>
                    {studentPick()}
                    {choice("status", t("Lifecycle status"), [
                      "Active",
                      "Paused",
                      "Transferred",
                      "Withdrawn",
                      "Removed",
                      "Graduate Closed",
                      "Non-Graduate Closed",
                    ])}
                    {field("reason", t("Lifecycle decision reason"))}
                    <p className="footnote">
                      {t("Closure is blocked while open actions or cases remain. Graduate closure also requires a calculated qualifying result.")}
                    </p>
                  </>
                );
              if (a === "staff")
                return (
                  <>
                    {field("name", t("Staff name"))}
                    {field("email", t("Staff email"), "email")}
                    {field("national_id", t("National ID (their first password)"), "text", false)}
                    {field("phone", t("Phone number"), "text", false)}
                    <div className="form-grid">
                      {field("title", t("Title"), "text", false)}
                      {choice("team", t("Team"), [
                        { value: "", label: t("No team") },
                        { value: "Target Team", label: t("Target Team") },
                        { value: "Service Team", label: t("Service Team") },
                      ], false)}
                    </div>
                    <div className="review-checks">
                      {roles.map((r) => (
                        <label className="check" key={r} title={r}>
                          <Checkbox
                            checked={form.roles?.includes(r) || false}
                            onCheckedChange={(v) =>
                              setForm({
                                ...form,
                                roles: v
                                  ? [...(form.roles || []), r]
                                  : (form.roles || []).filter(
                                      (k: string) => k !== r,
                                    ),
                              })
                            }
                          />
                          {r}
                        </label>
                      ))}
                    </div>
                    {choice("active", t("Access"), ["Active", "Withdrawn"])}
                    {choice("reset_sign_in", t("Sign-in"), ["Leave their password alone", "Reset to the national ID"], false)}
                    {field("reason", t("Access change reason"))}
                    <p className="footnote">
                      {t("A new person can sign in with their email address and their national ID as the first password, exactly as students do, and should change it on their first visit. Resetting puts somebody who has forgotten theirs back to that same national ID. Withdrawing access stops them signing in and takes them out of the list a group can be handed to. Their history stays.")}
                    </p>
                  </>
                );
              if (a === "milestone")
                return (
                  <>
                    {studentPick()}
                    {field(
                      "milestone",
                      t("Completed journey milestone (0–8)"),
                      "number",
                    )}
                  </>
                );
              if (a === "task_bank")
                return (
                  <>
                    {field("track", t("Technical track"))}
                    {field("title", t("Approved controlled task"))}
                    {choice(
                      "platform",
                      t("Controlled platform"),
                      controlledPlatforms,
                    )}
                    {field("value", t("Approved value (USD)"), "number")}
                  </>
                );
              if (a === "group_gate")
                return (
                  <>
                    {choice(
                      "group_id",
                      t("Group"),
                      groups.map((g) => ({
                        value: g.id,
                        label: g.id + " · " + g.name,
                      })),
                    )}
                    {field("week", t("Group-relative week"), "number")}
                    {choice("check_key", t("Checkpoint"), weeklyGateChecks)}
                    {choice("status", t("Checkpoint status"), [
                      "Pending",
                      "Complete",
                      "Exception",
                    ])}
                    {ownerLine()}
                    {field("due", t("Checkpoint due"), "datetime-local")}
                  </>
                );
              if (a === "transfer")
                return (
                  <>
                    {studentPick()}
                    {choice(
                      "group_id",
                      t("Destination group"),
                      groups.map((g) => ({
                        value: g.id,
                        label: g.id + " · " + g.name,
                      })),
                    )}
                    {field("reason", t("Transfer reason"))}
                  </>
                );
              if (a === "policy" || a === "policy_edit")
                return (
                  <>
                    {a === "policy" && field("name", t("Policy version name"))}
                    <div className="form-grid">
                      {Object.entries(baselinePolicy).filter(([key]) => key !== "industrySessionCount").map(
                        ([key, defaultValue]) => (
                          <label className="field" key={key}>
                            {t(
                              policyLabels[key] || key,
                            )}
                            <input
                              required
                              type="number"
                              min="0.01"
                              step={
                                key.startsWith("milestoneWeek") ||
                                [
                                  "failedAttempts",
                                  "failedWindowDays",
                                  "gigCount",
                                  "journeyDelayedLag",
                                  "journeyCriticalLag",
                                  "regularSessionCount",
                                  "industrySessionCount",
                                  "sessionMinutes",
                                ].includes(key)
                                  ? "1"
                                  : "any"
                              }
                              value={form.config?.[key] ?? defaultValue}
                              onChange={(e) =>
                                setForm({
                                  ...form,
                                  config: {
                                    ...form.config,
                                    [key]: Number(e.target.value),
                                  },
                                })
                              }
                            />
                          </label>
                        ),
                      )}
                    </div>
                    {field("reason", t("Change reason"))}
                    <p className="footnote">
                      {t("Approval requires a separate Project Operations user. Existing groups keep their applied policy.")}
                    </p>
                  </>
                );
              if (a === "policy_transition")
                return (
                  <>
                    {choice("status", t("Next policy stage"), [
                      "Reviewed",
                      "Approved",
                      "Effective",
                      "Superseded",
                    ])}
                    {field("reason", t("Decision reason"))}
                  </>
                );
              if (a === "account_coordinator") {
                const chosen: string[] = form.account_ids || [];
                return (
                  <>
                    <p className="footnote">
                      {chosen.length === 1
                        ? (d.accounts || []).find((c: Row) => c.id === chosen[0])?.label
                        : t("{v0} accounts", { v0: chosen.length })}
                    </p>
                    {/* The bulk assign says which of the accounts shown it changes (25 December 2026). */}
                    {Number(modal?.shown) > chosen.length && (
                      <p className="footnote">
                        <Phrase spec={{ key: "Only the accounts whose first place has no student are assigned: {v0} of the {v1} shown. The others keep their coordinator.", values: { v0: chosen.length, v1: Number(modal?.shown) } }} />
                      </p>
                    )}
                    {form.slot === "second" && (
                      <p className="footnote">{t("A second coordinator shares the account with the first: both see it and can open its sign-in.")}</p>
                    )}
                    {choice(
                      "coordinator_id",
                      form.slot === "second" ? t("Second coordinator") : t("Coordinator"),
                      [
                        { value: "", label: form.slot === "second" ? t("No second coordinator") : t("Nobody (unassign)") },
                        ...staff
                          .filter((u: Row) => {
                            const held = Array.isArray(u.roles) ? u.roles : JSON.parse(u.roles || "[]");
                            // A supervisor chooses within their own team.
                            const team: string[] | null = d.teamCoordinators ?? null;
                            return u.active !== false && u.active !== 0 && held.includes("Operations Coordinator") && (!team || team.includes(u.id));
                          })
                          .map((u: Row) => ({ value: u.id, label: u.name })),
                      ],
                      false,
                    )}
                  </>
                );
              }
              if (a === "account_credit_change") {
                const acc = (d.accounts || []).find((c: Row) => c.id === form.id);
                const now = Number(acc?.credits || 0);
                const change = Math.round((Number(form.amount) - now) * 100) / 100;
                return (
                  <>
                    <div className="account-summary">
                      <div>
                        <strong>{acc?.label}</strong>
                        <small>{acc?.id} · {acc?.platform}</small>
                      </div>
                      <Badge value={acc?.status} />
                      <span className="account-credit">{"$" + now.toLocaleString("en-US", { maximumFractionDigits: 2 })}<small>{t("credit now")}</small></span>
                    </div>
                    {field("amount", t("Amount now in the account (USD)"), "number")}
                    {field("reason", t("Why the amount is being changed"))}
                    {form.amount !== "" && form.amount !== undefined && Number.isFinite(change) && change !== 0 && (
                      <p className="footnote">
                        <Phrase spec={{ key: "This changes the amount by {v0}", values: { v0: signedUsd(change) } }} />
                      </p>
                    )}
                    <p className="footnote">{t("It is recorded in the credit history as a correction, with the reason. A top-up or payment adds credit; this sets the amount the account really holds, down as well as up.")}</p>
                  </>
                );
              }
              if (a === "account_topup") {
                const acc = (d.accounts || []).find((c: Row) => c.id === form.id);
                return (
                  <>
                    {modal!.id ? (
                      <div className="account-summary">
                        <div>
                          <strong>{acc?.label}</strong>
                          <small>{acc?.id} · {acc?.platform}</small>
                        </div>
                        <Badge value={acc?.status} />
                        <span className="account-credit">{"$" + Number(acc?.credits || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })}<small>{t("credit now")}</small></span>
                      </div>
                    ) : (
                      choice(
                        "id",
                        t("Account"),
                        (d.accounts || [])
                          .filter((c: Row) => c.status !== "Retired")
                          .map((c: Row) => ({ value: c.id, label: `${c.label} · ${c.platform} · $${c.credits}` })),
                      )
                    )}
                    {choice("kind", t("What is it"), [
                      { value: "Top-up", label: t("Top-up") },
                      { value: "Payment", label: t("Payment into the account") },
                    ])}
                    {field("amount", form.kind === "Payment" ? t("Amount paid (USD)") : t("Top-up amount (USD)"), "number")}
                    {form.kind === "Payment" && field("paid_on", t("Paid on"), "date")}
                    {form.kind === "Payment" &&
                      choice("method", t("Paid by"), paymentMethods.map((v) => ({ value: v, label: t(v) })))}
                    {field("reference", t("Receipt or transfer reference"))}
                    {field("note", t("Note"), "text", false)}
                    {acc && Number(form.amount) > 0 && (
                      <p className="footnote">
                        {t("Credit after this top-up: {v0}", { v0: "$" + (Number(acc.credits || 0) + Number(form.amount)).toLocaleString("en-US", { maximumFractionDigits: 2 }) })}
                      </p>
                    )}
                  </>
                );
              }
              if (a === "group_whatsapp")
              {
                // Taken as a phone pastes it: the invite is found in the text
                // (extra words, "?mode=…", invisible marks) and shown clean.
                const clean = whatsappInvite(form.whatsapp_link);
                return (
                  <>
                    <label className="field">
                      {t("WhatsApp group link")}
                      <input
                        type="text"
                        dir="ltr"
                        inputMode="url"
                        autoComplete="off"
                        value={form.whatsapp_link || ""}
                        onChange={(e) => setForm({ ...form, whatsapp_link: e.target.value })}
                        placeholder="https://chat.whatsapp.com/…"
                      />
                    </label>
                    {String(form.whatsapp_link || "").trim() ? (
                      clean ? (
                        <p className="footnote" dir="auto">{t("Will be saved as:")} <bdi dir="ltr">{clean}</bdi></p>
                      ) : (
                        <p className="form-error" role="alert">{t("No WhatsApp group link found in what you pasted.")}</p>
                      )
                    ) : (
                      <p className="footnote">{t("Leave it empty to remove the link.")}</p>
                    )}
                  </>
                );
              }
              if (a === "account_problem") {
                return (
                  <>
                    <div className="account-summary">
                      <div>
                        <strong>{modal!.label}</strong>
                        <small>{modal!.platform}</small>
                      </div>
                      <Badge value={modal!.status} />
                    </div>
                    {choice("problem", t("What is wrong"), accountProblems.map((v) => ({ value: v, label: t(v) })))}
                    {field("note", t("What happened"))}
                    <p className="footnote">
                      {keepsAccounts
                        ? t("The account is marked as not working, and its status changes with it: not working becomes Access Issue, revoked becomes Blocked, any other problem Under Review. Its students keep their places until the assignment is removed.")
                        : t("The people who keep the accounts are told at once. Its students keep their places until the assignment is removed.")}
                    </p>
                  </>
                );
              }
              if (a === "account_state") {
                return (
                  <>
                    <div className="account-summary">
                      <div>
                        <strong>{modal!.label}</strong>
                        <small>{modal!.platform}</small>
                      </div>
                    </div>
                    {choice("state", t("The account is"), ["In use", "Not used yet", "Needs a new account", "Does not work"].map((v) => ({ value: v, label: t(v) })))}
                    {field("note", t("Comment"), "text", ["Needs a new account", "Does not work"].includes(form.state))}
                    <p className="footnote">{t("Needs a new account and Does not work reach the people who keep the accounts.")}</p>
                  </>
                );
              }
              if (a === "account_assign") {
                // Service Team students; the services offered are the chosen student's approved ones.
                const pool = students.filter((s) => groups.find((g) => g.id === s.group_id)?.supervisor_team === "Service Team" && s.lifecycle === "Active");
                const theirLinks = serviceLinks.filter((l) => l.student_id === form.key_student && l.qc_status === "Locked");
                if (!serviceListsReady) return <p className="footnote">{t("Loading the service links…")}</p>;
                return (
                  <>
                    <div className="account-summary">
                      <div>
                        <strong>{modal!.label}</strong>
                        <small>{modal!.platform}</small>
                      </div>
                    </div>
                    <label className="field">
                      {t("Student")}
                      <SearchableSelect
                        label={t("Student")}
                        value={form.key_student || ""}
                        placeholder={t("No student")}
                        onChange={(v) => setForm({ ...form, key_student: v || "", service_link_id: "", coordinator_id: v ? students.find((s) => s.id === v)?.coordinator || form.coordinator_id : form.coordinator_id })}
                        options={[{ value: "", label: t("No student") }, ...pool.map((s) => ({ value: s.id, label: `${s.name} · ${s.id} · ${groupLabel(s.group_id, t)}` }))]}
                      />
                    </label>
                    {form.key_student && (
                      <label className="field">
                        {t("Service")}
                        <Pick
                          bare
                          label={t("Service")}
                          value={form.service_link_id || ""}
                          onChange={(v) => setForm({ ...form, service_link_id: v })}
                          options={[{ value: "", label: t("Not tied to one service") }, ...theirLinks.map((l) => ({ value: l.id, label: `${l.platform} · ${t("service {v0}", { v0: l.slot })}` }))]}
                        />
                      </label>
                    )}
                    <label className="field">
                      {t("Coordinator")}
                      <SearchableSelect
                        label={t("Coordinator")}
                        value={form.coordinator_id || ""}
                        placeholder={t("No coordinator")}
                        onChange={(v) => setForm({ ...form, coordinator_id: v || "" })}
                        options={[{ value: "", label: t("No coordinator") }, ...staff.filter((s: Row) => !(s.active === 0 || s.active === false) && heldRoles(s).includes("Operations Coordinator")).map((s: Row) => ({ value: s.id, label: s.name }))]}
                      />
                    </label>
                    <p className="footnote">{t("A student holds three accounts at most, each a different one, and an account buys from two students at most. Choosing a student fills in their coordinator; you can change it.")}</p>
                  </>
                );
              }
              if (a === "account_students") {
                // Both students at once (16 November 2026): the service groups' active students and each one's approved services.
                const pool = students.filter((s) => s.lifecycle === "Active" && buysServices(s.group_id));
                const servicesOf = (id: string) => serviceLinks.filter((l) => l.student_id === id && l.qc_status === "Locked");
                if (!serviceListsReady) return <p className="footnote">{t("Loading the service links…")}</p>;
                // A student not on gigs yet has no approved service; Project Operations link them as the first student all the same (17 November 2026).
                const studentPick = (key: string, serviceKey: string, label: string, first = false) => (
                  <>
                    <label className="field">
                      {label}
                      <SearchableSelect
                        label={label}
                        value={form[key] || ""}
                        placeholder={t("No student")}
                        onChange={(v) => setForm({ ...form, [key]: v || "", [serviceKey]: "" })}
                        options={[{ value: "", label: t("No student") }, ...pool.map((s) => ({ value: s.id, label: `${s.name} · ${s.id} · ${groupLabel(s.group_id, t)}${servicesOf(s.id).length ? "" : " · " + t("no approved service yet")}` }))]}
                      />
                    </label>
                    {form[key] && (
                      <label className="field">
                        {t("Service")}
                        <Pick
                          bare
                          label={t("Service")}
                          value={form[serviceKey] || ""}
                          onChange={(v) => setForm({ ...form, [serviceKey]: v })}
                          options={[{ value: "", label: first && !servicesOf(form[key]).length ? t("No service yet: the account is kept for the student") : t("Choose the service") }, ...servicesOf(form[key]).map((l) => ({ value: l.id, label: `${l.platform} · ${t("service {v0}", { v0: l.slot })}` }))]}
                        />
                      </label>
                    )}
                  </>
                );
                return (
                  <>
                    <div className="account-summary">
                      <div>
                        <strong>{modal!.label}</strong>
                        <small>{modal!.platform}</small>
                      </div>
                    </div>
                    {studentPick("student_id", "service_link_id", t("First student"), true)}
                    {studentPick("student_2_id", "service_2_id", t("Second student"))}
                    <p className="footnote">{t("A student who is not on gigs yet can be the first student without a service: the account is kept for them and takes their first approved service. A second student needs one.")}</p>
                    <p className="footnote">{t("Both students are saved together, each with the service the account buys, and each student's group coordinator works them on the account. Two students of the same job profile never share an account. Leave the second empty to take the second student off, or both empty to free the account.")}</p>
                  </>
                );
              }
              if (a === "account_coordinators") {
                const coordinators = [
                  { value: "", label: t("No coordinator") },
                  ...staff
                    .filter((u: Row) => {
                      const team: string[] | null = d.teamCoordinators ?? null;
                      return u.active !== false && u.active !== 0 && heldRoles(u).includes("Operations Coordinator") && (!team || team.includes(u.id));
                    })
                    .map((u: Row) => ({ value: u.id, label: u.name })),
                ];
                return (
                  <>
                    <div className="account-summary">
                      <div>
                        <strong>{modal!.label}</strong>
                        <small>{modal!.platform}</small>
                      </div>
                    </div>
                    {choice("coordinator_id", t("First coordinator"), coordinators, false)}
                    {choice("coordinator_2_id", t("Second coordinator"), coordinators, false)}
                    <p className="footnote">{t("Both coordinators are saved together; choose No coordinator to take one off. A student's own group coordinator still works them, whoever is written here.")}</p>
                  </>
                );
              }
              if (a === "account_unlock") {
                return (
                  <>
                    <div className="account-summary">
                      <div>
                        <strong>{modal!.label}</strong>
                        <small>{modal!.platform} · {name(modal!.key_student)}</small>
                      </div>
                    </div>
                    <p className="footnote">{t("The account is no longer this student's and becomes free; its coordinator stays. The student is linked to another account the next time one of their services is approved.")}</p>
                    {field("reason", t("Why it is being released"))}
                  </>
                );
              }
              if (a === "account_status") {
                // The same moves the server allows from each state.
                const flow: Record<string, string[]> = {
                  Available: ["Blocked", "Access Issue", "Funding Block", "Under Review", "Retired"],
                  Assigned: ["Cooldown", "Blocked", "Access Issue", "Under Review"],
                  Cooldown: ["Available", "Blocked", "Retired"],
                  Blocked: ["Available", "Under Review", "Retired"],
                  "Access Issue": ["Available", "Under Review", "Retired"],
                  "Funding Block": ["Available", "Under Review", "Retired"],
                  "Under Review": ["Available", "Blocked", "Retired"],
                  Locked: ["Available", "Retired"],
                };
                const moves = flow[modal!.status] || [];
                return (
                  <>
                    <div className="account-summary">
                      <div>
                        <strong>{modal!.label}</strong>
                        <small>{modal!.id} · {modal!.platform}</small>
                      </div>
                      <Badge value={modal!.status} />
                      <span className="account-credit">{"$" + Number(modal!.credits || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })}<small>{t("available credit")}</small></span>
                    </div>
                    {moves.length ? (
                      <>
                        {choice("status", t("Move the account to"), moves.map((m) => ({ value: m, label: m === "Available" && ["Blocked", "Access Issue", "Funding Block"].includes(modal!.status) ? t("Available (unblock)") : t(m) })))}
                        {form.status === "Retired" && (
                          <p className="footnote">{t("A retired account is taken off its coordinators and its students; their services are left free for another account. Its past orders stay in the history.")}</p>
                        )}
                        {field("reason", t("Reason"))}
                      </>
                    ) : (
                      <p className="footnote">{t("This account cannot change state.")}</p>
                    )}
                  </>
                );
              }
              // The sign-in on its own, from the account's menu (25 December 2026);
              // it used to be folded inside the state change above.
              if (a === "account_signin")
                return (
                  <>
                    <div className="account-summary">
                      <div>
                        <strong dir="ltr">{modal!.label}</strong>
                        <small>{modal!.platform}</small>
                      </div>
                      <Badge value={modal!.status} />
                    </div>
                    <AccountSignIn account={modal!.id} canStore={keepsAccounts} showReference={can(user.roles, ["Operations Systems / Admin"])} />
                  </>
                );
              return field("reason", t("Reason"));
            })()}
            {formError && (
              <div className="form-error" role="alert">
                {t(formError)}
              </div>
            )}
            <div className="form-footer">
              <span>
                <LockKeyhole size={13} /> {t("Recorded in audit history")}
              </span>
              <button
                type="button"
                className="small-btn"
                onClick={() => setModal(null)}
              >
                {modal?.action === "account_signin" ? t("Close") : t("Cancel")}
              </button>
              {/* The sign-in panel saves on its own buttons; a money action's button names the action and the amount (25 December 2026). */}
              {modal?.action !== "account_signin" && (
              <button className="primary" type="submit" disabled={busy}>
                {busy
                  ? t("Saving…")
                  : modal?.action === "review"
                    ? t("Save review")
                    : <MoneySubmit spec={moneySubmitLabel(modal?.action, form, { modal, accounts: d.accounts, ledger: d.creditLedger, nameOf: owner })} fallback={t("Save record")} />}
              </button>
              )}
            </div>
          </form>
        </DialogContent>
      </Dialog>
      <Sheet open={notifications} onOpenChange={setNotifications}>
        <SheetContent className="notifications overflow-y-auto" side={dir === "rtl" ? "left" : "right"}>
          <SheetHeader>
            <SheetTitle>{t("Action notifications")}</SheetTitle>
            <SheetDescription>
              {t("Your assigned alerts, including read history.")}
            </SheetDescription>
          </SheetHeader>
          <NotificationCenter
            onStudent={(id) => {
              setNotifications(false);
              setSelected(students.find((s) => s.id === id) || null);
            }}
          />
        </SheetContent>
      </Sheet>
      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent className="sm:max-w-[780px] max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t("Spreadsheet import")}</DialogTitle>
            <DialogDescription>
              {t("Template → upload → validation → confirm → reconciliation")}
            </DialogDescription>
          </DialogHeader>
          <div className="filter-row">
            <Pick
              label={t("What the sheet does")}
              value={importMode === "update" ? "Update existing records" : "Add new records"}
              onChange={(v) => {
                const mode = v.startsWith("Update") ? "update" : "create";
                setImportMode(mode);
                if (mode === "update" && !updatableModules.includes(importModule))
                  setImportModule("students");
                setPreview(null);
                setImportRows([]);
                setSheetHeaders([]);
              }}
              options={["Add new records", "Update existing records"]}
            />
          </div>
          <p className="footnote">
            {importMode === "update"
              ? t("Rows are matched on the national ID, or on another identifier you choose; up to 5,000 rows per upload. Only the columns you map change, empty cells keep the stored value, and the mapping can be remembered for the next time this sheet arrives. Group moves, lifecycle, engagement and account status stay with their own actions.")
              : t("Every row creates a record through the same workflow rules as the forms (up to 1,000 rows per upload). Rows whose ID already exists are rejected; use update mode to change them.")}
          </p>
          <Pick
            label={t("Import module")}
            value={importModule}
            onChange={(v) => {
              setImportModule(v);
              setPreview(null);
              setImportRows([]);
              setSheetHeaders([]);
            }}
            options={(importMode === "update" ? updatableModules : creatableImportKinds).map((m) => ({ value: m, label: t(importKinds[m] || m) }))}
          />
          <div className="import-tools">
            <button
              className="small-btn"
              onClick={() => {
                if (importMode === "update") {
                  // The current data is the template: edit it and upload it back.
                  window.location.href = "/api/export?module=" + importModule + "&format=xlsx";
                  return;
                }
                const templates: Row = {
                  staff: {
                    name: "Example Coordinator",
                    email: "name@example.com",
                    roles: "Operations Coordinator",
                    title: "Operations Coordinator",
                    team: "Service Team",
                    national_id: "29001011234567",
                    phone: "01000000000",
                    active: "active",
                    reason: "Round 5 staffing",
                  },
                  students: {
                    id: "S20001",
                    name: "Example student",
                    group_id: "G101",
                    email: "",
                    phone: "",
                  },
                  groups: {
                    id: "G201",
                    name: "Example group",
                    track: "Web Development",
                    provider: "Career180",
                    coordinator: staff[0]?.id,
                    supervisor: staff[0]?.id,
                    coach: staff[0]?.id,
                    pathway: "Outcome",
                    delivery_model: "Regular",
                    start_date: today(),
                  },
                  contacts: {
                    student_id: "S10001",
                    channel: "WhatsApp",
                    outcome: "Responded",
                    occurred_at: new Date().toISOString(),
                    proof_id: "",
                    next_action: "Follow up",
                    owner: staff[0]?.id,
                    due: new Date(Date.now() + 86400000).toISOString(),
                    notes: "",
                  },
                  tasks: {
                    student_id: "S10001",
                    title: t("Follow up"),
                    owner: staff[0]?.id,
                    due: new Date(Date.now() + 86400000).toISOString(),
                    category: "Follow-up",
                    priority: "Normal",
                  },
                  sessions: {
                    id: "SES-new",
                    group_id: "G101",
                    coach_id: "staff-coach",
                    title: t("Coaching session"),
                    starts_at: new Date().toISOString(),
                    week: 1,
                    duration_minutes: 180,
                  },
                  attendance: {
                    session_id: d.sessions?.[0]?.id,
                    student_id: "S10001",
                    status: "Present",
                    source: "Spreadsheet",
                  },
                  task_bank: {
                    id: "TB-new",
                    track: "Graphic Design",
                    title: t("Approved design service"),
                    platform: "Khamsat",
                    value: 5,
                  },
                  accounts: {
                    id: "ACC-new",
                    label: t("Client workspace"),
                    platform: "Khamsat",
                    credits: 50,
                  },
                  requests: {
                    student_id: "S10001",
                    platform: "Khamsat",
                    title: t("Logo design order"),
                    value: 25,
                    task_bank_id: "",
                    notes: "",
                  },
                  cases: {
                    student_id: "S10001",
                    title: t("Delivery blocker"),
                    type: "Student",
                    severity: "S3 Standard",
                    owner: staff[0]?.id,
                    due: new Date(Date.now() + 86400000).toISOString(),
                  },
                  applications: {
                    id: "APP-new",
                    external_ref: "MIN-R5-new",
                    name: "Example applicant",
                    email: "",
                    phone: "",
                    preferred_track: "Web Development",
                    source: "Ministry intake",
                    consent_ref: "",
                    owner: staff[0]?.id,
                    submitted_at: new Date().toISOString(),
                  },
                  assessments: {
                    id: "ASM-new",
                    group_id: "G101",
                    title: t("Final readiness"),
                    type: "Final",
                    max_score: 100,
                    pass_score: 60,
                    due_at: new Date(Date.now() + 7 * 86400000).toISOString(),
                  },
                  assessment_results: {
                    id: "ASR-new",
                    assessment_id: "ASM-new",
                    student_id: "S10001",
                    score: 80,
                    evidence_id: "",
                    notes: "",
                  },
                  withdrawals: {
                    id: "WD-new",
                    student_id: "S10001",
                    ministry_reference: "MIN-WD-new",
                    decision: "Approved",
                    decided_at: today(),
                    reason: "",
                  },
                  post_program_outcomes: {
                    id: "OUT-new",
                    student_id: "S10001",
                    type: "Employment",
                    organization: "",
                    title: t("Role title"),
                    value: "",
                    currency: "",
                    status: "Reported",
                    proof_id: "",
                    follow_up_at: new Date(
                      Date.now() + 30 * 86400000,
                    ).toISOString(),
                    owner: staff[0]?.id,
                  },
                };
                // A kind with no template has nothing to download: say so
                // rather than hand the workbook writer an empty row.
                if (!templates[importModule]) {
                  toast.error(t("There is no template for this kind of record. Choose another kind."));
                  return;
                }
                saveBlob(
                  toXLSX([templates[importModule]]),
                  "depi-" + importModule + "-template.xlsx",
                  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                );
              }}
            >
              <Download size={16} />{" "}
              {importMode === "update" ? t("Download current data (Excel)") : t("Download XLSX template")}
            </button>
            <label className="small-btn">
              <Upload size={16} /> {t("Upload XLSX / CSV")}
              <input
                className="sr-only"
                type="file"
                accept=".csv,.xlsx"
                onChange={async (e) => {
                  try {
                    if (!e.target.files?.[0]) return;
                    setBusy(true);
                    const file = e.target.files[0];
                    const rows = await readSheet(file, importModule);
                    setImportRows(rows);
                    setImportId(crypto.randomUUID());
                    setPreview(null);
                    if (importMode !== "update") {
                      setSheetHeaders([]);
                      const r = await fetch("/api/import", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ module: importModule, rows, mode: importMode }),
                      });
                      const v = await r.json();
                      if (v.error) throw Error(v.error);
                      setPreview(v);
                      return;
                    }
                    // A sheet from another source keeps its own headings. The
                    // application proposes which heading fills which field and
                    // which one identifies the student; nothing is checked
                    // against the database until that is confirmed.
                    const meta = await (await fetch("/api/import?module=" + importModule, { cache: "no-store" })).json();
                    if (meta.error) throw Error(meta.error);
                    const headers = Array.from(new Set(rows.flatMap((row: Row) => Object.keys(row))));
                    const allowed = [...(meta.keys || []), ...(meta.fields || [])];
                    const guessed = guessMapping(headers, allowed);
                    const keyColumn = guessKeyColumn(headers, rows, guessed);
                    if (keyColumn && !guessed[keyColumn]) guessed[keyColumn] = "national_id";
                    setSheetHeaders(headers);
                    setMappingFields(meta.fields || []);
                    setMappingKeys(meta.keys || []);
                    setSavedMappings(meta.mappings || []);
                    setImportMapping(guessed);
                    setMappingName(file.name.replace(/\.[^.]+$/, ""));
                    const mappedFields = Object.values(guessed);
                    setImportKey(
                      (keyColumn && guessed[keyColumn]) ||
                        (meta.keys || []).find((k: string) => mappedFields.includes(k)) ||
                        "national_id",
                    );
                  } catch (e: any) {
                    toast.error(e.message);
                  } finally {
                    setBusy(false);
                  }
                }}
              />
            </label>
          </div>
          {importMode === "update" && sheetHeaders.length > 0 && (
            <div className="mapping-step">
              <div className="info-box">
                <strong>{t("{v0} columns · {v1} rows read", { v0: sheetHeaders.length, v1: importRows.length })}</strong>
                <span>{t("Say which column fills which field. Unmapped columns are ignored.")}</span>
              </div>
              {savedMappings.length > 0 && (
                <Pick
                  label={t("Saved mapping")}
                  value=""
                  onChange={(name) => {
                    const saved = savedMappings.find((m: Row) => m.name === name);
                    if (!saved) return;
                    setImportMapping({ ...saved.mapping });
                    setImportKey(saved.key_field);
                    setMappingName(saved.name);
                    toast.success("Loaded the mapping saved for " + saved.name);
                  }}
                  options={savedMappings.map((m: Row) => ({ value: m.name, label: m.name }))}
                />
              )}
              <table className="mapping-table">
                <thead>
                  <tr><th>{t("Column in your sheet")}</th><th>{t("First value")}</th><th>{t("Fills this field")}</th></tr>
                </thead>
                <tbody>
                  {sheetHeaders.map((header) => (
                    <tr key={header}>
                      <th scope="row">{header}</th>
                      <td><small>{String(importRows.find((row: Row) => String(row[header] ?? "").trim())?.[header] ?? "—")}</small></td>
                      <td>
                        <SearchableSelect
                          className="pick-inline"
                          label={t("Field filled by {v0}", { v0: header })}
                          value={importMapping[header] || ""}
                          onChange={(field) => {
                            const next: Row = { ...importMapping };
                            // One field cannot be filled from two columns.
                            for (const [other, value] of Object.entries(next))
                              if (value === field && other !== header) delete next[other];
                            if (field) next[header] = field;
                            else delete next[header];
                            setImportMapping(next);
                          }}
                          options={[{ value: "", label: t("Ignore this column") }, ...[...mappingKeys, ...mappingFields.filter((f) => !mappingKeys.includes(f))].map((field) => ({ value: field, label: field.replace(/_/g, " ") }))]}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="filter-row">
                <Pick
                  label={t("Match rows on")}
                  value={importKey}
                  onChange={setImportKey}
                  options={mappingKeys.map((k) => ({ value: k, label: k.replace(/_/g, " ") }))}
                />
                <label className="pick-field">
                  <span className="pick-label">{t("Remember this sheet as")}</span>
                  <input value={mappingName} onChange={(e) => setMappingName(e.target.value)} placeholder={t("Ministry monthly list")} />
                </label>
              </div>
              <div className="detail-actions">
                <button
                  className="primary"
                  disabled={busy || !Object.values(importMapping).includes(importKey)}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const r = await fetch("/api/import", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          module: importModule,
                          rows: importRows,
                          mode: "update",
                          mapping: importMapping,
                          key_field: importKey,
                        }),
                      });
                      const v = await r.json();
                      if (v.error) throw Error(v.error);
                      setPreview(v);
                    } catch (e: any) {
                      toast.error(e.message);
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  {t("Check these rows")}
                </button>
                <button
                  className="small-btn"
                  disabled={busy || mappingName.trim().length < 2}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const r = await fetch("/api/import", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          action: "save_mapping",
                          module: importModule,
                          name: mappingName.trim(),
                          key_field: importKey,
                          mapping: importMapping,
                        }),
                      });
                      const v = await r.json();
                      if (v.error) throw Error(v.error);
                      const meta = await (await fetch("/api/import?module=" + importModule, { cache: "no-store" })).json();
                      setSavedMappings(meta.mappings || []);
                      toast.success(t("Saved. The next upload of this sheet is mapped already."));
                    } catch (e: any) {
                      toast.error(e.message);
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  {t("Remember this mapping")}
                </button>
              </div>
              {!Object.values(importMapping).includes(importKey) && (
                <p className="footnote">{t("Map one column to {v0} before checking the rows.", { v0: importKey.replace(/_/g, " ") })}</p>
              )}
            </div>
          )}
          {preview?.rows && (
            <>
              <div className="info-box">
                <strong>{t("{v0} rows reviewed", { v0: preview.rows.length })}</strong>
                <span>
                  {t("{v0} ready", { v0: preview.rows.filter((r: Row) => r.status === "Ready").length })}
                  {preview.mode === "update"
                    ? " · " + t("{v0} unchanged", { v0: preview.rows.filter((r: Row) => r.status === "Unchanged").length })
                    : ""}
                  {" · "}
                  {t("{v0} rejected", { v0: preview.rows.filter((r: Row) => r.status === "Rejected").length })}
                </span>
              </div>
              {generic(preview.rows.slice(0, 50), [
                { key: "row", label: t("Row") },
                ...(preview.mode === "update" ? [{ key: "id", label: t("Record") }] : []),
                statusCol,
                ...(preview.mode === "update"
                  ? [
                      {
                        key: "changes",
                        label: t("Changes"),
                        render: (r: Row) =>
                          r.changes?.length
                            ? r.changes.map((c: Row) => (
                                <span className="table-subline" key={c.field}>
                                  <strong>{c.field}</strong>: {String(c.from || "—")} → {String(c.to)}
                                </span>
                              ))
                            : r.status === "Unchanged"
                              ? t("Matches the stored record")
                              : "",
                      },
                    ]
                  : []),
                {
                  key: "errors",
                  label: t("Validation"),
                  render: (r) =>
                    r.errors.map((e: Row) => (e.field ? e.field + ": " : "") + e.error).join("; ") ||
                    (preview.mode === "update" ? "" : t("Ready for workflow validation")),
                },
              ])}
              {preview.rows.length > 50 && (
                <p className="footnote">{t("Showing the first 50 of {v0} rows; every row is validated.", { v0: preview.rows.length })}</p>
              )}
              {preview.ignored?.length > 0 && (
                <p className="footnote">
                  {t("Columns ignored (not editable through this sheet):")}{" "}{preview.ignored.join(", ")}
                </p>
              )}
              <p className="footnote">{preview.notice}</p>
              <button
                className="primary"
                disabled={busy || !preview.rows.some((r: Row) => r.status === "Ready")}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const r = await fetch("/api/import", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        module: importModule,
                        rows: importRows,
                        mode: importMode,
                        ...(importMode === "update" && sheetHeaders.length
                          ? { mapping: importMapping, key_field: importKey }
                          : {}),
                        confirm: true,
                        batch_id: importId,
                      }),
                    });
                    const v = await r.json();
                    if (v.error) throw Error(v.error);
                    setPreview(v);
                    refreshSoon();
                    toast.success(t("Import reconciliation ready"));
                  } catch (e: any) {
                    toast.error(e.message);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {busy
                  ? t("Importing…")
                  : importMode === "update"
                    ? t("Apply {v0} changes", { v0: preview.rows.filter((r: Row) => r.status === "Ready").length })
                    : t("Confirm import")}
              </button>
            </>
          )}
          {preview && "created" in preview && (
            <div className="prose">
              <h3>{t("Import complete")}</h3>
              <p>
                {t("{v0} created · {v1} updated · {v2} skipped · {v3} conflicted · {v4} rejected", {
                  v0: preview.created, v1: preview.updated, v2: preview.skipped, v3: preview.conflicted, v4: preview.rejected,
                })}
              </p>
            </div>
          )}
          {preview && (
            <button
              className="small-btn"
              onClick={() =>
                saveBlob(
                  toCSV(
                    preview.errors ||
                      preview.rows.flatMap((r: Row) => r.errors),
                  ),
                  "depi-import-errors.csv",
                  "text/csv",
                )
              }
            >
              {t("Download error report")}
            </button>
          )}
        </DialogContent>
      </Dialog>
    </SidebarProvider>
  );
}
