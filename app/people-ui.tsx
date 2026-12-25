"use client";

// The new pieces of the "My day" and "People" screens (25 December 2026, UI
// wave, slice D). They live here, not in app/operations.tsx, so that the big
// file only calls them. Each one draws something and holds at most its own
// small choice (which sort, whose actions); nothing here reads or writes a
// record. The decisions behind them are in lib/domain/people-ui.ts.

import { Fragment, useState, type ReactNode } from "react";
import { Check, FilterX, MessageCircle, Plus, Users, X } from "lucide-react";
import { useT } from "@/lib/i18n/context";
import { badgeColour, statusLevel } from "@/lib/domain/levels";
import { SearchableSelect } from "@/components/searchable-select";
import {
  groupSorts,
  mineTasks,
  priorityWord,
  sortGroups,
  workCounts,
  type GroupSort,
  type QueueCounts,
  type ServicesSummary,
  type WorkScope,
} from "@/lib/domain/people-ui";

type Row = Record<string, any>;

/**
 * "Nothing to show" for a list that a search or a filter emptied, with the way
 * back. The text arrives already translated. It looks like the page's own empty
 * block (`.empty`) but says what happened and gives a button, where the old one
 * answered "Nothing waiting here" with a green tick to every empty list.
 */
export function FilteredEmpty({
  title,
  text,
  clearLabel,
  onClear,
  filtered = true,
}: {
  title: string;
  text?: string;
  clearLabel?: string;
  onClear?: () => void;
  /** False when nothing is hidden by a filter (there is simply nothing yet): the icon is then the people one. */
  filtered?: boolean;
}) {
  return (
    <div className="empty people-empty" role="status">
      {filtered ? <FilterX size={30} aria-hidden="true" /> : <Users size={30} aria-hidden="true" />}
      <h3>{title}</h3>
      {text && <p>{text}</p>}
      {onClear && clearLabel && (
        <button type="button" className="small-btn" onClick={onClear}>
          {clearLabel}
        </button>
      )}
    </div>
  );
}

/**
 * "Overdue" and the task's priority as words on a row. Colour alone told
 * them before (a pale red date); the Needs attention list on Home already used
 * words. Normal priority says nothing.
 */
export function TaskFlags({ priority, late }: { priority?: string; late: boolean }) {
  const t = useT();
  const word = priorityWord(priority);
  if (!late && !word) return null;
  return (
    <span className="task-flags">
      {late && <span className="badge red">{t("Overdue")}</span>}
      {word && <span className={"badge " + badgeColour[statusLevel(word, "taskPriority")]}>{t(word)}</span>}
    </span>
  );
}

/**
 * My work's queue: a "My actions / Everyone" switch, the four queue tabs and the list.
 * "Everyone" is the page as it was and is where it opens. The rows arrive
 * already narrowed by the page's search and filter; the switch only keeps the
 * person's own, and the tab counts follow the switch. The list is drawn by the
 * page (render), so the rows, the paging and the buttons stay as they were.
 */
