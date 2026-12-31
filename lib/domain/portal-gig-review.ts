// Portal gig review, one gig at a time (31 December 2026, the private version).
//
// The Quality Members decide up to 131 portal gigs a day, until now one card
// at a time with the mouse. Review mode (app/portal-gig-review.tsx) puts one
// gig in focus, orders the queue so the students closest to graduation come
// first, and lets the keyboard do the work. These are its rules, kept pure so
// the tests can read them without a browser.
//
// Nothing here changes what the server accepts: a decision goes to the same
// /api/portal-qc "decide" action with the same four fields the card's own
// Approve and Reject buttons send (decideInput below is used by both).

import { isWaiting } from "./qc-numbers.ts";

/** The fields of one "decide" call to /api/portal-qc, exactly as the gig card has always sent them. */
export type DecideInput = {
  action: "decide";
  portal_gig_id: string;
  status: "Approved" | "Rejected" | "Pending";
  comment: string;
  proof_checked: boolean;
};

/**
 * One decision as the server expects it. The card's buttons and review mode
 * both build their request here, so they cannot drift apart. "Pending" puts a
 * decided gig back to waiting (the server's own reopen; review mode's Undo).
 */
export function decideInput(portalGigId: string, status: DecideInput["status"], comment: string, proofOpened: boolean): DecideInput {
  return { action: "decide", portal_gig_id: String(portalGigId), status, comment, proof_checked: proofOpened };
}

// ---- reject reasons -----------------------------------------------------------------------

/**
 * The reasons a reviewer picks when rejecting. There is no column for them yet
 * (that needs a migration), so they are written at the start of the existing
 * comment in one fixed form that a later migration can read back:
 *
 *   [reason: Proof unclear; Duplicate] the reviewer's own words
 *
 * The names are always written in English, whatever language the screen is in,
 * in the order listed here, joined by "; ". The comment without a picked reason
 * is the reviewer's words alone, as before.
 */
export const rejectReasons = ["Proof unclear", "Wrong marketplace", "Not matching the service", "Duplicate", "Other"] as const;
export type RejectReason = (typeof rejectReasons)[number];

/** The longest comment the server takes (app/api/portal-qc: "Keep the comment under 2,000 characters."). */
export const commentLimit = 2000;

const reasonTag = /^\[reason: ([^\]\r\n]*)\][ \t]*/;

/** The comment to send: the picked reasons in the fixed form, then the free text. */
export function encodeRejectComment(reasons: readonly string[], text: string): string {
  const picked = rejectReasons.filter((r) => reasons.includes(r));
  const words = String(text || "").trim();
  if (!picked.length) return words;
  return ("[reason: " + picked.join("; ") + "]" + (words ? " " + words : "")).trim();
}

/** Reads a comment back into its reasons and its free text. A comment without the tag has no reasons. */
export function decodeRejectComment(comment: unknown): { reasons: RejectReason[]; text: string } {
  const value = String(comment ?? "");
  const m = value.match(reasonTag);
  if (!m) return { reasons: [], text: value.trim() };
  const names = m[1].split(";").map((s) => s.trim());
  return {
    reasons: rejectReasons.filter((r) => names.includes(r)),
    text: value.slice(m[0].length).trim(),
  };
}

/**
 * Why a rejection cannot be sent yet, as a sentence for the reviewer, or null
 * when it can. The server needs at least 3 characters of comment; a picked
 * reason gives the coach that, except "Other", which needs the reviewer's words.
 */
export function rejectProblem(reasons: readonly string[], text: string): string | null {
  const words = String(text || "").trim();
  const picked = rejectReasons.filter((r) => reasons.includes(r));
  if (!picked.length && words.length < 3) return "Pick a reason or write why the gig is rejected, so the coach can tell the student.";
  if (picked.includes("Other") && words.length < 3) return "Write a few words when you pick Other, so the coach can tell the student.";
  if (encodeRejectComment(picked, words).length > commentLimit) return "Keep the comment under 2,000 characters.";
  return null;
}

