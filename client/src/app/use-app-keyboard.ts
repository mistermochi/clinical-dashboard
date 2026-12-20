/* Shell keyboard shortcuts (moved verbatim from App.tsx, tranche B). */
import { useEffect, type Dispatch, type SetStateAction } from "react";
import type { ShellPanels } from "./use-shell-panels";

export function useAppKeyboard({
  quickAddMenu, setQuickAddMenu, statusSheetOpen, setStatusSheetOpen, panels,
}: {
  quickAddMenu: boolean;
  setQuickAddMenu: Dispatch<SetStateAction<boolean>>;
  statusSheetOpen: boolean;
  setStatusSheetOpen: Dispatch<SetStateAction<boolean>>;
  panels: ShellPanels;
}) {
  const {
    drawerOpen, setDrawerOpen, detailsOpen, setDetailsOpen,
    toggleLeft, toggleRight, isFullDesktop, isPhone,
    setLeftCollapsed,
  } = panels;
  /* Keyboard: / focuses search, Esc closes drawers/menus,
   * Ctrl/Cmd+\ toggles the left panel, +Shift the right, focus mode
   * collapses both. Never hijack typing in fields or the editor. */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = Boolean(
        target?.closest("input, textarea, select, [contenteditable]"),
      );
      if (e.key === "Escape") {
        if (quickAddMenu) setQuickAddMenu(false);
        else if (statusSheetOpen) setStatusSheetOpen(false);
        else if (drawerOpen) setDrawerOpen(false);
        else if (detailsOpen) setDetailsOpen(false);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "\\") {
        e.preventDefault();
        if (e.shiftKey) toggleRight();
        else toggleLeft();
        return;
      }
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "/") {
        const field = document.querySelector<HTMLInputElement>(
          ".left-sidebar input[type='search'], .main-pane input[type='search']",
        );
        if (field) {
          e.preventDefault();
          if (isFullDesktop) setLeftCollapsed(false);
          else if (!isPhone) {
            setDetailsOpen(false);
            setDrawerOpen(true);
          }
          requestAnimationFrame(() => field.focus());
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [quickAddMenu, statusSheetOpen, drawerOpen, detailsOpen, toggleLeft, toggleRight, isFullDesktop, isPhone]);
}
