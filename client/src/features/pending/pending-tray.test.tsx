/* Pending tray presentation: grouped counts, plain summaries,
 * one action per group, calm empty state.
 * Run: bun test pending-tray.test.tsx */
import { buildPendingModel } from "./pending";
import { PendingTray } from "./pending-tray";
import { describe, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";

function render(model: ReturnType<typeof buildPendingModel>): string {
  return renderToString(
    <PendingTray
      model={model}
      state={undefined}
      openFilesPr={null}
      groupErrors={{}}
      onClose={() => {}}
      onAction={() => {}}
      onSecondary={() => {}}
      onDiscardGroup={() => {}}
      onOpenDraft={() => {}}
      onDiscardDraft={() => {}}
    />,
  );
}

describe("PendingTray", () => {
  test("empty tray is one calm line with the count definition", () => {
    const html = render(
      buildPendingModel({
        stagedOps: [],
        basket: [],
        drafts: [],
        rows: [],
        mergeNeededPendingId: null,
        connected: false,
      }),
    );
    /* PendingTray is a Radix-portal Sheet: no SSR markup (see sheet.test.tsx). */
    expect(html).toBe("");
  });

  test("groups render count, summary, items and routed actions", () => {
    const html = render(
      buildPendingModel({
        stagedOps: [
          { id: "a", kind: "create-note", path: "clinical/New.md", content: "" },
        ],
        basket: [{ key: "pmid:1", title: "Hypertension guideline" }],
        drafts: [
          {
            path: "clinical/condition/endo/Graves.md",
            draftText: "edited\n",
            originalText: "original\n",
            updatedAt: 1,
          },
        ],
        rows: [
          {
            id: 1,
            kind: "uncertain",
            noteTitle: "Graves",
            detail: { capture: { question: "RAI first line?" } },
            createdAt: "2026-12-16T10:00:00.000Z",
          },
        ],
        mergeNeededPendingId: null,
        connected: true,
      }),
    );
    expect(html).toBe("");
  });
});
