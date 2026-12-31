"use client";

// The lane switch at the top of the Quality tab and the Portal gigs QC tab
// (31 December 2026, the private version): "Service links (N waiting) |
// Portal gigs (N waiting)". The quality team does both jobs and used to find
// the other one through the menu; the switch links the two existing tabs (the
// same addresses, the same permissions; see lib/domain/quality-lanes) and says
// how much waits in each. Both tabs stay in the menu.
//
// For the Quality Lead (and the administrators, who share the Lead's view of
// the portal queue) a compact strip below it: waiting per lane, the oldest
// waiting, each member's queue, and the way to the portal gap and the coach
// standing. All of it from data the page already holds; nothing new is read.

import { useEffect, type MouseEvent } from "react";
import { ArrowUpRight, Check, ClipboardCheck, ShieldCheck } from "lucide-react";
import { useT } from "@/lib/i18n/context";
import { ageParts, laneIds, type LaneId, type LaneStats } from "@/lib/domain/quality-lanes";

// What each lane showed last on this page visit, so the other tab can show its
// count without loading anything: the portal queue is only read on its own tab.
// Kept only while the page stays open; a reload starts without it.
const seen: Partial<Record<LaneId, LaneStats>> = {};

const laneIcon = { quality: ShieldCheck, "portal-qc": ClipboardCheck } as const;

/** "3 d 2 h" or "5 h", in the reader's language. */
function useAge() {
  const t = useT();
  return (since: string | null | undefined, now: number) => {
    const at = Date.parse(String(since || ""));
    if (!Number.isFinite(at)) return null;
    const { days, hours } = ageParts((now - at) / 3600000);
    return days ? t("{v0} d {v1} h", { v0: days, v1: hours }) : t("{v0} h", { v0: hours });
  };
}

export function QualityLanes({
  current,
  lanes,
  stats = {},
  lead = false,
  open,
  gapHref,
  standing = false,
  now = Date.now(),
}: {
  current: LaneId;
  /** From laneTabs(): both lanes, or none, in which case nothing is drawn. */
  lanes: readonly LaneId[];
  /** Each lane's figures as this page knows them; a lane not given shows what it showed last. */
  stats?: Partial<Record<LaneId, LaneStats>>;
  lead?: boolean;
  /** The console's own navigation (goTo), so a lane is an ordinary link to its tab. */
  open: (id: string, event?: MouseEvent) => void;
  /** Where the portal gap panel is on this page; without it the gap link opens the Portal gigs QC tab, which holds it. */
  gapHref?: string;
  /** Whether this person can open the coach-standing table (lib/domain/quality-lanes seesCoachStanding). */
  standing?: boolean;
  now?: number;
}) {
  const t = useT();
  const age = useAge();
  const laneLabel = (id: LaneId) => (id === "quality" ? t("Service links") : t("Portal gigs"));
  // What this page knows wins; what it does not know (the age and the members
  // of the other tab's lane) is what that tab showed last.
  const of = (id: LaneId): LaneStats => {
    const given = Object.fromEntries(Object.entries(stats[id] || {}).filter(([, v]) => v !== undefined));
    return { ...seen[id], ...given };
  };
  useEffect(() => {
    for (const id of laneIds) if (stats[id]) seen[id] = of(id);
  });
  if (lanes.length < 2) return null;
  const oldest = lanes
    .map((id) => ({ id, at: of(id).oldestAt }))
    .filter((x) => x.at)
    .sort((a, b) => String(a.at).localeCompare(String(b.at)))[0];
  // Each member once, with their waiting count in each lane where it is known.
  const members = new Map<string, { name: string; counts: Partial<Record<LaneId, number>> }>();
  for (const id of lanes)
    for (const m of of(id).members || []) {
      const row = members.get(m.id) || { name: m.name, counts: {} };
      row.counts[id] = m.waiting;
      members.set(m.id, row);
    }

  return (
    <nav className="ql" aria-label={t("Review lanes")}>
      <div className="ql-lanes">
        {lanes.map((id) => {
          const s = of(id);
          const Icon = laneIcon[id];
          const here = id === current;
          const since = age(s.oldestAt, now);
          return (
            <a
              key={id}
              href={"/" + id}
              className={"ql-lane" + (here ? " is-here" : "")}
              aria-current={here ? "page" : undefined}
              onClick={(e) => (here ? e.preventDefault() : open(id, e))}
            >
              <span className="ql-lane-name">
                <Icon size={16} aria-hidden="true" /> <b>{laneLabel(id)}</b>
                {here && (
                  <span className="ql-here">
                    <Check size={12} aria-hidden="true" /> {t("This page")}
                  </span>
                )}
              </span>
              <span className="ql-lane-figures">
                {s.waiting !== undefined ? t("{v0} waiting", { v0: s.waiting }) : t("Open to see how many wait")}
                {since ? " · " + t("oldest {v0}", { v0: since }) : ""}
              </span>
            </a>
          );
        })}
      </div>
      {lead && (
        <div className="ql-lead" role="group" aria-label={t("Lead desk")}>
          <strong className="ql-lead-title">{t("Lead desk")}</strong>
          <span>
            {t("Waiting")}:{" "}
            {lanes
              .map((id) => laneLabel(id) + " " + (of(id).waiting !== undefined ? of(id).waiting : "—"))
              .join(" · ")}
          </span>
          {oldest && (
            <span>
              {t("Oldest waiting")}: {laneLabel(oldest.id)} · {age(oldest.at, now)}
            </span>
          )}
          {members.size > 0 && (
            <span className="ql-members">
              {[...members.entries()].map(([key, m]) => (
                <span key={key} className="ql-member">
                  <b>{m.name}</b>{" "}
                  {lanes.map((id) => laneLabel(id) + " " + (m.counts[id] !== undefined ? m.counts[id] : "—")).join(" · ")}
                </span>
              ))}
            </span>
          )}
          <span className="ql-links">
            {gapHref ? (
              <a className="text-link" href={gapHref}>
                {t("Portal gap")} <ArrowUpRight size={12} aria-hidden="true" />
              </a>
            ) : (
              <a className="text-link" href="/portal-qc" onClick={(e) => open("portal-qc", e)}>
                {t("Portal gap (on Portal gigs QC)")} <ArrowUpRight size={12} aria-hidden="true" />
              </a>
            )}
            {standing && (
              <a className="text-link" href="/portal" onClick={(e) => open("portal", e)}>
                {t("Coach standing (in the Gigs portal view)")} <ArrowUpRight size={12} aria-hidden="true" />
              </a>
            )}
          </span>
        </div>
      )}
    </nav>
  );
}
