"use client";

// The Quality Member's home (31 December 2026, design sections 6 and 6b): the
// review line. Counters (service links and portal gigs waiting, the oldest
// waiting, sent back) and one button, Start reviewing, which opens the lane
// with the oldest item: the Service links queue (tab "quality") or Portal gigs
// QC (tab "portal-qc"). The reviewing itself stays on those tabs.

import type { Translate } from "@/lib/i18n";
import { sumPortalFigures } from "@/lib/domain/portal-figures";
import { notCheckedYet } from "@/lib/domain/qc-numbers";
import { reviewAge, startLane } from "@/lib/domain/homes";
import { activeStudents } from "./common";
import { ago, Card, EmptyLine, LevelPill, TabLink, Tile, nowOf, type HatParts, type HomeReads, type HomesContext, type Row } from "./shared";

/** The review counts of this person's students: the same sums the classic quality dashboard shows. */
export function reviewCounts(ctx: HomesContext, reads: HomeReads) {
  const byId = new Map<string, Row>(((ctx.data.students || []) as Row[]).map((s) => [String(s.id), s]));
  // Active students only, as the classic dashboard counts them (a row whose student is not in view counts too).
  const rows = ((ctx.data.serviceSubmissionStatus || []) as Row[]).filter((r) => {
    const s = byId.get(String(r.student_id));
    return !s || s.lifecycle === "Active";
  });
  const sum = (key: string) => rows.reduce((n, r) => n + (Number(r[key]) || 0), 0);
  const portal = sumPortalFigures(activeStudents(ctx).map((s) => s.portal));
  // Waiting for the coach without our verdict yet, the definition Portal gigs QC also tells (lib/domain/qc-numbers).
  const gigs = notCheckedYet(portal);
  const gigsLane = ctx.tabs.includes("portal-qc");
  const links = sum("links_pending");
  const oldestLinkAt = reads.linkAges ? reads.linkAges.oldestPending : null;
  return {
    links,
    sentBack: sum("links_need_correction"),
    gigs,
    gigsLane,
    oldestLinkAt,
    lane: startLane({ links, gigs, oldestLinkAt, oldestGigAt: null, gigsLane }),
  };
}

export function buildQualityMember(ctx: HomesContext, t: Translate, _locale: string, reads: HomeReads): HatParts {
  const c = reviewCounts(ctx, reads);
  const age = reviewAge(c.oldestLinkAt, nowOf(ctx));
  const tiles: HatParts["tiles"] = {
    "links-waiting": <Tile label={t("Service links waiting")} value={c.links} level={c.links ? "watch" : "ok"} detail={t("Waiting for a review decision")} />,
    "gigs-waiting": (
      <Tile label={t("Portal gigs waiting")} value={c.gigs} level={c.gigs ? "watch" : "ok"} detail={t("Waiting for the coach on the portal, not checked by our team yet")} />
    ),
    // When the oldest waiting service link was submitted (Weekly progress's own read). The portal
    // gigs' waiting times are read only by the Portal gigs QC page, so they are not part of it.
    "oldest-waiting":
      reads.linkAges === undefined && c.links ? (
        <Tile label={t("Oldest service link waiting")} value="…" detail={t("Loading…")} />
      ) : !c.links ? (
        <Tile label={t("Oldest service link waiting")} value="—" detail={t("No service link is waiting.")} />
      ) : age.hours === null ? null : (
        <Tile
          label={t("Oldest service link waiting")}
          value={ago(t, age.hours)}
          level={age.level}
          extra={<span className="hm-tile-foot"><LevelPill t={t} level={age.level} word={age.level === "act" ? t("Late") : age.level === "watch" ? t("Over a day") : t("Within a day")} /></span>}
        />
      ),
    "sent-back": <Tile label={t("Sent back")} value={c.sentBack} detail={t("Service links waiting for the student's correction")} />,
  };
  const laneName = c.lane === "portal-qc" ? t("Portal gigs") : t("Service links");
  const cards: HatParts["cards"] = {
    "start-reviewing": (
      <Card id="start-reviewing" wide title={t("{v0} service links · {v1} portal gigs waiting", { v0: c.links, v1: c.gigs })}>
        <div className="hm-start">
          <p>
            {c.links || c.gigs
              ? t("Start reviewing opens the {v0} lane: {v1}", {
                  v0: laneName,
                  v1: c.oldestLinkAt && c.lane === "quality" ? t("it holds the oldest waiting item.") : t("it holds the most waiting items."),
                })
              : t("Nothing is waiting for review right now.")}
          </p>
          <button type="button" className="primary hm-big" onClick={() => ctx.goTo(c.lane)}>
            {t("Start reviewing")}
          </button>
        </div>
      </Card>
    ),
    "review-lanes": (
      <Card id="review-lanes" title={t("Your lanes")} sub={t("Each lane is its own tab; the counts are this view's.")}>
        <ul className="hm-list">
          <li>
            <span className="hm-list-main">
              <strong>{t("Service links")}</strong>
              <small>{t("{v0} waiting · {v1} sent back", { v0: c.links, v1: c.sentBack })}</small>
            </span>
            {ctx.tabs.includes("quality") && <TabLink ctx={ctx} module="quality">{t("Open")}</TabLink>}
          </li>
          {c.gigsLane ? (
            <li>
              <span className="hm-list-main">
                <strong>{t("Portal gigs")}</strong>
                <small>{t("{v0} not checked yet", { v0: c.gigs })}</small>
              </span>
              <TabLink ctx={ctx} module="portal-qc">{t("Open")}</TabLink>
            </li>
          ) : (
            <li>
              <EmptyLine>{t("Portal gigs QC is not open to this sign-in.")}</EmptyLine>
            </li>
          )}
        </ul>
      </Card>
    ),
  };
  return { tiles, cards };
}
