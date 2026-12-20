/* Phone header labels (UX audit P1-8/9): Pending is a labelled
 * pill (one tap into the tray), Edit and Actions are words in the
 * header — not a grey dot + number or unlabelled icons.
 * Run: bun test shell-chrome.test.tsx */
import { ShellHeader, ShellStatusBar } from "./shell-chrome";
import type { ShellState } from "./shell-state";
import { describe, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";

function shellWith(over: Record<string, unknown>): ShellState {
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
      showSidebarSection: () => {},
    },
    mode: "notes",
    topEntry: { slug: "acne-vulgaris", study: true },
    topNote: { slug: "acne-vulgaris", title: "Acne vulgaris", repoPath: "clinical/Acne vulgaris.md" },
    headerTitle: "Acne vulgaris",
    statusLabel: "Status, not connected to GitHub, 3 pending",
    vault: {
      connected: false,
      ghStatus: "disconnected",
      connection: null,
      vaultEntries: [],
      indexedCount: 0,
      indexing: false,
    },
    canGoBack: false,
    backNote: () => {},
    closeNote: () => {},
    goMode: () => {},
    lastMainMode: "notes",
    pendingCount: 3,
    statusSheetOpen: false,
    setStatusSheetOpen: () => {},
    setPendingTrayOpen: () => {},
    openEditor: () => {},
    basket: { items: [] },
    wordCount: 0,
    ...over,
  } as unknown as ShellState;
}

describe("ShellHeader (phone)", () => {
  test("Edit and Actions are labelled words in the header", () => {
    const html = renderToString(<ShellHeader shell={shellWith({})} />);
    expect(html).toContain('aria-label="Edit Acne vulgaris"');
    expect(html).toContain(">Edit</button>");
    expect(html).toContain(">Actions</button>");
  });

  test("Pending is a labelled pill beside the status dot, not replacing it", () => {
    const html = renderToString(<ShellHeader shell={shellWith({})} />);
    expect(html).toContain("pending-pill");
    expect(html).toContain('aria-label="Pending changes, 3"');
    expect(html).toContain("Pending");
    expect(html).toContain('pending-pill-count');
    expect(html).toContain("status-compact");
  });

  test("phone menu toggle controls the standalone navigation drawer", () => {
    const html = renderToString(<ShellHeader shell={shellWith({})} />);
    expect(html).toContain('aria-controls="mobile-nav-drawer"');
    expect(html).toContain('aria-controls="right-sidebar"');
  });

  test("settings shows settings navigation when a note is retained by history", () => {
    const html = renderToString(
      <ShellHeader shell={shellWith({ mode: "github", headerTitle: "GitHub" })} />,
    );
    expect(html).toContain(">GitHub</h1>");
    expect(html).toContain('aria-label="Back"');
    expect(html).not.toContain("Note actions and details");
    expect(html).not.toContain("Edit Acne vulgaris");
  });

  test("nothing pending: status dot alone, no pill", () => {
    const html = renderToString(
      <ShellHeader shell={shellWith({ pendingCount: 0 })} />,
    );
    expect(html).not.toContain("pending-pill");
    expect(html).toContain("status-compact");
  });
});

describe("ShellStatusBar", () => {
  test("disconnected reads Not connected, never Offline", () => {
    const html = renderToString(<ShellStatusBar shell={shellWith({})} />);
    expect(html).toContain("Not connected");
    expect(html).not.toContain("Offline");
    expect(html).toContain('aria-label="Pending changes, 3"');
  });
});
