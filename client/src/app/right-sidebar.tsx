/* Right sidebar: resizer + note actions slot + Properties / Evidence /
 * Copilot / Outline / Links / Basket sections. */
import { memo, Suspense, type Dispatch, type RefObject, type SetStateAction } from "react";
import { NoteDetails } from "../features/note/note-details";
import type { ReviewStateApi } from "../features/review/review-state";
import { headingSlug } from "../markdown";
import { IconPanelRight } from "../ui/icons";
import { IconButton } from "../ui/primitives";
import { BasketPanel, CopilotPanel, NoteEvidence } from "./lazy-screens";
import { PanelResizer } from "./shell-chrome";
import {
  RIGHT_PANEL_DEFAULT, RIGHT_PANEL_MAX, RIGHT_PANEL_MIN,
  clampRightPanelWidth,
} from "./desktop-panel";
import type { CopilotSlice } from "./shell-state";
import type { CaptureInput, CaptureResult, DisplayNote, Notice } from "./types";
import type { useVaultConnection } from "./use-vault-connection";
import type { ShellPanels } from "./use-shell-panels";
import type { Mode } from "./vault-merge";

export interface RightSidebarProps {
  panels: ShellPanels;
  rightSidebarBodyRef: RefObject<HTMLDivElement | null>;
  topNote: DisplayNote;
  vault: ReturnType<typeof useVaultConnection>;
  review: ReviewStateApi;
  basketCount: number;
  copilotSlice: CopilotSlice;
  evidenceFor: string | null;
  submitCapture: (input: CaptureInput) => Promise<CaptureResult>;
  setNotice: Dispatch<SetStateAction<Notice | null>>;
  handleOpenNote: (slug: string, heading?: string) => void;
  goMode: (next: Mode) => void;
}

export const RightSidebar = memo(function RightSidebar({
  panels,
  rightSidebarBodyRef,
  topNote,
  vault,
  review,
  basketCount,
  copilotSlice,
  evidenceFor,
  submitCapture,
  setNotice,
  handleOpenNote,
  goMode,
}: RightSidebarProps) {
  const {
    isFullDesktop, detailsOpen, setDetailsOpen, toggleRight, openSections,
    toggleSection, activeDetailsTab, setActiveDetailsTab,
    setNoteSidebarSlot, rightPanelW, setRightPanelW,
    rightDragRef, handleRightPanelDrag,
  } = panels;
  const { connected, connection, bodies, notes } = vault;
  const { copilot, insertCopilotText } = copilotSlice;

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
          id="right-sidebar"
          className="right-sidebar pb-safe"
          aria-label="Note actions and details"
          inert={!isFullDesktop && !detailsOpen ? true : undefined}
        >
          <div className="side-head">
            <h2>Details &amp; actions</h2>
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
              note={topNote}
              allNotes={notes}
              raw={bodies.get(topNote.repoPath)?.raw ?? null}
              openSections={openSections}
              onToggleSection={toggleSection}
              activeTab={activeDetailsTab}
              onTabChange={setActiveDetailsTab}
              evidenceContent={
                evidenceFor === topNote.slug ? (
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
                <Suspense fallback={<p className="state-msg" role="status">Loading…</p>}>
                  <CopilotPanel
                    copilot={copilot}
                    noteTitle={topNote.title}
                    onInsert={insertCopilotText}
                    onOpenSettings={() => goMode("github")}
                  />
                </Suspense>
              }
              basketCount={basketCount}
              onOpenNote={(slug) => {
                setDetailsOpen(false);
                handleOpenNote(slug);
              }}
              onOutline={(heading) => {
                const target = document.querySelector(
                  `[data-md-heading="${headingSlug(heading)}"]`,
                );
                if (target) target.scrollIntoView({ block: "start" });
                else handleOpenNote(topNote.slug, heading);
                if (!isFullDesktop) setDetailsOpen(false);
              }}
              basketContent={
                <Suspense fallback={null}>
                  <BasketPanel
                    allNotes={notes}
                    fixedNote={topNote}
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
});
