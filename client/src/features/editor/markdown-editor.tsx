/* Lazy editor entry: MDXEditor loads only when an editor surface
 * opens, keeping it out of the main bundle. Also the shared quiet
 * draft/snapshot banner and the pending-images bar the editor shows.
 * Properties live in properties-editor.tsx. */
import { ExternalLink, FileWarning, GitPullRequest, History, Image as ImageIcon, RotateCcw, X } from "lucide-react";
import { ShadcnButton } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import { useTwoTapConfirm } from "../../ui/primitives";
import { type PendingImage } from "./draft-store";
import { type EditorSession } from "./use-editor-session";
import { type EditorNoteRef } from "./wikilink";
import { Component, Suspense, lazy, useEffect, useState, type ReactNode } from "react";

const MdxEditor = lazy(() => import("./mdx-editor"));

/** Lazy-chunk failure (e.g. redeploy changed chunk hashes while the
 *  tab was open) must never leave "Loading editor…" forever. */
export class EditorLoadBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  override state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <div
        role="alert"
        className="mx-auto my-6 max-w-[74ch] rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
      >
        <p className="flex flex-wrap items-center gap-2">
          <FileWarning className="size-4 shrink-0" aria-hidden="true" />
          <span>
            Editor failed to load — the app may have updated. Your draft is
            saved on this device.
          </span>
          <ShadcnButton
            type="button"
            variant="outline"
            size="sm"
            className="h-7 px-2.5 text-xs"
            onClick={() => location.reload()}
          >
            Reload
          </ShadcnButton>
        </p>
      </div>
    );
  }
}

function LoadingWithTimeout() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), 10000);
    return () => clearTimeout(t);
  }, []);
  return (
    <div
      className="mx-auto flex max-w-[74ch] flex-wrap items-center gap-2 px-6 py-8 text-sm text-muted-foreground"
      role="status"
    >
      <span>Loading editor…</span>
      {slow && (
        <>
          <span>Taking long —</span>
          <ShadcnButton
            type="button"
            variant="outline"
            size="sm"
            className="h-7 px-2.5 text-xs"
            onClick={() => location.reload()}
          >
            Reload
          </ShadcnButton>
        </>
      )}
    </div>
  );
}

