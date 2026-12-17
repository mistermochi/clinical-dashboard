/* Pending tray grouping + count definition (Simplify Phase C).
 * Run: bun test pending.test.ts */
import {
  type DraftInput,
  type PendingInput,
  type PendingRowInput,
  buildPendingModel,
  isChangedDraft,
} from "./pending";
import { describe, expect, test } from "bun:test";

function row(partial: Partial<PendingRowInput> & { id: number }): PendingRowInput {
  return {
    kind: "done",
    noteTitle: `Note ${partial.id}`,
    detail: {},
    createdAt: "2026-12-16T10:00:00.000Z",
    ...partial,
  };
}

function draft(partial: Partial<DraftInput> & { path: string }): DraftInput {
  return {
    draftText: "edited",
    originalText: "original",
    updatedAt: 1,
    ...partial,
  };
}

function input(partial: Partial<PendingInput>): PendingInput {
  return {
    stagedOps: [],
    basket: [],
    drafts: [],
    rows: [],
    mergeNeededPendingId: null,
    connected: false,
    ...partial,
  };
}

const updateRow = (id: number, source?: string) =>
  row({
    id,
    kind: "update_pr",
    noteTitle: "Hypertension",
    detail: {
      repoPath: "clinical/condition/cardio/Hypertension.md",
      update: {
        outcome: "updated",
        editedBody: "line one\nline two added\n",
        baseBody: "line one\n",
        references: source === "capture" ? ["1. Guideline. 2026."] : [],
        ...(source ? { source } : {}),
      },
    },
  });

