"use client";

// The money screens' confirmations and labels (25 December 2026, wave 3 UI):
// Accounts and Service operations are where a mistaken click spends credit or
// refunds an order. Each bulk action here opens a dialog that says how many
// and what will happen before it runs, in the manner of the graduate release
// on the portal tab; a button that spends or refunds names the action and the
// amount. The words and numbers come from lib/domain/money-actions, which
// mirrors the server's rules. Nothing here writes on its own: the page passes
// the same request function its other buttons use.

import { useRef, useState, type ReactNode } from "react";
import { Link2, LockKeyhole, Users } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs } from "@/components/ui/tabs";
import { useT } from "@/lib/i18n/context";
import type { Translate } from "@/lib/i18n";
import {
  linkSweepBody,
  linkSweepLines,
  refundFor,
  repeatPreviewLines,
  repeatPurchasesBody,
  repeatRunLines,
  shareOutBody,
  shareOutLines,
  usd,
  type LabelSpec,
} from "@/lib/domain/money-actions";
import { CredentialPanel } from "./control-center";

type Row = Record<string, any>;
/** The page's request helper: sends one action and returns the server's answer, or throws its refusal. */
type Send = (action: string, values: Row) => Promise<any>;

// A value made only of digits, signs and money marks reads left to right in
// either language; a name is left to the browser to place.
const reads = (value: string) => (/^[\s\d$+\-\u2212.,%()/]+$/.test(value) ? "ltr" : undefined);
const MARK = "\u2063";

/**
 * A translated sentence with its values isolated in <bdi>, so an amount, a
 * sign or an English name keeps its order inside Arabic text. Values listed in
 * `translate` are themselves English keys (a status) and are translated.
 */
export function Phrase({ spec }: { spec: LabelSpec }) {
  const t = useT();
  const names = Object.keys(spec.values || {});
  const text = t(spec.key, Object.fromEntries(names.map((k, i) => [k, MARK + i + MARK])));
  const parts = text.split(new RegExp(MARK + "(\\d+)" + MARK));
  return (
    <>
      {parts.map((part, i) => {
        if (i % 2 === 0) return part;
        const name = names[Number(part)];
        const value = String(spec.values?.[name] ?? "");
        if (spec.translate?.includes(name)) return t(value);
        return (
          <bdi key={i} dir={reads(value)}>
            {value}
          </bdi>
        );
      })}
    </>
  );
}

/** A change of credit with its sign, kept left to right: "(−$8)". */
export function SignedAmount({ value }: { value: string }) {
  return <bdi dir="ltr">{value}</bdi>;
}

/** The action dialog's submit text: the named action and amount, or the dialog's own label. */
export function MoneySubmit({ spec, fallback }: { spec: (LabelSpec & { signed?: string }) | null; fallback: ReactNode }) {
  if (!spec) return <>{fallback}</>;
  return (
    <>
      <Phrase spec={spec} />
      {spec.signed && (
        <>
          {" "}
          <bdi dir="ltr">({spec.signed})</bdi>
        </>
      )}
    </>
  );
}

/**
 * The inside of a confirmation: what will happen, then Cancel and the named
 * confirm button. Kept apart from the dialog so it can be checked without a
 * browser.
 */
export function ConfirmBody({
  children,
  confirm,
  onConfirm,
  onCancel,
  busy = false,
  disabled = false,
  error = "",
}: {
  children: ReactNode;
  confirm: ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
  busy?: boolean;
  disabled?: boolean;
  error?: string;
}) {
  const t = useT();
  return (
    <div className="action-form">
      {/* One line under another: the info box lays its items out in a row elsewhere. */}
      <div className="info-box" aria-live="polite" style={{ flexDirection: "column", alignItems: "flex-start", gap: 8 }}>
        {children}
      </div>
      {error && (
        <div className="form-error" role="alert">
          {t(error)}
        </div>
      )}
      <div className="form-footer">
        <span>
          <LockKeyhole size={13} /> {t("Recorded in audit history")}
        </span>
        <button type="button" className="small-btn" disabled={busy} onClick={onCancel}>
          {t("Cancel")}
        </button>
        <button type="button" className="primary" disabled={busy || disabled} onClick={onConfirm}>
          {busy ? t("Saving…") : confirm}
        </button>
      </div>
    </div>
  );
}

function ConfirmDialog({
  open,
  onClose,
  title,
  ...body
}: {
  open: boolean;
  onClose: () => void;
  title: string;
} & Omit<Parameters<typeof ConfirmBody>[0], "onCancel">) {
  const t = useT();
  return (
    <Dialog open={open} onOpenChange={(v) => !v && !body.busy && onClose()}>
      <DialogContent className="action-dialog sm:max-w-[560px] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {/* Read out with the title; the dialog library also asks for one. */}
          <DialogDescription>{t("Nothing changes until you confirm.")}</DialogDescription>
        </DialogHeader>
        <ConfirmBody {...body} onCancel={onClose} />
      </DialogContent>
    </Dialog>
  );
}

