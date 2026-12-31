"use client";

// Tiles several homes share (31 December 2026): the graduation figure, the
// portal sheets' freshness, risk by level and work waiting. Each is worked
// out from the workspace or from the Portal tab's own read; a figure the data
// cannot give is left out (null), never estimated.

import type { ReactNode } from "react";
import type { Translate } from "@/lib/i18n";
import { sumPortalFigures, graduateSplit } from "@/lib/domain/portal-figures";
import { graduationFigure, portalFreshness, riskByLevel, type GraduationFigure } from "@/lib/domain/homes";
import { ago, dayTime, LevelPill, TabLink, Tile, nowOf, type HomeReads, type HomesContext, type Row } from "./shared";

/** The programme's active students, as the classic Overview counts them. */
export const activeStudents = (ctx: HomesContext): Row[] => ((ctx.data.students || []) as Row[]).filter((s) => s.lifecycle === "Active");

/** Graduated of active students, from the portal sheets (lib/domain/portal-figures), against the target if one is set. */
export function graduationOf(ctx: HomesContext): GraduationFigure & { byTrack: number } {
  const active = activeStudents(ctx);
  const portal = sumPortalFigures(active.map((s) => s.portal));
  return { ...graduationFigure(portal.graduated, active.length), byTrack: portal.by_track };
}

/** The graduation figure's words under it: the target, or that none is set (never a Met or Missed without one). */
export function TargetLine({ t, fig }: { t: Translate; fig: GraduationFigure }) {
  if (fig.target === null) return <span className="hm-target-none">{t("Target not set")}</span>;
  return (
    <span className="hm-target">
      {t("Target {v0}%", { v0: fig.target })}{" "}
      {fig.met !== null && <LevelPill t={t} level={fig.met ? "ok" : "act"} word={fig.met ? t("Met") : t("Missed")} />}
    </span>
  );
}

export function graduationTile(ctx: HomesContext, t: Translate): ReactNode {
  const fig = graduationOf(ctx);
  if (!fig.total) return <Tile label={t("Graduated")} value="—" detail={t("No active students in your view yet.")} />;
  return (
    <Tile
      label={t("Graduated")}
      value={<bdi dir="ltr">{fig.pct}%</bdi>}
      detail={[t("{v0} of {v1} active students, from the portal sheets", { v0: fig.graduated, v1: fig.total }), graduateSplit(t, fig.graduated, fig.byTrack)].filter(Boolean).join(" · ")}
      extra={<TargetLine t={t} fig={fig} />}
    />
  );
}

/**
 * When the portal sheets in use were uploaded, the older of the two deciding
 * the colour. Left out while the Portal tab's read cannot give the times (a
 * demo sign-in, a role that does not see upload details, a failed read).
 */
export function freshnessTile(ctx: HomesContext, t: Translate, locale: string, reads: HomeReads, readOnly = false): ReactNode {
  if (reads.portal === undefined) return <Tile label={t("Portal sheets")} value="…" detail={t("Loading…")} />;
  const fresh = portalFreshness(reads.portal ? { students_at: reads.portal.studentsAt, gigs_at: reads.portal.gigsAt } : null, nowOf(ctx));
  if (!reads.portal || !fresh) return null;
  return (
    <Tile
      label={t("Portal sheets")}
      value={ago(t, fresh.hours)}
      level={fresh.level}
      detail={sheetTimes(t, locale, reads)}
      extra={
        <span className="hm-tile-foot">
          <LevelPill t={t} level={fresh.level} word={fresh.level === "ok" ? t("Fresh") : fresh.level === "watch" ? t("Ageing") : t("Stale")} />
          {!readOnly && reads.portal.canUpload && ctx.tabs.includes("portal") && (
            <TabLink ctx={ctx} module="portal">
              {t("Upload")}
            </TabLink>
          )}
        </span>
      }
    />
  );
}

/** "Students sheet: Mon 28 Dec, 1:32 pm · Gigs sheet: ..." */
export function sheetTimes(t: Translate, locale: string, reads: HomeReads) {
  const p = reads.portal;
  if (!p) return "";
  return [
    t("Students sheet: {v0}", { v0: p.studentsAt ? dayTime(p.studentsAt, locale) : t("not uploaded") }),
    t("Gigs sheet: {v0}", { v0: p.gigsAt ? dayTime(p.gigsAt, locale) : t("not uploaded") }),
  ].join(" · ");
}

export function riskTile(ctx: HomesContext, t: Translate, readOnly = false): ReactNode {
  const risk = riskByLevel(activeStudents(ctx));
  return (
    <Tile
      label={t("Students at risk")}
      value={risk.atRisk}
      level={risk.act ? "act" : risk.watch ? "watch" : risk.total ? "ok" : null}
      detail={t("{v0} of {v1} active students", { v0: risk.atRisk, v1: risk.total })}
      extra={
        <span className="hm-tile-foot">
          <LevelPill t={t} level="act" word={t("Critical: {v0}", { v0: risk.act })} />
          <LevelPill t={t} level="watch" word={t("At risk: {v0}", { v0: risk.watch })} />
          {!readOnly && ctx.tabs.includes("students") && (
            <TabLink ctx={ctx} module="students">
              {t("Students")}
            </TabLink>
          )}
        </span>
      }
    />
  );
}

/** Open tasks past their date and urgent open cases, in this person's view. */
export function workWaitingTile(ctx: HomesContext, t: Translate): ReactNode {
  const nowIso = new Date(nowOf(ctx)).toISOString();
  const open = ((ctx.data.tasks || []) as Row[]).filter((x) => x.status === "Open");
  const late = open.filter((x) => String(x.due || "") < nowIso).length;
  const urgent = ((ctx.data.cases || []) as Row[]).filter((c) => !["Closed", "Resolved"].includes(c.status) && /S1|S2/.test(String(c.severity))).length;
  return (
    <Tile
      label={t("Work waiting")}
      value={late}
      level={urgent ? "act" : late ? "watch" : "ok"}
      detail={t("Open tasks past their date · {v0} open in all · {v1} urgent open cases", { v0: open.length, v1: urgent })}
      extra={
        ctx.tabs.includes("work") ? (
          <TabLink ctx={ctx} module="work">
            {t("My work")}
          </TabLink>
        ) : undefined
      }
    />
  );
}
