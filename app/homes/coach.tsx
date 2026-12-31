"use client";

// The coach's home (31 December 2026, design section 6): Today on a phone.
// Today's sessions (and any still to confirm) with Join, the join login reveal
// the Sessions tab already has, Confirm and Attendance, every target at least
// 44 pixels; then the gigs our quality team decided that wait for the coach on
// the portal, from the Gigs tab's own read. The buttons call the console's own
// actions with the same inputs as the Sessions tab.

import { Check, ExternalLink, LockKeyhole, Users } from "lucide-react";
import type { Translate } from "@/lib/i18n";
import { safeHref } from "@/lib/safe-href";
import { waitsForCoach } from "@/lib/domain/coach-gigs-view";
import { addDays, cairoDay, programmeWeekStart } from "@/lib/domain/programme-week";
import { sessionEnded } from "@/lib/domain/session-time";
import { attendanceSaved } from "@/lib/domain/homes";
import { GroupId } from "../group-tag";
import { Card, EmptyLine, LevelPill, TabLink, Tile, clock, dayTime, nowOf, type HatParts, type HomeReads, type HomesContext, type Row } from "./shared";

/** The sessions this person answers for as a coach: the session's own coach, else the group's coaches. */
export function coachSessions(ctx: HomesContext): Row[] {
  const d = ctx.data;
  const me = d.user?.id;
  const groupsById = new Map<string, Row>(((d.groups || []) as Row[]).map((g) => [String(g.id), g]));
  const coached = new Set(((d.groupCoaches || []) as Row[]).filter((c) => c.user_id === me && c.status === "Active").map((c) => String(c.group_id)));
  return ((d.sessions || []) as Row[]).filter(
    (s) => s.status !== "Cancelled" && (s.coach_id ? s.coach_id === me : groupsById.get(String(s.group_id))?.coach === me || coached.has(String(s.group_id))),
  );
}

