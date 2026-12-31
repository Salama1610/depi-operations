"use client";

// The Team Supervisor's home (31 December 2026, design section 6): team load
// per coordinator, the items stuck for more than 14 days grouped by cause, and
// the way to Client accounts and its top-ups when that tab is theirs. The
// batch top-up itself stays on Client accounts: a home does not move money.

import type { Translate } from "@/lib/i18n";
import { percentLevel } from "@/lib/domain/levels";
import { contactShares } from "@/lib/domain/weekly-contact";
import { STUCK_AFTER_DAYS, stuckByCause, teamLoad } from "@/lib/domain/homes";
import { Card, EmptyLine, LevelPill, TabLink, Tile, nowOf, type HatParts, type HomesContext, type Row } from "./shared";

/** The groups a supervisor's home is about: their own; with none, every group in view, as the classic Overview does. */
export function supervisorGroups(ctx: HomesContext): Row[] {
  const groups: Row[] = ctx.data.groups || [];
  const own = groups.filter((g) => g.supervisor === ctx.data.user?.id);
  return own.length ? own : groups;
}

export function buildSupervisor(ctx: HomesContext, t: Translate): HatParts {
  const d = ctx.data;
  const me = String(d.user?.id || "");
  const now = nowOf(ctx);
  const nowIso = new Date(now).toISOString();
  const groups = supervisorGroups(ctx);
  const gids = new Set(groups.map((g) => String(g.id)));
  const students = ((d.students || []) as Row[]).filter((s) => gids.has(s.group_id) && s.lifecycle === "Active");
  const coordinators = [...new Set(groups.map((g) => g.coordinator).filter(Boolean).map(String))];
  const team = new Set([...coordinators, me]);
  const tasks = ((d.tasks || []) as Row[]).filter((x) => team.has(String(x.owner)));
  const overdue = tasks.filter((x) => x.status === "Open" && x.owner !== me && String(x.due || "") < nowIso);
  const contact = contactShares(students);
  const orders = ((d.accountOrders || []) as Row[]).filter((o) => gids.has(String(o.group_id)));
  const stuck = stuckByCause({ tasks, cases: d.cases || [], orders }, now);
  const stuckTotal = stuck.reduce((n, g) => n + g.count, 0);
  const load = teamLoad(coordinators, tasks, now);
  const most = Math.max(1, ...load.map((r) => r.open));

  const tiles: HatParts["tiles"] = {
    "team-students": <Tile label={t("Your students")} value={students.length} detail={t("Active, in {v0} groups", { v0: groups.length })} />,
    "team-reached": (
      <Tile
        label={t("Reached this week")}
        value={contact.reachedPct === null ? "—" : <bdi dir="ltr">{contact.reachedPct}%</bdi>}
        level={percentLevel(contact.reachedPct)}
        detail={t("{v0} of {v1} students answered a one-to-one contact", { v0: contact.reached, v1: contact.students })}
      />
    ),
    "team-overdue": (
      <Tile label={t("Your coordinators' overdue tasks")} value={overdue.length} level={overdue.length ? "watch" : "ok"} detail={t("Open tasks past their date")} />
    ),
    "stuck-total": (
      <Tile
        label={t("Stuck for more than {v0} days", { v0: STUCK_AFTER_DAYS })}
        value={stuckTotal}
        level={stuck.some((g) => g.level === "act") ? "act" : stuckTotal ? "watch" : "ok"}
        detail={t("Tasks, cases and client-account orders")}
      />
    ),
  };

  const cards: HatParts["cards"] = {
    "team-load": (
      <Card id="team-load" title={t("Team load")} sub={t("Open tasks per coordinator, the busiest first")}>
        {load.length ? (
          <div className="hm-load">
            {load.map((r) => (
              <div key={r.id} className="hm-load-row">
                <span className="hm-load-name">{ctx.owner(r.id)}</span>
                <span className="hm-bar-track" role="img" aria-label={t("{v0}: {v1} open tasks, {v2} overdue", { v0: ctx.owner(r.id), v1: r.open, v2: r.overdue })}>
                  <span className={"hm-bar-fill " + (r.overdue ? "is-warn" : "is-info")} style={{ inlineSize: Math.round((100 * r.open) / most) + "%" }} />
                </span>
                <span className="hm-load-figure">{t("{v0} open · {v1} overdue", { v0: r.open, v1: r.overdue })}</span>
              </div>
            ))}
          </div>
        ) : (
          <EmptyLine>{t("No coordinators are assigned to your groups yet.")}</EmptyLine>
        )}
      </Card>
    ),
    "stuck-items": (
      <Card id="stuck-items" title={t("Stuck")} sub={t("Items more than {v0} days past their date, grouped by cause", { v0: STUCK_AFTER_DAYS })}>
        {stuck.length ? (
          <ul className="hm-list">
            {stuck.map((g) => (
              <li key={g.module + g.cause}>
                <span className="hm-list-main">
                  <strong>{g.cause === "Open cases" ? t("Open cases") : g.cause === "Orders on client accounts" ? t("Orders on client accounts") : t(g.cause)}</strong>
                  <small>{t("Oldest {v0} days", { v0: g.oldestDays })}</small>
                </span>
                <LevelPill t={t} level={g.level} word={t("{v0} items", { v0: g.count })} />
                {ctx.tabs.includes(g.module) && <TabLink ctx={ctx} module={g.module}>{t("Open")}</TabLink>}
              </li>
            ))}
          </ul>
        ) : (
          <EmptyLine>{t("Nothing has been stuck for more than {v0} days.", { v0: STUCK_AFTER_DAYS })}</EmptyLine>
        )}
      </Card>
    ),
    // Only for a supervisor who has the Client accounts tab (the Service Team's, or one sent an account).
    "accounts-entry": ctx.tabs.includes("accounts")
      ? (() => {
          const accounts = (d.accounts || []) as Row[];
          const empty = accounts.filter((a) => Number(a.credits) <= 0).length;
          return (
            <Card id="accounts-entry" title={t("Client accounts and top-ups")} side={<TabLink ctx={ctx} module="accounts">{t("Open Client accounts")}</TabLink>}>
              <p className="hm-text">
                {t("{v0} client accounts in your view · {v1} with no credit left. Top-ups are recorded on Client accounts.", { v0: accounts.length, v1: empty })}
              </p>
              {ctx.tabs.includes("service-operations") && (
                <TabLink ctx={ctx} module="service-operations">{t("Service operations")}</TabLink>
              )}
            </Card>
          );
        })()
      : null,
  };
  return { tiles, cards };
}
