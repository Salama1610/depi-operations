"use client";

// The QC numbers told as one story at the top of Portal gigs QC (31 December
// 2026, the private version): how many gigs the portal waits on for the coach,
// how many of them we have reviewed, how many still need us, and how many older
// open reviews the portal settled. The same numbers the counters, the lane chip
// and review mode read (lib/domain/qc-numbers); the route works them out from
// the rows it already reads. Counts only, no names.
//
// For the Quality Lead and the administrators also the agreement of our
// verdicts with the portal's final decision, and on a gig card the mark of a
// review put back to waiting because the student's proof was replaced.

import { ArrowUpRight, RefreshCcw } from "lucide-react";
import { useT } from "@/lib/i18n/context";
import { percent, proofReplaced, type QcAgreement, type QcReconcile } from "@/lib/domain/qc-numbers";

const n = (v: unknown) => Number(v) || 0;

/** The reconciliation strip; nothing without the numbers (an older server answer). */
export function QcReconcileStrip({ numbers, gapHref }: { numbers?: QcReconcile | null; gapHref?: string }) {
  const t = useT();
  if (!numbers) return null;
  const reviewed = n(numbers.reviewedWaitingForCoach?.approved) + n(numbers.reviewedWaitingForCoach?.rejected);
  return (
    <section className="qcr" aria-labelledby="qcr-title">
      <div className="qcr-head">
        <strong id="qcr-title">{t("Portal and our queue")}</strong>
        <span className="cue is-info">{numbers.share === "mine" ? t("Your share: the gigs given to you") : t("The whole queue")}</span>
      </div>
      <p className="qcr-story">
        <span>{t("The portal is waiting on {v0} gigs for the coach.", { v0: n(numbers.portalWaiting) })}</span>{" "}
        <span>
          {t("We have reviewed {v0} of them ({v1} approved, {v2} rejected).", {
            v0: reviewed,
            v1: n(numbers.reviewedWaitingForCoach?.approved),
            v2: n(numbers.reviewedWaitingForCoach?.rejected),
          })}
        </span>{" "}
        <strong className={numbers.needsReview ? "qcr-due" : ""}>{t("{v0} still need our review.", { v0: n(numbers.needsReview) })}</strong>{" "}
        {n(numbers.settledByPortal) > 0 && (
          <span>{t("{v0} older ones were settled by the portal and are left out of the waiting queue.", { v0: n(numbers.settledByPortal) })}</span>
        )}{" "}
        {n(numbers.notYetTaken) > 0 && <span>{t("{v0} are not in our queue yet.", { v0: n(numbers.notYetTaken) })}</span>}{" "}
        {n(numbers.notInSheet) > 0 && (
          <span>{t("{v0} still open are no longer in the latest gigs sheet: shown apart, not counted as waiting.", { v0: n(numbers.notInSheet) })}</span>
        )}
      </p>
      <small className="qcr-foot">
        {t("Counted once per proof: one proof on several gigs is one gig.")}
        {gapHref && (
          <>
            {" "}
            <a className="text-link" href={gapHref}>
              {t("See the portal gap")} <ArrowUpRight size={12} aria-hidden="true" />
            </a>
          </>
        )}
      </small>
    </section>
  );
}

/** Our verdicts against the portal's final decision: for the Quality Lead and the administrators, counts only. */
export function QcAgreementPanel({ agreement }: { agreement?: QcAgreement | null }) {
  const t = useT();
  if (!agreement) return null;
  const a = agreement.ourApproved;
  const r = agreement.ourRejected;
  const aFinal = n(a.portalApproved) + n(a.portalRejected);
  const rFinal = n(r.portalApproved) + n(r.portalRejected);
  const auditor = n(a.atAuditor) + n(r.atAuditor);
  const unmatched = n(a.notMatched) + n(r.notMatched);
  return (
    <section className="panel qca" aria-labelledby="qca-title">
      <h3 id="qca-title">{t("Agreement with the portal")}</h3>
      <small>{t("Our verdicts against the portal's final decision on the same gig. Counts only.")}</small>
      {!aFinal && !rFinal ? (
        <p className="footnote">{t("None of our verdicts has a final decision on the portal yet.")}</p>
      ) : (
        <ul className="qca-lines">
          {aFinal > 0 && (
            <li className="is-ok">
              {t("We approved {v0} that the portal has decided: the portal approved {v1} ({v2}%) and rejected {v3} ({v4}%).", {
                v0: aFinal,
                v1: n(a.portalApproved),
                v2: percent(n(a.portalApproved), aFinal),
                v3: n(a.portalRejected),
                v4: percent(n(a.portalRejected), aFinal),
              })}
            </li>
          )}
          {rFinal > 0 && (
            <li className="is-bad">
              {t("We rejected {v0} that the portal has decided: the portal rejected {v1} ({v2}%) and approved {v3} ({v4}%).", {
                v0: rFinal,
                v1: n(r.portalRejected),
                v2: percent(n(r.portalRejected), rFinal),
                v3: n(r.portalApproved),
                v4: percent(n(r.portalApproved), rFinal),
              })}
            </li>
          )}
        </ul>
      )}
      <p className="qca-note">
        {t("Not final yet: {v0} we approved and {v1} we rejected are still at the coach; {v2} are with the portal's auditor.", { v0: n(a.atCoach), v1: n(r.atCoach), v2: auditor })}
        {unmatched > 0 && <> {t("{v0} of our verdicts match no gig of the latest sheet.", { v0: unmatched })}</>}
      </p>
      <small className="footnote">{t("A difference is not automatically an error: the portal's auditor can see more than we can.")}</small>
    </section>
  );
}

/** "Proof replaced: checked again" on a review the sync put back to waiting, with the verdict it had before. */
export function ProofReplacedChip({ notes, status }: { notes?: { kind?: unknown; status?: unknown; comment?: unknown; created_at?: unknown; author_name?: unknown }[] | null; status?: unknown }) {
  const t = useT();
  const replaced = proofReplaced(notes, status);
  if (!replaced) return null;
  return (
    <div className="qcr-replaced" role="note">
      <span className="cue is-warn">
        <RefreshCcw size={12} aria-hidden="true" /> {t("Proof replaced: checked again")}
      </span>
      {replaced.previous && (
        <small className="wrap-text">
          {t("Before the new proof: {v0}", { v0: t(replaced.previous.status) })}
          {replaced.previous.comment ? " · " : ""}
          {replaced.previous.comment && <bdi dir="auto">{replaced.previous.comment}</bdi>}
        </small>
      )}
    </div>
  );
}