/** The message after a bulk action: its first line, and the rest underneath. */
function toastLines(t: Translate, lines: LabelSpec[]) {
  const [first, ...rest] = lines;
  toast.success(t(first.key, first.values), { description: rest.map((line) => t(line.key, line.values)).join(" ") || undefined });
}

/**
 * "Use the places left for repeat purchases": the button opens the server's
 * own preview (the same action with `preview`, which writes nothing), shows
 * its numbers, and runs only from "Add N accounts for M students". This
 * replaces the separate Preview button, whose numbers only ever reached a toast.
 */
export function RepeatPurchases({ busy, send, done }: { busy: boolean; send: Send; done: (action: string) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [plan, setPlan] = useState<Row | null>(null);
  // "preview" while the server works the plan out (Cancel still works), "run" while it adds the accounts.
  const [phase, setPhase] = useState<"" | "preview" | "run">("");
  const [error, setError] = useState("");
  // Each opening has its own number: a preview that answers after the dialog
  // was closed, or opened again, is not shown over the newer one.
  const asked = useRef(0);
  function close() {
    asked.current++;
    setOpen(false);
    setPhase("");
  }
  async function start() {
    const mine = ++asked.current;
    setOpen(true);
    setPlan(null);
    setError("");
    setPhase("preview");
    try {
      const answer = await send("account_repeat_purchases", repeatPurchasesBody(true));
      if (mine === asked.current) setPlan(answer);
    } catch (e: any) {
      if (mine === asked.current) setError(e.message);
    } finally {
      if (mine === asked.current) setPhase("");
    }
  }
  async function run() {
    setPhase("run");
    setError("");
    try {
      toastLines(t, repeatRunLines(await send("account_repeat_purchases", repeatPurchasesBody(false))));
      setOpen(false);
      done("account_repeat_purchases");
    } catch (e: any) {
      setError(e.message);
    } finally {
      setPhase("");
    }
  }
  const planned = Number(plan?.planned) || 0;
  return (
    <>
      <button type="button" className="small-btn" disabled={busy} onClick={start}>
        <Link2 size={15} /> {t("Use the places left for repeat purchases")}…
      </button>
      <ConfirmDialog
        open={open}
        onClose={close}
        title={t("Use the places left for repeat purchases")}
        busy={phase === "run"}
        error={error}
        disabled={!planned || phase === "preview"}
        onConfirm={run}
        confirm={
          phase === "preview"
            ? t("Loading…")
            : planned
              ? <Phrase spec={{ key: "Add {v0} accounts for {v1} students", values: { v0: planned, v1: Number(plan?.students) || 0 } }} />
              : plan
                ? t("Nothing to add")
                : // No plan (the preview failed): the button keeps its name, unusable, beside the error.
                  t("Add the accounts")
        }
      >
        {!plan && !error && <p role="status">{t("Counting what the places left could do…")}</p>}
        {plan && repeatPreviewLines(plan).map((line) => <strong key={line.key}><Phrase spec={line} /></strong>)}
        <span>{t("Buys the same service again with other accounts for students who have fewer than three accounts: up to three accounts on one service, three per student. It uses the places left, so run it when no student is waiting for one")}</span>
        <small>{t("The plan is worked out again when you run it, so the result can differ a little from these numbers. It is not undone in one step: each account added is taken off its student one at a time, with Change the students.")}</small>
      </ConfirmDialog>
    </>
  );
}

/**
 * "Link accounts to eligible students": the catch-up sweep. The server has no
 * preview for it, so the dialog states the rule and says plainly that the
 * number is not known beforehand; what it did is said when it finishes.
 */
export function LinkSweep({ busy, send, done }: { busy: boolean; send: Send; done: (action: string) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  async function run() {
    setWorking(true);
    setError("");
    try {
      toastLines(t, linkSweepLines(await send("account_link_sweep", linkSweepBody())));
      setOpen(false);
      done("account_link_sweep");
    } catch (e: any) {
      setError(e.message);
    } finally {
      setWorking(false);
    }
  }
  return (
    <>
      <button type="button" className="small-btn" disabled={busy} onClick={() => { setError(""); setOpen(true); }}>
        <Link2 size={15} /> {t("Link accounts to eligible students")}…
      </button>
      <ConfirmDialog
        open={open}
        onClose={() => setOpen(false)}
        title={t("Link accounts to eligible students")}
        busy={working}
        error={error}
        onConfirm={run}
        confirm={t("Link the accounts")}
      >
        <span>{t("Gives each approved service of the service groups’ students an account: three accounts per student at most, two students per account, never two of the same job profile")}</span>
        <span>{t("It also opens a task for the coordinator of each rejected link that has none yet.")}</span>
        <strong>{t("How many students it links is not known before it runs: there is no preview for this. What it did is shown when it finishes.")}</strong>
        <small>{t("It is not undone in one step: each link is taken back account by account, with Change the students.")}</small>
      </ConfirmDialog>
    </>
  );
}

/**
 * "Distribute waiting students evenly" on Quality: asks first. The server has
 * no preview and counts more than this page holds (it shares out every open
 * service link without a reviewer, the groups this page leaves out included),
 * so the page's number is given as "about" and the button names none.
 */
export function ShareOutEvenly({ busy, waiting, reviewers, send, done }: { busy: boolean; waiting: number; reviewers: number; send: Send; done: (action: string) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  async function run() {
    setWorking(true);
    setError("");
    try {
      toastLines(t, shareOutLines(await send("service_qc_assign", shareOutBody())));
      setOpen(false);
      done("service_qc_assign");
    } catch (e: any) {
      setError(e.message);
    } finally {
      setWorking(false);
    }
  }
  return (
    <>
      <button type="button" className="small-btn" disabled={busy} onClick={() => { setError(""); setOpen(true); }}>
        <Users size={15} /> {t("Distribute waiting students evenly")}…
      </button>
      <ConfirmDialog
        open={open}
        onClose={() => setOpen(false)}
        title={t("Distribute waiting students evenly")}
        busy={working}
        error={error}
        onConfirm={run}
        confirm={t("Share them out")}
      >
        <strong>
          {waiting ? (
            <Phrase spec={{ key: "About {v0} students are waiting for review without a reviewer in this page's list.", values: { v0: waiting } }} />
          ) : (
            t("In this page's list every student waiting for review already has a reviewer. If the server finds none either, it says so and changes nothing.")
          )}
        </strong>
        <span>
          <Phrase spec={{ key: "The run shares out every open service link that has no reviewer, which can be more than this page's list shows, among the reviewers ({v0} in this page's list): each student to whoever holds the fewest.", values: { v0: reviewers } }} />
        </span>
        <span>{t("Each student's services that have no reviewer yet are given to one reviewer.")}</span>
        <small>{t("The server counts the students again when it runs. It is not undone in one step: a student is moved to another reviewer from the list.")}</small>
      </ConfirmDialog>
    </>
  );
}

/**
 * The Accounts sub-tabs, the account pool first, with the open one held here
 * so a link in another tab can bring the pool up (Buy next's "Record the order
 * on this account" fills the search and shows the pool).
 */
export function AccountTabs({ children }: { children: (show: (tab: string) => void) => ReactNode }) {
  const [tab, setTab] = useState("pool");
  return (
    <Tabs value={tab} onValueChange={setTab}>
      {children(setTab)}
    </Tabs>
  );
}

/** The refund dialog's summary: the account and what the refund gives back. */
export function RefundSummary({ gig, ledger, accounts }: { gig: Row; ledger: Row[]; accounts: Row[] }) {
  const t = useT();
  const refund = refundFor(gig, ledger, accounts);
  return (
    <>
      <small>
        {t("Account")}: <bdi dir="ltr">{refund.account?.label || gig.account_id}</bdi>
        {refund.account?.platform ? " · " + refund.account.platform : ""}
      </small>
      {refund.amount === null ? (
        <small>{t("The charge for this service is not among the credit changes this page loaded. The refund gives back what was charged for it.")}</small>
      ) : refund.now === null || refund.after === null ? (
        <strong><Phrase spec={{ key: "Refund {v0} to the account", values: { v0: usd(refund.amount) } }} /></strong>
      ) : (
        <strong>
          <Phrase spec={{ key: "Refund {v0}: the account's credit goes from {v1} to {v2}.", values: { v0: usd(refund.amount), v1: usd(refund.now), v2: usd(refund.after) } }} />
        </strong>
      )}
      {refund.account?.status === "Assigned" && <small>{t("The account then moves from Assigned to Cooldown.")}</small>}
    </>
  );
}

/**
 * The account's sign-in, on its own (25 December 2026): it used to be folded
 * inside the status change, which asked for a reason. The panel sits inside
 * the action dialog's form, so Enter in one of its boxes must not send that form.
 */
export function AccountSignIn({ account, canStore, showReference }: { account: string; canStore: boolean; showReference: boolean }) {
  return (
    <div
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") e.preventDefault();
      }}
    >
      <CredentialPanel account={account} canStore={canStore} showReference={showReference} />
    </div>
  );
}

/** Every English key the components above pass to t() through a variable or a Phrase, for the translation check. */
export const moneyComponentKeys = [
  "Add {v0} accounts for {v1} students",
  "About {v0} students are waiting for review without a reviewer in this page's list.",
  "The run shares out every open service link that has no reviewer, which can be more than this page's list shows, among the reviewers ({v0} in this page's list): each student to whoever holds the fewest.",
  "Refund {v0}: the account's credit goes from {v1} to {v2}.",
];
