"use client";

// The tab strip of the Quality tab (25 December 2026): To review, Students'
// status, Older proofs. Which section opens first depends on the role (see
// qualityTabs in lib/domain/quality-view.ts); once the person picks one, their
// choice stays. The sections themselves are the page's own content, passed in as
// TabsContent children, so nothing about what they hold or allow changes here.

import { useState, type ReactNode } from "react";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useT } from "@/lib/i18n/context";
import type { QualityTab } from "@/lib/domain/quality-view";

export function QualityTabs({
  plan,
  labels,
  counts = {},
  children,
}: {
  plan: { tabs: QualityTab[]; first: QualityTab };
  /** Already translated by the caller, so the strings sit with the page that owns them. */
  labels: Record<QualityTab, string>;
  /** A number shown beside a tab's name; left out while it is not known yet. */
  counts?: Partial<Record<QualityTab, number | undefined>>;
  children: ReactNode;
}) {
  const t = useT();
  const [picked, setPicked] = useState<QualityTab | null>(null);
  // Until the person chooses, the role's first section is open, so it stays right
  // when their roles arrive a moment after the page.
  const active = picked && plan.tabs.includes(picked) ? picked : plan.first;
  return (
    <Tabs value={active} onValueChange={(v) => setPicked(v as QualityTab)}>
      <TabsList aria-label={t("Quality review sections")}>
        {plan.tabs.map((id) => (
          <TabsTrigger key={id} value={id}>
            {labels[id]}
            {counts[id] !== undefined && (
              <span className="count">
                <bdi dir="ltr">{counts[id]}</bdi>
              </span>
            )}
          </TabsTrigger>
        ))}
      </TabsList>
      {children}
    </Tabs>
  );
}
