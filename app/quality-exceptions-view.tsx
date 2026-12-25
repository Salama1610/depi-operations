"use client";

// The "Needs a look" view shared by the Attendance check and the Feedback
// review (25 December 2026): the switch between it and every session, the line
// with its four counts, and each session's reasons in plain words. The rules
// themselves are in lib/domain/quality-exceptions.ts; nothing here writes.

import { useT } from "@/lib/i18n/context";
import { cueTone } from "@/lib/domain/levels";
import { exceptionRules, type LookCounts, type Reason } from "@/lib/domain/quality-exceptions";

export type LookView = "look" | "all";

/** One reason in words a reviewer reads. */
export function reasonText(t: ReturnType<typeof useT>, r: Reason): string {
  switch (r.code) {
    case "register_missing":
      return t("No register {v0} hours after the session ended", { v0: exceptionRules.registerWithinHours });
    case "register_late":
      return t("Register saved or changed more than {v0} hours after the session ended", { v0: exceptionRules.registerWithinHours });
    case "register_partial":
      return t("{v0} of {v1} students not marked", { v0: r.values?.unmarked ?? "—", v1: r.values?.enrolled ?? "—" });
    case "check_problems":
      return t("Checked: has problems");
    case "nobody_present":
      return t("Nobody marked present");
    case "all_present":
      return t("Every student marked present");
    case "attendance_swing":
      return t("Attendance {v0}%, against {v1}% at the group's previous session", { v0: r.values?.rate ?? "—", v1: r.values?.previous ?? "—" });
    case "feedback_flag":
      return t("Red flag: average below 3");
    case "feedback_watch":
      return t("Watch: average below 4");
    case "feedback_comment":
      return t("Written answers to read: {v0}", { v0: r.values?.answers ?? 1 });
    case "review_given":
      return t("Given to its reviewer by the Quality Lead");
    case "review_reopened":
      return t("Has a reviewer's note and is waiting again");
  }
}

/** A listed session's reasons, or the mark that it is in the sample. */
export function ReasonPills({ reasons, sample }: { reasons: Reason[]; sample: boolean }) {
  const t = useT();
  if (!reasons.length && !sample) return null;
  return (
    <span className="qx-reasons">
      {reasons.map((r) => (
        <span key={r.code} className={"cue is-" + cueTone[r.level]}>{reasonText(t, r)}</span>
      ))}
      {sample && (
        <span className="cue is-info" title={t("Picked at random: one in ten of the sessions with no reason. A picked session stays picked until it is done.")}>
          {t("Sample")}
        </span>
      )}
    </span>
  );
}

/**
 * The switch, the four counts and, in the "Needs a look" view, the sentence
 * that leaving a session off the list is not a review by a person.
 */
export function LookBar({
  view,
  onView,
  counts,
  unlisted,
}: {
  view: LookView;
  onView: (view: LookView) => void;
  counts: LookCounts;
  unlisted: string;
}) {
  const t = useT();
  return (
    <div className="qx-bar">
      <span className="ca-chips" role="group" aria-label={t("Which sessions to list")}>
        <button type="button" className={"ca-chip" + (view === "look" ? " is-on" : "")} aria-pressed={view === "look"} onClick={() => onView("look")}>
          {t("Needs a look")}
        </button>
        <button type="button" className={"ca-chip" + (view === "all" ? " is-on" : "")} aria-pressed={view === "all"} onClick={() => onView("all")}>
          {t("All sessions")}
        </button>
      </span>
      <small>
        <bdi>
          {view === "look"
            ? t("{v0} with a reason · {v1} in the sample · {v2} not listed · {v3} already done", { v0: counts.reasons, v1: counts.sample, v2: counts.rest, v3: counts.done })
            : t("{v0} with a reason · {v1} in the sample · {v2} others · {v3} already done", { v0: counts.reasons, v1: counts.sample, v2: counts.rest, v3: counts.done })}
        </bdi>
      </small>
      {view === "look" && <small className="fr-hint">{unlisted}</small>}
    </div>
  );
}
