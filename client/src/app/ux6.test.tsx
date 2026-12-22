/* UX tranche 6 (audit P1-13..18): tokens, Inbox queued/badge,
 * Files tree roles + phone View menu. Queue pin/snooze, one-box
 * resolve and Cite interactions are verified in the preview
 * harness (ux6-* screenshots + checks) — they need clicks.
 * Run: bun test ux6.test.tsx */
import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { Inbox } from "../features/inbox/inbox";
import { Files } from "../features/files/files";

const root = new URL("../../../", import.meta.url).pathname;
const read = (p: string) => readFileSync(root + p, "utf8");
const readCss = (p: string): string => {
  const dir = p.slice(0, p.lastIndexOf("/") + 1);
  return read(p).replace(/@import\s+"(\.[^"]+)";/g, (_m, rel: string) =>
    readCss(dir + rel.replace(/^\.\//, "")),
  );
};

function lum(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
}
function ratio(a: string, b: string): number {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}
function vars(css: string, dark: boolean): Record<string, string> {
  const block = dark
    ? css.slice(css.indexOf("@media (prefers-color-scheme: dark)"))
    : css.slice(0, css.indexOf("@media (prefers-color-scheme: dark)"));
  const out: Record<string, string> = {};
  for (const m of block.matchAll(/(--[\w-]+):\s*(#[0-9a-f]{6})/gi))
    out[m[1]!] ??= m[2]!;
  return out;
}

describe("tokens (P1-13)", () => {
  test("pinch zoom not blocked", () => {
    expect(read("client/index.html")).not.toContain("user-scalable=no");
  });
  test("--text-faint and --dim >= 4.5:1 on every surface, both themes", () => {
    const css = readCss("client/src/theme.css");
    for (const dark of [false, true]) {
      const v = vars(css, dark);
      for (const fg of ["--text-faint", "--dim"])
        for (const bg of ["--bg", "--panel-bg", "--hover", "--panel-active"])
          expect(ratio(v[fg]!, v[bg]!)).toBeGreaterThanOrEqual(4.5);
      // Primary button text on accent.
      expect(ratio(v["--on-accent"]!, v["--accent"]!)).toBeGreaterThanOrEqual(4.5);
    }
  });
  test("coarse-pointer 44px floor present in theme + feature CSS", () => {
    for (const f of [
      "client/src/theme.css",
      "client/src/features/evidence/evidence.css",
      "client/src/features/review/review.css",
      "client/src/features/files/files.css",
    ]) {
      const css = readCss(f);
      expect(css).toContain("@media (pointer: coarse)");
      expect(css).toContain("min-height: var(--touch)");
    }
  });
  test("no stale gear directions in evidence", () => {
    for (const f of [
      "client/src/features/evidence/use-evidence-search.ts",
      "client/src/features/evidence/basket.tsx",
      "client/src/features/evidence/evidence-view.tsx",
    ])
      expect(read(f)).not.toContain("gear, top right");
  });
});

describe("inbox queued + badge (P1-15)", () => {
  const html = renderToString(
    <Inbox
      notes={[]}
      github={{} as never}
      issues={[{
        number: 41, title: "BP target?", kind: "uncertainty",
        priorityHigh: true, state: "open",
        createdAt: "2026-11-01T00:00:00Z", closedAt: null,
        stateReason: null, specialty: null, linkedNoteTitle: null,
        linkedNotePath: null, comments: 0, body: "",
        url: "https://example.org/41",
      } as never]}
      loading={false}
      error={null}
      queued={[{
        pendingId: 7, createdAt: "2026-12-18T00:00:00Z",
        draft: { kind: "uncertainty", question: "Statin after TIA?",
          context: "ctx", priorityHigh: true, noteTitle: null,
          notePath: null, specialty: null },
      } as never]}
      syncing={false}
      syncError={null}
      onRefresh={() => {}}
      onSyncQueued={() => {}}
      onDiscardQueued={async () => {}}
      onOpenNote={() => {}}
      onNotice={() => {}}
      onIssueChanged={() => {}}
      goGithub={() => {}}
    />,
  );
  test("queued capture is a tappable row, High badge inline", () => {
    expect(html).toContain("queued-row-btn");
    expect(html).toContain("Show queued capture: Statin after TIA?");
    expect(html).toContain("kind-priority");
    expect(html).toContain("High");
  });
});

describe("files tree + toolbar (P1-16)", () => {
  const html = renderToString(
    <Files
      files={[
        { path: "clinical/hypertension.md", sha: "a", size: 1 },
        { path: "clinical/asthma.md", sha: "b", size: 1 },
        { path: "README.md", sha: "c", size: 1 },
      ] as never}
      notes={[]}
      connected
      loadFailed={false}
      github={null}
      activePath={null}
      revealPath={null}
      onRevealDone={() => {}}
      onOpenNote={() => {}}
      onNotice={() => {}}
      goGithub={() => {}}
      staged={{ state: { staged: [], committed: [], pr: null } } as never}
      bodies={[]}
      onSubmitStaged={async () => {}}
      onRemapLocal={() => {}}
    />,
  );
  test("tree/treeitem roles with levels and roving tabindex", () => {
    expect(html).toContain('role="tree"');
    expect(html).toContain('aria-label="Vault files"');
    expect(html).toContain('role="treeitem"');
    expect(html).toContain('aria-level="1"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('tabindex="-1"');
  });
  test("unified View button and inline tree add buttons", () => {
    expect(html).toContain("files-view-btn");
    expect(html).toContain("files-row-actions");
    expect(html).toContain("New note in vault root");
    expect(html).toContain("New folder in vault root");
    expect(html).toContain("Select");
  });
});
