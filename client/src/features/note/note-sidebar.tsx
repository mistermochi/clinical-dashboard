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
  IconEdit,
  IconFolder,
  IconHelp,
  IconLink,
  IconRefresh,
  IconX,
} from "../../ui/icons";
import { Button, ConfirmButton, IconButton, useTwoTapConfirm } from "../../ui/primitives";
import { preloadEditorChunk } from "../editor/preload";
import type { ReactNode } from "react";

function OpRow({
  icon,
  title,
  sub,
  disabled,
  onClick,
  confirmTitle,
  confirmSub,
  resetKey,
}: {
  icon: ReactNode;
  title: string;
  sub: string;
  disabled?: boolean;
  onClick: () => void;
  /** Two-tap confirm (audit P1-10) for outcomes that open/queue
   *  GitHub work: first tap arms with the consequence as the sub. */
  confirmTitle?: string;
  confirmSub?: string;
  resetKey?: unknown;
}) {
  const { armed, tap, disarm } = useTwoTapConfirm(resetKey);
  const confirming = armed && confirmTitle !== undefined;
  return (
    <button
      type="button"
      className={`note-op-row${confirming ? " note-op-row--confirming" : ""}`}
      disabled={disabled}
      data-confirming={confirming || undefined}
      onBlur={disarm}
      onClick={() => (confirmTitle ? tap(onClick) : onClick())}
    >
      <span className="note-op-row-title">
        {icon}
        {confirming ? confirmTitle : title}
      </span>
      <span className="note-op-row-sub">
        {confirming && confirmSub ? confirmSub : sub}
      </span>
    </button>
  );
}

export function NoteSidebarOps({
  noteSlug,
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
  onNeedsUpdate,
  onSkip,
  onReveal,
}: {
  /** Resets armed confirms when the note changes. */
  noteSlug?: string;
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
  onNeedsUpdate: () => void;
  onSkip: () => void;
  onReveal: () => void;
}) {
  return (
    <section className="note-sidebar-ops" aria-label="Note actions">
      <p className="side-label note-ops-label">Actions</p>
      <div className="note-ops-primary">
        {study ? (
          <ConfirmButton
            variant="primary"
            type="button"
            disabled={busy}
            resetKey={noteSlug}
            confirmLabel="Done? Tap again"
            onConfirm={onPrimary}
          >
            {IconCheck}
            {ghBusy ? "Working…" : "Done"}
          </ConfirmButton>
        ) : (
          <Button variant="primary" type="button" className="note-edit-action" disabled={busy} onClick={onPrimary} onPointerEnter={() => preloadEditorChunk()} onFocus={() => preloadEditorChunk()}>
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

      <p className="side-label note-ops-label">Review</p>
      <div className="note-ops-list">
        {study ? (
          <div className="note-edit-action">
            <OpRow
              icon={IconEdit}
              title="Edit"
              sub="Edit with outcome, references and practice change"
              disabled={busy}
              onClick={onSecondary}
            />
          </div>
        ) : (
          <OpRow
            icon={IconCheck}
            title="Done"
            sub={ghBusy ? "Working…" : "Mark reviewed, no change needed"}
            disabled={busy}
            onClick={onSecondary}
            confirmTitle="Done? Tap again"
            confirmSub="Mark reviewed — opens or queues a review PR"
            resetKey={noteSlug}
          />
        )}
        <OpRow
          icon={IconRefresh}
          title="Needs update"
          sub="Flag for the review queue"
          disabled={busy}
          onClick={onNeedsUpdate}
          confirmTitle="Needs update? Tap again"
          confirmSub="Opens an update issue, or queues it offline"
          resetKey={noteSlug}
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
      </div>

      <p className="side-label note-ops-label">Utilities</p>
      <div className="note-ops-list">
        <OpRow
          icon={IconLink}
          title="Capture source"
          sub="Paste a link, DOI, PMID, or selected quote into References"
          onClick={onSource}
        />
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