export function WorkQueue({
  rows,
  open,
  userId,
  filter,
  onFilter,
  everyone,
  noContactIds,
  nowIso,
  searching,
  render,
  onClear,
}: {
  /** The open actions after the page's search and filter. */
  rows: Row[];
  /** Every open action in the person's workspace. */
  open: Row[];
  userId: unknown;
  filter: string;
  onFilter: (queue: string) => void;
  /** The tab counts the page has always shown. */
  everyone: QueueCounts;
  noContactIds: ReadonlySet<string>;
  nowIso: string;
  /** Whether the page's search box has text in it. */
  searching: boolean;
  render: (rows: Row[]) => ReactNode;
  /** Clears the page's search and filter. */
  onClear: () => void;
}) {
  const t = useT();
  const [scope, setScope] = useState<WorkScope>("everyone");
  const counts = workCounts({ scope, everyone, open, userId, nowIso, noContactIds });
  const shown = scope === "mine" ? mineTasks(rows, userId) : rows;
  const queues: [string, number][] = [
    ["All", counts.all],
    ["Overdue", counts.overdue],
    ["Due Today", counts.dueToday],
    ["No Contact", counts.noContact],
  ];
  const narrowed = filter !== "All" || searching;
  return (
    <>
      <div className="people-scope" role="group" aria-label={t("Whose actions")}>
        <button type="button" aria-pressed={scope === "mine"} onClick={() => setScope("mine")}>
          {t("My actions")} <span><bdi dir="ltr">{mineTasks(open, userId).length}</bdi></span>
        </button>
        <button type="button" aria-pressed={scope === "everyone"} onClick={() => setScope("everyone")}>
          {t("Everyone")} <span><bdi dir="ltr">{open.length}</bdi></span>
        </button>
      </div>
      <div className="queue-tabs">
        {queues.map(([queue, n]) => (
          <button type="button" className={filter === queue ? "active" : ""} aria-pressed={filter === queue} key={queue} onClick={() => onFilter(queue)}>
            {t(queue)}
            <span>{n}</span>
          </button>
        ))}
      </div>
      <section className="panel">
        <div className="panel-heading">
          <h2>{filter === "All" ? t("Open actions") : t(filter)}</h2>
        </div>
        {shown.length ? (
          render(shown)
        ) : !open.length ? (
          <FilteredEmpty filtered={false} title={t("No open actions")} text={t("Every action in your workspace is done.")} />
        ) : scope === "mine" && !narrowed ? (
          <FilteredEmpty
            filtered={false}
            title={t("You have no open actions")}
            text={t("Nothing is waiting on you. Everyone shows the actions of the people you follow.")}
            clearLabel={t("Show everyone's actions")}
            onClear={() => setScope("everyone")}
          />
        ) : (
          <FilteredEmpty
            title={t("No action matches this filter")}
            text={t("Clear the search and the filter, or switch to Everyone.")}
            clearLabel={t("Clear filters")}
            onClear={() => {
              setScope("everyone");
              onClear();
            }}
          />
        )}
      </section>
    </>
  );
}

/**
 * What the Groups page shows when no card remains. It says "You have no groups yet" when
 * the person has none at all, and gives the filtered block with its way back only when
 * the search or the provider is what hid them.
 */
export function GroupsEmpty({ hasGroups, onClear }: { hasGroups: boolean; onClear: () => void }) {
  const t = useT();
  return hasGroups ? (
    <FilteredEmpty
      title={t("No group matches these filters")}
      text={t("Clear the search or the provider to see more groups.")}
      clearLabel={t("Clear filters")}
      onClear={onClear}
    />
  ) : (
    <FilteredEmpty filtered={false} title={t("You have no groups yet")} />
  );
}

/**
 * The line under a student on the Students list: when they were last contacted
 * and how their service links stand. Both are facts the row's student already
 * carries; they were not shown, so a list filtered by "services approved: 2"
 * could not be checked by eye.
 */
export function StudentExtras({
  lastContact,
  services,
  day,
}: {
  lastContact?: string | null;
  /** Null when the workspace holds no service links to count. */
  services: ServicesSummary | null;
  /** The reader's short date. */
  day: (iso: string) => string;
}) {
  const t = useT();
  return (
    <small className="student-extra">
      {lastContact ? t("Last contact {v0}", { v0: day(lastContact) }) : t("Not contacted yet")}
      {services && (
        <>
          {" "}
          <span>·</span> {t("Service links: {v0} submitted, {v1} approved", { v0: services.sent, v1: services.approved })}
          {services.toCorrect > 0 && (
            <>
              {" "}
              <span>·</span> <span className="student-extra-warn">{t("{v0} to correct", { v0: services.toCorrect })}</span>
            </>
          )}
        </>
      )}
    </small>
  );
}

