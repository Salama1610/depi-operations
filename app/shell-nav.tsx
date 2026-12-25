"use client";

import { useEffect, useRef, type ComponentType, type MouseEvent, type ReactNode } from "react";
import { useT } from "@/lib/i18n/context";
import {
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { mainContentId } from "@/lib/ui/shell";

export type ShellNavSection = {
  id: string;
  label: string;
  items: readonly (readonly [string, string, ComponentType])[];
};

/**
 * The sidebar's tabs (25 December 2026). The same headings and links as
 * before, now marked up as the page's navigation: a <nav> with a name, each
 * heading naming its group of links, and the open tab marked
 * aria-current="page" (it was marked for the eye only).
 *
 * On a phone the sidebar is a drawer over the page. Choosing a tab used to
 * leave the drawer open over the page just chosen; it now closes. A click
 * that opens the tab in a new browser tab (Ctrl, Cmd, Shift or the middle
 * button) is left to the browser and keeps the drawer as it is.
 */
export function ShellNav({
  sections,
  active,
  onGo,
  labelFor,
  badge,
}: {
  sections: readonly ShellNavSection[];
  active: string;
  onGo: (id: string, event: MouseEvent) => void;
  /** The tab's name as the sidebar shows it, already translated. */
  labelFor: (id: string, label: string) => string;
  /** Anything drawn after the name, such as the overdue count. */
  badge?: (id: string) => ReactNode;
}) {
  const t = useT();
  const { isMobile, setOpenMobile } = useSidebar();
  return (
    <SidebarContent>
      <nav className="shell-nav" aria-label={t("Main menu")}>
        {sections.map((section) => (
          <SidebarGroup key={section.id} role="group" aria-labelledby={"nav-" + section.id}>
            <SidebarGroupLabel id={"nav-" + section.id}>{t(section.label)}</SidebarGroupLabel>
            <SidebarMenu>
              {section.items.map(([id, label, Icon]) => (
                <SidebarMenuItem key={id}>
                  <SidebarMenuButton asChild isActive={active === id}>
                    <a
                      href={id === "home" ? "/" : "/" + id}
                      aria-current={active === id ? "page" : undefined}
                      onClick={(event) => {
                        onGo(id, event);
                        // goTo prevents the browser's own navigation only when it moves the page itself.
                        if (isMobile && event.defaultPrevented) setOpenMobile(false);
                      }}
                    >
                      <Icon />
                      <span>{labelFor(id, label)}</span>
                      {badge?.(id)}
                    </a>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroup>
        ))}
      </nav>
    </SidebarContent>
  );
}

/**
 * The first thing Tab reaches on the page: a link past the sidebar and the
 * top bar to the page itself. It shows only while it has focus.
 */
export function SkipLink() {
  const t = useT();
  return (
    <a
      className="skip-link"
      href={"#" + mainContentId}
      onClick={(event) => {
        const main = document.getElementById(mainContentId);
        if (!main) return;
        // Move focus without adding #main-content to the address.
        event.preventDefault();
        main.focus();
        main.scrollIntoView({ block: "start" });
      }}
    >
      {t("Skip to the page content")}
    </a>
  );
}

/**
 * What a change of tab does besides drawing the new page: the browser tab's
 * title names the page, and focus moves to the page's heading (or to the page
 * itself where it has none, as on Overview), so a keyboard or screen-reader
 * user starts reading the new page instead of staying in the sidebar. Nothing
 * moves on the first draw, only on a change.
 */
export function useTabChange(tab: string, title: string) {
  useEffect(() => {
    document.title = title;
  }, [title]);
  const shown = useRef(tab);
  useEffect(() => {
    if (shown.current === tab) return;
    shown.current = tab;
    const frame = requestAnimationFrame(() => {
      const main = document.getElementById(mainContentId);
      const target = main?.querySelector<HTMLElement>(".page-heading h1") || main;
      if (!target) return;
      if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
      target.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [tab]);
}
