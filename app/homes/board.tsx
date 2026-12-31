"use client";

// The Higher Board's home (31 December 2026, design section 6d, decision 5): a
// read-only briefing. The graduation figure (graduated of active students,
// from the portal sheets) against the target when one is set, students at
// three approved gigs, risk by level, marketplace credit and how fresh the
// data is. There is no action button anywhere on it: only links to read the
// same screens the team uses.
//
// The graduation target is not known yet (GRADUATION_TARGET is null): the
// figure is shown with "Target not set", and no Met or Missed.

import type { ReactNode } from "react";
import type { Translate } from "@/lib/i18n";
import { gigLadder, riskByLevel, sheetFreshness } from "@/lib/domain/homes";
import { activeStudents, graduationOf, graduationTile, riskTile, TargetLine } from "./common";
import { Card, EmptyLine, LevelPill, TabLink, Tile, ago, dayTime, nowOf, type HatParts, type HomeReads, type HomesContext, type Row } from "./shared";

export function buildBoard(ctx: HomesContext, t: Translate, locale: string, reads: HomeReads): HatParts {
  const now = nowOf(ctx);
  const active = activeStudents(ctx);
  const ladder = gigLadder(active);
  const risk = riskByLevel(active);
  const fig = graduationOf(ctx);
  const accounts = (ctx.data.accounts || []) as Row[];
  const credit = accounts.reduce((n, a) => n + (Number(a.credits) || 0), 0);
  const money = (n: number) => "$" + n.toLocaleString("en-US", { maximumFractionDigits: 0 });

  const tiles: HatParts["tiles"] = {
    graduation: graduationTile(ctx, t),
    "three-gigs": (
      <Tile
        label={t("Students at three approved gigs")}
        value={ladder.three}
        detail={t("of {v0} · two approved: {v1} · one: {v2} · none yet: {v3}", { v0: ladder.total, v1: ladder.two, v2: ladder.one, v3: ladder.none })}
      />
    ),
    "risk-levels": riskTile(ctx, t, true),
    // The credit left on the client accounts this person keeps; left out when none are in view.
    credit: accounts.length ? (
      <Tile label={t("Marketplace credit")} value={<bdi dir="ltr">{money(credit)}</bdi>} detail={t("Left across {v0} client accounts", { v0: accounts.length })} />
    ) : null,
  };

  const step = (label: string, n: number, cls: string) => (
    <span key={label} className={"hm-ladder-step " + cls} style={{ flexGrow: Math.max(n, 0) }} title={`${label}: ${n}`} />
  );
  const freshRow = (label: string, at: string | null | undefined): ReactNode => {
    const f = sheetFreshness(at, now);
    return (
      <li key={label}>
        <span className="hm-list-main">
          <strong>{label}</strong>
          <small>{at ? dayTime(at, locale) : t("not uploaded")}</small>
        </span>
        {f.hours !== null && <LevelPill t={t} level={f.level} word={f.level === "ok" ? t("Fresh") : f.level === "watch" ? t("Ageing") : t("Stale")} />}
      </li>
    );
  };
  // Links to read, drawn as links: the briefing itself changes nothing.
  const readLink = (module: string, title: string, text: string) =>
    ctx.tabs.includes(module) ? (
      <li key={module}>
        <span className="hm-list-main">
          <strong>{title}</strong>
          <small>{text}</small>
        </span>
        <TabLink ctx={ctx} module={module}>{t("Read")}</TabLink>
      </li>
    ) : null;
  const reading = [
    readLink("weekly", t("Weekly progress"), t("Each group's contact, sessions and attendance by week")),
    readLink("portal", t("Gigs portal view"), t("The cohort as the ministry portal lists it")),
    readLink("reports", t("Reports"), t("The programme's reports and downloads")),
  ].filter(Boolean);

  const cards: HatParts["cards"] = {
    "graduation-goal": (
      <Card id="graduation-goal" wide title={t("Graduation")} sub={t("Graduated of active students, from the portal's latest sheets")}>
        {fig.total ? (
          <div className="hm-goal">
            <div className="hm-goal-figure">
              <strong>
                <bdi dir="ltr">{fig.pct}%</bdi>
              </strong>
              <span>{t("{v0} of {v1} active students graduated", { v0: fig.graduated, v1: fig.total })}</span>
              <TargetLine t={t} fig={fig} />
            </div>
            <div className="hm-goal-bar" role="img" aria-label={t("{v0}% graduated", { v0: fig.pct ?? 0 })}>
              <span style={{ inlineSize: Math.min(100, fig.pct ?? 0) + "%" }} />
              {fig.target !== null && <i className="hm-goal-tick" style={{ insetInlineStart: fig.target + "%" }} />}
            </div>
            <div className="hm-ladder" role="img" aria-label={t("three or more: {v0} · two: {v1} · one: {v2} · none: {v3}", { v0: ladder.three, v1: ladder.two, v2: ladder.one, v3: ladder.none })}>
              {step(t("Three or more approved gigs"), ladder.three, "is-ok")}
              {step(t("Two approved"), ladder.two, "is-two")}
              {step(t("One approved"), ladder.one, "is-one")}
              {step(t("None yet"), ladder.none, "is-none")}
            </div>
            <p className="hm-legend">
              <span><i className="is-ok" />{t("Three or more approved gigs")}: {ladder.three}</span>
              <span><i className="is-two" />{t("Two approved")}: {ladder.two}</span>
              <span><i className="is-one" />{t("One approved")}: {ladder.one}</span>
              <span><i className="is-none" />{t("None yet")}: {ladder.none}</span>
            </p>
            <p className="hm-legend">
              {t("Risk by level")}: <LevelPill t={t} level="act" word={t("Critical: {v0}", { v0: risk.act })} /> <LevelPill t={t} level="watch" word={t("At risk: {v0}", { v0: risk.watch })} />
            </p>
          </div>
        ) : (
          <EmptyLine>{t("No active students in your view yet.")}</EmptyLine>
        )}
      </Card>
    ),
    "data-freshness": (
      <Card id="data-freshness" title={t("Data freshness")} sub={t("When each figure above was last read in")}>
        <ul className="hm-list">
          {reads.portal === undefined ? (
            <li><EmptyLine>{t("Loading…")}</EmptyLine></li>
          ) : reads.portal ? (
            <>
              {freshRow(t("Students sheet"), reads.portal.studentsAt)}
              {freshRow(t("Gigs sheet"), reads.portal.gigsAt)}
            </>
          ) : (
            <li><EmptyLine>{t("The portal sheets' upload times are not available to this sign-in.")}</EmptyLine></li>
          )}
          {ctx.data.serverTime && (
            <li>
              <span className="hm-list-main">
                <strong>{t("This page's figures")}</strong>
                <small>{ago(t, Math.max(0, (now - Date.parse(ctx.data.serverTime)) / 3600000))}</small>
              </span>
            </li>
          )}
        </ul>
      </Card>
    ),
    "look-closer": reading.length ? (
      <Card id="look-closer" title={t("Look closer, read-only")} sub={t("The same screens the team uses")}>
        <ul className="hm-list">{reading}</ul>
      </Card>
    ) : null,
  };
  return { tiles, cards };
}
