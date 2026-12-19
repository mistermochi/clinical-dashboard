/* Right sidebar (moved verbatim from App.tsx, tranche B): resizer +
 * note actions slot + Properties / Evidence / Copilot / Outline /
 * Links / Basket sections, in that order. Rendered only with an
 * open note outside Settings (caller gates). */
import { Suspense } from "react";
import { NoteDetails } from "../features/note/note-details";
import { headingSlug } from "../markdown";
import { IconPanelRight } from "../ui/icons";
import { IconButton } from "../ui/primitives";
import { BasketPanel, CopilotPanel, NoteEvidence } from "./lazy-screens";
import { PanelResizer } from "./shell-chrome";
import {
  RIGHT_PANEL_DEFAULT, RIGHT_PANEL_MAX, RIGHT_PANEL_MIN,
  clampRightPanelWidth,
} from "./desktop-panel";
import type { ShellState } from "./shell-state";

export function RightSidebar({ shell }: { shell: ShellState }) {
  const { panels, scroll, topNote, notes, vault, evidenceFor, review, submitCapture, setNotice, copilot, insertCopilotText, basket, pendingCount, setPendingTrayOpen, handleOpenNote } = shell;
  if (!topNote) return null; // caller gates on an open note
  const {
    isFullDesktop, detailsOpen, setDetailsOpen, toggleRight, openSections,
    toggleSection, setNoteSidebarSlot, rightPanelW, setRightPanelW,
    rightDragRef, handleRightPanelDrag,
  } = panels;
  const { rightSidebarBodyRef } = scroll;
  const { connected, connection, bodies } = vault;
  return (
    <>
        <PanelResizer
          side="right"
          value={rightPanelW}
          min={RIGHT_PANEL_MIN}
          max={RIGHT_PANEL_MAX}
          defaultValue={RIGHT_PANEL_DEFAULT}
          clamp={clampRightPanelWidth}
          onChange={setRightPanelW}
          dragRef={rightDragRef}
          onDragMove={handleRightPanelDrag}
        />
        <aside
          className="right-sidebar pb-safe"
          aria-label="Note actions and details"
          inert={!isFullDesktop && !detailsOpen ? true : undefined}
        >
          <div className="side-head">
            <h2>{topNote ? "Note actions" : "Note details"}</h2>
            <IconButton
              type="button"
              aria-label={isFullDesktop ? "Collapse right panel" : "Close note actions"}
              onClick={toggleRight}
            >
              {IconPanelRight}
            </IconButton>
          </div>
          <div className="right-sidebar-body" ref={rightSidebarBodyRef}>
            <div ref={setNoteSidebarSlot} className="note-sidebar-slot" />
            <NoteDetails
              note={topNote ?? null}
              allNotes={notes}
              raw={topNote ? (bodies.get(topNote.repoPath)?.raw ?? null) : null}
              openSections={openSections}
              onToggleSection={toggleSection}
              evidenceContent={
                topNote && evidenceFor === topNote.slug ? (
                  <NoteEvidence
                    key={topNote.slug}
                    note={topNote}
                    allNotes={notes}
                    github={connected ? connection : null}
                    review={review}
                    onCapture={submitCapture}
                    onNotice={setNotice}
                  />
                ) : (
                  <p className="side-empty" role="status">
                    Loading…
                  </p>
                )
              }
              copilotContent={
                topNote ? (
                  <Suspense fallback={<p className="state-msg" role="status">Loading…</p>}>
                  <CopilotPanel
                    copilot={copilot}
                    noteTitle={topNote.title}
                    onInsert={insertCopilotText}
                  />
                  </Suspense>
                ) : null
              }
              basketCount={basket.items.length}
              pendingCount={pendingCount}
              onOpenPending={() => setPendingTrayOpen(true)}
              onOpenNote={(slug) => {
                setDetailsOpen(false);
                handleOpenNote(slug);
              }}
              onOutline={(heading) => {
                const target = document.querySelector(
                  `[data-md-heading="${headingSlug(heading)}"]`,
                );
                if (target) target.scrollIntoView({ block: "start" });
                else if (topNote) handleOpenNote(topNote.slug, heading);
                if (!isFullDesktop) setDetailsOpen(false);
              }}
              basketContent={
                <Suspense fallback={null}>
                  <BasketPanel
                    allNotes={notes}
                    fixedNote={topNote ?? null}
                    github={connected ? connection : null}
                    onNotice={setNotice}
                  />
                </Suspense>
              }
            />
          </div>
        </aside>
    </>
  );
}
