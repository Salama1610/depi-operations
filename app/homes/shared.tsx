"use client";

// What every role home shares (31 December 2026): the context the console
// hands over, the reads a few homes add from existing endpoints, and the small
// pieces they are drawn with (a tile, a card, a bar, a link to a tab).
//
// Nothing here writes. Every button on a home calls an action the console
// already has (ctx.open, ctx.quick, ctx.showJoinLogin) with the same inputs as
// its classic screen, or opens a tab.

import { useEffect, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Translate } from "@/lib/i18n";
import { useDir } from "@/lib/i18n/context";
import { badgeColour, cueTone, type Level } from "@/lib/domain/levels";
import { attendanceReasons, checkDone, needsALook, sampleWeek, type Reason } from "@/lib/domain/quality-exceptions";
import { sessionEnd } from "@/lib/domain/session-time";
import { oldestOf } from "@/lib/domain/homes";

export type Row = Record<string, any>;

/** Everything a home needs from the console (app/operations.tsx builds it). */
export type HomesContext = {
  /** The workspace the console loaded. */
  data: Row;
  /** The tabs this person may open (the sidebar's list). */
  tabs: readonly string[];
  /** A member of staff's name. */
  owner: (id?: string | null) => string;
  /** Open a tab, as the sidebar does. */
  goTo: (module: string) => void;
  /** Put text in the page's search box, so the tab shows the one record. */
  search: (text: string) => void;
  /** Open a student's sheet. */
  openStudent: (id: string) => void;
  /** Open one of the console's own forms (contact, session_coach, ...). */
  open: (action: string, row?: Row) => void;
  /** Run one of the console's own one-click actions (session_confirm, ...). */
  quick: (action: string, row: Row) => unknown;
  /** An action is under way: the buttons wait. */
  busy: boolean;
  /** Whether this person may use a form, as the console decides. */
  may: (action: string) => boolean;
  /** A session's checklist, as the Sessions tab works it out. */
  checklistOf: (session: Row) => Record<string, { done: boolean } | undefined>;
  /** Whether this person takes the register of a session now. */
  takesAttendance: (session: Row) => boolean;
  /** Whether this person can confirm a session now. */
  canAttend: (session: Row) => boolean;
  /** Whether this person may change a session's coach. */
  canReassign: boolean;
  /** Which stored join login this person may reveal for a session, if any. */
  joinKind: (session: Row) => "coach" | "coordinator" | null;
  /** Reveal a join login (the Sessions tab's own dialog). */
  showJoinLogin: (session: Row, kind: "coach" | "coordinator") => void;
  /** Open the register of a session (the Sessions tab's own dialog). */
  openAttendance: (session: Row) => void;
  /** The "Needs attention" panel (app/inbox.tsx), drawn by the console. */
  inbox: ReactNode;
  /** A demo sign-in: the portal sheets and portal reviews are not theirs to read. */
  demo: boolean;
  /** The time the figures are worked out at; the real clock when left out (tests pin it). */
  now?: number;
};

/** The figures some homes read from existing endpoints, each undefined while it loads and null when it cannot be read. */
export type HomeReads = {
  portal?: PortalSummary | null;
  looks?: LookSummary | null;
  coachGigs?: Row[] | null;
  linkAges?: { oldestPending: string | null } | null;
};

export type PortalSummary = { releaseWaiting: number | null; studentsAt: string | null; gigsAt: string | null; canUpload: boolean };
export type LookSummary = { count: number; listed: (Row & { reasons: Reason[]; level: Level | null })[] };

// ---- Reads from existing endpoints ------------------------------------------------

// One read per address a minute, shared by every home on the page, so moving
// between the new and the classic home does not ask the server again.
const reads = new Map<string, { at: number; body: Promise<Row> }>();
function readOnce(url: string): Promise<Row> {
  const seen = reads.get(url);
  if (seen && Date.now() - seen.at < 60_000) return seen.body;
  const body = fetch(url, { cache: "no-store" }).then(async (r) => {
    const v = await r.json().catch(() => null);
    if (!r.ok || !v || v.error) throw new Error(v?.error || "Request failed");
    return v as Row;
  });
  reads.set(url, { at: Date.now(), body });
  body.catch(() => reads.delete(url));
  return body;
}

