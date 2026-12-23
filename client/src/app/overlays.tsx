/* Shell overlays: quick-add menu, status sheet, Pending tray, basket sheet,
 * capture sheet, quick-add uncertainty, and merge review. */
import { memo, Suspense, useState } from "react";
import { GH_REPO } from "../github/base";

import { folderPaths } from "../features/files/ops";
import { frontmatterOverridesFor } from "../features/editor/merge";
import { draftTitle } from "../features/pending/pending";
import { PendingTray } from "../features/pending/pending-tray";
import {
  BookPlus,
  ChevronRight,
  Clock,
  ExternalLink,
  GitBranch,
  HelpCircle,
  RefreshCw,
  Settings,
} from "lucide-react";
import { ShadcnBadge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";
import { Sheet } from "../ui/primitives";
import {
  BasketPanel, CaptureForm, CaptureSheet, MergeReview,
} from "./lazy-screens";
import type {
  InboxSlice,
  OverlaysSlice,
  PendingSlice,
  VaultSlice,
} from "./shell-state";
import type { useReviewSync } from "./use-review-sync";
import type { Mode } from "./vault-merge";

export interface ShellOverlaysProps {
  overlays: OverlaysSlice;
  vaultSlice: VaultSlice;
  inboxSlice: InboxSlice;
  pendingSlice: PendingSlice;
  reviewSync: ReturnType<typeof useReviewSync>;
  goMode: (next: Mode) => void;
  refreshing: boolean;
}

export const ShellOverlays = memo(function ShellOverlays({
  overlays,
  vaultSlice,
  inboxSlice,
  pendingSlice,
  reviewSync,
  goMode,
  refreshing,
}: ShellOverlaysProps) {
  const {
    quickAddMenu, setQuickAddMenu, statusSheetOpen, setStatusSheetOpen,
    pendingTrayOpen, setPendingTrayOpen, basketSheetOpen, setBasketSheetOpen,
    captureSource, setCaptureSource, mergeSheetOpen, setMergeSheetOpen,
    quickAdd, setQuickAdd, setNotice,
  } = overlays;
  const { vault, effective, state, stateQuery } = vaultSlice;
  const { connected, ghStatus, connection, bodies, vaultFiles, ensureBody, refreshLive, notes } = vault;
  const { visibleNotes } = effective;
  const { inbox, submitCapture, appendCapture } = inboxSlice;
  const { inboxIssues, inboxSyncError, refreshInbox, syncQueuedCaptures } = inbox;
  const {
    filesSync, basket, pendingDrafts, pendingModel, pendingCount,
    handlePendingAction, handlePendingDiscard, openDraftFromTray,
  } = pendingSlice;
  const queuedMerge = reviewSync.mergeNeeded;
  const [captureDirty, setCaptureDirty] = useState(false);
  const [mergeDirty, setMergeDirty] = useState(false);
  return (
        <>
          {quickAddMenu && (
            <Sheet
              variant="menu"
              label="Add"
              title="Add"
              className="space-y-2 sm:w-[320px]"
              onClose={() => setQuickAddMenu(false)}
            >
              <div className="space-y-1.5">
                <button
                  type="button"
                  className="w-full flex items-start gap-3 p-2.5 rounded-lg border border-border/60 bg-card hover:bg-accent hover:text-accent-foreground transition-colors text-left group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => {
                    setQuickAddMenu(false);
                    setCaptureSource({ fixedNote: null, input: "", titleHint: "" });
                  }}
                >
                  <div className="size-7 rounded-md bg-muted text-muted-foreground flex items-center justify-center shrink-0 group-hover:bg-background group-hover:text-foreground transition-colors mt-0.5">
                    <BookPlus className="size-3.5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium text-foreground">Source to note</div>
                    <div className="text-[11px] text-muted-foreground">
                      Paste a link, DOI, PMID, or quote into a note's References
                    </div>
                  </div>
                  <ChevronRight className="size-4 text-muted-foreground group-hover:text-foreground transition-transform group-hover:translate-x-0.5 shrink-0 self-center" />
                </button>
                <button
                  type="button"
                  className="w-full flex items-start gap-3 p-2.5 rounded-lg border border-border/60 bg-card hover:bg-accent hover:text-accent-foreground transition-colors text-left group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => {
                    setQuickAddMenu(false);
                    setQuickAdd(true);
                  }}
                >
                  <div className="size-7 rounded-md bg-muted text-muted-foreground flex items-center justify-center shrink-0 group-hover:bg-background group-hover:text-foreground transition-colors mt-0.5">
                    <HelpCircle className="size-3.5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium text-foreground">Uncertainty</div>
                    <div className="text-[11px] text-muted-foreground">
                      Log a question for the Inbox
                    </div>
                  </div>
                  <ChevronRight className="size-4 text-muted-foreground group-hover:text-foreground transition-transform group-hover:translate-x-0.5 shrink-0 self-center" />
                </button>
              </div>
            </Sheet>
          )}
          {statusSheetOpen && (
            <Sheet
              variant="menu"
              label="Status"
              title="Status"
              className="space-y-3 sm:w-[360px]"
              onClose={() => setStatusSheetOpen(false)}
            >
              <div
                role="status"
                aria-live="polite"
                className="rounded-lg border border-border bg-card/60 p-3 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <ShadcnBadge
                    variant="outline"
                    className={cn(
                      "font-medium gap-1.5 px-2 py-0.5",
                      connected
                        ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                        : ghStatus === "connecting"
                          ? "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400"
                          : "text-muted-foreground",
                    )}
                  >
                    <span
                      className={cn(
                        "size-2 rounded-full shrink-0",
                        connected
                          ? "bg-emerald-500"
                          : ghStatus === "connecting"
                            ? "bg-amber-500 animate-pulse"
                            : "bg-muted-foreground",
                      )}
                      aria-hidden="true"
                    />
                    {connected
                      ? "Connected"
                      : ghStatus === "connecting"
                        ? "Connecting…"
                        : "Disconnected"}
                  </ShadcnBadge>
                  {pendingCount > 0 ? (
                    <ShadcnBadge
                      variant="secondary"
                      className="font-semibold text-xs text-primary bg-primary/10 border border-primary/20"
                    >
                      {pendingCount} pending
                    </ShadcnBadge>
                  ) : (
                    <span className="text-[11px] text-muted-foreground">Up to date</span>
                  )}
                </div>

                {connected ? (
                  <div className="space-y-1.5 pt-0.5 text-xs">
                    <div className="flex items-center justify-between text-muted-foreground">
                      <span className="text-[11px]">Repository</span>
                      <a
                        href={`https://github.com/${GH_REPO}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-mono text-[11px] text-foreground hover:underline"
                        title="View repository on GitHub"
                      >
                        <span className="truncate max-w-[170px]">{GH_REPO}</span>
                        <ExternalLink className="size-3 text-muted-foreground shrink-0" />
                      </a>
                    </div>
                    <div className="flex items-center justify-between text-muted-foreground">
                      <span className="text-[11px]">Branch</span>
                      <span className="inline-flex items-center gap-1 font-mono text-[11px] text-foreground">
                        <GitBranch className="size-3 text-muted-foreground" />
                        {connection?.baseBranch ?? "main"}
                      </span>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground leading-relaxed pt-0.5">
                    Connect a personal access token in GitHub settings to load your clinical notes vault.
                  </p>
                )}
              </div>

              {pendingCount > 0 && (
                <button
                  type="button"
                  className="w-full flex items-center justify-between p-2.5 rounded-lg border border-primary/30 bg-primary/5 hover:bg-primary/10 transition-colors text-left group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => {
                    setStatusSheetOpen(false);
                    setPendingTrayOpen(true);
                  }}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="size-7 rounded-md bg-primary/15 text-primary flex items-center justify-center shrink-0">
                      <Clock className="size-3.5" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                        Review pending changes
                      </div>
                      <p className="text-[11px] text-muted-foreground truncate">
                        {pendingCount === 1
                          ? "1 uncommitted draft waiting"
                          : `${pendingCount} drafts or updates waiting`}
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="size-4 text-muted-foreground group-hover:text-foreground transition-transform group-hover:translate-x-0.5 shrink-0" />
                </button>
              )}

              <Separator className="my-1" />

              <div className="space-y-1.5">
                <button
                  type="button"
                  disabled={refreshing}
                  className="w-full flex items-start gap-3 p-2.5 rounded-lg border border-border/60 bg-card hover:bg-accent hover:text-accent-foreground transition-colors text-left disabled:opacity-50 disabled:pointer-events-none group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => {
                    setStatusSheetOpen(false);
                    void stateQuery.refetch();
                    if (connected) {
                      refreshLive();
                      void refreshInbox();
                    }
                  }}
                >
                  <div className="size-7 rounded-md bg-muted text-muted-foreground flex items-center justify-center shrink-0 group-hover:bg-background group-hover:text-foreground transition-colors mt-0.5">
                    <RefreshCw className={cn("size-3.5", refreshing && "animate-spin text-primary")} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium text-foreground">
                      {refreshing ? "Refreshing vault…" : "Refresh vault"}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {connected
                        ? "Reload notes, files, and Inbox from GitHub"
                        : "Reload saved notes"}
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  className="w-full flex items-start gap-3 p-2.5 rounded-lg border border-border/60 bg-card hover:bg-accent hover:text-accent-foreground transition-colors text-left group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => {
                    setStatusSheetOpen(false);
                    goMode("github");
                  }}
                >
                  <div className="size-7 rounded-md bg-muted text-muted-foreground flex items-center justify-center shrink-0 group-hover:bg-background group-hover:text-foreground transition-colors mt-0.5">
                    <Settings className="size-3.5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium text-foreground">
                      GitHub settings
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {connected
                        ? `Connected to ${GH_REPO}`
                        : "Connect a token to load your vault"}
                    </div>
                  </div>
                  <ChevronRight className="size-4 text-muted-foreground group-hover:text-foreground transition-transform group-hover:translate-x-0.5 shrink-0 self-center" />
                </button>
              </div>
            </Sheet>
          )}
          {pendingTrayOpen && (
            <PendingTray
              model={pendingModel}
              state={state}
              openFilesPr={
                filesSync.staged.state.pr
                  ? {
                      number: filesSync.staged.state.pr.number,
                      url: filesSync.staged.state.pr.url,
                      committedCount: filesSync.staged.state.committed.length,
                    }
                  : null
              }
              groupErrors={{
                merge: queuedMerge ? reviewSync.updateSyncError : null,
                capture: queuedMerge ? null : reviewSync.updateSyncError,
                updates: queuedMerge ? null : reviewSync.updateSyncError,
                "files-pr": filesSync.filesSyncError,
                inbox: inboxSyncError,
              }}
              onClose={() => setPendingTrayOpen(false)}
              onOpenStatus={() => {
                setPendingTrayOpen(false);
                setStatusSheetOpen(true);
              }}
              onAction={handlePendingAction}
              onSecondary={(group) => {
                if (group.id === "inbox") void syncQueuedCaptures(true);
              }}
              onDiscardGroup={handlePendingDiscard}
              onOpenDraft={openDraftFromTray}
              onDiscardDraft={(path) => {
                void pendingDrafts
                  .discard(path)
                  .then(() =>
                    setNotice({ text: `Draft discarded: ${draftTitle(path)}.` }),
                  )
                  .catch((e: unknown) =>
                    setNotice({
                      text:
                        e instanceof Error
                          ? `Could not discard that draft: ${e.message}`
                          : "Could not discard that draft.",
                    }),
                  );
              }}
            />
          )}
          {basketSheetOpen && (
            <Sheet
              label="Citation basket"
              title={`Basket (${basket.items.length})`}
              onClose={() => setBasketSheetOpen(false)}
            >
              <Suspense fallback={null}>
                <BasketPanel
                  allNotes={notes}
                  fixedNote={null}
                  github={connected ? connection : null}
                  onNotice={setNotice}
                />
              </Suspense>
            </Sheet>
          )}
          {captureSource && (
            <Suspense fallback={null}>
            <CaptureSheet
              notes={visibleNotes}
              fixedNote={captureSource.fixedNote}
              github={connected ? connection : null}
              initialInput={captureSource.input}
              initialTitleHint={captureSource.titleHint}
              rawFor={(path) => bodies.get(path)?.raw ?? null}
              ensureBody={(note) => ensureBody(note)}
              folders={folderPaths(vaultFiles ?? [])}
              existingPaths={(vaultFiles ?? []).map((f) => f.path)}
              onStageCreate={(op) => filesSync.staged.stage(op)}
              onNotice={setNotice}
              onClose={() => setCaptureSource(null)}
            />
            </Suspense>
          )}
          {quickAdd && (
            <Sheet
              label="Quick add"
              title="Uncertainty"
              dirty={captureDirty}
              discardMessage="Discard this question?"
              onClose={() => setQuickAdd(false)}
            >
              <Suspense fallback={<p className="state-msg" role="status">Loading…</p>}>
              <CaptureForm
                note={null}
                connected={connected}
                issues={inboxIssues}
                onSubmit={submitCapture}
                onAppend={appendCapture}
                onCancel={() => setQuickAdd(false)}
                onDirtyChange={setCaptureDirty}
              />
              </Suspense>
            </Sheet>
          )}
          {mergeSheetOpen && queuedMerge && (
            <Sheet
              variant="dialog"
              label={`Combine versions — ${queuedMerge.item.noteTitle}`}
              dirty={mergeDirty}
              discardMessage="Discard your merge choices?"
              onClose={() => setMergeSheetOpen(false)}
              className="ui-sheet--wide"
            >
              <Suspense fallback={null}>
              <MergeReview
                key={`${queuedMerge.item.pendingId}-${queuedMerge.context.snapshot.mainBlobSha}-${queuedMerge.context.snapshot.blobSha}`}
                context={queuedMerge.context}
                noteTitle={queuedMerge.item.noteTitle}
                useLabel="Save combined version"
                onUse={async (resolved, diffAgainst) => {
                  await reviewSync.resolveQueuedMerge({
                    resolved,
                    diffAgainst,
                    overrides: queuedMerge.context.bodyOnly
                      ? {}
                      : frontmatterOverridesFor(resolved, diffAgainst),
                  });
                  setMergeSheetOpen(false);
                }}
                onAbandon={() => setMergeSheetOpen(false)}
                onDirtyChange={setMergeDirty}
              />
              </Suspense>
            </Sheet>
          )}
        </>
  );
});