export function MarkdownEditor(props: {
  value: string;
  onChange: (next: string) => void;
  ariaLabel: string;
  autoFocus?: boolean;
  variant: "page" | "sheet";
  notes?: readonly EditorNoteRef[];
  repoPath?: string;
  noteSlug?: string;
  pendingImages?: readonly PendingImage[];
  onAddPendingImages?: (images: PendingImage[]) => void;
  onCursorChange?: (offset: number) => void;
  onOpenNote?: (slug: string, heading?: string) => void;
}) {
  return (
    <EditorLoadBoundary>
      <Suspense fallback={<LoadingWithTimeout />}>
        <MdxEditor {...props} />
      </Suspense>
    </EditorLoadBoundary>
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
    <div className="mx-auto flex w-full max-w-[74ch] flex-wrap items-center gap-1.5 px-4 pt-2.5 pb-1">
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <ImageIcon className="size-3.5" aria-hidden="true" />
        {images.length === 1 ? "Image to add" : `${images.length} images to add`}
      </span>
      {images.map((image) => (
        <span
          key={image.path}
          className="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/60 py-0.5 pl-2 pr-1 text-xs text-foreground"
        >
          <span className="max-w-[180px] truncate font-medium">{image.filename}</span>
          <span className="text-muted-foreground tabular-nums">
            {`${Math.max(1, Math.round(image.blob.size / 1024))} KB`}
          </span>
          <button
            type="button"
            aria-label={`Remove image ${image.filename}`}
            onClick={() => onRemove(image)}
            className="inline-flex size-5 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-destructive outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="size-3.5" aria-hidden="true" />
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

function TwoTapTextAction({
  label,
  confirmLabel,
  onConfirm,
}: {
  label: string;
  confirmLabel: string;
  onConfirm: () => void;
}) {
  const { armed, tap, disarm } = useTwoTapConfirm(label);
  return (
    <ShadcnButton
      type="button"
      variant={armed ? "destructive" : "ghost"}
      size="sm"
      data-confirming={armed || undefined}
      onBlur={disarm}
      onClick={() => tap(onConfirm)}
      className={cn(
        "h-7 px-2.5 text-xs",
        !armed && "text-destructive hover:bg-destructive/10 hover:text-destructive",
      )}
    >
      {armed ? confirmLabel : label}
    </ShadcnButton>
  );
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
    <div className="mx-auto flex w-full max-w-[74ch] flex-col gap-2 px-4 pt-3 pb-1">
      {session.openPr && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2 text-xs"
        >
          <span className="inline-flex min-w-0 flex-1 items-center gap-2 text-muted-foreground">
            <GitPullRequest className="size-3.5 shrink-0 text-foreground" aria-hidden="true" />
            <span>
              {session.editingPrVersion
                ? `Editing the version in your open update PR #${session.openPr.number} — saving updates that PR.`
                : `An update PR #${session.openPr.number} is already open for this note.`}
            </span>
          </span>
          <a
            href={session.openPr.url}
            target="_blank"
            rel="noopener"
            className="inline-flex shrink-0 items-center gap-1 font-medium text-foreground hover:underline underline-offset-2"
          >
            {`Open PR #${session.openPr.number}`}
            <ExternalLink className="size-3" aria-hidden="true" />
          </a>
        </div>
      )}

      {session.closedPrOffer && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--flag-line)] bg-[var(--flag-bg)] px-3 py-2 text-xs"
        >
          <span className="min-w-0 flex-1 text-foreground">
            {`Your earlier update PR #${session.closedPrOffer.number} was closed without merging.`}
          </span>
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            <ShadcnButton
              type="button"
              variant="outline"
              size="sm"
              className="h-7 bg-background px-2.5 text-xs"
              onClick={session.restoreClosedPr}
            >
              <RotateCcw className="size-3" aria-hidden="true" />
              Restore that version as a draft
            </ShadcnButton>
            <TwoTapTextAction
              label="Dismiss"
              confirmLabel="Dismiss restore offer? Tap again"
              onConfirm={session.dismissClosedPr}
            />
          </div>
        </div>
      )}

      {session.restoreError && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive"
        >
          {session.restoreError}
        </p>
      )}

      {session.pendingDraftUpdatedAt !== null && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--flag-line)] bg-[var(--flag-bg)] px-3 py-2 text-xs"
        >
          <span className="inline-flex min-w-0 flex-1 items-center gap-2 text-foreground tabular-nums">
            <History className="size-3.5 shrink-0 text-[var(--flag)]" aria-hidden="true" />
            <span>{`Unsaved draft from ${draftTimeLabel(session.pendingDraftUpdatedAt)}`}</span>
          </span>
          <div className="flex shrink-0 items-center gap-1.5">
            <ShadcnButton
              type="button"
              variant="outline"
              size="sm"
              className="h-7 bg-background px-2.5 text-xs"
              onClick={session.restoreDraft}
            >
              Restore
            </ShadcnButton>
            <TwoTapTextAction
              label="Discard"
              confirmLabel="Discard draft? Tap again"
              onConfirm={session.discardPendingDraft}
            />
          </div>
        </div>
      )}

      {showRestored && (
        <div
          role="status"
          className={cn(
            "flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs",
            session.baseChanged
              ? "border-[var(--flag-line)] bg-[var(--flag-bg)] text-foreground"
              : "border-border bg-card text-muted-foreground",
          )}
        >
          <span className="min-w-0 flex-1 tabular-nums">
            {`Draft restored${
              session.draftSavedAt ? ` from ${draftTimeLabel(session.draftSavedAt)}` : ""
            }${
              session.baseChanged
                ? " — the note changed on GitHub since this draft started. Review carefully before submitting."
                : "."
            }`}
          </span>
          <TwoTapTextAction
            label="Discard draft"
            confirmLabel="Discard draft? Tap again"
            onConfirm={session.discardDraft}
          />
        </div>
      )}

      {session.snapshotNote && (
        <p
          role="status"
          className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground"
        >
          {session.snapshotNote}
        </p>
      )}

      {session.draftWarning && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive"
        >
          {session.draftWarning}
        </p>
      )}
    </div>
  );
}
