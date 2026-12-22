/* Inline edit + draft restore banner: editing replaces the note
 * pane (no dialog), Cancel/Done in the header, and a found draft is
 * offered with Restore/Discard + timestamp, never auto-applied. */
import { describe, expect, test } from "vitest";
import { renderToString } from "react-dom/server";
import { EditorBanner, PendingImagesBar } from "./markdown-editor";
import { PropertiesEditor } from "./properties-editor";
import type { EditorSession } from "./use-editor-session";
import { NoteEditor } from "./note-editor";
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

describe("pending images bar", () => {
  test("renders compact chip with filename, size, and remove button", () => {
    const html = renderToString(
      <PendingImagesBar
        images={[
          {
            path: "assets/ecg.png",
            filename: "ecg.png",
            blob: new Blob([new Uint8Array(2048)], { type: "image/png" }),
            addedAt: Date.now(),
          },
        ]}
        onRemove={() => {}}
      />,
    );
    expect(html).toContain("Image to add");
    expect(html).toContain("ecg.png");
    expect(html).toContain("2 KB");
    expect(html).toContain('aria-label="Remove image ecg.png"');
  });
});

describe("properties editor", () => {
  test("shows collapsed summary and flags invalid YAML", () => {
    const html = renderToString(
      <PropertiesEditor
        session={{
          frontmatterText: "status: active\ndepth: core",
          frontmatterMalformed: null,
          frontmatterKnown: true,
          frontmatterChanged: true,
          frontmatterError: "Bad YAML",
          setFrontmatterText: () => {},
        }}
        pilotDefaults={{ type: "condition", specialty: "gi" }}
        specialties={["gi"]}
      />,
    );
    expect(html).toContain('aria-label="Properties"');
    expect(html).toContain("active · core · edited");
    expect(html).toContain("Invalid YAML");
  });
});

describe("inline editor", () => {
  test("renders in-pane with Cancel/Done, not a modal dialog", () => {
    const html = renderToString(
      <NoteEditor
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
      />,
    );
    expect(html).toContain("note-editor--inline");
    expect(html).toContain("Cancel");
    expect(html).toContain("Done");
    expect(html).toContain('aria-label="Show properties"');
    expect(html).toContain("hidden md:block");
    expect(html).not.toContain('role="dialog"');
    expect(html).not.toContain("aria-modal");
  });

  test("staged note renders unified header with Cancel, Staged status, and Save", () => {
    const html = renderToString(
      <NoteEditor
        note={note}
        allNotes={[note]}
        github={null}
        stagedContent={"---\nstatus: active\n---\n\nBody."}
        onSaveStaged={() => {}}
        reviewContext={false}
        issues={null}
        review={{ state: { sessions: {}, basketUsed: {} } } as never}
        onNotice={() => {}}
        onClose={() => {}}
        onDone={() => {}}
        onInboxChanged={() => {}}
        ensureBody={() => {}}
        bodyLoading={false}
      />,
    );
    expect(html).toContain("Cancel");
    expect(html).toContain("Save");
    expect(html).toContain("Staged");
    expect(html).toContain('aria-label="Properties"');
  });
});
