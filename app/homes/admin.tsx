"use client";

// The Operations Systems / Admin home (31 December 2026, design section 6d):
// programme health (graduation, data freshness, risk, work waiting), the
// Management readings the console already has (team activity, the post-round
// report, round payments, the Dashboard), and the data that needs them.

import type { Translate } from "@/lib/i18n";
import { freshnessTile, graduationTile, riskTile, sheetTimes, workWaitingTile } from "./common";
import { Card, EmptyLine, LevelPill, TabLink, type HatParts, type HomeReads, type HomesContext } from "./shared";

export function buildAdmin(ctx: HomesContext, t: Translate, locale: string, reads: HomeReads): HatParts {
  const reading = (module: string, title: string, text: string) =>
    ctx.tabs.includes(module) ? (
      <li key={module}>
        <span className="hm-list-main">
          <strong>{title}</strong>
          <small>{text}</small>
        </span>
        <TabLink ctx={ctx} module={module}>{t("Open")}</TabLink>
      </li>
    ) : null;
  const readings = [
    reading("team-activity", t("Team activity"), t("How the staff use the system, counted from the activity log")),
    reading("round-report", t("Post-round report"), t("The round's report, money included")),
    reading("round-payments", t("Round payments"), t("What each coach, coordinator and supervisor is owed")),
    reading("dashboard", t("Dashboard"), t("Every tracker and what everyone did")),
  ].filter(Boolean);
  const release = reads.portal ? reads.portal.releaseWaiting : null;

  return {
    tiles: {
      graduation: graduationTile(ctx, t),
      "sheet-freshness": freshnessTile(ctx, t, locale, reads),
      "risk-levels": riskTile(ctx, t),
      "work-waiting": workWaitingTile(ctx, t),
    },
    cards: {
      "management-readings": readings.length ? (
        <Card id="management-readings" wide title={t("Management readings")} sub={t("The readings the console already keeps")}>
          <ul className="hm-list hm-list-grid">{readings}</ul>
        </Card>
      ) : null,
      "data-needs": (
        <Card id="data-needs" title={t("Data that needs you")}>
          {reads.portal === undefined ? (
            <EmptyLine>{t("Loading…")}</EmptyLine>
          ) : reads.portal === null ? (
            <EmptyLine>{t("The portal sheets could not be read here. The Gigs portal view has them.")}</EmptyLine>
          ) : (
            <ul className="hm-list">
              <li>
                <span className="hm-list-main">
                  <strong>{t("Portal sheets")}</strong>
                  <small>{sheetTimes(t, locale, reads)}</small>
                </span>
                {reads.portal.canUpload && ctx.tabs.includes("portal") && <TabLink ctx={ctx} module="portal">{t("Upload")}</TabLink>}
              </li>
              {release !== null && (
                <li>
                  <span className="hm-list-main">
                    <strong>{t("Graduates still holding account places")}</strong>
                    <small>{t("Released on the Gigs portal view, after you confirm the count")}</small>
                  </span>
                  <LevelPill t={t} level={release ? "watch" : "ok"} word={String(release)} />
                  {ctx.tabs.includes("portal") && <TabLink ctx={ctx} module="portal">{t("Review")}</TabLink>}
                </li>
              )}
            </ul>
          )}
        </Card>
      ),
    },
  };
}
