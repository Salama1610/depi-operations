"use client";

// Project Operations' home (31 December 2026, design section 6d): reconcile
// and release. Each job shows its count and one button that opens the screen
// where it is done today; nothing changes on the home itself.
//
// Built from data the console has: the account places graduates still hold
// (the Portal tab's release notice, from its own read), the client-account
// orders stuck for more than five days (lib/domain/buy-next), the portal
// sheets' upload times, and the exports. Left out because the console holds
// no such data yet: differences with the ministry list and revocation
// requests (there is no request to revoke; revoking is done on the student).

import type { Translate } from "@/lib/i18n";
import { STUCK_AFTER_DAYS as ORDER_STUCK_DAYS, stuckOrders } from "@/lib/domain/buy-next";
import { sheetFreshness } from "@/lib/domain/homes";
import { freshnessTile, graduationTile, workWaitingTile } from "./common";
import { Card, EmptyLine, LevelPill, TabLink, Tile, ago, dayTime, nowOf, type HatParts, type HomeReads, type HomesContext, type Row } from "./shared";

export function buildProjectOps(ctx: HomesContext, t: Translate, locale: string, reads: HomeReads): HatParts {
  const now = nowOf(ctx);
  const orders = (ctx.data.accountOrders || []) as Row[];
  const boardTab = ctx.tabs.includes("service-operations");
  const stuck = boardTab ? stuckOrders(orders as any, now).length : null;
  const release = reads.portal ? reads.portal.releaseWaiting : reads.portal;

  const tiles: HatParts["tiles"] = {
    graduation: graduationTile(ctx, t),
    "sheet-freshness": freshnessTile(ctx, t, locale, reads),
    "orders-stuck":
      stuck === null ? null : (
        <Tile
          label={t("Orders stuck")}
          value={stuck}
          level={stuck ? "act" : "ok"}
          detail={t("Open client-account orders not moved for more than {v0} days", { v0: ORDER_STUCK_DAYS })}
        />
      ),
    "work-waiting": workWaitingTile(ctx, t),
  };

  const job = (key: string, count: number | null | undefined, title: string, text: string, module: string, button: string) => (
    <article key={key} className={"hm-job" + (count ? " is-waiting" : "")}>
      <div className="hm-job-head">
        {count === undefined ? (
          <span className="badge neutral">{t("Loading…")}</span>
        ) : (
          <LevelPill t={t} level={count ? "watch" : "ok"} word={count ? t("Waiting") : t("Done")} />
        )}
        <strong className="hm-job-count">{count ?? "…"}</strong>
      </div>
      <h3>{title}</h3>
      <p>{text}</p>
      {ctx.tabs.includes(module) && (
        <TabLink ctx={ctx} module={module} className={count ? "primary" : "small-btn"}>
          {button}
        </TabLink>
      )}
    </article>
  );

  const jobs = [
    // The Portal tab counts them for the people who upload the sheets or keep the accounts; null for anyone else.
    release === null
      ? null
      : job(
          "release",
          release,
          t("Graduates still holding account places"),
          t("The portal's students sheet marks them Graduated; their client-account places can go back to the pool. The Portal tab shows the count again and releases them on your confirmation."),
          "portal",
          t("Review and release"),
        ),
    stuck === null
      ? null
      : job(
          "orders",
          stuck,
          t("Orders stuck for more than {v0} days", { v0: ORDER_STUCK_DAYS }),
          t("Open orders on client accounts that nobody has moved. Service operations lists them, oldest first."),
          "service-operations",
          t("Open the orders"),
        ),
  ].filter(Boolean);

  const sheet = (label: string, at: string | null | undefined) => {
    const f = sheetFreshness(at, now);
    return (
      <li key={label}>
        <span className="hm-list-main">
          <strong>{label}</strong>
          <small>{at ? dayTime(at, locale) : t("not uploaded")}</small>
        </span>
        {f.hours !== null && <LevelPill t={t} level={f.level} word={ago(t, f.hours)} />}
      </li>
    );
  };

  const cards: HatParts["cards"] = {
    reconcile: (
      <Card id="reconcile" wide title={t("Reconcile and release")} sub={t("Each job shows its count; nothing changes until you confirm it on its own screen.")}>
        {jobs.length ? <div className="hm-jobs">{jobs}</div> : <EmptyLine>{t("No reconcile job is open to this sign-in.")}</EmptyLine>}
        <p className="hm-note">{t("Not here yet: differences with the ministry list and revocation requests. The console does not hold either.")}</p>
      </Card>
    ),
    "data-exports": (
      <Card id="data-exports" title={t("Portal sheets and exports")}>
        {reads.portal === undefined ? (
          <EmptyLine>{t("Loading…")}</EmptyLine>
        ) : reads.portal ? (
          <ul className="hm-list">
            {sheet(t("Students sheet"), reads.portal.studentsAt)}
            {sheet(t("Gigs sheet"), reads.portal.gigsAt)}
          </ul>
        ) : (
          <EmptyLine>{t("The upload times are not available to this sign-in.")}</EmptyLine>
        )}
        <div className="hm-links">
          {reads.portal?.canUpload && ctx.tabs.includes("portal") && <TabLink ctx={ctx} module="portal">{t("Upload the portal sheets")}</TabLink>}
          {ctx.tabs.includes("reports") && <TabLink ctx={ctx} module="reports">{t("Exports and reports")}</TabLink>}
        </div>
      </Card>
    ),
  };
  return { tiles, cards };
}
