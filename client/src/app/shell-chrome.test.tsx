/* Phone header labels (UX audit P1-8/9): Pending is a labelled
 * pill (one tap into the tray), Edit and Actions are words in the
 * header — not a grey dot + number or unlabelled icons. */
import {
  buildNavItems,
  ShellHeader,
  ShellStatusBar,
  type ShellHeaderProps,
  type ShellStatusBarProps,
} from "./shell-chrome";
import type { InboxIssue } from "../github/inbox";
import type { ShellPanels } from "./use-shell-panels";
import type { DisplayNote } from "./types";
import { describe, expect, test, vi } from "vitest";
import { renderToString } from "react-dom/server";

const sampleIssue = {
  number: 42,
  title: "Confirm steroid potency for eyelids",
  state: "open",
  kind: "uncertainty",
  priorityHigh: false,
  comments: 0,
  createdAt: "2026-01-01T00:00:00Z",
  closedAt: null,
  body: "",
  url: "https://github.com/example/repo/issues/42",
} as InboxIssue;

const topNote = {
  slug: "acne-vulgaris",
  title: "Acne vulgaris",
  repoPath: "clinical/Acne vulgaris.md",
} as DisplayNote;

function headerWith(over: Partial<ShellHeaderProps> = {}): ShellHeaderProps {
  return {
    panels: {
      isPhone: true,
      isFullDesktop: false,
      drawerOpen: false,
      setDrawerOpen: () => {},
      detailsOpen: false,
      setDetailsOpen: () => {},
      leftVisible: true,
      rightVisible: true,
      toggleLeft: () => {},
      toggleRight: () => {},
      focusMode: () => {},
    },
    mode: "notes",
    lastMainMode: "notes",
    topEntry: { id: 1, slug: "acne-vulgaris", study: true, scrollY: 0 },
    topNote,
    headerTitle: "Acne vulgaris",
    statusLabel: "Status, not connected to GitHub, 3 pending",
    connected: false,
    ghStatus: "disconnected",
    canGoBack: false,
    pendingCount: 3,
    statusSheetOpen: false,
    inboxDetail: null,
    backNote: () => {},
    closeNote: () => {},
    goMode: () => {},
    setStatusSheetOpen: () => {},
    setPendingTrayOpen: () => {},
    openEditor: () => {},
    closeInboxDetail: () => {},
    ...over,
  };
}

function statusWith(over: Partial<ShellStatusBarProps> = {}): ShellStatusBarProps {
  return {
    statusLabel: "Status, not connected to GitHub, 3 pending",
    statusSheetOpen: false,
    connected: false,
    ghStatus: "disconnected",
    baseBranch: "main",
    indexing: false,
    indexedCount: 0,
    vaultTotal: 0,
    pendingCount: 3,
    basketCount: 0,
    hasTopNote: true,
    wordCount: 0,
    setStatusSheetOpen: () => {},
    setPendingTrayOpen: () => {},
    showSidebarSection: () => {},
    ...over,
  };
}

describe("ShellHeader (phone)", () => {
  test("Edit and Actions are icon buttons with accessible labels in the header", () => {
    const html = renderToString(<ShellHeader {...headerWith()} />);
    expect(html).toContain('aria-label="Edit Acne vulgaris"');
    expect(html).toContain('aria-label="Note actions and details"');
    expect(html).not.toContain(">Edit</button>");
    expect(html).not.toContain(">Actions</button>");
  });

  test("Pending is a labelled pill beside the status dot, not replacing it", () => {
    const html = renderToString(<ShellHeader {...headerWith()} />);
    expect(html).toContain("pending-pill");
    expect(html).toContain('aria-label="Pending changes, 3"');
    expect(html).toContain("Pending");
    expect(html).toContain("pending-pill-count");
    expect(html).toContain("status-compact");
  });

  test("phone menu toggle controls the standalone navigation drawer", () => {
    const html = renderToString(<ShellHeader {...headerWith()} />);
    expect(html).toContain('aria-controls="mobile-nav-drawer"');
    expect(html).toContain('aria-controls="right-sidebar"');
  });

  test("settings shows settings navigation when a note is retained by history", () => {
    const html = renderToString(
      <ShellHeader {...headerWith({ mode: "github", headerTitle: "GitHub" })} />,
    );
    expect(html).toContain(">GitHub</h1>");
    expect(html).toContain('aria-label="Back"');
    expect(html).not.toContain("Note actions and details");
    expect(html).not.toContain("Edit Acne vulgaris");
  });

  test("nothing pending: status dot alone, no pill", () => {
    const html = renderToString(<ShellHeader {...headerWith({ pendingCount: 0 })} />);
    expect(html).not.toContain("pending-pill");
    expect(html).toContain("status-compact");
  });

  test("editing mode replaces normal header chrome with single slot and panel toggle", () => {
    const html = renderToString(
      <ShellHeader {...headerWith({ editingNote: true })} />,
    );
    expect(html).not.toContain('aria-label="Edit Acne vulgaris"');
    expect(html).not.toContain("pending-pill");
    expect(html).not.toContain("status-compact");
    expect(html).toContain('aria-label="Note details and Copilot"');
    expect(html).not.toContain(">Acne vulgaris</h1>");
  });

  test("inbox detail prioritizes Back to inbox and hides note actions", () => {
    const html = renderToString(
      <ShellHeader
        {...headerWith({
          mode: "inbox",
          inboxDetail: sampleIssue,
          headerTitle: sampleIssue.title,
        })}
      />,
    );
    expect(html).toContain('aria-label="Back to inbox"');
    expect(html).toContain(`>${sampleIssue.title}</h1>`);
    expect(html).not.toContain("Note actions and details");
    expect(html).not.toContain("Edit Acne vulgaris");
  });
});

describe("buildNavItems (inbox detail)", () => {
  test("tapping Inbox while viewing an inbox detail closes the detail view", () => {
    const closeInboxDetail = vi.fn();
    const goMode = vi.fn();
    const setDrawerOpen = vi.fn();
    const setDetailsOpen = vi.fn();
    const toggleLeft = vi.fn();
    const { navItems } = buildNavItems({
      mode: "inbox",
      hasNote: true,
      studyRemaining: 0,
      quickAddMenu: false,
      connected: false,
      panels: {
        leftVisible: false,
        toggleLeft,
        isFullDesktop: false,
        isTablet: false,
        setLeftCollapsed: vi.fn(),
        setDrawerOpen,
        setDetailsOpen,
      } as unknown as ShellPanels,
      goMode,
      goNotes: vi.fn(),
      refreshInbox: async () => {},
      setQuickAddMenu: vi.fn(),
      closeInboxDetail,
    });
    navItems.find((item) => item.id === "inbox")?.onClick();
    expect(closeInboxDetail).toHaveBeenCalledTimes(1);
    expect(goMode).toHaveBeenCalledWith("inbox");
    expect(setDrawerOpen).toHaveBeenCalledWith(false);
    expect(toggleLeft).not.toHaveBeenCalled();
  });
});

describe("ShellStatusBar", () => {
  test("disconnected reads Not connected, never Offline", () => {
    const html = renderToString(<ShellStatusBar {...statusWith()} />);
    expect(html).toContain("Not connected");
    expect(html).not.toContain("Offline");
    expect(html).toContain('aria-label="Pending changes, 3"');
  });
});
