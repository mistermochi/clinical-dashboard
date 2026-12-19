/* Main pane screen composition (moved verbatim from App.tsx,
 * tranche B): notices, Evidence home, Settings, the one open note
 * (reader or inline editor) and the empty states. */
import { Suspense } from "react";
import { NotePage } from "../features/note/note-page";
import { ErrorBoundary } from "../ui/error-boundary";
import { IconExt, IconX } from "../ui/icons";
import { Button, IconButton, Notice as NoticeBanner } from "../ui/primitives";
import { EvidenceHome, GithubPanel, UpdateEditor } from "./lazy-screens";
import type { ShellState } from "./shell-state";

export function MainPane({ shell }: { shell: ShellState }) {
  const { panels, scroll, mode, topEntry, topNote, notice, setNotice, vault, inbox, state, stateQuery, evidenceVisited, notes, submitCapture, appendCapture, setCaptureSource, citable, selectNote, copilot, disconnect, editorNote, setEditorNote, review, handleOpenNote, advanceAfterEditor, openEditor, setRevealPath, setNotesSegment, setMode, setLastMainMode, advanceStudy, closeNote, notesSegment } = shell;
  const {
    isPhone, isFullDesktop, evidenceSlot, noteSidebarSlot, closeNoteSidebar,
    setLeftCollapsed, setDrawerOpen,
  } = panels;
  const { mainPaneRef, detailPaneRef, detailScrollRef } = scroll;
  const {
    connected, ghStatus, connection, vaultEntries, liveLoadedAt,
    indexedCount, ghError, setGhError, ensureBody, connect, refreshLive,
    bodyLoadingPaths, bodyErrors,
  } = vault;
  const { inboxIssues, refreshInbox } = inbox;
  return (
        <main
          className="main-pane"
          ref={mainPaneRef}
          onScroll={(e) => {
            if (topEntry && mode !== "github")
              detailScrollRef.current.set(topEntry.id, e.currentTarget.scrollTop);
          }}
        >
        {notice && (
          <NoticeBanner role="status">
            <span>
              {notice.text}{" "}
              {notice.url && (
                <a href={notice.url} target="_blank" rel="noopener">
                  {notice.urlLabel ?? "Open"} {IconExt}
                </a>
              )}
            </span>
            <IconButton
              type="button"
             
              aria-label="Dismiss message"
              onClick={() => setNotice(null)}
            >
              {IconX}
            </IconButton>
          </NoticeBanner>
        )}
        {ghError && mode !== "github" && (
          <NoticeBanner tone="error" role="alert">
            <span>{ghError}</span>
            <IconButton
              type="button"
             
              aria-label="Dismiss error"
              onClick={() => setGhError(null)}
            >
              {IconX}
            </IconButton>
          </NoticeBanner>
        )}
        {stateQuery.isPending && <p className="state-msg">Loading…</p>}
        {stateQuery.isError && (
          <div className="state-msg">
            <p>Could not load notes.</p>
            <Button variant="text" type="button" onClick={() => stateQuery.refetch()}>
              Retry
            </Button>
          </div>
        )}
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
                onCaptureSource={() =>
                  setCaptureSource({ fixedNote: null, input: "", titleHint: "" })
                }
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
            />
            </Suspense>
          )}
        {mode !== "github" && topEntry && topNote && (
          <div
            ref={detailPaneRef}
            className="detail-pane"
          >
          <ErrorBoundary
            resetKey={String(topEntry.id)}
            onBack={closeNote}
            backLabel="Back to notes"
          >
          {editorNote && editorNote.note.repoPath === topNote.repoPath ? (
            <Suspense
              fallback={<p className="state-msg" role="status">Loading editor…</p>}
            >
            <UpdateEditor
              key={editorNote.note.repoPath}
              note={topNote}
              allNotes={notes}
              github={connected ? connection : null}
              reviewContext={editorNote.reviewContext}
              issues={inboxIssues}
              review={review}
              onNotice={setNotice}
              onClose={() => setEditorNote(null)}
              onDone={(outcome) => advanceAfterEditor(editorNote.note, outcome)}
              onInboxChanged={() => void refreshInbox()}
              ensureBody={ensureBody}
              bodyLoading={bodyLoadingPaths.has(editorNote.note.repoPath)}
              initialInsert={editorNote.initialInsert ?? null}
              onOpenNote={handleOpenNote}
            />
            </Suspense>
          ) : (
          <NotePage
            key={topEntry.id}
            note={topNote}
            allNotes={notes}
            github={connected ? connection : null}
            issues={inboxIssues}
            study={Boolean(topEntry.study)}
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
              else setDrawerOpen(true);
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
          />
          )}
          </ErrorBoundary>
          </div>
        )}
        {topEntry && !topNote && (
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
        {!topEntry && mode !== "evidence" && mode !== "github" && (
          <div className="detail-pane detail-empty" aria-hidden="true">
            <div className="detail-empty-inner">
              <p className="detail-empty-title">
                {mode === "study"
                  ? "Select a note from the queue"
                  : mode === "inbox"
                    ? "Select an uncertainty or open its note"
                    : notesSegment === "folders"
                      ? "Select a note from the folders"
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
}
