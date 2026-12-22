/* Shell chrome: nav item construction, header, status bar and panel resizers. */
import { memo, type Dispatch, type PointerEvent as ReactPointerEvent, type RefObject, type SetStateAction } from "react";
import { GH_REPO, type GhStatus } from "../github/base";
import type { InboxIssue } from "../github/inbox";

import { IconBack, IconBasket, IconBook, IconDrawer, IconEdit, IconFile, IconFocus, IconFolder, IconGear, IconInbox, IconPanelLeft, IconPanelRight, IconPlus } from "../ui/icons";
import { preloadEditorChunk } from "../features/editor/preload";
import { IconButton } from "../ui/primitives";
import { AppStatusBar, type NavItem } from "../ui/app-shell";
import type { DisplayNote } from "./types";
import type { Mode, NoteStackEntry } from "./vault-merge";
import type { ShellPanels } from "./use-shell-panels";

/** Ribbon/drawer nav items + mode switching (panel reveal rules). */
export function buildNavItems({
  mode, hasNote, studyRemaining, quickAddMenu, connected, panels,
  goMode, goNotes, refreshInbox, setQuickAddMenu, closeInboxDetail,
}: {
  mode: Mode;
  hasNote: boolean;
  studyRemaining: number;
  quickAddMenu: boolean;
  connected: boolean;
  panels: ShellPanels;
  goMode: (next: Mode) => void;
  goNotes: (segment?: "search" | "folders") => void;
  refreshInbox: () => Promise<void>;
  setQuickAddMenu: Dispatch<SetStateAction<boolean>>;
  closeInboxDetail?: () => void;
}): { navItems: NavItem[]; addItem: NavItem; settingsItem: NavItem } {
  const { leftVisible, toggleLeft, isFullDesktop, isTablet, setLeftCollapsed, setDrawerOpen, setDetailsOpen } = panels;
  const topEntry = hasNote ? true : undefined;
  const switchMode = (next: Mode, segment?: "search" | "folders") => {
    if (mode === next && !topEntry) {
      toggleLeft();
      return;
    }
    closeInboxDetail?.();
    if (segment) goNotes(segment);
    else goMode(next);
    if (isFullDesktop) setLeftCollapsed(false);
    else if (isTablet) setDrawerOpen(true);
    else setDrawerOpen(false);
    setDetailsOpen(false);
  };
  const navItems: NavItem[] = [
    {
      id: "study",
      label: "Review",
      icon: IconBook,
      badge: studyRemaining,
      ariaLabel: studyRemaining > 0 ? `Review, ${studyRemaining} remaining this week` : "Review",
      current: mode === "study",
      expanded: mode === "study" ? leftVisible : undefined,
      onClick: () => switchMode("study"),
    },
    {
      id: "notes",
      label: "Notes",
      icon: IconFolder,
      current: mode === "notes",
      expanded: mode === "notes" ? leftVisible : undefined,
      onClick: () => switchMode("notes"),
    },
    {
      id: "evidence",
      label: "Evidence",
      icon: IconFile,
      current: mode === "evidence",
      expanded: mode === "evidence" ? leftVisible : undefined,
      onClick: () => switchMode("evidence"),
    },
    {
      id: "inbox",
      label: "Inbox",
      icon: IconInbox,
      current: mode === "inbox",
      expanded: mode === "inbox" ? leftVisible : undefined,
      onClick: () => {
        switchMode("inbox");
        if (connected) void refreshInbox();
      },
    },
  ];
  const addItem: NavItem = {
    id: "add",
    label: "Add",
    icon: IconPlus,
    ariaLabel: "Add",
    expanded: quickAddMenu,
    onClick: () => setQuickAddMenu(true),
  };
  const settingsItem: NavItem = {
    id: "github",
    label: "Settings",
    shortLabel: "Settings",
    icon: IconGear,
    current: mode === "github",
    onClick: () => switchMode("github"),
  };
  return { navItems, addItem, settingsItem };
}

export interface ShellHeaderProps {
  panels: Pick<
    ShellPanels,
    | "isPhone"
    | "isFullDesktop"
    | "drawerOpen"
    | "setDrawerOpen"
    | "detailsOpen"
    | "setDetailsOpen"
    | "leftVisible"
    | "rightVisible"
    | "toggleLeft"
    | "toggleRight"
    | "focusMode"
  > & { setEditorHeaderSlot?: (el: HTMLElement | null) => void };
  mode: Mode;
  lastMainMode: Mode;
  topEntry: NoteStackEntry | undefined;
  topNote: DisplayNote | undefined;
  editingNote?: boolean;
  headerTitle: string;
  statusLabel: string;
  connected: boolean;
  ghStatus: GhStatus;
  canGoBack: boolean;
  pendingCount: number;
  statusSheetOpen: boolean;
  inboxDetail: InboxIssue | null;
  backNote: () => void;
  closeNote: () => void;
  goMode: (next: Mode) => void;
  setStatusSheetOpen: Dispatch<SetStateAction<boolean>>;
  setPendingTrayOpen: Dispatch<SetStateAction<boolean>>;
  openEditor: (note: DisplayNote, reviewContext: boolean) => void;
  closeInboxDetail: () => void;
}

