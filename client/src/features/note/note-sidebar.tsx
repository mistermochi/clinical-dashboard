import type { ReactNode } from "react";
import { ShadcnButton } from "../../components/ui/button";
import { Separator } from "../../components/ui/separator";
import { cn } from "../../lib/utils";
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
import { IconButton, useTwoTapConfirm } from "../../ui/primitives";
import { preloadEditorChunk } from "../editor/preload";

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
  confirmTitle?: string;
  confirmSub?: string;
  resetKey?: unknown;
}) {
  const { armed, tap, disarm } = useTwoTapConfirm(resetKey);
  const confirming = armed && confirmTitle !== undefined;
  return (
    <button
      type="button"
      className={cn(
        "flex w-full cursor-pointer flex-col gap-0.5 rounded-md px-2.5 py-2 text-left transition-colors outline-none min-h-[40px]",
        "hover:bg-accent/70 focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50",
        confirming && "bg-[var(--flag-bg)] text-[var(--flag)]",
      )}
      disabled={disabled}
      data-confirming={confirming || undefined}
      onBlur={disarm}
      onClick={() => (confirmTitle ? tap(onClick) : onClick())}
    >
      <span className="inline-flex items-center gap-2 text-[13px] font-medium leading-tight text-foreground">
        {icon}
        <span>{confirming ? confirmTitle : title}</span>
      </span>
      <span className="pl-6 text-[11.5px] leading-snug text-muted-foreground">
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
  noteSlug?: string;
  study: boolean;
  busy: boolean;
  ghBusy: boolean;
  error: string | null;
  hasFallback: boolean;
  onQueueFallback: () => void;
  onDismissError: () => void;
  onPrimary: () => void;
  onUncertain: () => void;
  onSecondary: () => void;
  onSource: () => void;
  onNeedsUpdate: () => void;
  onSkip: () => void;
  onReveal: () => void;
}) {
  const doneConfirm = useTwoTapConfirm(noteSlug);
  return (
    <section
      className="flex flex-col gap-3 border-b border-border px-3 py-3"
      aria-label="Note actions"
    >
      <div className="flex flex-col gap-1.5">
        <p className="px-0.5 text-[11.5px] font-medium text-muted-foreground">
          Actions
        </p>
        <div className="grid grid-cols-2 gap-1.5">
          {study ? (
            <ShadcnButton
              variant="default"
              size="sm"
              type="button"
              disabled={busy}
              data-confirming={doneConfirm.armed || undefined}
              onBlur={doneConfirm.disarm}
              onClick={() => doneConfirm.tap(onPrimary)}
              className={cn(
                "h-8 w-full text-xs",
                doneConfirm.armed && "ring-2 ring-ring ring-offset-1",
              )}
            >
              {IconCheck}
              {doneConfirm.armed
                ? "Done? Tap again"
                : ghBusy
                  ? "Working…"
                  : "Done"}
            </ShadcnButton>
          ) : (
            <ShadcnButton
              variant="default"
              size="sm"
              type="button"
              className="note-edit-action h-8 w-full text-xs"
              disabled={busy}
              onClick={onPrimary}
              onPointerEnter={() => preloadEditorChunk()}
              onFocus={() => preloadEditorChunk()}
            >
              {IconEdit}Edit
            </ShadcnButton>
          )}
          <ShadcnButton
            variant="outline"
            size="sm"
            type="button"
            disabled={busy}
            onClick={onUncertain}
            className="h-8 w-full text-xs"
          >
            {IconHelp}Uncertain
          </ShadcnButton>
        </div>
      </div>

      {(error || hasFallback) && (
        <div
          className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-2.5 py-2 text-xs text-destructive"
          role="alert"
        >
          <span className="flex-1 leading-snug">{error}</span>
          {hasFallback && (
            <ShadcnButton
              variant="ghost"
              size="sm"
              type="button"
              disabled={busy}
              onClick={onQueueFallback}
              className="h-auto px-1.5 py-0.5 text-xs text-destructive hover:text-destructive"
            >
              Queue instead
            </ShadcnButton>
          )}
          <IconButton
            type="button"
            aria-label="Dismiss error"
            onClick={onDismissError}
            className="size-6 shrink-0"
          >
            {IconX}
          </IconButton>
        </div>
      )}

      <Separator />

      <div className="flex flex-col gap-0.5">
        <p className="px-2.5 pb-0.5 text-[11.5px] font-medium text-muted-foreground">
          Review
        </p>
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

      <Separator />

      <div className="flex flex-col gap-0.5">
        <p className="px-2.5 pb-0.5 text-[11.5px] font-medium text-muted-foreground">
          Utilities
        </p>
        <OpRow
          icon={IconLink}
          title="Capture source"
          sub="Paste a link, DOI, PMID, or quote into References"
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
