"use client";

// The Quality Lead's home (31 December 2026, design section 6d): the review
// line of a Quality Member, plus the way to the Lead desk. The queue of each
// member, moving a student and sharing the waiting students out again are on
// Portal gigs QC (its Lead view), which works the queue out when it opens; the
// home links there rather than reading it, so opening Home does not re-sync
// the queue.

import type { Translate } from "@/lib/i18n";
import { buildQualityMember } from "./quality-member";
import { Card, TabLink, type HatParts, type HomeReads, type HomesContext } from "./shared";

export function buildQualityLead(ctx: HomesContext, t: Translate, locale: string, reads: HomeReads): HatParts {
  const member = buildQualityMember(ctx, t, locale, reads);
  return {
    tiles: member.tiles,
    cards: {
      ...member.cards,
      "member-queues": ctx.tabs.includes("portal-qc") ? (
        <Card id="member-queues" title={t("Queues per Quality Member")} side={<TabLink ctx={ctx} module="portal-qc">{t("Open the Lead view")}</TabLink>}>
          <p className="hm-text">
            {t("Each portal student has one Quality Member, who gets every gig of theirs still waiting for the coach. The Lead view shows how many students wait with each member, moves a student to someone else and shares the waiting students out again.")}
          </p>
        </Card>
      ) : null,
    },
  };
}