// ---- the queue ----------------------------------------------------------------------------

/** What the queue reads of a review row from /api/portal-qc. */
export type QueueReview = {
  portal_gig_id: string;
  portal_student_id?: unknown;
  student_id?: unknown;
  reviewer?: unknown;
  status?: unknown;
  settled?: unknown;
  not_in_sheet?: unknown;
  assigned_at?: unknown;
  /** Gigs of this portal student approved on the portal, from /api/portal-qc (null without a sheet). */
  portal_approved?: unknown;
};

/** What the queue reads of a student's portal figures (lib/domain/portal-figures). */
export type Standing = { graduated?: boolean; approved?: number } | null | undefined;

/**
 * A review row's student standing: the workspace's portal figures when the
 * console holds the student (they also know who has graduated), otherwise the
 * approved count /api/portal-qc sends with the row. A Quality Member's
 * workspace holds few students, so the second is the usual one for them.
 */
export function standingFor(r: { portal_approved?: unknown }, workspace?: Standing): Standing {
  if (workspace) return workspace;
  return r.portal_approved == null ? undefined : { approved: Number(r.portal_approved) || 0 };
}

/** Approved gigs a student needs to graduate (3 on the portal); 0 when graduated or already at 3. */
export function gigsToGraduate(f: Standing): number {
  if (f?.graduated) return 0;
  return Math.max(0, 3 - (Number(f?.approved) || 0));
}

/**
 * Where a student's gigs go in the queue: a student one approval short comes
 * first, then two, then three (also a student we have no portal figures for).
 * A student who has graduated, or already has three approved, goes last: their
 * gig still needs a verdict, but it no longer moves anyone's graduation.
 */
export function graduationRank(f: Standing): number {
  const need = gigsToGraduate(f);
  return need === 0 ? 9 : need;
}

/**
 * The gigs this person decides now: waiting (lib/domain/qc-numbers: not settled
 * on the portal first, still in the sheet; 31 December 2026), and theirs (all
 * of them for the Quality Lead).
 */
export function waitingFor(reviews: readonly QueueReview[], who: { me?: unknown; lead?: boolean }) {
  return reviews.filter((r) => isWaiting(r) && (who.lead || r.reviewer === who.me));
}

/**
 * The review queue: students closest to graduation first, then the student
 * waiting longest, a student's gigs together in the order they were given out.
 */
export function reviewQueue<R extends QueueReview>(reviews: readonly R[], who: { me?: unknown; lead?: boolean }, standingOf: (review: R) => Standing): R[] {
  const list = waitingFor(reviews, who) as R[];
  const student = (r: QueueReview) => String(r.portal_student_id ?? "");
  const at = (r: QueueReview) => String(r.assigned_at ?? "");
  const since = new Map<string, string>();
  for (const r of list) {
    const s = student(r);
    const seen = since.get(s);
    if (seen === undefined || at(r) < seen) since.set(s, at(r));
  }
  const rank = new Map<string, number>();
  for (const r of list) {
    // A student's gigs share one rank, the nearest any of their rows gives.
    const s = student(r);
    const mine = graduationRank(standingOf(r));
    rank.set(s, Math.min(rank.get(s) ?? 9, mine));
  }
  return [...list].sort(
    (a, b) =>
      (rank.get(student(a)) ?? 3) - (rank.get(student(b)) ?? 3) ||
      String(since.get(student(a))).localeCompare(String(since.get(student(b)))) ||
      student(a).localeCompare(student(b)) ||
      at(a).localeCompare(at(b)) ||
      String(a.portal_gig_id).localeCompare(String(b.portal_gig_id), "en", { numeric: true }),
  );
}

/**
 * The gig to show after this one: the next in the queue not skipped, going
 * round to the start; when every one left was skipped, the next skipped one.
 * Null when nothing else waits.
 */
