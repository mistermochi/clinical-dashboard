/* Note operations in the right sidebar (same content and order on
 * desktop and in the phone full-page drawer): the primary action,
 * Uncertain, and every overflow action as a flat sidebar row.
 * Nothing here floats over the note, and there is no view switch —
 * the note always shows in the main pane and per-note Evidence is
 * a section of the sidebar below Properties. The Properties /
 * Evidence / Outline / Links / Basket sections (NoteDetails)
 * render below this in the same sidebar. */
import {
  IconArrow,
  IconCheck,
  IconComment,
  IconEdit,
  IconFolder,
  IconHelp,
  IconLink,
  IconRefresh,
  IconX,
} from "../../ui/icons";
import { Button, IconButton } from "../../ui/primitives";
import { preloadEditorChunk } from "../editor/preload";
import type { ReactNode } from "react";

function OpRow({
  icon,
  title,
  sub,
  disabled,
  onClick,
}: {
  icon: ReactNode;
  title: string;
  sub: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="note-op-row"
      disabled={disabled}
      onClick={onClick}
    >
      <span className="note-op-row-title">
        {icon}
        {title}
      </span>
      <span className="note-op-row-sub">{sub}</span>
    </button>
  );
}

export function NoteSidebarOps({
  study,
  busy,
  ghBusy,
  error,
  hasFallback,
  onQueueFallback,
  onDismissError,
  onPrimary,
  onUncertain,
  onSecondary,
  onSource,
  onCaptureQuote,
  onNeedsUpdate,
  onSkip,
  onReveal,
}: {
  /** Opened from the Study queue: primary is Done, Edit is secondary. */
  study: boolean;
  busy: boolean;
  ghBusy: boolean;
  error: string | null;
  hasFallback: boolean;
  onQueueFallback: () => void;
  onDismissError: () => void;
  /** Done in Study, Edit otherwise. */
  onPrimary: () => void;
  onUncertain: () => void;
  /** Edit in Study, Done otherwise. */
  onSecondary: () => void;
  onSource: () => void;
  onCaptureQuote: () => void;
  onNeedsUpdate: () => void;
  onSkip: () => void;
  onReveal: () => void;
}) {
  return (
    <section className="note-sidebar-ops" aria-label="Note actions">
      <p className="side-label note-ops-label">Actions</p>
      <div className="note-ops-primary">
        {study ? (
          <Button variant="primary" type="button" disabled={busy} onClick={onPrimary}>
            {IconCheck}
            {ghBusy ? "Working…" : "Done"}
          </Button>
        ) : (
          <Button variant="primary" type="button" disabled={busy} onClick={onPrimary} onPointerEnter={() => preloadEditorChunk()} onFocus={() => preloadEditorChunk()}>
            {IconEdit}Edit
          </Button>
        )}
        <Button variant="quiet" type="button" disabled={busy} onClick={onUncertain}>
          {IconHelp}Uncertain
        </Button>
      </div>

      {(error || hasFallback) && (
        <div className="note-action-error" role="alert">
          <span>{error}</span>
          {hasFallback && (
            <Button
              variant="text"
              type="button"
              disabled={busy}
              onClick={onQueueFallback}
            >
              Queue instead
            </Button>
          )}
          <IconButton
            type="button"
            aria-label="Dismiss error"
            onClick={onDismissError}
          >
            {IconX}
          </IconButton>
        </div>
      )}

      <div className="note-ops-list">
        {study ? (
          <OpRow
            icon={IconEdit}
            title="Edit"
            sub="Edit with outcome, references and practice change"
            disabled={busy}
            onClick={onSecondary}
          />
        ) : (
          <OpRow
            icon={IconCheck}
            title="Done"
            sub={ghBusy ? "Working…" : "Mark reviewed, no change needed"}
            disabled={busy}
            onClick={onSecondary}
          />
        )}
        <OpRow
          icon={IconLink}
          title="Source to note"
          sub="Paste a link, DOI, PMID, or quote into References"
          onClick={onSource}
        />
        <OpRow
          icon={IconComment}
          title="Capture quote"
          sub="Selected text, or paste a quote, into References"
          onClick={onCaptureQuote}
        />
        <OpRow
          icon={IconRefresh}
          title="Needs update"
          sub="Flag for the review queue"
          disabled={busy}
          onClick={onNeedsUpdate}
        />
        {study && (
          <OpRow
            icon={IconArrow}
            title="Skip"
            sub="Next note in this batch"
            disabled={busy}
            onClick={onSkip}
          />
        )}
        <OpRow
          icon={IconFolder}
          title="Reveal in Notes"
          sub="Show this note in the folder tree"
          onClick={onReveal}
        />
      </div>
    </section>
  );
}
