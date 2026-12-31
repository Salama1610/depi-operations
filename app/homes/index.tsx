"use client";

// The Home tab of the private version (31 December 2026): one home per
// person, built from the hats they wear (lib/domain/homes). A person with two
// hats gets one merged home in the fixed hat order, with a "Show only" chip
// per hat. The classic home stays one link away ("Classic home", or
// ?home=classic in the address) and links back ("New home").
//
// Each home starts with a greeting and a health strip, then its primary card,
// its secondary cards and the existing "Needs attention" panel (app/inbox.tsx,
// drawn by the console and handed over as ctx.inbox).

import { useEffect, useState, type ReactNode } from "react";
import { useLocale, useT } from "@/lib/i18n/context";
import { HAT_HOME, READ_ONLY_HATS, WIDE_CARDS, firstName, hatsOf, homePlan, type Hat } from "@/lib/domain/homes";
import { loadGigs } from "../coach-gigs";
import { buildAdmin } from "./admin";
import { buildBoard } from "./board";
import { buildCoach } from "./coach";
import { buildCoachOps } from "./coach-ops";
import { buildCoordinator } from "./coordinator";
import { buildProjectOps } from "./project-ops";
import { buildQualityLead } from "./quality-lead";
import { buildQualityMember } from "./quality-member";
import { buildSupervisor } from "./supervisor";
import { nowOf, pickLinkAges, pickLooks, pickPortal, useRead, type HatParts, type HomeReads, type HomesContext, type Row } from "./shared";

export type { HomesContext } from "./shared";

/** Each hat's name on its "Show only" chip. */
export const hatWords: Record<Hat, string> = {
  admin: "Operations Systems / Admin",
  projectOps: "Project Operations",
  supervisor: "Team Supervisor",
  coachOps: "Coach Operations",
  qualityLead: "Quality Lead",
  board: "Higher Board",
  coordinator: "Operations Coordinator",
  qualityMember: "Quality Member",
  coach: "Coach",
};

const builders: Record<Hat, (ctx: HomesContext, t: ReturnType<typeof useT>, locale: string, reads: HomeReads) => HatParts> = {
  admin: buildAdmin,
  projectOps: buildProjectOps,
  supervisor: (ctx, t) => buildSupervisor(ctx, t),
  coachOps: buildCoachOps,
  qualityLead: buildQualityLead,
  board: buildBoard,
  coordinator: (ctx, t, locale) => buildCoordinator(ctx, t, locale),
  qualityMember: buildQualityMember,
  coach: buildCoach,
};

/** Whether the address asks for the classic home. */
export function wantsClassic(search: string) {
  return new URLSearchParams(search).get("home") === "classic";
}

/** The coach's Gigs tab's own read (shared with it for a minute); undefined while loading, null when it cannot be read. */
function useCoachGigs(enabled: boolean): Row[] | null | undefined {
  const [gigs, setGigs] = useState<Row[] | null | undefined>(undefined);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    loadGigs()
      .then((list) => live && setGigs(list))
      .catch(() => live && setGigs(null));
    return () => {
      live = false;
    };
  }, [enabled]);
  return enabled ? gigs : null;
}