export function nextAfter(ids: readonly string[], current: string | null, skipped: ReadonlySet<string> = new Set()): string | null {
  if (!ids.length) return null;
  const from = current == null ? -1 : ids.indexOf(current);
  for (const allowSkipped of [false, true]) {
    for (let k = 1; k <= ids.length; k++) {
      const id = ids[(from + k + ids.length) % ids.length];
      if (id === current) continue;
      if (allowSkipped || !skipped.has(id)) return id;
    }
  }
  return null;
}

/** Hours since a time, for "waiting 3 d 2 h"; null when the time cannot be read. */
export function hoursSince(iso: unknown, now: number): number | null {
  const t = Date.parse(String(iso ?? ""));
  return Number.isFinite(t) ? Math.max(0, (now - t) / 3600000) : null;
}

// ---- the keys -----------------------------------------------------------------------------

export type ReviewAction =
  | { kind: "approve" }
  | { kind: "reject" }
  | { kind: "skip" }
  | { kind: "next" }
  | { kind: "prev" }
  | { kind: "help" }
  | { kind: "openProof" }
  | { kind: "openGig" }
  | { kind: "undo" }
  | { kind: "send" }
  | { kind: "cancel" }
  | { kind: "reason"; index: number };

/** What the key table reads of a keyboard event. */
export type KeyLike = {
  key?: string;
  code?: string;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  target?: { tagName?: string; type?: string; isContentEditable?: boolean } | null;
};

/** True while the person is typing: the keys then belong to the text box, never to review mode. */
export function typingIn(target: KeyLike["target"]): boolean {
  if (!target) return false;
  if (target.isContentEditable) return true;
  const tag = String(target.tagName || "").toLowerCase();
  if (tag === "textarea" || tag === "select") return true;
  if (tag !== "input") return false;
  return !["checkbox", "radio", "button", "submit", "reset", "range", "color", "file"].includes(String(target.type || "text").toLowerCase());
}

// Letters are read from the key's place on the keyboard (event.code) first, so
// the keys work the same with the Arabic layout switched on, where A types "ش".
const letterOf = (e: KeyLike) => (/^Key[A-Z]$/.test(e.code || "") ? (e.code as string).slice(3).toLowerCase() : String(e.key || "").toLowerCase());
const digitOf = (e: KeyLike) => (/^(Digit|Numpad)[0-9]$/.test(e.code || "") ? Number((e.code as string).slice(-1)) : /^[0-9]$/.test(e.key || "") ? Number(e.key) : NaN);

/**
 * The key table of review mode. While the reject reasons are open, only the
 * reason numbers, Enter (send), Escape (cancel) and ? work, so a stray A cannot
 * approve a gig half rejected.
 */
export function reviewKeyAction(e: KeyLike, mode: { rejecting: boolean }): ReviewAction | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  if (typingIn(e.target)) return null;
  if (e.key === "?" || e.key === "؟" || (e.code === "Slash" && e.shiftKey)) return { kind: "help" };
  if (e.key === "Escape") return { kind: "cancel" };
  if (mode.rejecting) {
    const n = digitOf(e);
    if (n >= 1 && n <= rejectReasons.length) return { kind: "reason", index: n - 1 };
    if (e.key === "Enter") return { kind: "send" };
    return null;
  }
  if (e.key === "ArrowDown") return { kind: "next" };
  if (e.key === "ArrowUp") return { kind: "prev" };
  switch (letterOf(e)) {
    case "a":
      return { kind: "approve" };
    case "r":
      return { kind: "reject" };
    case "s":
      return { kind: "skip" };
    case "j":
      return { kind: "next" };
    case "k":
      return { kind: "prev" };
    case "o":
      return { kind: "openProof" };
    case "g":
      return { kind: "openGig" };
    case "u":
    case "z":
      return { kind: "undo" };
  }
  return null;
}
