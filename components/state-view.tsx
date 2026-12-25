"use client";

import type { ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Loader2 } from "lucide-react";
import { useT } from "@/lib/i18n/context";
import { cn } from "@/lib/utils";

export type StateKind = "loading" | "empty" | "error";

export type StateViewProps = {
  kind: StateKind;
  /** The line in bold. Loading says "Loading…" when there is none. */
  title?: ReactNode;
  /** One sentence under the title: what happened, or what to do. */
  text?: ReactNode;
  /** Shows a "Try again" button that calls this. */
  retry?: () => void;
  retryLabel?: string;
  /** The retry button's class: "small-btn" inside a panel, "primary" where the retry is the only way on. */
  retryClassName?: string;
  /** A second way on, such as a link. */
  action?: ReactNode;
  /** The title's element: a heading where the block stands in for a whole page, plain bold text inside a panel. */
  heading?: "h2" | "h3";
  className?: string;
  /**
   * While loading, a placeholder of the page to come (skeleton blocks). It is
   * drawn as given, in place of the spinner, and the title is read out to
   * screen readers only.
   */
  children?: ReactNode;
};

/**
 * One block for "loading", "nothing here" and "it failed, try again"
 * (25 December 2026). The app had six error styles, five loading patterns
 * and about eighty hand-written empty lines, and none of them told a screen
 * reader that anything had changed. This block is a live region: loading and
 * empty are announced politely (role="status"), an error at once
 * (role="alert"), and an error can carry a retry.
 */
export function StateView({
  kind,
  title,
  text,
  retry,
  retryLabel,
  retryClassName = "small-btn",
  action,
  heading,
  className,
  children,
}: StateViewProps) {
  const t = useT();
  const live = kind === "error" ? { role: "alert", "aria-live": "assertive" as const } : { role: "status", "aria-live": "polite" as const };
  const shownTitle = title ?? (kind === "loading" ? t("Loading…") : undefined);
  if (kind === "loading" && children) {
    return (
      <div className={className} {...live} aria-busy="true">
        <span className="sr-only">{shownTitle}</span>
        {children}
      </div>
    );
  }
  const Title = heading || "strong";
  const Icon = kind === "error" ? AlertTriangle : kind === "loading" ? Loader2 : CheckCircle2;
  return (
    <div className={cn("state-view", "is-" + kind, className)} {...live} aria-busy={kind === "loading" ? "true" : undefined}>
      <Icon className={kind === "loading" ? "state-view-spin" : undefined} size={kind === "loading" ? 22 : 28} aria-hidden="true" />
      {shownTitle ? <Title className="state-view-title">{shownTitle}</Title> : null}
      {text ? <p>{text}</p> : null}
      {retry || action ? (
        <div className="state-view-actions">
          {retry ? (
            <button type="button" className={retryClassName} onClick={() => retry()}>
              {retryLabel || t("Try again")}
            </button>
          ) : null}
          {action}
        </div>
      ) : null}
    </div>
  );
}