describe("buildPendingModel", () => {
  test("empty input is a calm zero", () => {
    const model = buildPendingModel(input({}));
    expect(model.total).toBe(0);
    expect(model.groups).toEqual([]);
  });

  test("every source groups once and the total is their sum", () => {
    const model = buildPendingModel(
      input({
        stagedOps: [
          { id: "a", kind: "create-note", path: "clinical/New.md", content: "" },
          {
            id: "b",
            kind: "rename",
            from: "clinical/Old.md",
            to: "clinical/Renamed.md",
            folder: false,
          },
        ],
        basket: [{ key: "pmid:1", title: "Guideline" }],
        drafts: [draft({ path: "clinical/condition/endo/Graves.md" })],
        rows: [
          updateRow(1, "capture"),
          updateRow(2),
          row({ id: 3, kind: "files_pr", noteTitle: "Files: 2 changes" }),
          row({
            id: 4,
            kind: "uncertain",
            noteTitle: "Graves",
            detail: { capture: { question: "RAI first line?" } },
          }),
          row({ id: 5, kind: "search_miss", noteTitle: "xyz", detail: { query: "xyz" } }),
          row({ id: 6, kind: "done", noteTitle: "T1DM" }),
          row({ id: 7, kind: "flag_dismissed", noteTitle: "Obesity" }),
        ],
      }),
    );
    const byId = Object.fromEntries(model.groups.map((g) => [g.id, g.count]));
    expect(byId).toEqual({
      staged: 2,
      drafts: 1,
      basket: 1,
      capture: 1,
      updates: 1,
      "files-pr": 1,
      inbox: 2,
      other: 2,
    });
    // staged + basket + changed drafts + every outbox row, once each.
    expect(model.total).toBe(2 + 1 + 1 + 7);
    expect(model.total).toBe(
      model.groups.reduce((sum, g) => sum + g.count, 0),
    );
  });

  test("merge-needed row moves to its own group, never double-counted", () => {
    const model = buildPendingModel(
      input({ rows: [updateRow(1), updateRow(2)], mergeNeededPendingId: 1 }),
    );
    const byId = Object.fromEntries(model.groups.map((g) => [g.id, g.count]));
    expect(byId).toEqual({ merge: 1, updates: 1 });
    expect(model.total).toBe(2);
    expect(model.groups[0]?.id).toBe("merge");
    expect(model.groups[0]?.actionLabel).toBe("Review merge");
  });

  test("merge id with no matching row adds nothing", () => {
    const model = buildPendingModel(
      input({ rows: [updateRow(2)], mergeNeededPendingId: 99 }),
    );
    expect(model.groups.map((g) => g.id)).toEqual(["updates"]);
    expect(model.total).toBe(1);
  });

  test("legacy queued updates without a source stay in updates, not capture", () => {
    const model = buildPendingModel(input({ rows: [updateRow(1)] }));
    expect(model.groups.map((g) => g.id)).toEqual(["updates"]);
    // Shared diff summary rides in the item detail.
    expect(model.groups[0]?.items[0]?.detail).toContain("+1");
  });

  test("capture rows name the captured sources", () => {
    const model = buildPendingModel(input({ rows: [updateRow(1, "capture")] }));
    expect(model.groups[0]?.id).toBe("capture");
    expect(model.groups[0]?.items[0]?.detail).toContain("1 captured source");
  });

  test("unchanged drafts do not count; changed ones sort newest first", () => {
    const model = buildPendingModel(
      input({
        drafts: [
          draft({ path: "a/Same.md", draftText: "same", originalText: "same" }),
          draft({ path: "a/Older.md", updatedAt: 10 }),
          draft({ path: "a/Newer.md", updatedAt: 20 }),
          draft({
            path: "a/Props.md",
            draftText: "same",
            originalText: "same",
            draftFrontmatter: "status: active",
            originalFrontmatter: "status: draft",
            updatedAt: 30,
          }),
        ],
      }),
    );
    expect(model.total).toBe(3);
    expect(model.groups[0]?.items.map((i) => i.label)).toEqual([
      "Props",
      "Newer",
      "Older",
    ]);
  });

  test("queued groups offer Sync now when connected, Connect when not", () => {
    const rows = [updateRow(1), row({ id: 2, kind: "uncertain" })];
    const offline = buildPendingModel(input({ rows, connected: false }));
    expect(offline.groups.find((g) => g.id === "updates")?.actionLabel).toBe(
      "Connect GitHub",
    );
    expect(offline.groups.find((g) => g.id === "inbox")?.secondaryLabel).toBeNull();
    const online = buildPendingModel(input({ rows, connected: true }));
    expect(online.groups.find((g) => g.id === "updates")?.actionLabel).toBe(
      "Sync now",
    );
    expect(online.groups.find((g) => g.id === "inbox")?.actionLabel).toBe(
      "Open Inbox",
    );
    expect(online.groups.find((g) => g.id === "inbox")?.secondaryLabel).toBe(
      "Sync now",
    );
  });

  test("discard is offered only where it is safe", () => {
    const model = buildPendingModel(
      input({
        stagedOps: [{ id: "a", kind: "create-folder", path: "clinical/x" }],
        basket: [{ key: "k", title: "T" }],
        drafts: [draft({ path: "a/B.md" })],
        rows: [updateRow(1), row({ id: 2, kind: "done" })],
      }),
    );
    const discard = Object.fromEntries(
      model.groups.map((g) => [g.id, g.discardLabel]),
    );
    expect(discard.staged).toBe("Discard all");
    expect(discard.basket).toBe("Clear basket");
    expect(discard.drafts).toBeNull(); // per-draft discard instead
    expect(discard.updates).toBeNull();
    expect(discard.other).toBeNull();
  });
});

describe("isChangedDraft", () => {
  test("body, frontmatter and image changes all count", () => {
    expect(isChangedDraft(draft({ path: "a.md" }))).toBe(true);
    expect(
      isChangedDraft(draft({ path: "a.md", draftText: "x", originalText: "x" })),
    ).toBe(false);
    expect(
      isChangedDraft(
        draft({
          path: "a.md",
          draftText: "x",
          originalText: "x",
          pendingImages: [{ path: "assets/a.jpg" }],
        }),
      ),
    ).toBe(true);
    expect(
      isChangedDraft(draft({ path: "a.md", draftText: "", originalText: null })),
    ).toBe(false);
    expect(
      isChangedDraft(draft({ path: "a.md", draftText: "words", originalText: null })),
    ).toBe(true);
  });
});
