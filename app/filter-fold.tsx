"use client";

// The parts of a filter bar that is folded (25 December 2026): the button that
// opens the extra filters, the row they sit in, and the chips that name the ones
// in effect so nothing is filtering out of sight. Used by the Feedback review
// and the Attendance check, which had thirteen filters all showing.
// The state (open or not) stays with the page; the filters themselves are the
// page's own controls, passed in as children.

import type { ReactNode } from "react";
import { Filter, X } from "lucide-react";
import { useT } from "@/lib/i18n/context";
import type { FilterChip } from "@/lib/domain/quality-view";

/** The button at the end of the always-visible filters. `active` is how many folded filters are in effect. */
export function MoreFiltersButton({ open, onToggle, active, controls }: { open: boolean; onToggle: () => void; active: number; controls: string }) {
  const t = useT();
  return (
    <button type="button" className="small-btn fr-more-btn" aria-expanded={open} aria-controls={open ? controls : undefined} onClick={onToggle}>
      <Filter size={14} /> {open ? t("Fewer filters") : t("More filters")}
      {active > 0 && (
        <span className="count">
          <bdi dir="ltr">{active}</bdi>
        </span>
      )}
    </button>
  );
}

/** The folded filters, in a row of their own under the visible ones. */
export function MoreFiltersPanel({ open, id, children }: { open: boolean; id: string; children: ReactNode }) {
  if (!open) return null;
  return (
    <div id={id} className="fr-filters fr-filters-more">
      {children}
    </div>
  );
}

/** The filters in effect, each a button that takes it off, and the way to clear them all. */
export function FilterChips({ chips, onRemove, onClear }: { chips: FilterChip[]; onRemove: (chip: FilterChip) => void; onClear?: () => void }) {
  const t = useT();
  if (!chips.length && !onClear) return null;
  return (
    <div className="dash-chips" role="group" aria-label={t("Active filters")}>
      {chips.map((chip) => (
        <button key={chip.id} type="button" className="dash-chip" aria-label={t("Remove the filter {v0}", { v0: chip.label + ": " + chip.value })} onClick={() => onRemove(chip)}>
          {chip.label}: <bdi>{chip.value}</bdi> <X size={12} aria-hidden="true" />
        </button>
      ))}
      {onClear && (
        <button type="button" className="small-btn" onClick={onClear}>
          {t("Clear filters")}
        </button>
      )}
    </div>
  );
}
