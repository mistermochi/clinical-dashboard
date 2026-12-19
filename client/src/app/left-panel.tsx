/* Left panel screen composition (moved verbatim from App.tsx,
 * tranche B): drawer nav + per-mode list screens (Review / Notes
 * Search+Folders / Inbox), Evidence filter slot, Settings context.
 * Notes segments stay mounted once visited, as before. */
import { Suspense } from "react";
import { GH_REPO } from "../github";
import { Lookup } from "../features/lookup/lookup";
import { IconPanelLeft } from "../ui/icons";
import { IconButton, SegmentedToggle } from "../ui/primitives";
import { AppDrawerNav } from "../ui/app-shell";
import { Files, Inbox, ReviewHome } from "./lazy-screens";
import type { ShellState } from "./shell-state";

export function LeftPanel({ shell }: { shell: ShellState }) {
  const { panels, scroll, mode, navItems, addItem, settingsItem, topEntry, topNote, state, queueEntries, review, vault, inbox, filesSync, reviewSync, basket, pendingUpdatePaths, batches, batchIdx, setBatchIdx, selectNote, openEditor, goMode, goNotes, notesVisited, studyVisited, inboxVisited, notesSegment, chooseNotesSegment, visibleNotes, notes, submitSearchMiss, foldersVisited, scanBodies, revealPath, setRevealPath, setExtraNote, setNotice, filesIntent, setFilesIntent, handleOpenNote, setPendingTrayOpen, setBasketSheetOpen, pendingCount, reviewComplete } = shell;
  const { isFullDesktop, isDesktop, toggleLeft, setDrawerOpen, setEvidenceSlot, showSidebarSection } = panels;
  const { listPaneRef, handleListKeyDown, leftScrollRef, leftKey } = scroll;
  const {
    connected, ghStatus, connection, vaultEntries, vaultFiles, treeFailed,
    liveLoadedAt, indexedCount, vaultScope,
  } = vault;
  const {
    inboxIssues, inboxLoading, inboxError, inboxSyncing, inboxSyncError,
    queuedCaptures, refreshInbox, handleIssueChanged, syncQueuedCaptures, discardQueued,
  } = inbox;
  return (
        <aside className="left-sidebar pb-safe" aria-label="Left panel">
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
          {/* Phone only (CSS): global nav at the top of the hamburger
              drawer, above the current panel. Mode switches close the
              drawer via switchMode; Add closes it before its menu. */}
          <AppDrawerNav
            items={[...navItems, addItem, settingsItem]}
            onItem={(item) => {
              if (item.id === "add") setDrawerOpen(false);
              item.onClick();
            }}
          />
        <div
          ref={listPaneRef}
          className={`list-pane${topEntry ? " is-hidden" : ""}`}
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
              <SegmentedToggle
                className="notes-segment"
                role="group"
                aria-label="Notes view"
              >
                <button
                  type="button"
                  aria-pressed={notesSegment === "search"}
                  onClick={() => chooseNotesSegment("search")}
                >
                  Search
                </button>
                <button
                  type="button"
                  aria-pressed={notesSegment === "folders"}
                  onClick={() => chooseNotesSegment("folders")}
                >
                  Folders
                </button>
              </SegmentedToggle>
              <div hidden={notesSegment !== "search"}>
                <Lookup
                notes={visibleNotes}
                vault={vaultScope}
                activeSlug={topEntry?.slug ?? null}
                onOpenNote={(slug, query) => selectNote(slug, { query })}
                onSearchMiss={submitSearchMiss}
              />
              </div>
              <div hidden={notesSegment !== "folders"}>
                {foldersVisited && (
                <Suspense
                  fallback={<p className="state-msg" role="status">Loading…</p>}
                >
                <Files
                files={vaultFiles}
                notes={notes}
                connected={connected}
                loadFailed={treeFailed}
                github={connected ? connection : null}
                activePath={topNote?.repoPath ?? null}
                revealPath={revealPath}
                onRevealDone={() => setRevealPath(null)}
                onOpenNote={(note) => {
                  if (!notes.some((n) => n.slug === note.slug))
                    setExtraNote(note);
                  selectNote(note.slug);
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
                )}
              </div>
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
              onOpenNote={(slug, heading) =>
                heading ? handleOpenNote(slug, heading) : selectNote(slug)
              }
              onNotice={setNotice}
              onIssueChanged={handleIssueChanged}
              goGithub={() => goMode("github")}
              onOpenPending={() => setPendingTrayOpen(true)}
            />
            </Suspense>
            </div>
          )}
        </div>
          {mode === "evidence" && (
            <div ref={setEvidenceSlot} className="evidence-filter-slot" />
          )}
          {mode === "github" && (
            <div className="side-context">
              <p className="side-context-state">
                <span className={`gh-dot${connected ? " is-on" : ghStatus === "connecting" ? " is-busy" : ""}`} aria-hidden="true" />
                {connected ? `Connected to ${GH_REPO}` : ghStatus === "connecting" ? "Connecting…" : "Not connected"}
              </p>
              <button type="button" className="side-row" onClick={() => setPendingTrayOpen(true)}>
                <span>Pending changes</span><span>{pendingCount}</span>
              </button>
              <button type="button" className="side-row" onClick={() => setBasketSheetOpen(true)}>
                <span>Citation basket</span><span>{basket.items.length}</span>
              </button>
            </div>
          )}
        </aside>
  );
}
