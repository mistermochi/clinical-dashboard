/* Inline edit + draft restore banner: editing replaces the note
 * pane (no dialog), Cancel/Done in the header, and a found draft is
 * offered with Restore/Discard + timestamp, never auto-applied. */
import { describe, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { EditorBanner } from "./markdown-editor";
import type { EditorSession } from "./use-editor-session";
import { UpdateEditor } from "../review/update-editor";
import type { DisplayNote } from "../../app/types";

const note = {
  id: 0,
  slug: "gerd",
  title: "GERD",
  specialty: "gi",
  volatility: "medium",
  depth: "stub",
  status: "to-review",
  reviewDue: "",
  batchDue: "9999-12-31",
  evidenceLastChecked: null,
  evidenceSources: [],
  keywords: "",
  aliases: [],
  repoPath: "clinical/condition/gi/GERD.md",
  outcome: null,
  outcomeAt: null,
  flag: null,
  uncertainties: [],
  live: false,
  noteType: "condition",
  folderSpecialty: "gi",
  body: "Heartburn.",
  bodyLoaded: true,
  vault: true,
} as unknown as DisplayNote;

describe("draft restore banner", () => {
  test("pending draft offers Restore/Discard with timestamp", () => {
    const session = {
      restored: false,
      pendingDraftUpdatedAt: new Date("2026-12-18T22:14:00").getTime(),
      restoreDraft: () => {},
      discardPendingDraft: () => {},
      snapshotNote: null,
      draftWarning: null,
      openPr: null,
      closedPrOffer: null,
      restoreError: null,
      draftSavedAt: null,
      baseChanged: false,
      discardDraft: () => {},
    } as unknown as EditorSession;
    const html = renderToString(<EditorBanner session={session} />);
    expect(html).toContain("Unsaved draft from");
    expect(html).toContain("Restore");
    expect(html).toContain("Discard");
  });
});

describe("inline editor", () => {
  test("renders in-pane with Cancel/Done, not a modal dialog", () => {
    const html = renderToString(
      <QueryClientProvider client={new QueryClient()}>
        <UpdateEditor
          note={note}
          allNotes={[note]}
          github={null}
          reviewContext={false}
          issues={null}
          review={{ state: { sessions: {}, basketUsed: {} } } as never}
          onNotice={() => {}}
          onClose={() => {}}
          onDone={() => {}}
          onInboxChanged={() => {}}
          ensureBody={() => {}}
          bodyLoading={false}
        />
      </QueryClientProvider>,
    );
    expect(html).toContain("note-editor--inline");
    expect(html).toContain("Cancel");
    expect(html).toContain("Done");
    expect(html).not.toContain('role="dialog"');
    expect(html).not.toContain("aria-modal");
  });
});
