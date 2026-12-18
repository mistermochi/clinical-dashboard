/* Lazy editor entry (Phase 1): CodeMirror loads only when an editor
 * surface opens, keeping it out of the main bundle. Also the shared
 * quiet draft/snapshot banner and the pending-images bar the
 * editor shows. Properties live in properties-editor.tsx. */
import { Button } from "../../ui/primitives";
import { type PendingImage } from "./draft-store";
import { type EditorSession } from "./use-editor-session";
import { Suspense, lazy } from "react";

const CodeMirrorEditor = lazy(() => import("./codemirror-editor"));

export function MarkdownEditor(props: {
  value: string;
  onChange: (next: string) => void;
  ariaLabel: string;
  autoFocus?: boolean;
  variant: "page" | "sheet";
  notes?: readonly {
    title: string;
    aliases: readonly string[];
    body?: string;
  }[];
  repoPath?: string;
  noteSlug?: string;
  pendingImages?: readonly PendingImage[];
  onAddPendingImages?: (images: PendingImage[]) => void;
  onCursorChange?: (offset: number) => void;
}) {
  return (
    <Suspense
      fallback={
        <p className="md-editor-loading" role="status">
          Loading editor…
        </p>
      }
    >
      <CodeMirrorEditor {...props} />
    </Suspense>
  );
}


/** Images inserted but not yet committed; Remove cleans both the
 *  draft Blob and (via the caller) the embed in the text. */
export function PendingImagesBar({
  images,
  onRemove,
}: {
  images: readonly PendingImage[];
  onRemove: (image: PendingImage) => void;
}) {
  if (!images.length) return null;
  return (
    <div className="md-pending-images">
      <span className="md-pending-label">
        {images.length === 1 ? "Image to add" : `${images.length} images to add`}
      </span>
      {images.map((image) => (
        <span key={image.path} className="md-pending-chip">
          <span className="md-pending-name">{image.filename}</span>
          <span className="md-pending-size">
            {Math.max(1, Math.round(image.blob.size / 1024))} KB
          </span>
          <button
            type="button"
            className="md-pending-remove"
            aria-label={`Remove image ${image.filename}`}
            onClick={() => onRemove(image)}
          >
            Remove
          </button>
        </span>
      ))}
    </div>
  );
}

export function draftTimeLabel(updatedAt: number): string {
  return new Date(updatedAt).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function EditorBanner({ session }: { session: EditorSession }) {
  const showRestored = session.restored;
  if (
    session.pendingDraftUpdatedAt === null &&
    !showRestored &&
    !session.snapshotNote &&
    !session.draftWarning &&
    !session.openPr &&
    !session.closedPrOffer &&
    !session.restoreError
  )
    return null;
  return (
    <div className="md-editor-banner">
      {session.openPr && (
        <p role="status">
          {session.editingPrVersion
            ? `Editing the version in your open update PR #${session.openPr.number} — saving updates that PR.`
            : `An update PR #${session.openPr.number} is already open for this note.`}{" "}
          <a href={session.openPr.url} target="_blank" rel="noopener">
            Open PR #{session.openPr.number}
          </a>
        </p>
      )}
      {session.closedPrOffer && (
        <p role="status">
          Your earlier update PR #{session.closedPrOffer.number} was closed
          without merging.{" "}
          <Button variant="text" type="button" onClick={session.restoreClosedPr}>
            Restore that version as a draft
          </Button>{" "}
          <Button variant="text" type="button" onClick={session.dismissClosedPr}>
            Dismiss
          </Button>
        </p>
      )}
      {session.restoreError && <p role="alert">{session.restoreError}</p>}
      {session.pendingDraftUpdatedAt !== null && (
        <p role="status">
          Unsaved draft from {draftTimeLabel(session.pendingDraftUpdatedAt)}{" "}
          <Button variant="text" type="button" onClick={session.restoreDraft}>
            Restore
          </Button>{" "}
          <Button
            variant="text"
            type="button"
            onClick={session.discardPendingDraft}
          >
            Discard
          </Button>
        </p>
      )}
      {showRestored && (
        <p role="status">
          Draft restored
          {session.draftSavedAt
            ? ` from ${draftTimeLabel(session.draftSavedAt)}`
            : ""}
          {session.baseChanged
            ? " — the note changed on GitHub since this draft started. Review carefully before submitting."
            : "."}{" "}
          <Button variant="text" type="button" onClick={session.discardDraft}>
            Discard draft
          </Button>
        </p>
      )}
      {session.snapshotNote && <p role="status">{session.snapshotNote}</p>}
      {session.draftWarning && <p role="alert">{session.draftWarning}</p>}
    </div>
  );
}
