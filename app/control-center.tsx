"use client";
import { useLocale, useT } from "@/lib/i18n/context";
import { storedTitle } from "@/lib/i18n/stored-title";
/** What a search result is, by name a person reads. */
const searchKinds: Record<string, string> = { student: "Student", group: "Group", gig: "Paid service", evidence: "Service proof", case: "Case", account: "Client account", application: "Application", certificate: "Certificate", outcome: "Post-programme outcome" };
import { SearchableSelect } from "@/components/searchable-select";
import { useState, useEffect } from "react";
import { Download, LockKeyhole, RefreshCw, Search } from "lucide-react";
import { failureText, reportsLoadView } from "@/lib/domain/followup-lists";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
export function ControlCenter() {
  const t = useT();
  const [data, setData] = useState<any>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [retryReason, setRetryReason] = useState("");
  async function load() {
    const r = await fetch("/api/system");
    const d = await r.json();
    if (d.error) setError(d.error);
    else setData(d);
  }
  useEffect(() => {
    load();
  }, []);
  async function backup() {
    setBusy(true);
    setMessage(t("Preparing encrypted database and evidence export…"));
    try {
      const r = await fetch("/api/backup", { method: "POST" });
      if (!r.ok) throw Error((await r.json()).error);
      const blob = await r.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "depi-encrypted-backup.zip";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      setMessage(
        t("Encrypted export downloaded. Store it and the recovery key separately."),
      );
    } catch (e: any) {
      setMessage(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="prose">
      <h2>{t("Connections and recovery")}</h2>
      {error && <p role="alert">{error}</p>}
      <div className="report-grid">
        {[
          ["automation", "Scheduled workflows"],
          ["vault", "Credential vault"],
          ["backup_encryption", "Encrypted backups"],
        ].map(([key, title]) => (
          <div className="panel prose" key={key}>
            <h3>{t(title)}</h3>
            <span
              className={
                "badge " + (data?.connections[key] ? "green" : "amber")
              }
            >
              {data?.connections[key] ? t("Configured") : t("Connection required")}
            </span>
          </div>
        ))}
      </div>
      <p>
        {t("Connections are configured through protected deployment settings. Secret values are never shown here.")}
      </p>
      <h3>{t("Student roster readiness")}</h3>
      <div className="mini-stats">
        <span><strong>{data?.roster?.total ?? "—"}</strong>{t("Total students")}</span>
        <span><strong>{data?.roster?.active ?? "—"}</strong>{t("Active students")}</span>
        <span><strong>{data?.roster?.missing_email ?? "—"}</strong>{t("Missing sign-in email")}</span>
        <span><strong>{data?.roster?.duplicate_emails?.length ?? "—"}</strong>{t("Duplicate emails")}</span>
      </div>
      {(data?.roster?.missing_email_rows?.length > 0 || data?.roster?.duplicate_emails?.length > 0) && (
        <div className="info-box">
          <strong>{t("Roster corrections required before student launch")}</strong>
          {data.roster.missing_email_rows.slice(0, 20).map((student: any) => <span key={student.id}>{student.id} · {student.name} · {student.group_id} {t("· missing email")}</span>)}
          {data.roster.duplicate_emails.slice(0, 20).map((row: any) => <span key={row.email}>{row.email} · {row.student_ids}</span>)}
          {(data.roster.missing_email_rows.length > 20 || data.roster.duplicate_emails.length > 20) && <small>{t("Only the first 20 rows in each category are shown. Correct the source roster and rerun import preview.")}</small>}
        </div>
      )}
      <button
        className="primary"
        disabled={busy || !data?.connections.backup_encryption}
        onClick={backup}
      >
        <Download size={16} />
        {busy ? t("Preparing backup…") : t("Download encrypted backup")}
      </button>
      <p role="status">{message}</p>
      <h3>{t("Scheduled workflow runs")}</h3>
      <label className="field">
        {t("Reason for retry authorization")}
        <input
          value={retryReason}
          onChange={(e) => setRetryReason(e.target.value)}
        />
      </label>
      <button className="small-btn" onClick={load}>
        <RefreshCw size={16} />
        {t("Refresh run log")}
      </button>
      {data?.runs.map((r: any) => (
        <div className="info-box" key={r.id}>
          <strong>{r.kind}</strong>
          <span className="badge">{r.status}</span>
          <small>{new Date(r.updated_at).toLocaleString()}</small>
          {r.status === "Failed" && (
            <button
              className="small-btn"
              onClick={async () => {
                const reason = retryReason.trim();
                if (!reason) {
                  setError(t("Record the retry reason first."));
                  return;
                }
                const response = await fetch("/api/system", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    action: "retry_run",
                    id: r.id,
                    reason,
                  }),
                });
                const x = await response.json();
                if (x.error) setError(x.error);
                else {
                  setMessage(
                    t("Retry authorized. Resubmit the same event ID and contents from the runner."),
                  );
                  load();
                }
              }}
            >
              {t("Authorize retry")}
            </button>
          )}
        </div>
      ))}
      {data?.runs.length === 0 && <p>{t("No scheduled runs yet.")}</p>}
    </div>
  );
}
/** A figure on the Reports page: its label (already translated), the figure, and a line under it. */
type ReportFigure = { label: string; value: React.ReactNode; detail?: string };

