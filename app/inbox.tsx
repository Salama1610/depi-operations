"use client";

// "Needs attention" at the top of Home (25 December 2026): everything waiting
// on the signed-in person, worst first, from the five places that hold it.
// The list itself is lib/domain/inbox.ts. This panel draws it, and opens each
// row where it is handled with the navigation Home already uses.
//
// It reads the workspace the page already holds. Notifications and the open
// red flags are not part of the workspace, so the panel asks their own routes
// for them, once when it is shown and again when the workspace reloads or the
// bell closes, as the bell itself does when it opens (and the red flags again
// when the person presses Try again after a failure). It writes nothing:
// a notification is marked read in the bell, as before.

import { useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { useLocale, useT } from "@/lib/i18n/context";
import { tabsFor } from "@/lib/domain/access";
import { badgeColour, type Level } from "@/lib/domain/levels";
import { flagsFromReply, handlesFeedbackFlags, inboxItems, levelCounts, type InboxItem } from "@/lib/domain/inbox";
import { GroupId } from "./group-tag";

type Row = Record<string, any>;

/** The ways Home already opens a page or a record. */
export type InboxNav = {
  /** Open a page by its module id, as the sidebar does. */
  goTo: (module: string) => void;
  /** Put text in the page's search box, so the page shows the one record. */
  search: (text: string) => void;
  /** Open a student's sheet. */
  student: (id: string) => void;
  /** Open the notifications (the bell). */
  bell: () => void;
  /** Open Sessions on its Feedback tab, where red flags are handled. */
  feedback: () => void;
};

// Five rows at first (25 December 2026): the list sits under the page heading now, and the
// rest is one press away ("Show all"), so the page below it is not pushed down by ten rows.
const shownAtFirst = 5;
const levelOrder: Level[] = ["act", "watch", "none"];
const levelWords: Record<Level, string> = { act: "Act now", watch: "To watch", none: "No warning", ok: "No warning" };
const kindWords: Record<InboxItem["kind"], string> = {
  task: "Task",
  case: "Case",
  notification: "Notification",
  "account-problem": "Client account",
  "feedback-flag": "Feedback red flag",
};

/**
 * The line shown when the open red flags could not be read, so an empty list
 * is never taken for "no flags". Try again reads them again.
 */
export function FlagsUnavailable({ onRetry }: { onRetry: () => void }) {
  const t = useT();
  return (
    <p className="student-row" role="alert">
      <AlertTriangle size={16} aria-hidden="true" /> {t("The sessions' red flags could not be loaded.")}{" "}
      <button type="button" className="text-link" onClick={onRetry}>
        {t("Try again")}
      </button>
    </p>
  );
}

export function Inbox({ data, nav, bellOpen = false }: { data: Row | null | undefined; nav: InboxNav; bellOpen?: boolean }) {
  const t = useT();
  const locale = useLocale();
  const user: Row = data?.user || {};
  const me = String(user.id || "");
  const handlesFlags = handlesFeedbackFlags(user);
  // A new workspace (after any change is saved) is the moment to look again.
  const loadedAt = data?.serverTime;
  const [notifications, setNotifications] = useState<Row[]>([]);
  const [flags, setFlags] = useState<Row[]>([]);
  // Whether the last reading of the red flags failed, and a count Try again
  // raises to read them once more.
  const [flagsFailed, setFlagsFailed] = useState(false);
  const [flagsTry, setFlagsTry] = useState(0);
  const [error, setError] = useState("");
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    // While the bell is open the person is reading them there; look again when it closes.
    if (!me || bellOpen) return;
    let live = true;
    fetch("/api/notifications")
      .then((r) => r.json())
      .then((x) => {
        if (!live) return;
        if (x?.error) setError(x.error);
        else {
          setError("");
          setNotifications(Array.isArray(x?.notifications) ? x.notifications : []);
        }
      })
      .catch(() => live && setError("Notifications are unavailable."));
    return () => {
      live = false;
    };
  }, [me, bellOpen, loadedAt]);

  useEffect(() => {
    if (!me || !handlesFlags) return;
    let live = true;
    // Nothing else on Coach Operations' Home says when the flags cannot be
    // read: their dashboard has no red card, and the red card on the other
    // Home hides itself on a failure. So this panel says it, with Try again.
    // The flags read before a failure stay listed.
    fetch("/api/feedback?summary=1")
      .then((r) => r.json())
      .then((x) => {
        if (!live) return;
        const got = flagsFromReply(x);
        if (got) {
          setFlags(got);
          setFlagsFailed(false);
        } else setFlagsFailed(true);
      })
      .catch(() => live && setFlagsFailed(true));
    return () => {
      live = false;
    };
  }, [me, handlesFlags, loadedAt, flagsTry]);

  if (!me) return null;
  const items = inboxItems({
    user,
    tasks: data?.tasks,
    cases: data?.cases,
    students: data?.students,
    accounts: data?.accounts,
    notifications,
    flags,
  });
  const counts = levelCounts(items);
  const shown = showAll ? items : items.slice(0, shownAtFirst);
  const tabs = new Set<string>(tabsFor(user, { accounts: data?.accounts, groups: data?.groups }));
  const day = (iso: string) =>
    new Date(iso).toLocaleDateString(locale === "ar" ? "ar-EG-u-nu-latn" : "en-GB", { timeZone: "Africa/Cairo", day: "numeric", month: "short" });

  // The students whose sheet Home can open: the ones in this workspace.
  const sheets = new Set<string>((data?.students || []).map((s: Row) => String(s.id)));
  // Where a row opens. A page this person does not have falls back to the
  // student's sheet, if the student is in their workspace; with neither, the
  // row is drawn as plain text, as nothing would open.
  const opener = (item: InboxItem): (() => void) | null => {
    const { module, id, student_id } = item.place;
    if (module === "notifications") return nav.bell;
    if (module === "sessions") return tabs.has("sessions") ? nav.feedback : null;
    if (tabs.has(module))
      return () => {
        nav.goTo(module);
        nav.search(id);
      };
    return student_id && sheets.has(student_id) ? () => nav.student(student_id) : null;
  };

  const wordOf = (item: InboxItem) =>
    item.kind === "feedback-flag" ? (item.word ? t("{v0} out of 5", { v0: item.word }) : t("Red flag")) : item.word ? t(item.word) : t(levelWords[item.level]);

  return (
    <section className="panel" aria-labelledby="inbox-heading" style={{ marginBlockEnd: 22 }}>
      <div className="panel-heading">
        <div>
          <div className="eyebrow">{t("WAITING ON YOU")}</div>
          <h2 id="inbox-heading">
            {t("Needs attention")} <span className="count">{items.length}</span>
          </h2>
        </div>
        <div className="role-tags">
          {levelOrder
            .filter((level) => counts[level] > 0)
            .map((level) => (
              <span key={level} className={"badge " + badgeColour[level]}>
                {t(levelWords[level])}: {counts[level]}
              </span>
            ))}
        </div>
      </div>
      {error && (
        <p className="student-row" role="alert">
          <AlertTriangle size={16} aria-hidden="true" /> {t(error)}
        </p>
      )}
      {handlesFlags && flagsFailed && <FlagsUnavailable onRetry={() => setFlagsTry((n) => n + 1)} />}
      {items.length ? (
        <div>
          {shown.map((item) => {
            const open = opener(item);
            const body = (
              <>
                <span className="student-identity">
                  <strong>{item.title || t(kindWords[item.kind])}</strong>
                  <small>
                    {t(kindWords[item.kind])}
                    {item.about && (
                      <>
                        {" · "}
                        {item.about.type === "group" ? <GroupId id={item.about.id} /> : item.about.label}
                      </>
                    )}
                    {item.due && <> · {t("Due {v0}", { v0: day(item.due) })}</>}
                    {/* When the coordinator reported it, so an old report fixed some other way is recognisable. */}
                    {item.kind === "account-problem" && item.since && <> · {t("reported {v0}", { v0: day(item.since) })}</>}
                  </small>
                </span>
                {item.overdue && <span className="badge red">{t("Overdue")}</span>}
                <span className={"badge " + badgeColour[item.level]}>{wordOf(item)}</span>
              </>
            );
            return open ? (
              <button key={item.key} type="button" className="student-row" onClick={open}>
                {body}
              </button>
            ) : (
              <div key={item.key} className="student-row">
                {body}
              </div>
            );
          })}
          {items.length > shownAtFirst && (
            <div className="student-row">
              <button type="button" className="text-link" onClick={() => setShowAll(!showAll)} aria-expanded={showAll}>
                {showAll ? t("Show fewer") : t("Show all ({v0})", { v0: items.length })}
              </button>
            </div>
          )}
        </div>
      ) : (
        // Not said while part of the list could not be read: it may not be true.
        !error && !(handlesFlags && flagsFailed) && <p className="student-row">{t("Nothing is waiting on you right now.")}</p>
      )}
    </section>
  );
}
