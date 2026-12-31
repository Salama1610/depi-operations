"use client";

// The Operations Coordinator's home (31 December 2026, design section 6): the
// weekly round. Their groups worst first with three bars each (contacted,
// sessions checked, attendance saved), a "Do next" strip of up to three
// concrete things, and today's sessions. Every button opens the console's own
// form or tab; nothing is done here that the classic screens do not do.

import type { ReactNode } from "react";
import type { Translate } from "@/lib/i18n";
import { storedTitle } from "@/lib/i18n/stored-title";
import { percentLevel, type Level } from "@/lib/domain/levels";
import { addDays, cairoDay, programmeWeekStart } from "@/lib/domain/programme-week";
import { sessionEnded } from "@/lib/domain/session-time";
import { attendanceSaved, coordinatorStepsDone, doNext, groupRound, riskByLevel, sharePct, type DoNextItem } from "@/lib/domain/homes";
import { GroupId } from "../group-tag";
import { Bar, Card, EmptyLine, LevelPill, TabLink, Tile, clock, dayTime, nowOf, type HatParts, type HomesContext, type Row } from "./shared";

/** The groups a coordinator's home is about: their own; with none, every group in view, as the classic Overview does. */
export function coordinatorGroups(ctx: HomesContext): Row[] {
  const groups: Row[] = ctx.data.groups || [];
  const me = ctx.data.user?.id;
  const own = groups.filter((g) => g.coordinator === me);
  return own.length ? own : groups;
}

// The worst groups only (31 December 2026): a coordinator with twenty groups
// would otherwise scroll past the rest of the home; Weekly progress lists them all.
const ROUND_ROWS = 8;

const roundWord: Record<Level, string> = { act: "Behind", watch: "To watch", ok: "On track", none: "No figures yet" };

