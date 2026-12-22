/* Shell panel state (moved verbatim from App.tsx, tranche B):
 * viewport breakpoints, left/right panel widths + collapse
 * persistence, overlay drawers, right-sidebar sections, focus mode
 * and panel resizing. */
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { storageGet, storageSet } from "../storage";
import {
  DETAILS_SECTIONS_STORAGE,
  parseOpenSections,
  tabForSection,
  type DetailsSection,
  type DetailsTab,
} from "../features/note/note-details";
import {
  LEFT_COLLAPSED_STORAGE,
  LEFT_PANEL_STORAGE,
  RIGHT_COLLAPSED_STORAGE,
  RIGHT_PANEL_STORAGE,
  clampLeftPanelWidth,
  clampRightPanelWidth,
  parseCollapsed,
  parseLeftPanelWidth,
  parseRightPanelWidth,
} from "./desktop-panel";

export function useShellPanels() {
  /* Redesign shell breakpoints (spec): >=1024 ribbon + both sidebars
   * (the right sidebar holds the note actions + Properties /
   * Evidence / Outline / Links / Basket sections, so it starts
   * open on desktop), 768–1023 sidebars are overlay drawers
   * (ribbon stays), <768 phone (hamburger drawer with global nav,
   * note actions in a full-page right drawer, no bottom bar).
   * `isDesktop` (>=768) keeps its old meaning for in-place
   * selection and per-pane scrolling. */
  const [viewportW, setViewportW] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth : 1280,
  );
  useEffect(() => {
    const onResize = () => setViewportW(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const isPhone = viewportW < 768;
  const isTablet = viewportW >= 768 && viewportW < 1024;
  const isFullDesktop = viewportW >= 1024;
  const isWide = viewportW >= 1280;
  const isDesktop = !isPhone;
  const [leftPanelW, setLeftPanelW] = useState(() =>
    parseLeftPanelWidth(storageGet(LEFT_PANEL_STORAGE)),
  );
  useEffect(() => {
    storageSet(LEFT_PANEL_STORAGE, String(leftPanelW));
  }, [leftPanelW]);
  const [rightPanelW, setRightPanelW] = useState(() =>
    parseRightPanelWidth(storageGet(RIGHT_PANEL_STORAGE)),
  );
  useEffect(() => {
    storageSet(RIGHT_PANEL_STORAGE, String(rightPanelW));
  }, [rightPanelW]);
  const [leftCollapsed, setLeftCollapsed] = useState(
    () => parseCollapsed(storageGet(LEFT_COLLAPSED_STORAGE)) ?? false,
  );
  const [rightCollapsed, setRightCollapsed] = useState(
    () =>
      parseCollapsed(storageGet(RIGHT_COLLAPSED_STORAGE)) ??
      !(typeof window !== "undefined" && window.innerWidth >= 1024),
  );
  /* Persist collapse choices only from a desktop viewport: a
   * phone/tablet mount derives its default from the narrow width
   * and must not store it as a desktop preference. isFullDesktop
   * is read at change time, deliberately not an effect dep, so
   * resizing into desktop does not write the phone default. */
  useEffect(() => {
    if (isFullDesktop)
      storageSet(LEFT_COLLAPSED_STORAGE, leftCollapsed ? "1" : "0");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leftCollapsed]);
  useEffect(() => {
    if (isFullDesktop)
      storageSet(RIGHT_COLLAPSED_STORAGE, rightCollapsed ? "1" : "0");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rightCollapsed]);
  /* Overlay drawers below desktop: left context + right note details. */
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [evidenceSlot, setEvidenceSlot] = useState<HTMLElement | null>(null);
  /* Right-sidebar slot the open note portals its actions into
   * (above the Properties / Evidence / Outline / Links / Basket
   * sections). */
  const [noteSidebarSlot, setNoteSidebarSlot] = useState<HTMLElement | null>(null);
  /* Single-bar header slot the active NoteEditor portals its
   * Cancel/title/Properties/Done controls into, replacing the normal
   * app header chrome while editing. */
  const [editorHeaderSlot, setEditorHeaderSlot] = useState<HTMLElement | null>(null);
  /* A choice in the note sidebar closes the overlay drawer on
   * phone/tablet so the result shows; on desktop the sidebar
   * stays beside the note. */
  const closeNoteSidebar = useCallback(() => {
    if (!isFullDesktop) setDetailsOpen(false);
  }, [isFullDesktop]);
  /* Right-sidebar sections stack (no tabs): several can stay open,
   * remembered per device. Evidence starts closed and lazy-loads
   * on first expand; once expanded it stays expanded across notes
   * so evidence keeps reading beside each note. */
  const [openSections, setOpenSections] = useState<
    ReadonlySet<DetailsSection>
  >(() => parseOpenSections(storageGet(DETAILS_SECTIONS_STORAGE)));
  const [activeDetailsTab, setActiveDetailsTab] = useState<DetailsTab>("info");
  useEffect(() => {
    storageSet(DETAILS_SECTIONS_STORAGE, JSON.stringify([...openSections]));
  }, [openSections]);
  const toggleSection = useCallback((id: DetailsSection) => {
    setOpenSections((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  const openSection = useCallback((id: DetailsSection) => {
    setOpenSections((prev) =>
      prev.has(id) ? prev : new Set(prev).add(id),
    );
  }, []);
  const leftVisible = isFullDesktop ? !leftCollapsed : drawerOpen;
  const rightVisible = isFullDesktop ? !rightCollapsed : detailsOpen;
  const toggleLeft = useCallback(() => {
    if (isFullDesktop) setLeftCollapsed((v) => !v);
    else {
      setDetailsOpen(false);
      setDrawerOpen((v) => !v);
    }
  }, [isFullDesktop]);
  const toggleRight = useCallback(() => {
    if (isFullDesktop) setRightCollapsed((v) => !v);
    else {
      setDrawerOpen(false);
      setDetailsOpen((v) => !v);
    }
  }, [isFullDesktop]);
  /** Reveal the right sidebar (uncollapse on desktop, open the
   *  drawer below it) with one section expanded and scrolled to. */
  const showSidebarSection = useCallback(
    (id: DetailsSection) => {
      openSection(id);
      setActiveDetailsTab(tabForSection(id));
      if (isFullDesktop) setRightCollapsed(false);
      else {
        setDrawerOpen(false);
        setDetailsOpen(true);
      }
      requestAnimationFrame(() =>
        document
          .querySelector(`[data-details-section="${id}"]`)
          ?.scrollIntoView({ block: "start" }),
      );
    },
    [isFullDesktop, openSection, setDrawerOpen],
  );
  const focusMode = useCallback(() => {
    if (leftVisible || rightVisible) {
      if (isFullDesktop) {
        setLeftCollapsed(true);
        setRightCollapsed(true);
      }
      setDrawerOpen(false);
      setDetailsOpen(false);
    } else if (isFullDesktop) {
      setLeftCollapsed(false);
      setRightCollapsed(false);
    } else {
      setDrawerOpen(true);
    }
  }, [isFullDesktop, leftVisible, rightVisible]);
  const listDetailRef = useRef<HTMLDivElement>(null);
  const panelDragRef = useRef(false);
const handlePanelDrag = useCallback(
  (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!panelDragRef.current) return;
    const rect = listDetailRef.current?.getBoundingClientRect();
    if (rect) setLeftPanelW(clampLeftPanelWidth(e.clientX - rect.left));
  },
  [],
);
const rightDragRef = useRef(false);
const handleRightPanelDrag = useCallback(
  (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!rightDragRef.current) return;
    const rect = listDetailRef.current?.getBoundingClientRect();
    if (rect) setRightPanelW(clampRightPanelWidth(rect.right - e.clientX));
  },
  [],
);
  return {
    viewportW, isPhone, isTablet, isFullDesktop, isWide, isDesktop,
    leftPanelW, setLeftPanelW, rightPanelW, setRightPanelW,
    leftCollapsed, setLeftCollapsed, rightCollapsed, setRightCollapsed,
    drawerOpen, setDrawerOpen, detailsOpen, setDetailsOpen,
    evidenceSlot, setEvidenceSlot, noteSidebarSlot, setNoteSidebarSlot,
    editorHeaderSlot, setEditorHeaderSlot,
    closeNoteSidebar, openSections, toggleSection, openSection,
    activeDetailsTab, setActiveDetailsTab,
    leftVisible, rightVisible, toggleLeft, toggleRight,
    showSidebarSection, focusMode,
    listDetailRef, panelDragRef, rightDragRef,
    handlePanelDrag, handleRightPanelDrag,
  };
}
export type ShellPanels = ReturnType<typeof useShellPanels>;
