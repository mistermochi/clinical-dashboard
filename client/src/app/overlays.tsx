/* Shell overlays: quick-add menu, status sheet, Pending tray, basket sheet,
 * capture sheet, quick-add uncertainty, and merge review. */
import { memo, Suspense, useState } from "react";
import { GH_REPO } from "../github/base";

import { folderPaths } from "../features/files/ops";
import { frontmatterOverridesFor } from "../features/editor/merge";
import { draftTitle } from "../features/pending/pending";
import { PendingTray } from "../features/pending/pending-tray";
import { BookPlus, HelpCircle, RefreshCw, Settings } from "lucide-react";
import { Separator } from "@/components/ui/separator";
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
            <Sheet variant="menu" label="Add" title="Add" onClose={() => setQuickAddMenu(false)}>
              <div className="quick-add-menu">
                <button
                  type="button"
                  className="quick-add-option"
                  onClick={() => {
                    setQuickAddMenu(false);
                    setCaptureSource({ fixedNote: null, input: "", titleHint: "" });
                  }}
                >
                  <span className="quick-add-option-title">
                    <BookPlus className="size-4 text-muted-foreground" aria-hidden="true" />
                    Source to note
                  </span>
                  <span className="quick-add-option-sub">
                    Paste a link, DOI, PMID, or quote into a note's References
                  </span>
                </button>
                <Separator className="my-1" />
                <button
                  type="button"
                  className="quick-add-option"
                  onClick={() => {
                    setQuickAddMenu(false);
                    setQuickAdd(true);
                  }}
                >
                  <span className="quick-add-option-title">
                    <HelpCircle className="size-4 text-muted-foreground" aria-hidden="true" />
                    Uncertainty
                  </span>
                  <span className="quick-add-option-sub">
                    Log a question for the Inbox
                  </span>
                </button>
              </div>
            </Sheet>
          )}
          {statusSheetOpen && (
            <Sheet variant="menu" label="Status" title="Status" onClose={() => setStatusSheetOpen(false)}>
              <p className="status-sheet-state" role="status">
                <span
                  className={`gh-dot${connected ? " is-on" : ghStatus === "connecting" ? " is-busy" : ""}`}
                  aria-hidden="true"
                />
                {connected
                  ? `Connected to ${GH_REPO}`
                  : ghStatus === "connecting"
                    ? "Connecting to GitHub…"
                    : "Not connected to GitHub"}
                {pendingCount > 0
                  ? ` · ${pendingCount} pending`
                  : " · nothing pending"}
              </p>
              <Separator className="my-2" />
              <div className="quick-add-menu">
                <button
                  type="button"
                  className="quick-add-option"
                  disabled={refreshing}
                  onClick={() => {
                    setStatusSheetOpen(false);
                    void stateQuery.refetch();
                    if (connected) {
                      refreshLive();
                      void refreshInbox();
                    }
                  }}
                >
                  <span className="quick-add-option-title">
                    <RefreshCw className="size-4 text-muted-foreground" aria-hidden="true" />
                    Refresh vault
                  </span>
                  <span className="quick-add-option-sub">
                    {connected
                      ? "Reload notes, files and Inbox from GitHub"
                      : "Reload saved notes"}
                  </span>
                </button>
                <button
                  type="button"
                  className="quick-add-option"
                  onClick={() => {
                    setStatusSheetOpen(false);
                    goMode("github");
                  }}
                >
                  <span className="quick-add-option-title">
                    <Settings className="size-4 text-muted-foreground" aria-hidden="true" />
                    GitHub settings
                  </span>
                  <span className="quick-add-option-sub">
                    {connected
                      ? `Connected to ${GH_REPO}`
                      : "Connect a token to load your vault"}
                  </span>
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