/**
 * The group cards in the order the person chooses, or the empty block when
 * the search or the provider left none. The sort's own choice lives here;
 * "As listed" is the order the page always used.
 */
export function SortedGroups({
  groups,
  before,
  measure,
  render,
  empty,
}: {
  groups: Row[];
  /** The page's own filters, drawn ahead of the sort. */
  before?: ReactNode;
  measure: (group: Row) => { critical: number; students: number };
  render: (group: Row) => ReactNode;
  empty: ReactNode;
}) {
  const t = useT();
  const [sort, setSort] = useState<GroupSort>("listed");
  const sorted = sortGroups(groups, sort, measure);
  return (
    <>
      <div className="filter-row">
        {before}
        <span className="pick-field">
          <span className="pick-label">{t("Sort by")}</span>
          <SearchableSelect
            value={sort}
            onChange={(v) => setSort(v as GroupSort)}
            label={t("Sort by")}
            className="pick"
            options={groupSorts.map((o) => ({ value: o.value, label: t(o.label) }))}
          />
        </span>
      </div>
      {sorted.length ? (
        <div className="group-grid">
          {sorted.map((group) => (
            <Fragment key={group.id}>{render(group)}</Fragment>
          ))}
        </div>
      ) : (
        empty
      )}
    </>
  );
}

/**
 * Present or Absent on a register. The state was a background colour and
 * nothing else: it is now said to a screen reader (pressed, and named for the
 * student) and shown without colour (a tick or a cross), with a word when the
 * student is not marked.
 */
export function AttendanceToggle({ name, value, onChange }: { name: string; value?: string; onChange: (status: "Present" | "Absent") => void }) {
  const t = useT();
  return (
    <span className="attendance-control">
      {!value && <small className="attendance-state">{t("Not marked yet")}</small>}
      <span className="attendance-toggle" role="group" aria-label={t("Attendance of {v0}", { v0: name })}>
        <button type="button" className={value === "Present" ? "is-on present" : ""} aria-pressed={value === "Present"} onClick={() => onChange("Present")}>
          {value === "Present" && <Check size={13} aria-hidden="true" />} {t("Present")}
        </button>
        <button type="button" className={value === "Absent" ? "is-on absent" : ""} aria-pressed={value === "Absent"} onClick={() => onChange("Absent")}>
          {value === "Absent" && <X size={13} aria-hidden="true" />} {t("Absent")}
        </button>
      </span>
    </span>
  );
}

/** Log contact and Log a group message, in the heading of Home for the people who may log contact. */
export function HomeContactButtons({ onContact, onGroup }: { onContact: () => void; onGroup: () => void }) {
  const t = useT();
  return (
    <div className="detail-actions home-actions">
      <button type="button" className="primary" onClick={onContact}>
        <Plus size={16} aria-hidden="true" /> {t("Log contact")}
      </button>
      <button type="button" className="small-btn" onClick={onGroup}>
        <MessageCircle size={14} aria-hidden="true" /> {t("Log a group message")}
      </button>
    </div>
  );
}

/**
 * One figure of the Sessions strip. With `onPress` it is a button that filters
 * the schedule on the week shown (the other filters stay on); without, it is the
 * plain figure it was. `scope` says what the number covers ("all weeks") and
 * `title` says what it counts when that is not obvious from the label.
 */
export function SessionFigureButton({
  value,
  label,
  scope,
  title,
  pressed,
  onPress,
}: {
  value: ReactNode;
  label: string;
  scope?: string;
  /** The tooltip: what the number counts, translated. */
  title?: string;
  pressed?: boolean;
  onPress?: () => void;
}) {
  const inner = (
    <>
      <strong>{value}</strong>
      {label}
      {scope && <small className="people-figure-scope">{scope}</small>}
    </>
  );
  return onPress ? (
    <button type="button" className="people-figure" title={title} aria-pressed={pressed} onClick={onPress}>
      {inner}
    </button>
  ) : (
    <span title={title}>{inner}</span>
  );
}
