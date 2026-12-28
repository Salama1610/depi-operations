"use client";

// Team activity, for the administrators only (28 December 2026; see
// app/api/team-activity and lib/domain/team-activity): how the staff use the
// system, counted from the activity log. Counts, staff names and role names
// only. The log records changes, not reads, so which screens people open is
// not on this page (the footnote says so).

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Lock } from "lucide-react";
import { useLocale, useT } from "@/lib/i18n/context";
import { FollowupState } from "./followup-ui";
import { failureText } from "@/lib/domain/followup-lists";
import { actionName } from "@/lib/domain/action-names";
import { activityPeriods, type ActivityPeriod, type TeamActivity as Data } from "@/lib/domain/team-activity";

/** Rows shown before "Show all" on the two long tables. */
const FIRST_ROWS = 15;

/** A bar's length: nothing for zero, and at least a sliver for any count, so a small one is still seen. */
const barSize = (count: number, max: number) => (count > 0 ? `max(3px, ${(count / max) * 100}%)` : "0");

export function TeamActivity() {
  const t = useT();
  const ar = useLocale() === "ar";
  const [period, setPeriod] = useState<ActivityPeriod>("30d");
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [allPeople, setAllPeople] = useState(false);
  const [allKinds, setAllKinds] = useState(false);

  // A period chosen quickly after another: only the last answer is shown.
  const asked = useRef(0);
  function load(p: ActivityPeriod) {
    const mine = ++asked.current;
    setError("");
    setData(null);
    fetch("/api/team-activity?period=" + p, { cache: "no-store" })
      .then(async (r) => {
        const v = await r.json().catch(() => null);
        if (!r.ok || !v || v.error) throw new Error(v?.error || "Unable to load the team activity.");
        if (mine === asked.current) setData(v);
      })
      .catch((e) => mine === asked.current && setError(failureText(e)));
  }
  useEffect(() => {
    load("30d");
  }, []);
  function choose(p: ActivityPeriod) {
    if (p === period && data) return;
    setPeriod(p);
    load(p);
  }

  const labels: Record<ActivityPeriod, string> = { "7d": t("Last 7 days"), "30d": t("Last 30 days"), round: t("Whole round") };
  const locale = ar ? "ar-EG-u-nu-latn" : "en-GB";
  const fmt = (n: number) => Number(n || 0).toLocaleString(locale);
  const pct = (n: number) => Number(n || 0).toLocaleString(locale, { maximumFractionDigits: 1 }) + "%";
  const day = (iso: string) => new Date(iso).toLocaleDateString(locale, { timeZone: "Africa/Cairo", day: "numeric", month: "short", year: "numeric" });
  const roleText = (roles: string[]) => (roles.length ? roles.map((r) => t(r)).join(" + ") : t("No role"));
  const kind = (code: string) => <bdi title={code}>{t(actionName(code))}</bdi>;

  const head = (
    <section className="panel ta-head">
      <div className="ta-head-row">
        <div className="ta-head-text">
          <h2>{t("How the staff use the system")}</h2>
          {data?.since ? (
            <p className="ta-sub">
              {data.period === "round" ? t("Since the log began on {v0}", { v0: day(data.since) }) : t("From {v0} to now", { v0: day(data.since) })}
            </p>
          ) : null}
        </div>
        <div className="ta-periods" role="group" aria-label={t("Period")}>
          {activityPeriods.map((p) => (
            <button key={p} type="button" className={period === p ? "is-on" : undefined} aria-pressed={period === p} onClick={() => choose(p)}>
              {labels[p]}
            </button>
          ))}
        </div>
      </div>
      <p className="ta-footnote">
        <Lock size={13} aria-hidden="true" />{" "}
        {t("Counts only. No student, no email, no national ID and no content of any change is shown. Opening a screen is not recorded, only changes are.")}
      </p>
    </section>
  );

  if (error)
    return (
      <div className="team-activity">
        {head}
        <div className="panel">
          <FollowupState kind="error" title={t("The team activity could not be loaded.")} text={t(error)} onRetry={() => load(period)} />
        </div>
      </div>
    );
  if (!data)
    return (
      <div className="team-activity">
        {head}
        <div className="panel">
          <FollowupState kind="loading" title={t("Counting the activity log…")} />
        </div>
      </div>
    );

  const f = data.figures;
  const empty = f.actions === 0;
  const people = allPeople ? data.people : data.people.slice(0, FIRST_ROWS);
  const kinds = allKinds ? data.kinds : data.kinds.slice(0, FIRST_ROWS);
  const hourMax = Math.max(1, ...data.hours.map((h) => h.count));
  const dayMax = Math.max(1, ...data.weekdays.map((d) => d.count));
  const w = data.waiting;
  const late = [
    { label: t("Not overdue"), count: w.tasks.not_overdue, tone: "is-ok" },
    { label: t("1–7 days overdue"), count: w.tasks.late_1_7, tone: "is-warn" },
    { label: t("8–30 days overdue"), count: w.tasks.late_8_30, tone: "is-late" },
    { label: t("31 days or more overdue"), count: w.tasks.late_31_plus, tone: "is-bad" },
  ];
  const lateMax = Math.max(1, ...late.map((l) => l.count));
  const nothing = <p className="ta-empty">{t("Nothing recorded in this period.")}</p>;

  return (
    <div className="team-activity">
      {head}

      <div className="ta-figures">
        <Figure label={t("Actions recorded")} figure={fmt(f.actions)}>
          {t("By staff accounts, demo sign-ins left out.")}
          {f.non_staff_actions > 0 ? <span className="ta-muted-line">{t("{v0} more by students and automation, not counted here.", { v0: fmt(f.non_staff_actions) })}</span> : null}
        </Figure>
        <Figure label={t("People who acted")} figure={fmt(f.people)}>
          {t("Of {v0} active staff accounts.", { v0: fmt(f.active_accounts) })}
        </Figure>
        <Figure label={t("Staff accounts that did nothing")} figure={fmt(f.idle_accounts)}>
          {t("Active accounts with no action in this period.")}
        </Figure>
        <Figure label={t("Actions outside 09:00–22:00")} figure={pct(f.outside_share)}>
          {t("{v0} actions before 09:00 or from 22:00, Cairo time.", { v0: fmt(f.outside_actions) })}
        </Figure>
      </div>

      <section className="panel ta-panel">
        <h3>{t("By role")}</h3>
        {empty ? (
          nothing
        ) : (
          <div className="ta-table-wrap">
            <table className="ta-table">
              <thead>
                <tr>
                  <th>{t("Roles")}</th>
                  <th className="num">{t("Active accounts")}</th>
                  <th className="num">{t("Acted in the period")}</th>
                  <th className="num">{t("Actions and share")}</th>
                </tr>
              </thead>
              <tbody>
                {data.by_role.map((r) => (
                  <tr key={r.roles.join("+") || "none"}>
                    <td>{roleText(r.roles)}</td>
                    <td className="num">{fmt(r.accounts)}</td>
                    <td className="num">{fmt(r.acted)}</td>
                    <td className="num">
                      {fmt(r.actions)}
                      <small className="ta-share">{pct(r.share)}</small>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel ta-panel">
        <h3>{t("Who does the work")}</h3>
        {empty ? (
          nothing
        ) : (
          <>
            <p className="ta-lead">{t("The top 5 people hold {v0} of all actions.", { v0: pct(data.top5_share) })}</p>
            <div className="ta-table-wrap">
              <table className="ta-table is-wide">
                <thead>
                  <tr>
                    <th className="num">#</th>
                    <th>{t("Name and role")}</th>
                    <th className="num">{t("Actions and share")}</th>
                    <th className="num">{t("Active days")}</th>
                    <th>{t("Most frequent action")}</th>
                  </tr>
                </thead>
                <tbody>
                  {people.map((p, i) => (
                    <tr key={i}>
                      <td className="num">{i + 1}</td>
                      <td>
                        <bdi>{p.name}</bdi>
                        {!p.active ? <span className="ta-tag">{t("Access withdrawn")}</span> : null}
                        <span className="ta-roles">{roleText(p.roles)}</span>
                      </td>
                      <td className="num">
                        {fmt(p.actions)}
                        <small className="ta-share">{pct(p.share)}</small>
                      </td>
                      <td className="num">{fmt(p.days)}</td>
                      <td>
                        {kind(p.top_action)} <span className="ta-count">({fmt(p.top_count)})</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {data.people.length > FIRST_ROWS ? (
              <ShowAll on={allPeople} total={data.people.length} toggle={() => setAllPeople(!allPeople)} />
            ) : null}
          </>
        )}
      </section>

      <section className="panel ta-panel">
        <h3>{t("What is done")}</h3>
        {empty ? (
          nothing
        ) : (
          <>
            <p className="ta-lead">{t("Per record above 1 means the same records were changed again.")}</p>
            <div className="ta-table-wrap">
              <table className="ta-table is-wide">
                <thead>
                  <tr>
                    <th>{t("Action")}</th>
                    <th className="num">{t("Events and share")}</th>
                    <th className="num ta-wide-only">{t("People")}</th>
                    <th className="num">{t("Records")}</th>
                    <th className="num">{t("Per record")}</th>
                  </tr>
                </thead>
                <tbody>
                  {kinds.map((k) => (
                    <tr key={k.action}>
                      <td>{kind(k.action)}</td>
                      <td className="num">
                        {fmt(k.events)}
                        <small className="ta-share">{pct(k.share)}</small>
                      </td>
                      <td className="num ta-wide-only">{fmt(k.people)}</td>
                      <td className="num">{fmt(k.records)}</td>
                      <td className="num">{k.per_record === null ? "—" : k.per_record.toLocaleString(locale, { maximumFractionDigits: 1 })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {data.kinds.length > FIRST_ROWS ? <ShowAll on={allKinds} total={data.kinds.length} toggle={() => setAllKinds(!allKinds)} /> : null}
          </>
        )}
      </section>

      <section className="panel ta-panel">
        <h3>{t("When")}</h3>
        {empty ? (
          nothing
        ) : (
          <div className="ta-when">
            <div className="ta-when-block">
              <h4>{t("By hour of the day, Cairo time")}</h4>
              <ul className="ta-hours">
                {data.hours.map((h) => {
                  const hour = String(h.hour).padStart(2, "0");
                  return (
                    <li key={h.hour} className={h.outside ? "is-outside" : undefined} title={t("{v0}:00, {v1} actions", { v0: hour, v1: fmt(h.count) })}>
                      <span className="ta-hour-track" aria-hidden="true">
                        <span className="ta-hour-bar" style={{ blockSize: barSize(h.count, hourMax) }} />
                      </span>
                      <span className="ta-hour-label" aria-hidden="true">
                        {hour}
                      </span>
                      <span className="sr-only">{t("{v0}:00, {v1} actions", { v0: hour, v1: fmt(h.count) })}</span>
                    </li>
                  );
                })}
              </ul>
              <p className="ta-legend">
                <span className="ta-key is-in" aria-hidden="true" /> {t("09:00–22:00")}
                <span className="ta-key is-out" aria-hidden="true" /> {t("Outside 09:00–22:00")}
              </p>
            </div>
            <div className="ta-when-block">
              <h4>{t("By weekday")}</h4>
              <Bars rows={data.weekdays.map((d) => ({ label: t(d.day), count: d.count, tone: "" }))} max={dayMax} fmt={fmt} />
            </div>
          </div>
        )}
      </section>

      <section className="panel ta-panel">
        <h3>{t("Accounts with no action in this period")}</h3>
        {data.idle.length ? (
          <div className="ta-table-wrap">
            <table className="ta-table">
              <thead>
                <tr>
                  <th>{t("Name")}</th>
                  <th>{t("Role")}</th>
                  <th>{t("Last action ever")}</th>
                </tr>
              </thead>
              <tbody>
                {data.idle.map((p, i) => (
                  <tr key={i}>
                    <td>
                      <bdi>{p.name}</bdi>
                    </td>
                    <td className="ta-roles">{roleText(p.roles)}</td>
                    <td className={p.last_at ? undefined : "ta-never"}>{p.last_at ? day(p.last_at) : t("Never")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="ta-empty">{t("Every active staff account acted in this period.")}</p>
        )}
      </section>

      <section className="panel ta-panel">
        <h3>{t("Rework and bursts")}</h3>
        <div className="ta-pair">
          <div>
            <h4>{t("Records changed 4 or more times")}</h4>
            {data.rework.length ? (
              <div className="ta-table-wrap">
                <table className="ta-table">
                  <thead>
                    <tr>
                      <th>{t("Action")}</th>
                      <th className="num">{t("Records")}</th>
                      <th className="num">{t("Most changes to one record")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.rework.map((r) => (
                      <tr key={r.action}>
                        <td>{kind(r.action)}</td>
                        <td className="num">{fmt(r.records)}</td>
                        <td className="num">{fmt(r.worst)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="ta-empty">{empty ? t("Nothing recorded in this period.") : t("No record was changed 4 or more times in this period.")}</p>
            )}
          </div>
          <div>
            <h4>{t("10 or more actions by one person within one minute")}</h4>
            {data.bursts.length ? (
              <div className="ta-table-wrap">
                <table className="ta-table">
                  <thead>
                    <tr>
                      <th>{t("Action")}</th>
                      <th className="num">{t("Bursts")}</th>
                      <th className="num">{t("Actions in them")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.bursts.map((r) => (
                      <tr key={r.action}>
                        <td>{kind(r.action)}</td>
                        <td className="num">{fmt(r.bursts)}</td>
                        <td className="num">{fmt(r.events)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="ta-empty">{empty ? t("Nothing recorded in this period.") : t("No burst of 10 or more actions in one minute in this period.")}</p>
            )}
          </div>
        </div>
      </section>

      <section className="panel ta-panel">
        <h3>{t("Work waiting")}</h3>
        <p className="ta-lead">{t("As it stands now, whatever the period. Demo records are left out.")}</p>
        <div className="ta-pair">
          <div>
            <h4>{t("Open tasks: {v0}", { v0: fmt(w.tasks.open) })}</h4>
            <Bars rows={late} max={lateMax} fmt={fmt} />
          </div>
          <div>
            <h4>{t("Notifications")}</h4>
            {w.notifications.total ? (
              <>
                <p className="ta-big">{pct(w.notifications.unread_share)}</p>
                <p className="ta-lead">{t("{v0} of {v1} notifications were never read.", { v0: fmt(w.notifications.unread), v1: fmt(w.notifications.total) })}</p>
              </>
            ) : (
              <p className="ta-empty">{t("No notification has been sent yet.")}</p>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

function Figure({ label, figure, children }: { label: string; figure: string; children: ReactNode }) {
  return (
    <div className="ta-figure">
      <span className="ta-figure-label">{label}</span>
      <strong className="ta-figure-number">{figure}</strong>
      <small>{children}</small>
    </div>
  );
}

function Bars({ rows, max, fmt }: { rows: { label: string; count: number; tone: string }[]; max: number; fmt: (n: number) => string }) {
  return (
    <ul className="ta-bars">
      {rows.map((r) => (
        <li key={r.label} className={r.tone || undefined}>
          <span className="ta-bar-label">{r.label}</span>
          <span className="ta-bar-track" aria-hidden="true">
            <span className="ta-bar" style={{ inlineSize: barSize(r.count, max) }} />
          </span>
          <span className="ta-bar-count">{fmt(r.count)}</span>
        </li>
      ))}
    </ul>
  );
}

function ShowAll({ on, total, toggle }: { on: boolean; total: number; toggle: () => void }) {
  const t = useT();
  return (
    <button type="button" className="small-btn ta-more" aria-expanded={on} onClick={toggle}>
      {on ? t("Show fewer") : t("Show all {v0}", { v0: total })}
    </button>
  );
}
