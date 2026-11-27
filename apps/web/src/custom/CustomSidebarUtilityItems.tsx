/* oxlint-disable t3code/no-untranslated-copy -- custom fork extension stays English to avoid upstream i18n catalog conflicts */
import { useLocation, useNavigate } from "@tanstack/react-router";
import { BookOpenTextIcon, KanbanIcon } from "lucide-react";

import { useNavigateToMainApp } from "~/components/sidebar/mainAppLocation";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { SidebarMenuButton, SidebarMenuItem, useSidebar } from "~/components/ui/sidebar";
import {
  KANBAN_SHORTCUT_HINT,
  WIKI_SHORTCUT_HINT,
  useCustomNavigationShortcuts,
} from "./useCustomShortcuts";

export function CustomSidebarUtilityItems() {
  const navigate = useNavigate();
  const navigateToMainApp = useNavigateToMainApp();
  const pathname = useLocation({ select: (location) => location.pathname });
  const { isMobile, setOpenMobile } = useSidebar();

  useCustomNavigationShortcuts();

  const closeMobile = () => {
    if (isMobile) setOpenMobile(false);
  };

  const openOrToggle = (target: "/kanban" | "/wiki") => {
    closeMobile();
    if (pathname === target) {
      void navigateToMainApp();
    } else {
      void navigate({ to: target });
    }
  };

  return (
    <>
      <SidebarMenuItem className="shrink-0">
        <SharedTooltipTrigger
          render={
            <SidebarMenuButton
              aria-label={`Kanban board (${KANBAN_SHORTCUT_HINT})`}
              size="icon"
              onClick={() => openOrToggle("/kanban")}
            >
              <KanbanIcon />
            </SidebarMenuButton>
          }
          label={`Kanban board (${KANBAN_SHORTCUT_HINT})`}
        />
      </SidebarMenuItem>
      <SidebarMenuItem className="shrink-0">
        <SharedTooltipTrigger
          render={
            <SidebarMenuButton
              aria-label={`Wiki & notes (${WIKI_SHORTCUT_HINT})`}
              size="icon"
              onClick={() => openOrToggle("/wiki")}
            >
              <BookOpenTextIcon />
            </SidebarMenuButton>
          }
          label={`Wiki & notes (${WIKI_SHORTCUT_HINT})`}
        />
      </SidebarMenuItem>
    </>
  );
}
