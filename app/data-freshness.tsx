"use client";

// "Portal data as of 14:05 today · 3 h ago" at the top of every screen that
// reads the portal sheets (31 December 2026, v2 design 6c). Staff could not
// tell how old the figures on screen were while the sheets were uploaded about
// eight times a day. The state is said in words and with an icon, never by
// colour alone. The limits come from lib/domain/data-freshness.ts only.
//
// One small read (/api/portal-feed) per visit, shared by every screen that
// shows the line, and read again after an upload. Nothing here writes.

import { useEffect, useState } from "react";
import { CircleCheck, CircleHelp, Clock, TriangleAlert, Upload, ChevronRight } from "lucide-react";
import { useLocale, useT } from "@/lib/i18n/context";
import { asOfParts, freshnessOf, timeOf, type FreshState } from "@/lib/domain/data-freshness";
import { portalAsOf, type SheetStamp } from "@/lib/domain/portal-feed";
import { openModule } from "./followup-ui";

export type PortalStamps = {
  shown: boolean;
  canUpload?: boolean;
  opensPortal?: boolean;
  students?: SheetStamp;
  gigs?: SheetStamp;
  history?: any[];
  historyDays?: number;
};

const stateWord: Record<FreshState, string> = { fresh: "Fresh", aging: "Aging", stale: "Stale", unknown: "Not uploaded yet" };

/** The icon that says the state with the word, so colour is never the only sign. */
export function FreshIcon({ state, size = 14 }: { state: FreshState; size?: number }) {
  if (state === "fresh") return <CircleCheck size={size} aria-hidden="true" />;
  if (state === "unknown") return <CircleHelp size={size} aria-hidden="true" />;
  return <TriangleAlert size={size} aria-hidden="true" />;
}

/** "14:05 today", "14:05 yesterday" or "28 Dec, 14:05", in Cairo time with Latin digits. */
export function useAsOfText() {
  const t = useT();
  const tag = useLocale() === "ar" ? "ar-EG-u-nu-latn" : "en-GB";
  return (at: unknown, now: number) => {
    const p = asOfParts(at, now);
    if (!p) return "—";
    if (p.day === "today") return t("{v0} today", { v0: p.time });
    if (p.day === "yesterday") return t("{v0} yesterday", { v0: p.time });
    const date = new Date(timeOf(at)).toLocaleDateString(tag, { timeZone: "Africa/Cairo", day: "numeric", month: "short" });
    return t("{v0}, {v1}", { v0: date, v1: p.time });
  };
}

/** The freshness chip: icon and word. */
export function FreshChip({ at, now }: { at: unknown; now: number }) {
  const t = useT();
  const f = freshnessOf(at, now);
  return (
    <span className={"fresh-chip is-" + f.state}>
      <FreshIcon state={f.state} />
      {t(stateWord[f.state])}
    </span>
  );
}

/**
 * The line itself, drawn from what /api/portal-feed answered. `info` null is
 * still loading (nothing drawn, so a page does not jump), and a person the
 * upload times are not shown to sees nothing.
 */
export function FreshnessLine({ info, now, compact = false, onPortal = false }: { info: PortalStamps | null; now: number; compact?: boolean; onPortal?: boolean }) {
  const t = useT();
  const asOfText = useAsOfText();
  if (!info || !info.shown) return null;
  const asOf = portalAsOf(info.students, info.gigs);
  const f = freshnessOf(asOf?.at, now);
  const link = !onPortal && info.opensPortal && (
    <a className="fresh-go" href="/portal" onClick={(e) => openModule("portal", e)}>
      {info.canUpload && f.state !== "fresh" ? (
        <>
          <Upload size={14} aria-hidden="true" /> {t("Upload")}
        </>
      ) : (
        t("Gigs portal view")
      )}
      <ChevronRight size={14} className="fresh-chevron" aria-hidden="true" />
    </a>
  );
  return (
    <div className={"fresh-line is-" + f.state + (compact ? " is-compact" : "")} role="status">
      <Clock size={16} className="fresh-clock" aria-hidden="true" />
      <span className="fresh-text">
        {asOf ? (
          <>
            {t("Portal data as of {v0}", { v0: asOfText(asOf.at, now) })}
            <span className="fresh-sep"> · </span>
            {t(f.key, f.values)}
            {asOf.by && !compact && (
              <>
                <span className="fresh-sep"> · </span>
                {t("by {v0}", { v0: asOf.by })}
              </>
            )}
            {/* Which sheet the time is, when the two differ: the older one. */}
            {asOf.both && <small className="fresh-which">{asOf.sheet === "gigs" ? t("(the gigs sheet, the older of the two)") : t("(the students sheet, the older of the two)")}</small>}
          </>
        ) : (
          t("The portal sheets have not been uploaded yet.")
        )}
      </span>
      <span className={"fresh-chip is-" + f.state}>
        <FreshIcon state={f.state} />
        {t(stateWord[f.state])}
      </span>
      {link}
    </div>
  );
}

// One read shared by every screen for a minute: switching tabs does not ask again.
let cached: { at: number; value: Promise<PortalStamps | null> } | null = null;
const listeners = new Set<() => void>();

/** The sheets' times, read once a minute at most; `fresh` asks again (after an upload). */
export function loadPortalStamps(fresh = false): Promise<PortalStamps | null> {
  if (!fresh && cached && Date.now() - cached.at < 60000) return cached.value;
  const value = fetch("/api/portal-feed", { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : null))
    .then((v) => (v && !v.error ? (v as PortalStamps) : null))
    .catch(() => null);
  cached = { at: Date.now(), value };
  return value;
}

/** After an upload: every line on the page reads the new times. */
export function refreshPortalStamps() {
  loadPortalStamps(true);
  for (const l of listeners) l();
}

/** The line, reading the times itself. One import and one line per screen. */
export function PortalFreshness({ compact = false, onPortal = false }: { compact?: boolean; onPortal?: boolean }) {
  const [info, setInfo] = useState<PortalStamps | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let live = true;
    const read = () =>
      loadPortalStamps().then((v) => {
        if (!live) return;
        setInfo(v);
        setNow(Date.now());
      });
    read();
    listeners.add(read);
    // The age moves on while the page stays open.
    const tick = window.setInterval(() => setNow(Date.now()), 60000);
    return () => {
      live = false;
      listeners.delete(read);
      window.clearInterval(tick);
    };
  }, []);
  return <FreshnessLine info={info} now={now} compact={compact} onPortal={onPortal} />;
}
