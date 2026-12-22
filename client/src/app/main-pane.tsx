/* Main pane screen composition: Evidence home, Settings, the one
 * open note (reader or unified MDXEditor NoteEditor) and empty states. */
import { memo, Suspense } from "react";
import { NotePage } from "../features/note/note-page";
import { ErrorBoundary } from "../ui/error-boundary";
import { Button } from "../ui/primitives";
import { EvidenceHome, GithubPanel, InboxDetailPage, NoteEditor } from "./lazy-screens";
import { nextOpenIssue } from "../features/inbox/inbox-helpers";
import type { SettingsSection } from "../features/settings/settings-nav";
import { weekProgress } from "../features/review/review-state";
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

export interface MainPaneProps {
  panels: ShellPanels;
  scroll: ScrollSync;
  navSlice: NavSlice;
  vaultSlice: VaultSlice;
  reviewSlice: ReviewSlice;
  inboxSlice: InboxSlice;
  pendingSlice: PendingSlice;
  copilotSlice: CopilotSlice;
  overlays: OverlaysSlice;
  settingsSection?: SettingsSection;
  onSettingsSectionChange?: (next: SettingsSection) => void;
}

export const MainPane = memo(function MainPane({
  panels,
  scroll,
  navSlice,
  vaultSlice,
  reviewSlice,
  inboxSlice,
  pendingSlice,
  copilotSlice,
  overlays,
  settingsSection,
  onSettingsSectionChange,
}: MainPaneProps) {
  const {
    isPhone, isFullDesktop, evidenceSlot, noteSidebarSlot, editorHeaderSlot,
    closeNoteSidebar, setLeftCollapsed, setDrawerOpen, setDetailsOpen,
  } = panels;
  const { mainPaneRef, detailPaneRef, detailScrollRef } = scroll;
  const {
    mode, topEntry, topNote, selectNote, handleOpenNote, openEditor,
    setRevealPath, setNotesSegment, setMode, setLastMainMode, closeNote,
  } = navSlice;
  const { vault, effective, state, disconnect } = vaultSlice;
  const {
    connected, ghStatus, connection, vaultEntries, liveLoadedAt,
    indexedCount, ghError, ensureBody, connect, refreshLive,
    bodyLoadingPaths, bodyErrors, notes,
  } = vault;
  const { citable, searchableNotes } = effective;
  const { review, reviewComplete, advanceStudy, advanceAfterEditor } = reviewSlice;
  const { inbox, submitCapture, appendCapture, inboxDetail, openInboxDetail, closeInboxDetail } = inboxSlice;
  const { inboxIssues, refreshInbox, handleIssueChanged } = inbox;
  const { filesSync } = pendingSlice;
  const { copilot } = copilotSlice;
  const {
    evidenceVisited, editorNote, setEditorNote, setNotice, setCaptureSource,
  } = overlays;
  const showInboxDetail = Boolean(inboxDetail && mode === "inbox");

  return (
        <main
          className="main-pane"
          ref={mainPaneRef}
          onScroll={(e) => {
            if (topEntry && mode !== "github")
              detailScrollRef.current.set(topEntry.id, e.currentTarget.scrollTop);
          }}
        >
          {state && evidenceVisited && (
            <div hidden={mode !== "evidence" || Boolean(topEntry)}>
              <Suspense
                fallback={<p className="state-msg" role="status">Loading…</p>}
              >
              <EvidenceHome
                notes={notes}
                github={connected ? connection : null}
                onCapture={submitCapture}
                onNotice={setNotice}
                citable={citable}
                onOpenNote={(slug) => selectNote(slug)}
                filterSlot={isPhone ? null : evidenceSlot}
              />
              </Suspense>
            </div>
          )}
          {mode === "github" && (
            <Suspense fallback={<p className="state-msg" role="status">Loading…</p>}>
            <GithubPanel
              status={ghStatus}
              connection={connected ? connection : null}
              liveCount={vaultEntries?.length ?? null}
              indexedCount={indexedCount}
              liveLoadedAt={liveLoadedAt}
              error={ghError}
              onConnect={connect}
              onDisconnect={disconnect}
              onRefresh={refreshLive}
              copilotSettings={copilot.settings}
              onCopilotSettingsChange={copilot.setSettings}
              section={settingsSection}
              onSectionChange={onSettingsSectionChange}
            />
            </Suspense>
          )}
        {mode !== "github" && topEntry && topNote && !showInboxDetail && (
          <div
            ref={detailPaneRef}
            className="detail-pane"
          >
          <ErrorBoundary
            resetKey={String(topEntry.id)}
            onBack={closeNote}
            backLabel="Back to notes"
          >
          {editorNote && editorNote.note.repoPath === topNote.repoPath ? (() => {
            const stagedRaw = filesSync.stagedContentAt(topNote.repoPath);
            return (
              <Suspense
                fallback={<p className="state-msg" role="status">Loading editor…</p>}
              >
              <NoteEditor
                key={editorNote.note.repoPath}
                note={topNote}
                allNotes={stagedRaw !== null ? searchableNotes : notes}
                github={connected ? connection : null}
                stagedContent={stagedRaw}
                onSaveStaged={(content) =>
                  filesSync.saveStagedContent(topNote.repoPath, content)
                }
                reviewContext={editorNote.reviewContext}
                issues={inboxIssues}
                review={review}
                onNotice={setNotice}
                onClose={() => setEditorNote(null)}
                onDone={(outcome) => {
                  if (editorNote.reviewContext)
                    advanceAfterEditor(editorNote.note, outcome);
                }}
                onInboxChanged={() => void refreshInbox()}
                ensureBody={ensureBody}
                bodyLoading={bodyLoadingPaths.has(editorNote.note.repoPath)}
                initialInsert={editorNote.initialInsert ?? null}
                onOpenNote={handleOpenNote}
                headerSlot={editorHeaderSlot}
                useHeaderSlot
              />
              </Suspense>
            );
          })() : (
          <NotePage
            key={topEntry.id}
            note={topNote}
            allNotes={notes}
            github={connected ? connection : null}
            issues={inboxIssues}
            study={Boolean(topEntry.study)}
            studyProgress={
              topEntry.study
                ? weekProgress(review.state.weekSet, topNote.repoPath)
                : null
            }
            query={topEntry.query}
            heading={topEntry.heading}
            review={review}
            onEdit={openEditor}
            onCaptureSource={(note, input = "") =>
              setCaptureSource({ fixedNote: note, input, titleHint: "" })
            }
            onRevealInNotes={(note) => {
              setRevealPath(note.repoPath);
              setNotesSegment("folders");
              setMode("notes");
              setLastMainMode("notes");
              if (isFullDesktop) setLeftCollapsed(false);
              else if (isPhone) {
                closeNote();
                setDrawerOpen(false);
                setDetailsOpen(false);
              } else {
                setDetailsOpen(false);
                setDrawerOpen(true);
              }
            }}
            onOpenNote={handleOpenNote}
            onAdvance={advanceStudy}
            onNotice={setNotice}
            onInboxChanged={() => void refreshInbox()}
            onCapture={submitCapture}
            onAppendCapture={appendCapture}
            ensureBody={ensureBody}
            bodyLoading={bodyLoadingPaths.has(topNote.repoPath)}
            bodyError={bodyErrors.get(topNote.repoPath) ?? null}
            sidebarSlot={noteSidebarSlot}
            onCloseSidebar={closeNoteSidebar}
            onOpenIssue={(issue) => {
              setMode("inbox");
              setLastMainMode("inbox");
              openInboxDetail(issue);
            }}
          />
          )}
          </ErrorBoundary>
          </div>
        )}
        {showInboxDetail && inboxDetail && (
          <div ref={detailPaneRef} className="detail-pane">
          <ErrorBoundary
            resetKey={`inbox-detail-${inboxDetail.number}`}
            onBack={closeInboxDetail}
            backLabel="Back to inbox"
          >
          <Suspense fallback={<p className="state-msg" role="status">Loading…</p>}>
          <InboxDetailPage
            key={inboxDetail.number}
            issue={inboxDetail}
            notes={notes}
            github={connected ? connection : null}
            onClose={closeInboxDetail}
            onOpenNote={(slug, heading) => {
              handleOpenNote(slug, heading);
              closeInboxDetail();
            }}
            onEditNote={(note) => {
              closeInboxDetail();
              openEditor(note, false);
            }}
            onNotice={setNotice}
            onIssueChanged={handleIssueChanged}
            nextIssue={nextOpenIssue(inboxIssues, inboxDetail.number)}
            onOpenIssue={openInboxDetail}
          />
          </Suspense>
          </ErrorBoundary>
          </div>
        )}
        {topEntry && !topNote && !showInboxDetail && (
          <div className="detail-pane" role="alert">
            <p className="state-msg">
              {state
                ? "Note not found — it may be staged, renamed, or not indexed yet."
                : "Loading…"}
            </p>
            <p className="state-msg">
              <Button variant="text" type="button" onClick={closeNote}>
                Back to notes
              </Button>
            </p>
          </div>
        )}
        {!topEntry && !showInboxDetail && mode !== "evidence" && mode !== "github" && (
          <div className="detail-pane detail-empty" aria-hidden="true">
            <div className="detail-empty-inner">
              <p className="detail-empty-title">
                {mode === "study" && reviewComplete
                  ? "Done for this week."
                  : mode === "study"
                    ? "Select a note from the queue"
                  : mode === "inbox"
                    ? "Select an uncertainty or open its note"
                    : "Search or select a note"}
              </p>
              <p className="detail-empty-hint">
                ↑ ↓ moves through the list · drag the divider to resize
              </p>
            </div>
          </div>
        )}
        </main>
  );
});