export const ShellHeader = memo(function ShellHeader({
  panels,
  mode,
  lastMainMode,
  topEntry,
  topNote,
  editingNote = false,
  headerTitle,
  statusLabel,
  connected,
  ghStatus,
  canGoBack,
  pendingCount,
  statusSheetOpen,
  inboxDetail,
  backNote,
  closeNote,
  goMode,
  setStatusSheetOpen,
  setPendingTrayOpen,
  openEditor,
  closeInboxDetail,
}: ShellHeaderProps) {
  const {
    isPhone, isFullDesktop, drawerOpen, setDrawerOpen, detailsOpen,
    setDetailsOpen, leftVisible, rightVisible, toggleLeft, toggleRight,
    focusMode, setEditorHeaderSlot,
  } = panels;
  const showInboxDetail = Boolean(inboxDetail && mode === "inbox");
  if (editingNote && topNote && mode !== "github" && !showInboxDetail) {
    return (
      <header className="app-header">
        <div className="app-header-inner">
          <div
            ref={setEditorHeaderSlot}
            className="flex min-w-0 flex-1 items-center gap-1.5"
          />
          {isPhone ? (
            <IconButton
              type="button"
              aria-label={detailsOpen ? "Close note details" : "Note details and Copilot"}
              title={detailsOpen ? "Close note details" : "Note details and Copilot"}
              aria-expanded={detailsOpen}
              aria-controls="right-sidebar"
              onClick={() => {
                setDrawerOpen(false);
                setDetailsOpen((v) => !v);
              }}
            >
              {IconPanelRight}
            </IconButton>
          ) : (
            <IconButton
              type="button"
              aria-label={rightVisible ? "Collapse right panel" : "Expand right panel"}
              aria-expanded={rightVisible}
              title="Toggle right panel (Ctrl/Cmd+Shift+\\)"
              onClick={toggleRight}
            >
              {IconPanelRight}
            </IconButton>
          )}
        </div>
      </header>
    );
  }
  return (
      <header className="app-header">
        <div className="app-header-inner">
          {!isFullDesktop && (
            <IconButton
              type="button"
              aria-label={
                isPhone
                  ? drawerOpen
                    ? "Close menu"
                    : "Open menu"
                  : drawerOpen
                    ? "Close panel"
                    : "Open panel"
              }
              aria-expanded={drawerOpen}
              aria-controls={isPhone ? "mobile-nav-drawer" : "left-sidebar"}
              onClick={() => {
                setDetailsOpen(false);
                setDrawerOpen((v) => !v);
              }}
            >
              {IconDrawer}
            </IconButton>
          )}
          {mode === "github" && isPhone ? (
            <IconButton
              type="button"
              aria-label="Back"
              onClick={() => goMode(lastMainMode)}
            >
              {IconBack}
            </IconButton>
          ) : showInboxDetail ? (
            <IconButton
              type="button"
              aria-label="Back to inbox"
              onClick={closeInboxDetail}
            >
              {IconBack}
            </IconButton>
          ) : topEntry ? (
            <IconButton
              type="button"
              aria-label={canGoBack ? "Back" : "Close note"}
              onClick={canGoBack ? backNote : closeNote}
            >
              {IconBack}
            </IconButton>
          ) : null}
          <h1 className="app-title">
            {showInboxDetail && inboxDetail && !isPhone
              ? inboxDetail.title
              : topNote && mode !== "github" && !isPhone
                ? topNote.title
                : headerTitle}
          </h1>
          {topNote && mode !== "github" && !showInboxDetail && !isPhone && (
            <span className="app-header-path mono">{topNote.repoPath}</span>
          )}
          <div className="app-header-actions">
            {isPhone && (
              <>
                {topEntry && topNote && mode !== "github" && !showInboxDetail && (
                  <IconButton
                    type="button"
                    aria-label={`Edit ${topNote.title}`}
                    title={`Edit ${topNote.title}`}
                    onPointerEnter={() => preloadEditorChunk()}
                    onFocus={() => preloadEditorChunk()}
                    onClick={() => openEditor(topNote, Boolean(topEntry.study))}
                  >
                    {IconEdit}
                  </IconButton>
                )}
                {topEntry && mode !== "github" && !showInboxDetail && (
                  <IconButton
                    type="button"
                    aria-label={detailsOpen ? "Close note actions" : "Note actions and details"}
                    title={detailsOpen ? "Close note actions" : "Note actions and details"}
                    aria-expanded={detailsOpen}
                    aria-controls={topNote ? "right-sidebar" : undefined}
                    onClick={() => {
                      setDrawerOpen(false);
                      setDetailsOpen((v) => !v);
                    }}
                  >
                    {IconPanelRight}
                  </IconButton>
                )}
                {pendingCount > 0 && (
                  <button
                    type="button"
                    className="pending-pill"
                    aria-label={`Pending changes, ${pendingCount}`}
                    onClick={() => setPendingTrayOpen(true)}
                  >
                    Pending
                    <span className="pending-pill-count" aria-hidden="true">
                      {pendingCount}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  className="status-compact"
                  aria-label={statusLabel}
                  aria-expanded={statusSheetOpen}
                  onClick={() => setStatusSheetOpen(true)}
                >
                  <span
                    className={`gh-dot${connected ? " is-on" : ghStatus === "connecting" ? " is-busy" : ""}`}
                    aria-hidden="true"
                  />
                </button>
              </>
            )}
            {!isPhone && (
              <>
                <IconButton
                  type="button"
                  aria-label={leftVisible ? "Collapse left panel" : "Expand left panel"}
                  aria-expanded={leftVisible}
                  title="Toggle left panel (Ctrl/Cmd+\\)"
                  onClick={toggleLeft}
                >
                  {IconPanelLeft}
                </IconButton>
                {topNote && mode !== "github" && !showInboxDetail && (
                <IconButton
                  type="button"
                  aria-label={rightVisible ? "Collapse right panel" : "Expand right panel"}
                  aria-expanded={rightVisible}
                  title="Toggle right panel (Ctrl/Cmd+Shift+\\)"
                  onClick={toggleRight}
                >
                  {IconPanelRight}
                </IconButton>
                )}
                <IconButton
                  type="button"
                  aria-label="Focus mode"
                  title="Focus mode: collapse both panels"
                  onClick={focusMode}
                >
                  {IconFocus}
                </IconButton>
              </>
            )}
          </div>
        </div>
      </header>
  );
});

export interface ShellStatusBarProps {
  statusLabel: string;
  statusSheetOpen: boolean;
  connected: boolean;
  ghStatus: GhStatus;
  baseBranch: string;
  indexing: boolean;
  indexedCount: number;
  vaultTotal: number;
  pendingCount: number;
  basketCount: number;
  hasTopNote: boolean;
  wordCount: number;
  setStatusSheetOpen: Dispatch<SetStateAction<boolean>>;
  setPendingTrayOpen: Dispatch<SetStateAction<boolean>>;
  showSidebarSection: (id: "basket") => void;
}

export const ShellStatusBar = memo(function ShellStatusBar({
  statusLabel,
  statusSheetOpen,
  connected,
  ghStatus,
  baseBranch,
  indexing,
  indexedCount,
  vaultTotal,
  pendingCount,
  basketCount,
  hasTopNote,
  wordCount,
  setStatusSheetOpen,
  setPendingTrayOpen,
  showSidebarSection,
}: ShellStatusBarProps) {
  return (
        <AppStatusBar>
          <button
            type="button"
            className="status-item"
            aria-label={statusLabel}
            aria-expanded={statusSheetOpen}
            onClick={() => setStatusSheetOpen(true)}
          >
            <span className={`gh-dot${connected ? " is-on" : ghStatus === "connecting" ? " is-busy" : ""}`} aria-hidden="true" />
            {connected ? GH_REPO : ghStatus === "connecting" ? "Connecting…" : "Not connected"}
          </button>
          <span className="status-item status-static">{baseBranch}</span>
          <button
            type="button"
            className="status-item"
            aria-label={`Pending changes, ${pendingCount}`}
            onClick={() => setPendingTrayOpen(true)}
          >
            Pending {pendingCount}
          </button>
          <button
            type="button"
            className="status-item"
            aria-label={`Citation basket, ${basketCount} picked`}
            onClick={() => showSidebarSection("basket")}
          >
            {IconBasket} Basket {basketCount}
          </button>
          <span className="status-spacer" />
          {indexing && <span className="status-item status-static">Indexing {indexedCount}/{vaultTotal}</span>}
          {hasTopNote && wordCount > 0 && (
            <span className="status-item status-static">{wordCount.toLocaleString()} words</span>
          )}
          <span className="status-item status-static">
            {connected ? "Synced" : "Not connected"}
          </span>
        </AppStatusBar>
  );
});

/** Drag/keyboard panel divider (left + right share this; the right
 *  panel grows leftwards, so its arrow keys invert). */
export function PanelResizer({
  side, value, min, max, defaultValue, clamp, onChange, dragRef, onDragMove,
}: {
  side: "left" | "right";
  value: number;
  min: number;
  max: number;
  defaultValue: number;
  clamp: (w: number) => number;
  onChange: Dispatch<SetStateAction<number>>;
  dragRef: RefObject<boolean>;
  onDragMove: (e: ReactPointerEvent<HTMLDivElement>) => void;
}) {
  return (
    <div
      className={`panel-resizer panel-resizer--${side}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize ${side} panel`}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      tabIndex={0}
      onPointerDown={(e) => {
        dragRef.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={onDragMove}
      onPointerUp={() => { dragRef.current = false; }}
      onPointerCancel={() => { dragRef.current = false; }}
      onDoubleClick={() => onChange(defaultValue)}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 48 : 16;
        const dir = side === "left" ? 1 : -1;
        if (e.key === "ArrowLeft") { e.preventDefault(); onChange((w) => clamp(w - dir * step)); }
        else if (e.key === "ArrowRight") { e.preventDefault(); onChange((w) => clamp(w + dir * step)); }
      }}
    />
  );
}