/** The new home, with the reads it needs. */
export function RoleHome({ ctx, onClassic }: { ctx: HomesContext; onClassic?: () => void }) {
  const t = useT();
  const locale = useLocale();
  const user: Row = ctx.data.user || {};
  const [only, setOnly] = useState<Hat | null>(null);
  const hats = hatsOf(user);
  const plan = homePlan(hats, { only });
  const wears = (...list: Hat[]) => plan.hats.some((h) => list.includes(h));
  const now = nowOf(ctx);
  // The reads start once for the hats worn, whichever chip is chosen.
  const reads: HomeReads = {
    portal: useRead(!ctx.demo && wears("admin", "projectOps", "coachOps", "board") ? "/api/portal" : null, pickPortal),
    looks: useRead(wears("coachOps") && ctx.tabs.includes("attendance-check") ? "/api/attendance-check" : null, pickLooks(now)),
    linkAges: useRead(wears("qualityMember", "qualityLead") ? "/api/operations?part=weekly" : null, pickLinkAges),
    coachGigs: useCoachGigs(wears("coach") && ctx.tabs.includes("coach-gigs")),
  };

  // Every shown hat's tiles and cards; a tile or card two hats share is drawn once, from the first.
  const tiles: Record<string, ReactNode> = {};
  const cards: Record<string, ReactNode> = {};
  for (const hat of plan.shown) {
    const parts = builders[hat](ctx, t, locale, reads);
    for (const [id, node] of Object.entries(parts.tiles)) if (!(id in tiles)) tiles[id] = node;
    for (const [id, node] of Object.entries(parts.cards)) if (!(id in cards)) cards[id] = node;
  }
  const strip = plan.strip.map((id) => (tiles[id] ? <div key={id} className="hm-strip-cell">{tiles[id]}</div> : null)).filter(Boolean);
  const shownCards = plan.cards
    .filter((id) => cards[id])
    .map((id) => (
      <div key={id} className={"hm-card-cell" + (WIDE_CARDS.has(id) ? " is-wide" : "")} data-card={id}>
        {cards[id]}
      </div>
    ));
  const readOnly = plan.shown.length > 0 && plan.shown.every((h) => READ_ONLY_HATS.has(h));
  const date = new Date(now).toLocaleDateString(locale === "ar" ? "ar-EG-u-nu-latn" : "en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "Africa/Cairo" });

  return (
    <div className="hm-home" data-hats={plan.shown.join(" ")}>
      <header className="hm-head">
        <div>
          <h1>{firstName(user.name) ? t("Hello, {v0}", { v0: firstName(user.name) }) : t("Hello")}</h1>
          <p>
            {plan.title && <strong>{t(plan.title)}</strong>}
            {plan.title && " · "}
            {date}
          </p>
          {readOnly && (
            <p className="hm-readonly">
              <span className="badge neutral">{t("Read-only")}</span> {t("A briefing: nothing on this page changes a record.")}
            </p>
          )}
        </div>
        {onClassic && (
          <a
            className="hm-switch"
            href="?home=classic"
            onClick={(event) => {
              event.preventDefault();
              onClassic();
            }}
          >
            {t("Classic home")}
          </a>
        )}
      </header>
      {plan.hats.length > 1 && (
        <div className="hm-only" role="group" aria-label={t("Show only")}>
          <span>{t("Show only:")}</span>
          <button type="button" className="hm-chip" aria-pressed={only === null} onClick={() => setOnly(null)}>
            {t("Every role")}
          </button>
          {plan.hats.map((hat) => (
            <button key={hat} type="button" className="hm-chip" aria-pressed={only === hat} onClick={() => setOnly(hat)}>
              {t(hatWords[hat])}
            </button>
          ))}
        </div>
      )}
      {plan.hats.length ? (
        <>
          {strip.length > 0 && <div className="hm-strip">{strip}</div>}
          <div className="hm-cards">{shownCards}</div>
        </>
      ) : (
        <p className="hm-empty">{t("No home is set up for your role yet. The classic home has every figure.")}</p>
      )}
      <div className="hm-inbox">{ctx.inbox}</div>
    </div>
  );
}

/**
 * The Home tab: the new home by default in this private version, the classic
 * one when the address says ?home=classic. The choice lives in the address
 * only, so a shared link keeps it and the sidebar's Home goes back to the new one.
 */
export function HomeSwitch({ ctx, classic }: { ctx: HomesContext; classic: ReactNode }) {
  const t = useT();
  const [view, setView] = useState<"new" | "classic">(() => (typeof window !== "undefined" && wantsClassic(window.location.search) ? "classic" : "new"));
  const choose = (next: "new" | "classic") => {
    const url = new URL(window.location.href);
    if (next === "classic") url.searchParams.set("home", "classic");
    else url.searchParams.delete("home");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    setView(next);
    window.scrollTo({ top: 0 });
  };
  if (view === "classic")
    return (
      <>
        <div className="hm-classic-bar">
          <a
            className="hm-switch"
            href="?"
            onClick={(event) => {
              event.preventDefault();
              choose("new");
            }}
          >
            {t("New home")}
          </a>
        </div>
        {classic}
      </>
    );
  return <RoleHome ctx={ctx} onClassic={() => choose("classic")} />;
}

/** The names of the homes, for a reader of the plan (tests, the report). */
export const homeTitles = Object.fromEntries(Object.entries(HAT_HOME).map(([hat, home]) => [hat, home.title])) as Record<Hat, string>;