export function buildCoordinator(ctx: HomesContext, t: Translate, locale: string): HatParts {
  const d = ctx.data;
  const me = d.user?.id;
  const now = nowOf(ctx);
  const mine = coordinatorGroups(ctx);
  const gids = new Set(mine.map((g) => String(g.id)));
  const students = ((d.students || []) as Row[]).filter((s) => gids.has(s.group_id) && s.lifecycle === "Active");
  const today = cairoDay(now);
  const weekFrom = programmeWeekStart(today);
  const weekTo = addDays(weekFrom, 7);
  const sessions = ((d.sessions || []) as Row[]).filter((s) => s.status !== "Cancelled" && gids.has(s.group_id));
  const week = sessions.filter((s) => {
    const day = cairoDay(s.starts_at);
    return day >= weekFrom && day < weekTo;
  });
  const held = week.filter((s) => sessionEnded(s as any, now));
  const checked = (s: Row) => coordinatorStepsDone(ctx.checklistOf(s));
  const saved = (s: Row) => attendanceSaved(ctx.checklistOf(s));
  const toCheck = held.filter((s) => !checked(s));
  const nowIso = new Date(now).toISOString();
  const myOverdue = ((d.tasks || []) as Row[]).filter((x) => x.owner === me && x.status === "Open" && String(x.due || "") < nowIso);
  const contactDue = students.filter((s) => s.contact_due);
  const risk = riskByLevel(students);
  const contactedPct = sharePct(students.length - contactDue.length, students.length);
  const toConfirm = sessions.filter((s) => Date.parse(s.starts_at) > now && ctx.canAttend(s));

  const tiles: HatParts["tiles"] = {
    "at-risk": (
      <Tile
        label={t("Students at risk")}
        value={risk.atRisk}
        level={risk.act ? "act" : risk.watch ? "watch" : students.length ? "ok" : null}
        detail={t("{v0} critical · {v1} at risk, of {v2} active students", { v0: risk.act, v1: risk.watch, v2: students.length })}
        extra={<TabLink ctx={ctx} module="students">{t("Students")}</TabLink>}
      />
    ),
    "contacts-due": (
      <Tile
        label={t("Contacts still due this week")}
        value={contactDue.length}
        level={students.length ? percentLevel(contactedPct) : null}
        detail={t("{v0} of {v1} students contacted · due by Thursday", { v0: students.length - contactDue.length, v1: students.length })}
      />
    ),
    "sessions-to-check": (
      <Tile
        label={t("Sessions to check")}
        value={toCheck.length}
        level={toCheck.length ? "watch" : held.length ? "ok" : null}
        detail={t("Held this week, your steps not ticked yet · {v0} held", { v0: held.length })}
        extra={ctx.tabs.includes("sessions") ? <TabLink ctx={ctx} module="sessions">{t("Sessions")}</TabLink> : undefined}
      />
    ),
    "my-overdue": (
      <Tile
        label={t("Your overdue tasks")}
        value={myOverdue.length}
        level={myOverdue.length ? "act" : "ok"}
        detail={t("Open tasks past their date")}
        extra={ctx.tabs.includes("work") ? <TabLink ctx={ctx} module="work">{t("My work")}</TabLink> : undefined}
      />
    ),
  };

  // ---- Do next ----
  const next = doNext({ contactDue, toConfirm, toCheck, overdueTasks: myOverdue }, now);
  const openSession = (s: Row) => {
    ctx.goTo("sessions");
    ctx.search(String(s.group_id));
  };
  const nextCard = (item: DoNextItem) => {
    const r = item.row;
    let title = "";
    let meta: ReactNode = null;
    let primary: ReactNode = null;
    let second: ReactNode = null;
    if (item.kind === "task") {
      title = storedTitle(t, r.title);
      meta = t("Overdue since {v0}", { v0: dayTime(r.due, locale) });
      if (ctx.tabs.includes("work"))
        primary = (
          <button type="button" className="primary" onClick={() => { ctx.goTo("work"); ctx.search(String(r.id)); }}>
            {t("Open in My work")}
          </button>
        );
    } else if (item.kind === "confirm") {
      title = t("Confirm the session of {v0}", { v0: r.group_id });
      meta = dayTime(r.starts_at, locale);
      primary = (
        <button type="button" className="primary" disabled={ctx.busy} onClick={() => ctx.quick("session_confirm", { id: r.id })}>
          {t("Confirm attending")}
        </button>
      );
      second = (
        <button type="button" className="small-btn" onClick={() => openSession(r)}>
          {t("Open")}
        </button>
      );
    } else if (item.kind === "check") {
      title = t("Check the session of {v0}", { v0: r.group_id });
      meta = t("Held {v0} · your steps are not ticked yet", { v0: dayTime(r.starts_at, locale) });
      primary = (
        <button type="button" className="primary" onClick={() => openSession(r)}>
          {t("Open in Sessions")}
        </button>
      );
    } else {
      title = t("Contact {v0}", { v0: r.name });
      meta = (
        <>
          <GroupId id={r.group_id} /> · {r.last_contact ? t("last contact {v0}", { v0: dayTime(r.last_contact, locale) }) : t("never contacted")}
        </>
      );
      if (ctx.may("contact"))
        primary = (
          <button type="button" className="primary" onClick={() => ctx.open("contact", { student_id: r.id })}>
            {t("Log contact")}
          </button>
        );
      second = (
        <button type="button" className="small-btn" onClick={() => ctx.openStudent(String(r.id))}>
          {t("Open")}
        </button>
      );
    }
    return (
      <article key={item.kind + item.id} className={"hm-next is-" + item.level}>
        <LevelPill t={t} level={item.level} />
        <h3>{title}</h3>
        <p>{meta}</p>
        <div className="hm-next-actions">
          {primary}
          {second}
        </div>
      </article>
    );
  };

  // ---- The weekly round ----
  const round = groupRound(
    mine.map((g) => {
      const gs = students.filter((s) => s.group_id === g.id);
      const gh = held.filter((s) => s.group_id === g.id);
      return {
        id: String(g.id),
        students: gs.length,
        contacted: gs.filter((s) => !s.contact_due).length,
        held: gh.length,
        checked: gh.filter(checked).length,
        saved: gh.filter(saved).length,
      };
    }),
  );
  const trackOf = new Map(mine.map((g) => [String(g.id), g.track]));

  // ---- Today's sessions ----
  const todays = sessions.filter((s) => cairoDay(s.starts_at) === today).sort((a, b) => String(a.starts_at).localeCompare(String(b.starts_at)));
  const sessionState = (s: Row): { level: Level; word: string } => {
    if (sessionEnded(s as any, now)) return checked(s) ? { level: "ok", word: t("Checked") } : { level: "watch", word: t("Ended · not checked") };
    if (Date.parse(s.starts_at) <= now) return { level: "none", word: t("Live now") };
    return s.coordinator_confirmed_at ? { level: "ok", word: t("Confirmed") } : { level: "none", word: t("Upcoming") };
  };

  const cards: HatParts["cards"] = {
    "do-next": (
      <Card id="do-next" wide title={t("Do next")} sub={next.length ? t("The oldest of each kind, worst first") : undefined}>
        {next.length ? <div className="hm-next-row">{next.map(nextCard)}</div> : <EmptyLine>{t("Nothing to do next: no contact, session or task is waiting on you.")}</EmptyLine>}
      </Card>
    ),
    "weekly-round": (
      <Card
        id="weekly-round"
        wide
        title={t("This week's round")}
        sub={t("Worst group first · contacts, session checks and attendance this programme week")}
        side={ctx.tabs.includes("weekly") ? <TabLink ctx={ctx} module="weekly">{t("Weekly progress")}</TabLink> : undefined}
      >
        {round.length ? (
          <div className="hm-round">
            {round.slice(0, ROUND_ROWS).map((g) => (
              <div key={g.id} className="hm-round-row">
                <button type="button" className="hm-round-name" onClick={() => { ctx.goTo("students"); ctx.search(g.id); }}>
                  <strong><GroupId id={g.id} /></strong>
                  <small>{[trackOf.get(g.id), t("{v0} students", { v0: g.students })].filter(Boolean).join(" · ")}</small>
                </button>
                <Bar t={t} label={t("Contacted")} part={g.contacted} whole={g.students} level={percentLevel(g.contactedPct)} />
                <Bar t={t} label={t("Sessions checked")} part={g.checked} whole={g.held} level={percentLevel(g.checkedPct)} />
                <Bar t={t} label={t("Attendance saved")} part={g.saved} whole={g.held} level={percentLevel(g.savedPct)} />
                <LevelPill t={t} level={g.level} word={t(roundWord[g.level])} />
              </div>
            ))}
            {round.length > ROUND_ROWS && <p className="hm-note">{t("The worst {v0} of {v1} groups; Weekly progress has them all.", { v0: ROUND_ROWS, v1: round.length })}</p>}
          </div>
        ) : (
          <EmptyLine>{t("No groups are assigned to you yet.")}</EmptyLine>
        )}
      </Card>
    ),
    "today-sessions": (
      <Card id="today-sessions" title={t("Today's sessions")} side={ctx.tabs.includes("sessions") ? <TabLink ctx={ctx} module="sessions">{t("Sessions")}</TabLink> : undefined}>
        {todays.length ? (
          <ul className="hm-list">
            {todays.map((s) => {
              const state = sessionState(s);
              return (
                <li key={s.id}>
                  <span className="hm-time"><bdi>{clock(s.starts_at, locale)}</bdi></span>
                  <span className="hm-list-main">
                    <strong><GroupId id={s.group_id} /></strong>
                    <small>{[s.title, ctx.owner(s.coach_id || mine.find((g) => g.id === s.group_id)?.coach)].filter(Boolean).join(" · ")}</small>
                  </span>
                  <LevelPill t={t} level={state.level} word={state.word} />
                </li>
              );
            })}
          </ul>
        ) : (
          <EmptyLine>{t("No session in your groups today.")}</EmptyLine>
        )}
      </Card>
    ),
  };
  return { tiles, cards };
}
