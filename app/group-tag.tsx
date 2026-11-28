"use client";

// A group's number with a mark when it is one of the service groups: the 14
// whose students' gigs are bought through client accounts (the list in
// lib/domain/service-links, the one the rest of the app uses). Staff screens
// only (28 November 2026): the student's own page never loads this, and
// nothing in the data a student reads says which group is which.

import { buysServices } from "@/lib/domain/service-links";
import { useT } from "@/lib/i18n/context";

/** The mark alone, for a service group; nothing for any other. */
export function GroupTag({ id }: { id?: unknown }) {
  const t = useT();
  if (!buysServices(id)) return null;
  return (
    <span className="group-service-tag" title={t("A service group: its students' gigs are bought through client accounts")}>
      {t("Service")}
    </span>
  );
}

/** The group's number, then the mark when it is a service group. */
export function GroupId({ id }: { id?: unknown }) {
  const value = String(id ?? "").trim();
  if (!value) return null;
  return (
    <>
      <bdi>{value}</bdi>
      <GroupTag id={value} />
    </>
  );
}

/** The same as text, for the labels of a drop-down. */
export const groupLabel = (id: unknown, t: (text: string) => string) => (buysServices(id) ? `${id} · ${t("Service")}` : String(id ?? ""));
