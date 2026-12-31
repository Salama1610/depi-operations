"use client";

// "Shown because ..." (31 December 2026): a small chip beside the title of the
// three tabs that some people see for a reason other than their role. A
// coordinator can see Accounts and Service operations because they coordinate
// a Service Team group, or because their name is on a client account, and
// Opportunities only on the Target Team; nothing on screen said so, and two
// coordinators with the same role had different menus. The reason comes from
// whyThisTab (lib/domain/access), the same rule the sidebar uses. A person who
// sees the tab by role alone gets no chip.

import { Info } from "lucide-react";
import { useT } from "@/lib/i18n/context";
import { whyThisTab, type AccessUser, type TabContext, type TabReason } from "@/lib/domain/access";

/** The sentence for a reason, in the interface language. */
export function reasonSentence(t: (key: string) => string, reason: TabReason): string {
  switch (reason) {
    case "service-team":
      return t("Shown because you are on the Service Team");
    case "service-group":
      return t("Shown because you coordinate a Service Team group");
    case "written-on-account":
      return t("Shown because you are written on a client account");
    case "sent-account":
      return t("Shown because a client account was sent to you as a supervisor");
    case "target-team":
      return t("Shown because you are on the Target Team");
  }
}

export function WhyChip({ tab, user, accounts, groups }: { tab: string; user: AccessUser; accounts?: TabContext["accounts"]; groups?: TabContext["groups"] }) {
  const t = useT();
  const reason = whyThisTab(tab, user, { accounts, groups });
  if (!reason) return null;
  return (
    <div className="why-chip" role="note">
      <Info size={14} aria-hidden="true" />
      <span>{reasonSentence(t, reason)}</span>
    </div>
  );
}
