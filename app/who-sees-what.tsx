"use client";

// "Who sees what", for the administrators (31 December 2026): the nine roles
// against every tab, under the eight menu sections. The cells come from
// buildAccessMatrix (lib/domain/access-matrix-view), which asks the same
// tabsFor the sidebar and the server ask, so this table cannot disagree with
// what people actually see. It reads nothing from the database and holds no
// personal data.

import { useMemo } from "react";
import { useT } from "@/lib/i18n/context";
import { buildAccessMatrix, type MatrixCell } from "@/lib/domain/access-matrix-view";
import type { TabReason } from "@/lib/domain/access";

/** A short name for the case behind a conditional cell. */
export function reasonShort(t: (key: string) => string, reason: TabReason): string {
  switch (reason) {
    case "service-team":
      return t("On the Service Team");
    case "service-group":
      return t("Coordinates a Service Team group");
    case "written-on-account":
      return t("Written on a client account");
    case "sent-account":
      return t("Sent a client account");
    case "target-team":
      return t("On the Target Team");
  }
}

function Cell({ cell }: { cell: MatrixCell }) {
  const t = useT();
  if (cell.access === "yes")
    return (
      <td className="access-cell is-yes">
        <span className="access-mark">{t("Yes")}</span>
      </td>
    );
  if (cell.access === "conditional")
    return (
      <td className="access-cell is-conditional">
        <span className="access-mark">{t("Conditional")}</span>
        {cell.because.length > 0 && (
          <ul className="access-because">
            {cell.because.map((reason) => (
              <li key={reason}>{reasonShort(t, reason)}</li>
            ))}
          </ul>
        )}
      </td>
    );
  return (
    <td className="access-cell is-no">
      <span aria-hidden="true">—</span>
      <span className="access-sr">{t("Not shown")}</span>
    </td>
  );
}

/** `tabLabel` gives a tab's name as the sidebar spells it (English; it is translated here). */
export function WhoSeesWhat({ tabLabel }: { tabLabel: (tab: string) => string }) {
  const t = useT();
  const matrix = useMemo(() => buildAccessMatrix(), []);
  return (
    <section className="access-card" aria-labelledby="who-sees-what-title">
      <div className="access-head">
        <div>
          <h2 id="who-sees-what-title">{t("Who sees what")}</h2>
          <p>{t("Nine roles against every tab, grouped by the eight sections of the menu.")}</p>
        </div>
        <ul className="access-legend" aria-label={t("What the marks mean")}>
          <li>
            <span className="access-key is-yes" aria-hidden="true" /> {t("Yes")}
          </li>
          <li>
            <span className="access-key is-conditional" aria-hidden="true" /> {t("Conditional")}
          </li>
          <li>
            <span className="access-key is-no" aria-hidden="true" /> {t("Not shown")}
          </li>
        </ul>
      </div>
      <div className="access-scroll" role="region" aria-label={t("Who sees what: scroll sideways to see every role")} tabIndex={0}>
        <table className="access-table">
          <caption>{t("Same table the server uses")}</caption>
          <thead>
            <tr>
              <th scope="col">{t("Tab")}</th>
              {matrix.roles.map((role) => (
                <th scope="col" key={role}>
                  {t(role)}
                </th>
              ))}
            </tr>
          </thead>
          {matrix.sections.map((section) => (
            <tbody key={section.id}>
              <tr className="access-section">
                <th scope="colgroup" colSpan={matrix.roles.length + 1}>
                  <span>{t(section.label)}</span>
                </th>
              </tr>
              {section.rows.map((row) => (
                <tr key={row.tab}>
                  <th scope="row">
                    {t(tabLabel(row.tab))}
                    <small dir="ltr">{"/" + (row.tab === "home" ? "" : row.tab)}</small>
                  </th>
                  {matrix.roles.map((role) => (
                    <Cell key={role} cell={row.cells[role]} />
                  ))}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
      <p className="access-note">{t("Conditional: the tab appears for this role only in the case named in the cell.")}</p>
      <p className="access-note">
        {t("Each column is a person who holds only that role. A person with two roles sees what both allow, and sometimes more: a Coach who also holds another role gets My work, Student progress and Services.")}
      </p>
    </section>
  );
}