/** A read that starts once when `url` is given: undefined while loading, null when it failed or is not asked. */
export function useRead<T>(url: string | null, pick: (body: Row) => T, key = ""): T | null | undefined {
  const [value, setValue] = useState<{ key: string; value: T | null } | null>(null);
  const id = (url || "") + "|" + key;
  useEffect(() => {
    if (!url) return;
    let live = true;
    readOnce(url)
      .then((body) => live && setValue({ key: id, value: pick(body) }))
      .catch(() => live && setValue({ key: id, value: null }));
    return () => {
      live = false;
    };
    // `pick` is a plain function of the body; the read is keyed on the address.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  if (!url) return null;
  return value && value.key === id ? value.value : undefined;
}

/**
 * The Portal tab's own read (/api/portal): how many account places graduates
 * still hold (its release notice) and when each sheet in use was uploaded.
 * Only the counts and the two times are kept; the rows are dropped.
 */
export const pickPortal = (body: Row): PortalSummary => ({
  releaseWaiting: typeof body.releaseWaiting === "number" ? body.releaseWaiting : null,
  studentsAt: body.sheetCheck?.students_at || null,
  gigsAt: body.sheetCheck?.gigs_at || null,
  canUpload: Boolean(body.canUpload),
});

/**
 * The Attendance check tab's own read (/api/attendance-check), with its own
 * rules (lib/domain/quality-exceptions): the held sessions with a reason to
 * look again that nobody has checked Valid yet. The random sample is left out:
 * it is the checkers' tool, not a problem.
 */
export const pickLooks = (now: number) => (body: Row): LookSummary => {
  const sessions: Row[] = Array.isArray(body.sessions) ? body.sessions : [];
  const look = needsALook(sessions as (Row & { id: string })[], attendanceReasons(sessions as any, now), {
    weekOf: (s) => sampleWeek(s.starts_at),
    done: (s) => checkDone(s as Row),
    sampleable: (s) => sessionEnd(s as any) <= now,
  });
  const listed = look.listed.filter((s) => !s.sample);
  return { count: look.counts.reasons, listed };
};

/** Weekly progress's own read (?part=weekly): when the oldest service link still waiting for review was submitted. */
export const pickLinkAges = (body: Row) => ({
  oldestPending: oldestOf(((body.serviceLinks || []) as Row[]).filter((l) => l.qc_status === "Pending"), "submitted_at"),
});

// ---- Drawing ---------------------------------------------------------------------------

/** The word beside a level, so colour is never the only sign. */
export const levelWord: Record<Level, string> = { act: "Act now", watch: "To watch", ok: "On track", none: "No warning" };

/** A level as a pill with its word (or another word). */
export function LevelPill({ t, level, word }: { t: Translate; level: Level; word?: string }) {
  return <span className={"badge " + badgeColour[level]}>{word ?? t(levelWord[level])}</span>;
}

/** A link to a tab, drawn as a link (an address that also opens in a new tab), opening it in the page. */
export function TabLink({ ctx, module, children, className = "text-link", onOpen }: { ctx: HomesContext; module: string; children: ReactNode; className?: string; onOpen?: () => void }) {
  const dir = useDir();
  return (
    <a
      className={className}
      href={"/" + module}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
        event.preventDefault();
        ctx.goTo(module);
        onOpen?.();
      }}
    >
      {children}
      {className === "text-link" && (dir === "rtl" ? <ChevronLeft size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />)}
    </a>
  );
}

/** A tile of the health strip. */
export function Tile({ label, value, detail, level, extra }: { label: string; value: ReactNode; detail?: ReactNode; level?: Level | null; extra?: ReactNode }) {
  return (
    <div className={"hm-tile" + (level ? " is-" + cueTone[level] : "")}>
      <span className="hm-tile-label">{label}</span>
      <strong className="hm-tile-value">{value}</strong>
      {detail && <span className="hm-tile-detail">{detail}</span>}
      {extra}
    </div>
  );
}

/** A card: a heading, an optional line under it, an optional control on its far side. */
export function Card({ id, title, sub, side, children, wide = false }: { id: string; title: string; sub?: ReactNode; side?: ReactNode; children: ReactNode; wide?: boolean }) {
  return (
    <section className={"hm-card" + (wide ? " is-wide" : "")} aria-labelledby={"hm-" + id}>
      <div className="hm-card-head">
        <div>
          <h2 id={"hm-" + id}>{title}</h2>
          {sub && <p>{sub}</p>}
        </div>
        {side && <div className="hm-card-side">{side}</div>}
      </div>
      {children}
    </section>
  );
}

/** A labelled bar: part of whole, coloured by its level, with the figures in words. */
export function Bar({ label, part, whole, level, t }: { label: string; part: number; whole: number; level: Level; t: Translate }) {
  const pct = whole > 0 ? Math.min(100, Math.round((100 * part) / whole)) : 0;
  return (
    <div className="hm-bar">
      <div className="hm-bar-text">
        <span>{label}</span>
        <bdi dir="ltr">{whole > 0 ? `${part}/${whole}` : "—"}</bdi>
      </div>
      <div
        className="hm-bar-track"
        role="img"
        aria-label={whole > 0 ? t("{v0}: {v1} of {v2}", { v0: label, v1: part, v2: whole }) : t("{v0}: nothing to count yet", { v0: label })}
      >
        <span className={"hm-bar-fill is-" + cueTone[level]} style={{ inlineSize: pct + "%" }} />
      </div>
    </div>
  );
}

/** An empty state with a reason, never a blank card. */
export function EmptyLine({ children }: { children: ReactNode }) {
  return <p className="hm-empty">{children}</p>;
}

/** A Cairo clock time, in the reader's language. */
export function clock(iso: string, locale: string) {
  return new Date(iso).toLocaleTimeString(locale === "ar" ? "ar-EG-u-nu-latn" : "en-GB", { hour: "numeric", hour12: true, minute: "2-digit", timeZone: "Africa/Cairo" });
}

/** A Cairo day and time, in the reader's language. */
export function dayTime(iso: string, locale: string) {
  return new Date(iso).toLocaleString(locale === "ar" ? "ar-EG-u-nu-latn" : "en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    hour12: true,
    minute: "2-digit",
    timeZone: "Africa/Cairo",
  });
}

/** "3 hours ago", "2 days ago", in words. */
export function ago(t: Translate, hours: number | null) {
  if (hours === null) return t("Not known");
  if (hours < 1) return t("Less than an hour ago");
  if (hours < 48) return t("{v0} hours ago", { v0: Math.floor(hours) });
  return t("{v0} days ago", { v0: Math.floor(hours / 24) });
}

/** The real clock, or the one a test pinned. */
export const nowOf = (ctx: HomesContext) => ctx.now ?? Date.now();

/** What one hat's builder hands back: its tiles and cards by id; one left out is not drawn. */
export type HatParts = { tiles: Partial<Record<string, ReactNode>>; cards: Partial<Record<string, ReactNode>> };
