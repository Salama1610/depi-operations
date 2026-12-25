"use client";

// The buy-next panel at the top of Client accounts (25 December 2026): who to
// buy for next, the orders nobody has moved for days, and the accounts about
// to run out of credit (see lib/domain/buy-next and app/api/buy-next). It only
// reads. A student's name opens their sheet and an account's email finds it in
// the account list below, where the order is recorded as today.

import { useEffect, useState, type ReactNode } from "react";
import { RefreshCw } from "lucide-react";
import { useLocale, useT } from "@/lib/i18n/context";
import { cueTone, type Level } from "@/lib/domain/levels";
import { GroupId } from "./group-tag";

type Row = Record<string, any>;
type Step = { text: string; values?: Record<string, string | number> };
type Stage = "buy" | "needs-place" | "waiting";

const money = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

export function BuyNext({
  onStudent,
  onAccount,
  nameOf,
}: {
  /** Opens a student's sheet, as the account screens do. */
  onStudent?: (id: string) => void;
  /** Finds an account in the list below by its email. */
  onAccount?: (label: string) => void;
  /** A member of staff's name from their ID. */
  nameOf?: (id: string) => string;
}) {
  const t = useT();
  const tag = useLocale() === "ar" ? "ar-EG-u-nu-latn" : "en-GB";
  const day = (value?: string | null) => (value ? new Date(value).toLocaleDateString(tag, { timeZone: "Africa/Cairo", day: "numeric", month: "short" }) : "—");
  const [data, setData] = useState<Row | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState<Stage | "all">("all");

  async function load() {
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/buy-next", { cache: "no-store" });
      const v = await r.json().catch(() => null);
      if (!r.ok || !v || v.error) throw new Error(v?.error || "Request failed");
      setData(v);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void load();
  }, []);

  const line = (step?: Step | null) => (step ? t(step.text, step.values) : "");
  const cue = (level: Level, children: ReactNode) => <span className={"cue is-" + cueTone[level]}>{children}</span>;
  const student = (id: string, name: string, group: string) => (
    <span>
      {onStudent ? (
        <button type="button" className="text-link" onClick={() => onStudent(id)}>
          <strong>{name || id}</strong>
        </button>
      ) : (
        <strong>{name || id}</strong>
      )}
      <small className="table-subline">
        <bdi>{id}</bdi>
        {group ? <> · <GroupId id={group} /></> : null}
      </small>
    </span>
  );
  const account = (label: string, platform?: string) => (
    <span>
      {onAccount && label ? (
        <button type="button" className="text-link" title={t("Show this account in the list below")} onClick={() => onAccount(label)}>
          <bdi dir="ltr">{label}</bdi>
        </button>
      ) : (
        <bdi dir="ltr">{label || "—"}</bdi>
      )}
      {platform && <small className="table-subline">{platform}</small>}
    </span>
  );
  const orderWord = (status: string) =>
    status === "Buy" ? t("Buy") : status === "In Progress" ? t("In progress") : status === "Done" ? t("Done, POH still to upload") : status;

  if (error)
    return (
      <section className="panel portal-gap" role="alert">
        <p className="form-error">{t(error)}</p>
        <div>
          <button type="button" className="small-btn" onClick={() => load()}>
            {t("Try again")}
          </button>
        </div>
      </section>
    );
  if (!data) return <div className="dash-loading">{t("Loading…")}</div>;

  const queue: Row[] = data.queue || [];
  const stuck: Row[] = data.stuck || [];
  const low: Row[] = data.low || [];
  const count = (s: Stage) => queue.filter((r) => r.stage === s).length;
  const shown = stage === "all" ? queue : queue.filter((r) => r.stage === stage);

  return (
    <div className="buy-next" style={{ display: "flex", flexDirection: "column", gap: 12, marginBlockEnd: 22 }}>
      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <button type="button" className="small-btn" disabled={busy} onClick={() => load()}>
          <RefreshCw size={14} className={busy ? "spin" : undefined} /> {t("Refresh")}
        </button>
      </div>

      <details className="panel portal-gap" open>
        <summary>
          {t("Buy next")} <span className="count">{queue.length}</span>
        </summary>
        <small className="footnote">
          {t("The students of your accounts who do not have three approved gigs on the portal yet: closest to three first, then the longest without an order. Gigs pending on the portal and open orders count as on their way. Graduated, revoked and withdrawn students are left out.")}
        </small>
        <div className="coach-qc-tabs" role="group" aria-label={t("Next step")}>
          {(
            [
              ["all", t("All · {v0}", { v0: queue.length })],
              ["buy", t("Ready to buy · {v0}", { v0: count("buy") })],
              ["needs-place", t("Needs a place · {v0}", { v0: count("needs-place") })],
              ["waiting", t("Waiting · {v0}", { v0: count("waiting") })],
            ] as const
          ).map(([value, label]) => (
            <button key={value} type="button" className={"small-btn" + (stage === value ? " is-on" : "")} aria-pressed={stage === value} onClick={() => setStage(value)}>
              {label}
            </button>
          ))}
        </div>
        {shown.length ? (
          <div className="dash-table-wrap">
            <table className="dash-table">
              <thead>
                <tr>
                  <th>{t("Student")}</th>
                  <th>{t("Approved gigs")}</th>
                  <th>{t("Open orders")}</th>
                  <th>{t("Places")}</th>
                  <th>{t("Next step")}</th>
                  <th>{t("Last order")}</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.student_id}>
                    <td>{student(r.student_id, r.student_name, r.group_id)}</td>
                    <td>
                      <strong><bdi dir="ltr">{r.approved}/3</bdi></strong>
                      {r.pending > 0 && <small>{t("{v0} pending on the portal", { v0: r.pending })}</small>}
                    </td>
                    <td><bdi dir="ltr">{r.open_orders}</bdi></td>
                    <td>
                      {r.places.length
                        ? r.places.map((p: Row) => (
                            <span key={p.account_id} style={{ display: "block" }}>
                              {account(p.account_label, p.platform)}
                              {!p.usable && <small className="table-subline">{t("Not usable now")}</small>}
                            </span>
                          ))
                        : "—"}
                    </td>
                    <td>
                      {cue(r.level, line(r.step))}
                      {r.next_account_label && onAccount && (
                        <small>
                          <button type="button" className="text-link" onClick={() => onAccount(r.next_account_label)}>
                            {t("Record the order on this account")}
                          </button>
                        </small>
                      )}
                    </td>
                    <td>
                      {day(r.waiting_since)}
                      {r.days_waiting !== null && <small>{t("{v0} days ago", { v0: r.days_waiting })}</small>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="footnote">{queue.length ? t("Nothing in this list.") : t("Nobody to buy for: every student of your accounts has three approved gigs, or is not active.")}</p>
        )}
      </details>

      <details className="panel portal-gap" open={stuck.length > 0}>
        <summary>
          {t("Orders that are stuck")} <span className="count">{stuck.length}</span>
        </summary>
        <small className="footnote">{t("Open orders that nobody has moved for more than {v0} days, the oldest first.", { v0: data.stuck_after_days })}</small>
        {stuck.length ? (
          <div className="dash-table-wrap">
            <table className="dash-table">
              <thead>
                <tr>
                  <th>{t("Student")}</th>
                  <th>{t("Account")}</th>
                  <th>{t("Order state")}</th>
                  <th>{t("Waiting for")}</th>
                  <th>{t("No change for")}</th>
                  <th>{t("Placed by")}</th>
                </tr>
              </thead>
              <tbody>
                {stuck.map((o) => (
                  <tr key={o.order_id}>
                    <td>{student(o.student_id, o.student_name, o.group_id)}</td>
                    <td>{account(o.account_label, o.platform)}</td>
                    <td>{orderWord(o.status)}</td>
                    <td>{cue(o.level, line(o.waiting_for))}</td>
                    <td>
                      <strong><bdi dir="ltr">{t("{v0} days", { v0: o.days })}</bdi></strong>
                      <small>{t("Since {v0}", { v0: day(o.updated_at || o.created_at) })}</small>
                    </td>
                    <td>{o.coordinator ? (nameOf ? nameOf(o.coordinator) : o.coordinator) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="footnote">{t("No open order has gone more than {v0} days without a change.", { v0: data.stuck_after_days })}</p>
        )}
      </details>

      <details className="panel portal-gap" open={low.length > 0}>
        <summary>
          {t("Accounts low on credit")} <span className="count">{low.length}</span>
        </summary>
        <small className="footnote">
          {t("Accounts whose credit is less than one more order usually costs on them, or that have no credit left. The usual cost is the middle price of the account's own orders, or of its marketplace's when it has fewer than three. Prices are recorded on {v0} of {v1} orders you see.", {
            v0: data.prices?.priced ?? 0,
            v1: data.prices?.orders ?? 0,
          })}
        </small>
        {low.length ? (
          <div className="dash-table-wrap">
            <table className="dash-table">
              <thead>
                <tr>
                  <th>{t("Account")}</th>
                  <th>{t("State")}</th>
                  <th>{t("Available credit")}</th>
                  <th>{t("Usual cost")}</th>
                  <th>{t("Students")}</th>
                </tr>
              </thead>
              <tbody>
                {low.map((a) => (
                  <tr key={a.account_id}>
                    <td>{account(a.account_label, a.platform)}</td>
                    <td>{a.status ? t(a.status) : "—"}</td>
                    <td>
                      {cue(a.level, <bdi dir="ltr">{"$" + money.format(a.credits)}</bdi>)}
                      {a.pending_credits > 0 && <small>{t("{v0} pending", { v0: "$" + money.format(a.pending_credits) })}</small>}
                    </td>
                    <td>
                      {a.typical_cost !== null ? <strong><bdi dir="ltr">{"$" + money.format(a.typical_cost)}</bdi></strong> : "—"}
                      <small>{line(a.step)}</small>
                    </td>
                    <td><bdi dir="ltr">{a.students}</bdi></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="footnote">{t("No account is low on credit.")}</p>
        )}
      </details>
    </div>
  );
}
