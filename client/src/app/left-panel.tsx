/* Left panel screen composition: per-mode list screens (Review /
 * Notes Search+Folders / Inbox), Evidence filter slot, Settings context. */
import { memo, Suspense } from "react";
import { GH_REPO } from "../github/base";

import { NotesBrowser } from "../features/notes/notes-browser";
import {
  SettingsSidebarNav,
  type SettingsSection,
} from "../features/settings/settings-nav";
import { IconPanelLeft } from "../ui/icons";
import { IconButton } from "../ui/primitives";
import { Files, Inbox, ReviewHome } from "./lazy-screens";
import type {
  CopilotSlice,
  InboxSlice,
  NavSlice,
  OverlaysSlice,
  PendingSlice,
  ReviewSlice,
  VaultSlice,
} from "./shell-state";
import type { ScrollSync } from "./use-scroll-sync";
import type { ShellPanels } from "./use-shell-panels";

export interface LeftPanelProps {
  panels: ShellPanels;
  scroll: ScrollSync;
  navSlice: NavSlice;
  vaultSlice: VaultSlice;
  reviewSlice: ReviewSlice;
  inboxSlice: InboxSlice;
  pendingSlice: PendingSlice;
  overlays: OverlaysSlice;
  copilotSlice?: CopilotSlice;
  settingsSection?: SettingsSection;
  onSettingsSectionChange?: (next: SettingsSection) => void;
}