export function buildCoach(ctx: HomesContext, t: Translate, locale: string, reads: HomeReads): HatParts {
  const now = nowOf(ctx);
  const today = cairoDay(now);
  const weekFrom = programmeWeekStart(today);
  const weekTo = addDays(weekFrom, 7);
  const mine = coachSessions(ctx).sort((a, b) => String(a.starts_at).localeCompare(String(b.starts_at)));
  const todays = mine.filter((s) => cairoDay(s.starts_at) === today);
  // Today's, then any later one whose confirming is open now (the 48 hours before it).
  const shown = mine.filter((s) => cairoDay(s.starts_at) === today || (Date.parse(s.starts_at) > now && ctx.canAttend(s)));
  const toConfirm = mine.filter((s) => {
    const day = cairoDay(s.starts_at);
    return day >= weekFrom && day < weekTo && Date.parse(s.starts_at) > now && !s.coach_confirmed_at && !s.coach_unavailable;
  });
  const registers = mine.filter((s) => ctx.takesAttendance(s) && !attendanceSaved(ctx.checklistOf(s)));
  const next = mine.find((s) => Date.parse(s.starts_at) > now && cairoDay(s.starts_at) !== today);
  const gigsTab = ctx.tabs.includes("coach-gigs");
  const waiting = reads.coachGigs ? reads.coachGigs.filter(waitsForCoach) : null;
  const linkOf = (s: Row) => ((ctx.data.groups || []) as Row[]).find((g) => g.id === s.group_id)?.session_link;

  const tiles: HatParts["tiles"] = {
    "coach-today": (
      <Tile
        label={t("Sessions today")}
        value={todays.length}
        detail={t("{v0} still to come", { v0: todays.filter((s) => Date.parse(s.starts_at) > now).length })}
      />
    ),
    "coach-to-confirm": (
      <Tile
        label={t("Waiting for your confirmation")}
        value={toConfirm.length}
        level={toConfirm.length ? "watch" : "ok"}
        detail={t("This week · confirming opens 48 hours before")}
      />
    ),
    "coach-attendance-due": (
      <Tile label={t("Registers to take")} value={registers.length} level={registers.length ? "act" : "ok"} detail={t("Sessions that started, register not complete")} />
    ),
    "coach-gigs-waiting": !gigsTab ? null : reads.coachGigs === undefined ? (
      <Tile label={t("Gigs waiting for you")} value="…" detail={t("Loading…")} />
    ) : waiting === null ? null : (
      <Tile label={t("Gigs waiting for you")} value={waiting.length} level={waiting.length ? "watch" : "ok"} detail={t("Checked by our quality team; carry them out on the portal")} />
    ),
  };

  const sessionCard = (s: Row) => {
    const link = linkOf(s);
    const kind = ctx.joinKind(s);
    const started = Date.parse(s.starts_at) <= now;
    const ended = sessionEnded(s as any, now);
    const state = ended ? t("Ended") : started ? t("Live now") : s.coach_confirmed_at ? t("Confirmed") : t("Starts at {v0}", { v0: clock(s.starts_at, locale) });
    return (
      <article key={s.id} className="hm-session">
        <div className="hm-session-head">
          <strong>
            <bdi>{cairoDay(s.starts_at) === today ? clock(s.starts_at, locale) : dayTime(s.starts_at, locale)}</bdi>
          </strong>
          <span className="badge neutral">{state}</span>
        </div>
        <span className="hm-session-group">
          <GroupId id={s.group_id} />
          {s.title ? <> · {s.title}</> : null}
        </span>
        {s.week && !String(s.title || "").includes(String(s.week)) ? <small>{t("Week {v0}", { v0: s.week })}</small> : null}
        <div className="hm-session-actions">
          {link ? (
            <a className="small-btn hm-tap" href={safeHref(link)} target="_blank" rel="noreferrer">
              <ExternalLink size={16} aria-hidden /> {t("Join")}
            </a>
          ) : (
            <span className="small-btn hm-tap is-missing">{t("No link yet")}</span>
          )}
          {kind && (
            <button type="button" className="small-btn hm-tap" disabled={ctx.busy} onClick={() => ctx.showJoinLogin(s, kind)}>
              <LockKeyhole size={16} aria-hidden /> {kind === "coach" ? t("Coach login") : t("Coordinator login")}
            </button>
          )}
          {ctx.canAttend(s) && (
            <button type="button" className="small-btn hm-tap" disabled={ctx.busy} onClick={() => ctx.quick("session_confirm", { id: s.id })}>
              <Check size={16} aria-hidden /> {t("Confirm")}
            </button>
          )}
          {ctx.takesAttendance(s) && (
            <button type="button" className="primary hm-tap hm-wide-tap" onClick={() => ctx.openAttendance(s)}>
              <Users size={16} aria-hidden /> {attendanceSaved(ctx.checklistOf(s)) ? t("Attendance taken") : t("Attendance")}
            </button>
          )}
        </div>
      </article>
    );
  };

  const cards: HatParts["cards"] = {
    "coach-sessions": (
      <Card id="coach-sessions" wide title={t("Your sessions today")} side={ctx.tabs.includes("sessions") ? <TabLink ctx={ctx} module="sessions">{t("Sessions")}</TabLink> : undefined}>
        {shown.length ? (
          <div className="hm-sessions">{shown.map(sessionCard)}</div>
        ) : (
          <EmptyLine>
            {next
              ? t("No session today. Your next one: {v0} · {v1}", { v0: dayTime(next.starts_at, locale), v1: next.group_id })
              : t("No session today, and none planned for you yet.")}
          </EmptyLine>
        )}
      </Card>
    ),
    "carry-out": !gigsTab ? null : (
      <Card
        id="carry-out"
        title={t("Carry out on the portal")}
        sub={waiting ? t("{v0} waiting", { v0: waiting.length }) : undefined}
        side={<TabLink ctx={ctx} module="coach-gigs">{t("Open Gigs")}</TabLink>}
      >
        {reads.coachGigs === undefined ? (
          <EmptyLine>{t("Loading…")}</EmptyLine>
        ) : waiting === null ? (
          <EmptyLine>{t("The gigs could not be read here. The Gigs tab lists them.")}</EmptyLine>
        ) : waiting.length ? (
          <ul className="hm-list">
            {waiting.slice(0, 5).map((g) => (
              <li key={g.id}>
                <span className="hm-list-main">
                  <strong>{g.title || t("Gig")}</strong>
                  <small>
                    {g.student?.name || ""}
                    {g.student?.group_id ? <> · <GroupId id={g.student.group_id} /></> : null}
                  </small>
                </span>
                <LevelPill t={t} level={g.qc_status === "Approved" ? "ok" : "act"} word={g.qc_status === "Approved" ? t("Our verdict: approve") : t("Our verdict: reject")} />
              </li>
            ))}
          </ul>
        ) : (
          <EmptyLine>{t("No gig is waiting for you on the portal.")}</EmptyLine>
        )}
      </Card>
    ),
  };
  return { tiles, cards };
}