/**
 * The Reports page (25 December 2026, UI wave): the current position first,
 * graduation included (it is the portal's), then the coordinators,
 * service-link quality and client-account capacity, then the activity in a
 * chosen period, then the proof reviews of the service-recording process that
 * stopped on 12 November 2026, labelled as such, and the definitions folded
 * away. The exports sit together at the top. The figures are the ones the
 * page showed before, worked out the same way; the console passes in those it
 * works out itself.
 */
export function ReportsPanel({
  canExport = false,
  showStaff = true,
  current = [],
  retired = [],
  coordinators,
}: {
  canExport?: boolean;
  showStaff?: boolean;
  current?: ReportFigure[];
  retired?: ReportFigure[];
  coordinators?: React.ReactNode;
}) {
  const t = useT();
  const [data, setData] = useState<any>(null),
    [from, setFrom] = useState(""),
    [to, setTo] = useState(""),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    // The dates of the figures on screen, which the date fields may no longer show.
    [shown, setShown] = useState({ from: "", to: "" });
  async function load(range = { from, to }) {
    setLoading(true);
    try {
      const r = await fetch("/api/reports?from=" + range.from + "&to=" + range.to);
      const x = await r.json();
      if (x.error) throw Error(x.error);
      setData(x);
      setShown(range);
      setError("");
    } catch (e: any) {
      setError(failureText(e));
    } finally {
      setLoading(false);
    }
  }
  // A failed first load is said at the top; a failed reload beside the dates,
  // with the period's counts marked as from the dates loaded before.
  const view = reportsLoadView({ hasData: Boolean(data), error, shown, from, to });
  const failure = (
    <div className="followup-state is-error" role="alert" aria-live="assertive">
      <strong>{t("These figures could not be loaded.")}</strong>
      <p>{t(error)}</p>
      <button type="button" className="small-btn" onClick={() => void load()} disabled={loading}>
        <RefreshCw size={14} aria-hidden="true" /> {t("Try again")}
      </button>
    </div>
  );
  const previous = view.previousDates ? <span className="badge amber">{t("From the dates loaded before")}</span> : null;
  useEffect(() => {
    void load({ from: "", to: "" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const tiles = (rows: ReportFigure[]) => (
    <div className="stats reports-stats">
      {rows.map((s) => (
        <div className="stat" key={s.label}>
          <span>{s.label}</span>
          <strong>{s.value}</strong>
          {s.detail ? <small>{s.detail}</small> : null}
        </div>
      ))}
    </div>
  );
  // The server's figures: the part itself, a pointer to the failure, or a loading line.
  const fromServer = (part: (d: any) => React.ReactNode) =>
    data ? (
      part(data)
    ) : error ? (
      <p className="footnote reports-note">{t("Not loaded. The message at the top of the page says why.")}</p>
    ) : (
      <div className="followup-state is-loading" role="status" aria-live="polite">
        <strong>{t("Loading the report figures…")}</strong>
      </div>
    );
  const byCount = (o: Record<string, number>) => Object.entries(o || {}).sort((a, b) => Number(b[1]) - Number(a[1]) || a[0].localeCompare(b[0]));
  const countTable = (heading: string, first: string, rows: [string, number][]) => (
    <div className="reports-list">
      <h3>{heading}</h3>
      {rows.length ? (
        <table className="portal-table">
          <thead>
            <tr>
              <th>{first}</th>
              <th className="num">{t("Count")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([k, n]) => (
              <tr key={k}>
                <td>{k}</td>
                <td className="num"><bdi dir="ltr">{n}</bdi></td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="footnote">{t("Nothing yet.")}</p>
      )}
    </div>
  );

  return (
    <div className="reports-view">
      {canExport && (
        <div className="reports-exports" role="group" aria-label={t("Exports")}>
          <span className="pick-label">{t("Exports")}</span>
          <a className="small-btn" href={"/api/reports?format=xlsx&from=" + from + "&to=" + to}>
            <Download size={14} aria-hidden="true" /> {t("Export group report")}
          </a>
          <a className="small-btn" href={"/api/reports?dataset=service_links&format=csv&from=" + from + "&to=" + to}>
            <Download size={14} aria-hidden="true" /> {t("Export service links CSV")}
          </a>
          <a className="small-btn" href={"/api/reports?dataset=service_links&format=xlsx&from=" + from + "&to=" + to}>
            <Download size={14} aria-hidden="true" /> {t("Export service links XLSX")}
          </a>
          {/* What the page toolbar's Export gave on this tab: the students list. */}
          <a className="small-btn" href="/api/export?module=students&format=csv&search=">
            <Download size={14} aria-hidden="true" /> {t("Export students CSV")}
          </a>
          <a className="small-btn" href="/api/export?module=students&format=xlsx&search=">
            <Download size={14} aria-hidden="true" /> {t("Export students XLSX")}
          </a>
        </div>
      )}

      {view.alertAtTop && failure}

      <section className="panel">
        <div className="panel-heading">
          <h2>{t("Current position")}</h2>
          <small>{t("Current assigned student scope")}</small>
        </div>
        <div className="reports-body">
          {tiles(current)}
          {/* Graduation is the portal's, so the confirmed graduates are current. */}
          {fromServer((d) => (
            <p className="reports-line">
              <strong><bdi dir="ltr">{d.graduation_scenarios.confirmed}</bdi></strong> {t("confirmed graduates.")}
            </p>
          ))}
        </div>
      </section>

      {coordinators && (
        <section className="panel">
          <div className="panel-heading">
            <h2>{t("Coordinator performance")}</h2>
          </div>
          {coordinators}
        </section>
      )}

      <section className="panel">
        <div className="panel-heading">
          <h2>{t("Student service-link QC")}</h2>
        </div>
        <div className="reports-body">
          {fromServer((d) => (
            <>
              <div className="mini-stats reports-mini">
                <span><strong><bdi dir="ltr">{d.service_links.submitted_percent}%</bdi></strong>{t("Submitted")}</span>
                <span><strong><bdi dir="ltr">{d.service_links.fully_approved_percent}%</bdi></strong>{t("Fully approved")}</span>
                <span><strong><bdi dir="ltr">{d.service_links.needs_correction_percent}%</bdi></strong>{t("Rejected")}</span>
                <span><strong><bdi dir="ltr">{d.service_links.average_qc_turnaround_hours ?? "—"}</bdi></strong>{t("Average QC hours")}</span>
                <span><strong><bdi dir="ltr">{d.service_links.automatic_failure_rate}%</bdi></strong>{t("Automatic failures")}</span>
                <span><strong><bdi dir="ltr">{d.service_links.average_revisions}</bdi></strong>{t("Average revisions")}</span>
              </div>
              <div className="reports-lists">
                {countTable(
                  t("Students by submitted links"),
                  t("Links submitted"),
                  d.service_links.students_by_link_count.map((row: any) => [String(row.count), row.students] as [string, number]),
                )}
                {countTable(t("Platform distribution"), t("Platform"), byCount(d.service_links.platform_distribution))}
                {showStaff && countTable(t("Reviewer activity"), t("Reviewer"), byCount(d.service_links.reviewer_workload))}
              </div>
            </>
          ))}
        </div>
      </section>

      <section className="panel">
        <div className="panel-heading">
          <h2>{t("Account capacity by platform")}</h2>
        </div>
        <div className="reports-body">
          {fromServer((d) => (
            <>
              <p className="reports-line">
                <strong><bdi dir="ltr">{d.metrics.available_accounts}</bdi></strong> {t("Accounts available")}
              </p>
              {Object.keys(d.capacity || {}).length ? (
                <table className="portal-table">
                  <thead>
                    <tr>
                      <th>{t("Platform")}</th>
                      <th className="num">{t("available accounts")}</th>
                      <th className="num">{t("credits")}</th>
                      <th className="num">{t("pending requests")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(d.capacity).map(([platform, r]: any) => (
                      <tr key={platform}>
                        <td>{platform}</td>
                        <td className="num"><bdi dir="ltr">{r.available}</bdi></td>
                        <td className="num"><bdi dir="ltr">${r.credits}</bdi></td>
                        <td className="num"><bdi dir="ltr">{r.requests}</bdi></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="footnote">{t("Nothing yet.")}</p>
              )}
            </>
          ))}
        </div>
      </section>

      <section className="panel">
        <div className="panel-heading">
          <h2>{t("Activity in a period")}</h2>
        </div>
        <div className="reports-body">
          <p className="footnote reports-note">{t("Only the activity counts below use these dates. Everything else on this page shows the current position.")}</p>
          <div className="reports-period">
            <label className="field">
              {t("Activity from")}
              <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </label>
            <label className="field">
              {t("Activity through")}
              <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            </label>
            <button type="button" className="small-btn" onClick={() => void load()} disabled={loading}>
              {t("Apply dates")}
            </button>
          </div>
          {view.alertBesideDates && failure}
          {fromServer((d) => (
            <p className="reports-line">
              <strong><bdi dir="ltr">{d.activity.contacts}</bdi></strong> {t("Contacts in period")} {previous}
            </p>
          ))}
        </div>
      </section>

      <section className="panel reports-retired">
        <div className="panel-heading">
          <h2>{t("Proof reviews of the old service-recording process")}</h2>
          <span className="badge neutral">{t("Stopped on 12 November 2026")}</span>
        </div>
        <div className="reports-body">
          <p className="footnote reports-note">
            {t("The quality backlog, the SLA breaches, the proofs accepted in a period, the scenario and the policy below count the paid services recorded with proof and reviewed in stages. That recording stopped on 12 November 2026, so they are kept here for reference only.")}
          </p>
          {tiles([
            ...retired,
            ...(data
              ? [
                  { label: t("Current SLA breaches"), value: data.metrics.sla_breaches },
                  {
                    label: t("Accepted in period"),
                    value: data.activity.accepted_evidence,
                    detail: view.previousDates ? t("From the dates loaded before") : t("Uses the dates chosen above"),
                  },
                ]
              : []),
          ])}
          {fromServer((d) => (
            <>
              <h3>{t("Graduation scenarios")}</h3>
              {/* The confirmed graduates are under Current position: only this half is the old process. */}
              <p>
                <bdi dir="ltr">{d.graduation_scenarios.with_all_pending_evidence_accepted}</bdi>{" "}
                {t("would qualify if every pending review in the scenario were accepted.")}
              </p>
              <p>{t(d.graduation_scenarios.description)}</p>
            </>
          ))}
          <h3>{t("Graduation policy")}</h3>
          <div className="rule-number">{t("3 services × $5 minimum")}</div>
          <p>{t("Total qualifying value of at least $15, or one qualifying service of $300 or more.")}</p>
          <p>
            {t("Evidence must be Quality Accepted, and the service must be paid. Non-USD services count only after a separately approved rate is applied and stored with the service.")}
          </p>
          <span className="badge neutral">{t("Round 5 · v1")}</span>
        </div>
      </section>

      <details className="panel reports-definitions">
        <summary>{t("Metric definitions")}</summary>
        <div className="prose">
          <h3>{t("Contact compliance")}</h3>
          <p>{t("Active students contacted this programme week (Friday to Thursday) ÷ active students.")}</p>
          <h3>{t("Messaged this week")}</h3>
          <p>{t("Active students with at least one contact logged this programme week, of any kind and with any outcome, a group message included ÷ active students.")}</p>
          <h3>{t("Reached this week")}</h3>
          <p>{t("Active students with at least one one-to-one contact this programme week that they answered (Responded, Follow-Up Required, Problem Identified or Escalated) ÷ active students. A group message never counts as reaching a student.")}</p>
          {showStaff && (
            <>
              <h3>{t("Coordinator performance")}</h3>
              <p>{t("In this table, Students is all of the coordinator's students, whatever their status, and Contact compliance is those of them with a contact on record who are not due for this week's contact ÷ all of them. A student who is no longer active is never due, so any contact on record counts for them. Messaged and Reached this week count only the coordinator's active students, as above.")}</p>
            </>
          )}
          <h3>{t("Graduation rate")}</h3>
          <p>{t("Students meeting the applicable graduation policy ÷ active students in the selected scope.")}</p>
          <h3>{t("Forecast")}</h3>
          <p>{t("No forecast published until approved weekly milestone and forecasting policies are configured.")}</p>
        </div>
      </details>
    </div>
  );
}
/**
 * An account's sign-in. Anyone allowed opens it for 30 seconds with a stated
 * purpose; the people who keep the accounts also save a new email and
 * password here (encrypted before it is stored). The external vault
 * reference is an administrator's setting.
 */
export function CredentialPanel({ account, canStore = false, showReference = false }: { account: string; canStore?: boolean; showReference?: boolean }) {
  const t = useT();
  const [purpose, setPurpose] = useState(""),
    [reference, setReference] = useState(""),
    [username, setUsername] = useState(""),
    [password, setPassword] = useState(""),
    [secret, setSecret] = useState<any>(null),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    setSecret(null);
    setMessage("");
  }, [account]);
  useEffect(() => {
    if (!secret) return;
    const timer = setTimeout(() => setSecret(null), 30000);
    return () => clearTimeout(timer);
  }, [secret]);
  async function act(action: string) {
    setBusy(true);
    setSecret(null);
    try {
      const r = await fetch("/api/credentials", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          account_id: account,
          purpose,
          reference,
          ...(action === "set_credential" ? { username, password } : {}),
        }),
      });
      const x = await r.json();
      if (x.error) throw Error(x.error);
      if (action === "reveal") setSecret(x);
      if (action === "set_credential") {
        setUsername("");
        setPassword("");
      }
      setMessage(
        action === "reveal"
          ? t("Credentials hide after 30 seconds.")
          : action === "set_credential"
            ? t("Saved, encrypted. Recorded in the audit history.")
            : t("Recorded in the audit history."),
      );
    } catch (e: any) {
      setMessage(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="prose">
      <h3>{t("Controlled credential access")}</h3>
      <label className="field">
        {t("Access purpose")}
        <input
          value={purpose}
          onChange={(e) => setPurpose(e.target.value)}
          minLength={10}
        />
      </label>
      <div className="detail-actions">
        <button
          type="button"
          disabled={busy || purpose.trim().length < 10}
          className="small-btn"
          onClick={() => act("reveal")}
        >
          <LockKeyhole size={16} />
          {t("Retrieve credentials")}
        </button>
        <button
          type="button"
          disabled={busy || purpose.trim().length < 10}
          className="small-btn"
          onClick={() => act("report_exposure")}
        >
          {t("Report exposure")}
        </button>
      </div>
      {secret && (
        <div className="info-box">
          <span>{t("Username:")}{" "}{secret.username}</span>
          <span>{t("Password:")}{" "}{secret.password}</span>
          <button type="button" onClick={() => setSecret(null)}>
            {t("Hide now")}
          </button>
        </div>
      )}
      <p role="status">{message}</p>
      {canStore && (
        <div className="credential-store">
          <h3>{t("Save a new email and password")}</h3>
          <label className="field">
            {t("Email or username")}
            <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" dir="ltr" />
          </label>
          <label className="field">
            {t("Password")}
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" dir="ltr" />
          </label>
          <button
            type="button"
            disabled={busy || username.trim().length < 3 || password.length < 6 || purpose.trim().length < 10}
            className="small-btn"
            onClick={() => act("set_credential")}
          >
            {t("Save sign-in")}
          </button>
        </div>
      )}
      {showReference && (
        <>
          <label className="field">
            {t("Approved vault reference")}
            <input
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              placeholder={t("depi/client-account-101")}
            />
          </label>
          <button
            type="button"
            disabled={busy || !reference || purpose.trim().length < 10}
            className="small-btn"
            onClick={() => act("set_reference")}
          >
            {t("Save reference")}
          </button>
        </>
      )}
    </div>
  );
}
export function NotificationCenter({
  onStudent,
}: {
  onStudent: (id: string) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const [items, setItems] = useState<any[]>([]),
    [error, setError] = useState("");
  useEffect(() => {
    fetch("/api/notifications")
      .then((r) => r.json())
      .then((x) => (x.error ? setError(x.error) : setItems(x.notifications)))
      .catch(() => setError("Notifications are unavailable."));
  }, []);
  return (
    <div className="notification-list">
      {error && <p role="alert">{t(error)}</p>}
      {items.map((n) => (
        <button
          key={n.id}
          onClick={async () => {
            const r = await fetch("/api/notifications", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ id: n.id }),
            });
            if (r.ok)
              setItems(
                items.map((x) =>
                  x.id === n.id
                    ? { ...x, read_at: new Date().toISOString() }
                    : x,
                ),
              );
            if (n.entity_type === "student") onStudent(n.entity_id);
          }}
        >
          <span>
            <strong>
              {!n.read_at ? "● " : ""}
              {storedTitle(t, n.title)}
            </strong>
            <small>
              {t(n.severity)} · {new Date(n.created_at).toLocaleString(locale === "ar" ? "ar-EG-u-nu-latn" : "en-GB")}
            </small>
          </span>
        </button>
      ))}
      {!items.length && !error && <p>{t("No notifications assigned to you yet.")}</p>}
    </div>
  );
}

export function GlobalSearch({
  onStudent,
}: {
  onStudent: (id: string) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false),
    [query, setQuery] = useState(""),
    [results, setResults] = useState<any[]>([]),
    [error, setError] = useState("");
  useEffect(() => {
    if (!open || query.trim().length < 2) {
      setResults([]);
      return;
    }
    const controller = new AbortController(),
      timer = setTimeout(async () => {
        try {
          const r = await fetch("/api/search?q=" + encodeURIComponent(query), {
            signal: controller.signal,
          });
          const x = await r.json();
          if (x.error) throw Error(x.error);
          setResults(x.results);
          setError("");
        } catch (e: any) {
          if (e.name !== "AbortError") setError(e.message);
        }
      }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, query]);
  function choose(r: any) {
    setOpen(false);
    if (r.type === "student") {
      onStudent(r.id);
      return;
    }
    const module =
      (
        {
          group: "groups",
          gig: "gigs",
          evidence: "evidence",
          case: "cases",
          account: "accounts",
          application: "program",
          certificate: "program",
          outcome: "program",
        } as any
      )[r.type] || "students";
    window.location.assign("/" + module + "?q=" + encodeURIComponent(r.id));
  }
  return (
    <>
      <button
        className="icon-btn"
        aria-label={t("Search the workspace")}
        onClick={() => setOpen(true)}
      >
        <Search size={18} />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-[620px]">
          <DialogHeader>
            <DialogTitle>{t("Search the workspace")}</DialogTitle>
            <DialogDescription>
              {t("Find scoped students, applications, groups, services, evidence, certificates, outcomes, cases and authorized accounts.")}
            </DialogDescription>
          </DialogHeader>
          <label className="search-box">
            <Search size={17} />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("Name, ID, phone, order reference…")}
              aria-label={t("Global search")}
            />
          </label>
          {error && <p role="alert">{error}</p>}
          <div className="notification-list">
            {results.map((r) => (
              <button key={r.type + ":" + r.id} onClick={() => choose(r)}>
                <span>
                  <strong>{r.label}</strong>
                  <small>
                    {t(searchKinds[r.type] || r.type)} · {r.id} · {r.detail}
                  </small>
                </span>
              </button>
            ))}
            {query.length >= 2 && !results.length && !error && (
              <p>{t("No matching records in your assigned scope.")}</p>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function RetentionPanel() {
  const t = useT();
  const [data, setData] = useState<any>(null),
    [form, setForm] = useState({
      scope: "attachments",
      retention_action: "archive",
      days: "",
      authority: "",
      reason: "",
    }),
    [message, setMessage] = useState("");
  async function load() {
    const r = await fetch("/api/retention");
    const x = await r.json();
    if (!x.error) setData(x);
  }
  useEffect(() => {
    load();
  }, []);
  async function save() {
    const r = await fetch("/api/retention", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(form),
    });
    const x = await r.json();
    setMessage(
      x.error ||
        t("Approved retention policy recorded; execution remains pending controlled implementation."),
    );
    if (!x.error) load();
  }
  const field = (key: string) => (e: any) =>
    setForm({ ...form, [key]: e.target.value });
  return (
    <div className="prose">
      <h2>{t("Retention policy controls")}</h2>
      <p>
        {t("Periods are intentionally blank until the organization supplies an approved legal or contractual rule.")}
      </p>
      <div className="form-grid">
        <label className="field">
          {t("Data scope")}
          <SearchableSelect label={t("Data scope")} value={form.scope} onChange={(scope) => setForm({ ...form, scope })} options={["audit_events", "attachments", "notifications", "automation_runs", "imports", "exports"].map((v) => ({ value: v, label: t(v) }))} />
        </label>
        <label className="field">
          {t("Approved action")}
          <SearchableSelect label={t("Approved action")} value={form.retention_action} onChange={(retention_action) => setForm({ ...form, retention_action })} options={["archive", "anonymize", "secure_delete"].map((v) => ({ value: v, label: t(v) }))} />
        </label>
        <label className="field">
          {t("Retention days")}
          <input
            type="number"
            min="1"
            max="36500"
            value={form.days}
            onChange={field("days")}
          />
        </label>
        <label className="field">
          {t("Policy / legal authority")}
          <input
            value={form.authority}
            onChange={field("authority")}
          />
        </label>
      </div>
      <label className="field">
        {t("Decision reason")}
        <input value={form.reason} onChange={field("reason")} />
      </label>
      <button
        className="small-btn"
        disabled={!form.days || !form.authority.trim() || !form.reason.trim()}
        onClick={save}
      >
        {t("Record approved policy")}
      </button>
      <p role="status">{message}</p>
      {data?.configurations?.map((x: any) => (
        <div className="info-box" key={x.key}>
          <strong>{x.key}</strong>
          <span>
            {JSON.parse(x.value).days} {t("days ·")}{" "}{JSON.parse(x.value).action}
          </span>
          <small>{JSON.parse(x.value).authority}</small>
        </div>
      ))}
    </div>
  );
}
