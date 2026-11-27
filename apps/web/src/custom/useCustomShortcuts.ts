import { useLocation, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";

import { useNavigateToMainApp } from "~/components/sidebar/mainAppLocation";
import { isTerminalFocused } from "~/lib/terminalFocus";
import { isMacPlatform } from "~/lib/utils";

export const KANBAN_SHORTCUT_HINT = isMacPlatform(
  typeof navigator !== "undefined" ? navigator.platform : "",
)
  ? "⌘⌥K"
  : "Ctrl+Alt+K";

export const WIKI_SHORTCUT_HINT = isMacPlatform(
  typeof navigator !== "undefined" ? navigator.platform : "",
)
  ? "⌘⌥W"
  : "Ctrl+Alt+W";

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable ||
    target.closest("[contenteditable='true']") !== null
  );
}

/** Global Mod+Alt+K (Kanban) and Mod+Alt+W (Wiki) navigation toggle. */
export function useCustomNavigationShortcuts() {
  const navigate = useNavigate();
  const navigateToMainApp = useNavigateToMainApp();
  const pathname = useLocation({ select: (location) => location.pathname });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to global window keydown events for Kanban/Wiki navigation shortcuts
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || isTerminalFocused()) return;
      const hasPrimaryMod = isMacPlatform(navigator.platform) ? event.metaKey : event.ctrlKey;
      if (!hasPrimaryMod || !event.altKey || event.shiftKey) return;

      if (event.code === "KeyK") {
        event.preventDefault();
        event.stopPropagation();
        if (pathname === "/kanban") {
          void navigateToMainApp();
        } else {
          void navigate({ to: "/kanban" });
        }
      } else if (event.code === "KeyW") {
        event.preventDefault();
        event.stopPropagation();
        if (pathname === "/wiki") {
          void navigateToMainApp();
        } else {
          void navigate({ to: "/wiki" });
        }
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [navigate, navigateToMainApp, pathname]);
}