export const LeftPanel = memo(function LeftPanel({
  panels,
  scroll,
  navSlice,
  vaultSlice,
  reviewSlice,
  inboxSlice,
  pendingSlice,
  overlays,
  copilotSlice,
  settingsSection = "github",
  onSettingsSectionChange,
}: LeftPanelProps) {
  const { isFullDesktop, isDesktop, toggleLeft, setEvidenceSlot, showSidebarSection } = panels;
  const { listPaneRef, handleListKeyDown, leftScrollRef, leftKey } = scroll;
  const {
    mode, topEntry, topNote, selectNote, openEditor, goMode, goNotes,
    revealPath, setRevealPath, setExtraNote, filesIntent, setFilesIntent,
    handleOpenNote,
  } = navSlice;
  const { vault, effective, state } = vaultSlice;
  const {
    connected, ghStatus, connection, vaultEntries, vaultFiles, treeFailed,
    liveLoadedAt, indexedCount, vaultScope, notes,
  } = vault;
  const { searchableNotes, scanBodies } = effective;
  const {
    review, reviewSync, queueEntries, batches, batchIdx, setBatchIdx, reviewComplete,
  } = reviewSlice;
  const { inbox, submitCapture, submitSearchMiss, inboxDetail, openInboxDetail } = inboxSlice;
  const {
    inboxIssues, inboxLoading, inboxError, inboxSyncing, inboxSyncError,
    queuedCaptures, refreshInbox, syncQueuedCaptures, discardQueued,
  } = inbox;
  const { filesSync, pendingUpdatePaths } = pendingSlice;
  const { notesVisited, studyVisited, inboxVisited, setNotice, setPendingTrayOpen } = overlays;

  return (
        <aside id="left-sidebar" className="left-sidebar pb-safe" aria-label="Left panel">
          <div className="side-head">
            <h2>{mode === "study" ? "Review" : mode === "notes" ? "Notes" : mode === "evidence" ? "Evidence" : mode === "inbox" ? "Inbox" : "Settings"}</h2>
            <IconButton
              type="button"
              aria-label={isFullDesktop ? "Collapse left panel" : "Close panel"}
              onClick={toggleLeft}
            >
              {IconPanelLeft}
            </IconButton>
          </div>
        <div
          ref={listPaneRef}
          className="list-pane"
          onKeyDown={handleListKeyDown}
          onScroll={(e) => {
            if (isDesktop)
              leftScrollRef.current.set(leftKey, e.currentTarget.scrollTop);
          }}
        >
          {state && (mode === "study" || studyVisited) && (
            <div hidden={mode !== "study"}>
            <Suspense fallback={<p className="state-msg" role="status">Loading…</p>}>
            <ReviewHome
              entries={queueEntries}
              review={review}
              connected={connected}
              vaultTotal={vaultEntries?.length ?? 0}
              indexedCount={indexedCount}
              indexing={vault.indexing}
              liveLoadedAt={liveLoadedAt}
              pendingUpdates={reviewSync.pendingUpdateCount}
              pendingUpdatePaths={pendingUpdatePaths}
              updateSyncError={reviewSync.updateSyncError}
              onSyncUpdates={() => void reviewSync.syncQueuedUpdates(true)}
              batches={batches}
              batchIdx={batchIdx}
              onBatchIdx={setBatchIdx}
              activeSlug={topEntry?.slug ?? null}
              sessionComplete={reviewComplete}
              onOpenNote={(note) => selectNote(note.slug, { study: true })}
              onEvidence={(note) => {
                selectNote(note.slug, { study: true, evidence: true });
                showSidebarSection("evidence");
              }}
              onEdit={(note) => openEditor(note, true)}
              goNotes={() => goNotes("search")}
              goGithub={() => goMode("github")}
            />
            </Suspense>
            </div>
          )}
          {state && (mode === "notes" || notesVisited) && (
            <div hidden={mode !== "notes"}>
              <NotesBrowser
                notes={searchableNotes}
                vaultFiles={vaultFiles ? filesSync.overlayFiles : filesSync.allOps.length ? filesSync.overlayFiles : null}
                vault={vaultScope}
                activeSlug={topEntry?.slug ?? null}
                revealPath={revealPath}
                onOpenNote={(slug, query) => selectNote(slug, { query })}
                onRevealFile={(path) => setRevealPath(path)}
                onSearchMiss={submitSearchMiss}
                treeContent={
                  <Suspense
                    fallback={<p className="state-msg" role="status">Loading…</p>}
                  >
                    <Files
                      hideSearch
                      files={vaultFiles}
                      notes={searchableNotes}
                      connected={connected}
                      loadFailed={treeFailed}
                      github={connected ? connection : null}
                      activePath={topNote?.repoPath ?? null}
                      revealPath={revealPath}
                      onRevealDone={() => setRevealPath(null)}
                      onOpenNote={(note) => {
                        if (!searchableNotes.some((n) => n.slug === note.slug))
                          setExtraNote(note);
                        selectNote(note.slug);
                      }}
                      onEditNote={(note) => {
                        if (!searchableNotes.some((n) => n.slug === note.slug))
                          setExtraNote(note);
                        openEditor(note, false);
                      }}
                      onNotice={setNotice}
                      goGithub={() => goMode("github")}
                      staged={filesSync.staged}
                      bodies={scanBodies}
                      onSubmitStaged={filesSync.submitStaged}
                      onRemapLocal={filesSync.remapLocal}
                      intent={filesIntent}
                      onIntentConsumed={() => setFilesIntent(null)}
                    />
                  </Suspense>
                }
              />
            </div>
          )}
          {state && (mode === "inbox" || inboxVisited) && (
            <div hidden={mode !== "inbox"}>
            <Suspense fallback={<p className="state-msg" role="status">Loading…</p>}>
            <Inbox
              notes={notes}
              github={connected ? connection : null}
              issues={inboxIssues}
              loading={inboxLoading}
              error={inboxError}
              queued={queuedCaptures}
              syncing={inboxSyncing}
              syncError={inboxSyncError}
              onRefresh={() => void refreshInbox()}
              onSyncQueued={() => void syncQueuedCaptures(true)}
              onDiscardQueued={discardQueued}
              activeIssueNumber={inboxDetail?.number ?? null}
              onIssueSelected={openInboxDetail}
              onOpenNote={(slug, heading) =>
                heading ? handleOpenNote(slug, heading) : selectNote(slug)
              }
              onCapture={submitCapture}
              onNotice={setNotice}
              goGithub={() => goMode("github")}
              onOpenPending={() => setPendingTrayOpen(true)}
            />
            </Suspense>
            </div>
          )}
          {mode === "github" && onSettingsSectionChange && (
            <SettingsSidebarNav
              active={settingsSection}
              connected={connected}
              copilotConfigured={Boolean(copilotSlice?.copilot.settings.apiKey.trim())}
              onSelect={onSettingsSectionChange}
            />
          )}
        </div>
          {mode === "evidence" && (
            <div ref={setEvidenceSlot} className="evidence-filter-slot" />
          )}
          {mode === "github" && !onSettingsSectionChange && (
            <div className="side-context">
              <p className="side-context-state">
                <span className={`gh-dot${connected ? " is-on" : ghStatus === "connecting" ? " is-busy" : ""}`} aria-hidden="true" />
                {connected ? `Connected to ${GH_REPO}` : ghStatus === "connecting" ? "Connecting…" : "Not connected"}
              </p>
            </div>
          )}
        </aside>
  );
});
