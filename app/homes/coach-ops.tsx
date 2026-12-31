"use client";

// Coach Operations' home (31 December 2026, design section 6d): sessions that
// need a decision. The sessions of the next seven days with no coach, a coach
// who cannot come, or a coach who has not confirmed though confirming is open,
// soonest first, each with Reassign: the Sessions tab's own "Change coach"
// form, with the same inputs. Then the attendance checks that need a look
// (the Attendance check tab's own read and rules) and the ways to coach
// standing, availability and the portal sheets' upload.

import type { Translate } from "@/lib/i18n";
import { sessionsNeedingDecision } from "@/lib/domain/homes";
import { reasonText } from "../quality-exceptions-view";
import { GroupId } from "../group-tag";
import { freshnessTile } from "./common";
import { Card, EmptyLine, LevelPill, TabLink, Tile, dayTime, nowOf, type HatParts, type HomeReads, type HomesContext, type Row } from "./shared";

export function buildCoachOps(ctx: HomesContext, t: Translate, locale: string, reads: HomeReads): HatParts {
  const d = ctx.data;
  const now = nowOf(ctx);
  const groupsById = new Map<string, Row>(((d.groups || []) as Row[]).map((g) => [String(g.id), g]));
  const coachOf = (s: Row) => s.coach_id || groupsById.get(String(s.group_id))?.coach || null;
  const sessions = (d.sessions || []) as Row[];
  const decisions = sessionsNeedingDecision(sessions, coachOf, now);
  // As the classic dashboard counts it: a coach who has not confirmed a session starting within 27 hours.
  const soon = sessions.filter(
    (s) => s.status === "Scheduled" && !s.coach_confirmed_at && !s.coach_unavailable && Date.parse(s.starts_at) > now && Date.parse(s.starts_at) - now <= 27 * 3600000,
  );
  const looksTab = ctx.tabs.includes("attendance-check");

  const tiles: HatParts["tiles"] = {
    decisions: (
      <Tile
        label={t("Sessions that need a decision")}
        value={decisions.length}
        level={decisions.some((x) => x.level === "act") ? "act" : decisions.length ? "watch" : "ok"}
        detail={t("Next 7 days · no confirmed coach, or the coach cannot come")}
      />
    ),
    "coach-not-confirmed": (
      <Tile label={t("Coach not confirmed (27 hours)")} value={soon.length} level={soon.length ? "watch" : "ok"} detail={t("Sessions starting soon")} />
    ),
    "attendance-looks": !looksTab ? null : reads.looks === undefined ? (
      <Tile label={t("Attendance checks")} value="…" detail={t("Loading…")} />
    ) : reads.looks === null ? null : (
      <Tile
        label={t("Attendance checks")}
        value={reads.looks.count}
        level={reads.looks.listed.some((s) => s.level === "act") ? "act" : reads.looks.count ? "watch" : "ok"}
        detail={t("Held sessions whose register needs a look")}
        extra={<TabLink ctx={ctx} module="attendance-check">{t("Attendance check")}</TabLink>}
      />
    ),
    "sheet-freshness": freshnessTile(ctx, t, locale, reads),
  };

  const reasonWord = (row: (typeof decisions)[number]) =>
    row.reason === "no-coach"
      ? t("No coach yet")
      : row.reason === "unavailable"
        ? t("{v0} cannot come", { v0: ctx.owner(row.coachId) })
        : t("{v0} has not confirmed", { v0: ctx.owner(row.coachId) });

  const cards: HatParts["cards"] = {
    "coach-decisions": (
      <Card
        id="coach-decisions"
        wide
        title={t("Sessions without a confirmed coach or with a coach unavailable")}
        sub={t("Soonest first, the next 7 days. Reassign opens the session's Change coach form.")}
        side={decisions.length ? <LevelPill t={t} level="watch" word={t("{v0} left", { v0: decisions.length })} /> : undefined}
      >
        {decisions.length ? (
          <ul className="hm-list">
            {decisions.map((row) => (
              <li key={row.session.id}>
                <span className="hm-list-main">
                  <strong>
                    <GroupId id={row.session.group_id} />
                    {row.session.title ? <> · {row.session.title}</> : null}
                  </strong>
                  <small>{dayTime(row.session.starts_at, locale)}</small>
                </span>
                <LevelPill t={t} level={row.level} word={reasonWord(row)} />
                {ctx.canReassign && (
                  <button type="button" className="primary hm-tap" onClick={() => ctx.open("session_coach", { ...row.session, mode: "existing", coach_id: "" })}>
                    {t("Reassign")}
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <EmptyLine>{t("Every session in the next 7 days has a confirmed coach.")}</EmptyLine>
        )}
      </Card>
    ),
    "attendance-looks-list": !looksTab ? null : (
      <Card id="attendance-looks-list" title={t("Needs a look")} sub={t("Registers the quality team's rules point at, not checked Valid yet")} side={<TabLink ctx={ctx} module="attendance-check">{t("Attendance check")}</TabLink>}>
        {reads.looks === undefined ? (
          <EmptyLine>{t("Loading…")}</EmptyLine>
        ) : reads.looks === null ? (
          <EmptyLine>{t("The attendance checks could not be read here. The Attendance check tab lists them.")}</EmptyLine>
        ) : reads.looks.listed.length ? (
          <ul className="hm-list">
            {reads.looks.listed.slice(0, 5).map((s) => (
              <li key={s.id} className="hm-list-wrap">
                <span className="hm-list-main">
                  <strong>
                    <GroupId id={s.group_id} /> · {dayTime(s.starts_at, locale)}
                  </strong>
                  <small>{s.coach_name || ""}</small>
                </span>
                <span className="qx-reasons">
                  {s.reasons.map((r) => (
                    <LevelPill key={r.code} t={t} level={r.level} word={reasonText(t, r)} />
                  ))}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyLine>{t("No register needs a look.")}</EmptyLine>
        )}
      </Card>
    ),
    "coach-shortcuts": (
      <Card id="coach-shortcuts" title={t("Coaches")}>
        <ul className="hm-list">
          {ctx.tabs.includes("portal") && (
            <li>
              <span className="hm-list-main">
                <strong>{t("Coach standing")}</strong>
                <small>{t("Each coach's students on the portal, on the Gigs portal view")}</small>
              </span>
              <TabLink ctx={ctx} module="portal">{t("Open")}</TabLink>
            </li>
          )}
          {ctx.tabs.includes("coaches") && (
            <li>
              <span className="hm-list-main">
                <strong>{t("Coach availability")}</strong>
                <small>{t("Who is free when, to pick a coach for a session")}</small>
              </span>
              <TabLink ctx={ctx} module="coaches">{t("Open")}</TabLink>
            </li>
          )}
          {reads.portal?.canUpload && ctx.tabs.includes("portal") && (
            <li>
              <span className="hm-list-main">
                <strong>{t("Upload the portal sheets")}</strong>
                <small>{t("The students and gigs sheets, on the Gigs portal view")}</small>
              </span>
              <TabLink ctx={ctx} module="portal">{t("Upload")}</TabLink>
            </li>
          )}
        </ul>
      </Card>
    ),
  };
  return { tiles, cards };
}
