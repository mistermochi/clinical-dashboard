/* Shell composition (refactor Pass 2 + tranche B): navigation, vault,
 * inbox and capture state live in app/ hooks; shell chrome, overlays
 * and per-mode screens live in app/ components; feature screens live
 * in features/. App wires hooks to screens. */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useServerState } from "./app/server-state";
import { GH_REPO } from "./github";
import {
  type DisplayNote,
  type Notice,
  type Outcome,
} from "./app/types";
import { resolveTopNote } from "./app/resolve-top-note";
import { useNoteStack } from "./app/use-note-stack";
import { useVaultConnection } from "./app/use-vault-connection";
import { overlayStagedNotes } from "./app/vault-merge";
import { VaultImageProvider } from "./vault-image";
import { useInboxSync } from "./app/use-inbox-sync";
import { useCapture } from "./app/use-capture";
import { studyBatches } from "./features/study/batches";
import { scoreQueue } from "./features/review/queue";
import {
  advanceDecision,
  useReviewState,
  type ReviewOutcome,
} from "./features/review/review-state";
import { useReviewSync } from "./app/use-review-sync";
import { useFilesSync } from "./app/use-files-sync";
import type { InsertMode } from "./lib/openrouter";
import { useCopilot } from "./features/copilot/use-copilot";
import { useBasket } from "./features/evidence/basket-store";
import { usePendingTray } from "./app/use-pending-tray";
import { useShellOverlays } from "./app/use-shell-overlays";
import { STORAGE_KEYS, storageGet, storageSet } from "./storage";
import {
  LEFT_PANEL_DEFAULT,
  LEFT_PANEL_MAX,
  LEFT_PANEL_MIN,
  clampLeftPanelWidth,
} from "./app/desktop-panel";
import { AppDrawerNav, AppRibbon, AppShell } from "./ui/app-shell";
import { useModalTrap } from "./ui/primitives";
import { useShellPanels } from "./app/use-shell-panels";
import { useRouteSync } from "./app/use-route-sync";
import { useScrollSync } from "./app/use-scroll-sync";
import { useAppKeyboard } from "./app/use-app-keyboard";
import { buildNavItems, PanelResizer, ShellHeader, ShellStatusBar } from "./app/shell-chrome";
import { ShellOverlays } from "./app/overlays";
import { ShellAlerts } from "./app/shell-alerts";
import { LeftPanel } from "./app/left-panel";
import { MainPane } from "./app/main-pane";
import { RightSidebar } from "./app/right-sidebar";
import type { ShellState } from "./app/shell-state";

export function App() {

  const nav = useNoteStack();
  const { mode, setMode, lastMainMode, setLastMainMode, batchIdx, setBatchIdx, noteStack, setNoteStack, canGoBack, quickAdd, setQuickAdd, stackIdRef, goMode, openNote, openListNote, reconcileNote, backNote, closeNote } = nav;
  const stateQuery = useServerState();
  const state = stateQuery.data;
  const [notice, setNotice] = useState<Notice | null>(null);
  const vault = useVaultConnection({ state, goMode });
  const { ghStatus, connection, connectionRef, vaultAssets, vaultFiles, bodies, treeFailed, ensureBody, refreshLive, notes, indexedCount, connected } = vault;
  const inbox = useInboxSync({ state, connected, connection, connectionRef, setNotice });
  const { inboxIssues, inboxLoading, queuedCaptures, refreshInbox, clearInbox } = inbox;
  const { submitCapture, appendCapture, submitSearchMiss } = useCapture({ connected, connection, inboxIssues, refreshInbox, setNotice });
  const review = useReviewState();
  const reviewSync = useReviewSync({
    state,
    connected,
    connection,
    connectionRef,
    review,
    setNotice,
  });
  /* Derived vault arrays, memoised on their real inputs: fresh array
   * identities on every App render (a notice, a menu, a tab switch)
   * used to invalidate the Files link-plan and Evidence cited-source
   * memos downstream, re-scanning every loaded body each time. */
  const fallbackFiles = useMemo(
    () =>
      notes.map((n) => ({
        path: n.repoPath,
        sha: n.sha ?? "",
        size: 0,
      })),
    [notes],
  );
  const scanBodies = useMemo(
    () =>
      [...bodies.values()].map((n) => ({
        path: n.repoPath,
        text: n.raw,
        sha: n.sha,
      })),
    [bodies],
  );
  const citable = useMemo(
    () =>
      notes.map((n) => ({
        slug: n.slug,
        title: n.title,
        repoPath: n.repoPath,
        text: bodies.get(n.repoPath)?.raw ?? n.body ?? null,
      })),
    [notes, bodies],
  );
  const filesSync = useFilesSync({
    state,
    connected,
    connection,
    connectionRef,
    vaultFiles,
    fallbackFiles,
    bodies: scanBodies,
    review,
    setNotice,
    onVaultMoved: refreshLive,
  });
  // A note opened from Files outside clinical/ is not in the notes
  // index; it rides the reading stack as an extra shell whose body
  // joins from the vault body cache once fetched.
  const [extraNote, setExtraNote] = useState<DisplayNote | null>(null);
  const [revealPath, setRevealPath] = useState<string | null>(null);
  /* One-shot intent for the Notes Folders segment (open staged
   * Review). Files consumes and clears it, so returning later does
   * not reopen anything. */
  const [filesIntent, setFilesIntent] = useState<"review" | null>(null);
  /* Notes = Search | Folders, one tab. The last segment persists on
   * the device; both segments stay mounted once Notes has been
   * visited, so search text, filters and tree state survive segment
   * and tab switches. */
  const [notesSegment, setNotesSegmentState] = useState<"search" | "folders">(
    () =>
      storageGet(STORAGE_KEYS.notesSegment) === "folders"
        ? "folders"
        : "search",
  );
  const {
    captureSource,
    setCaptureSource,
    quickAddMenu,
    setQuickAddMenu,
    statusSheetOpen,
    setStatusSheetOpen,
    pendingTrayOpen,
    setPendingTrayOpen,
    basketSheetOpen,
    setBasketSheetOpen,
    mergeSheetOpen,
    setMergeSheetOpen,
    editorNote,
    setEditorNote,
    inboxDetail,
    setInboxDetail,
    openInboxDetail,
    closeInboxDetail,
    notesVisited,
    studyVisited,
    inboxVisited,
    evidenceVisited,
    foldersVisited,
  } = useShellOverlays(mode, notesSegment);

  const panels = useShellPanels();
  const {
    isPhone, isTablet, isFullDesktop, isWide, isDesktop,
    leftPanelW, setLeftPanelW, rightPanelW,
    leftCollapsed, rightCollapsed,
    drawerOpen, setDrawerOpen, detailsOpen, setDetailsOpen,
    openSections, rightVisible,
    listDetailRef, panelDragRef, handlePanelDrag,
  } = panels;

  /* Phone/tablet drawers are modal while open (UX audit P0-3): Tab
   * stays inside, Escape closes, body scroll locks. No initial-focus
   * steal or restore — picking a note navigates, focus follows that.
   * Sheets opened over a drawer stack above it in the same trap. */
  const drawerRef = useRef<HTMLElement | null>(null);
  const drawerActive = !isFullDesktop && (drawerOpen || detailsOpen);
  useEffect(() => {
    drawerRef.current = drawerActive
      ? document.querySelector<HTMLElement>(
          detailsOpen
            ? ".right-sidebar"
            : isPhone
              ? ".mobile-nav-drawer"
              : ".left-sidebar",
        )
      : null;
  }, [drawerActive, detailsOpen, isPhone]);
  useModalTrap({
    active: drawerActive,
    containerRef: drawerRef,
    onClose: () => {
      setDrawerOpen(false);
      setDetailsOpen(false);
    },
    inert: false,
    initialFocus: false,
    restoreFocus: false,
  });

  const setNotesSegment = useCallback((segment: "search" | "folders") => {
    setNotesSegmentState(segment);
    storageSet(STORAGE_KEYS.notesSegment, segment);
  }, []);
  const chooseNotesSegment = useCallback(
    (segment: "search" | "folders") => {
      if (segment !== notesSegment) window.scrollTo({ top: 0 });
      setNotesSegment(segment);
    },
    [notesSegment, setNotesSegment],
  );
  /** Enter Notes, optionally on a named segment (reveal, +, tray). */
  const goNotes = useCallback(
    (segment?: "search" | "folders") => {
      if (segment) setNotesSegment(segment);
      goMode("notes");
    },
    [goMode, setNotesSegment],
  );
  /* Notes hidden by a staged/committed trash op drop out of Search
   * and the review queue before the PR merges (the note page itself
   * still resolves, so trashing the open note does not strand it). */
  const visibleNotes = useMemo(
    () => notes.filter((n) => !filesSync.trashedPaths.has(n.repoPath)),
    [notes, filesSync.trashedPaths],
  );
  const searchableNotes = useMemo(
    () =>
      overlayStagedNotes(
        notes,
        filesSync.overlayFiles,
        filesSync.allOps,
        filesSync.trashedPaths,
      ),
    [notes, filesSync.overlayFiles, filesSync.allOps, filesSync.trashedPaths],
  );
  const queueEntries = useMemo(() => {
    const searchMisses = [
      ...(inboxIssues ?? [])
        .filter((i) => i.state === "open" && i.kind === "search-miss")
        .map((i) => i.title.replace(/^Search miss:\s*/i, "")),
      ...(state?.pending ?? [])
        .filter((p) => p.kind === "search_miss")
        .map((p) =>
          typeof p.detail.query === "string" ? p.detail.query : p.noteTitle,
        ),
    ];
    const queuedByPath = new Map<string, number>();
    for (const q of queuedCaptures) {
      if (q.draft.notePath)
        queuedByPath.set(q.draft.notePath, (queuedByPath.get(q.draft.notePath) ?? 0) + 1);
    }
    return scoreQueue(visibleNotes, { issues: inboxIssues, searchMisses, queuedByPath });
  }, [visibleNotes, inboxIssues, state, queuedCaptures]);
  useEffect(() => {
    if (!state || !queueEntries.length) return;
    const indexingComplete =
      !vault.indexing &&
      (!vault.vaultEntries || indexedCount >= vault.vaultEntries.length);
    review.ensureWeek(queueEntries, indexingComplete);
    // ensureWeek is stable; queueEntries identity drives re-checks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, queueEntries, vault.indexing, vault.vaultEntries, indexedCount]);
  const openEditor = useCallback(
    (note: DisplayNote, reviewContext: boolean) => {
      // Inline edit lives in the note pane for both ordinary and
      // staged notes: open the note first when Edit was tapped from a
      // list (Review queue, Files tree menu, tray).
      if (noteStack[0]?.slug !== note.slug)
        openListNote(note.slug, { study: reviewContext });
      setEditorNote({ note, reviewContext });
    },
    [noteStack, openListNote],
  );
  const disconnect = useCallback(() => {
    vault.disconnect();
    clearInbox();
    setNotice({ text: "Disconnected." });
  }, [vault, clearInbox]);

const batches = useMemo(() => studyBatches(visibleNotes), [visibleNotes]);
const topEntry = noteStack[noteStack.length - 1];
const topNote = resolveTopNote({
  topSlug: topEntry?.slug,
  searchableNotes,
  notes,
  extraNote,
  stagedContentAt: filesSync.stagedContentAt,
  bodies,
});

  useRouteSync({
    mode, setMode, setLastMainMode, reconcileNote, closeNote,
    topSlug: topEntry?.slug ?? null,
  });

const studyRemaining = review.weekRemaining;
/* Set when a week session exhausts its set: Review home shows the
 * completion state instead of silently advancing elsewhere. */
const [reviewComplete, setReviewComplete] = useState(false);
/* Per-note Evidence lazy latch: the sidebar Evidence section mounts
 * only once it is expanded AND the sidebar is actually visible for
 * this note — opening notes never pays the evidence cost. Once
 * mounted it stays mounted for that note (search state survives
 * collapsing the section or sidebar); switching notes remounts
 * fresh, exactly as opening the old Evidence view did. */
const [evidenceFor, setEvidenceFor] = useState<string | null>(null);
const topSlug = topNote?.slug;
useEffect(() => {
  if (topSlug && openSections.has("evidence") && rightVisible)
    setEvidenceFor(topSlug);
}, [topSlug, openSections, rightVisible]);
/* The one pending count (status pill + Pending tray): everything
 * waiting on the user, counted once — staged file changes, editor
 * drafts, basket picks and queued actions (see pending.ts for the
 * definition shown in the tray). No other badge counts pending. */
const basket = useBasket();
/* Copilot Phase 1: chat state lives in the shell (per-note threads
 * survive sidebar collapse / drawer close / note switches). */
const copilot = useCopilot({
  note: topNote ?? null,
  allNotes: notes,
  basketItems: basket.items,
});
/* Opening Copilot loads the full note body so the Note chip can
 * send the full live note text. */
useEffect(() => {
  if (topNote && openSections.has("copilot") && rightVisible)
    ensureBody(topNote);
  // ensureBody identity is stable enough; topNote drives this.
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, [topSlug, openSections, rightVisible]);
const insertCopilotText = useCallback(
  (mode: InsertMode, text: string) => {
    if (!topNote) return;
    const content = filesSync.stagedContentAt(topNote.repoPath);
    if (content !== null) {
      setNotice({
        text: "This note has staged file changes — open it from Files to edit, or copy the Copilot text instead.",
      });
      return;
    }
    setDetailsOpen(false);
    setEditorNote({
      note: topNote,
      reviewContext: false,
      initialInsert: { mode, text },
    });
  },
  [topNote, filesSync],
);
const {
  pendingDrafts,
  pendingModel,
  pendingCount,
  pendingUpdatePaths,
  openDraftFromTray,
  handlePendingAction,
  handlePendingDiscard,
} = usePendingTray({
  notes,
  state,
  connected,
  filesSync,
  reviewSync,
  basket,
  pendingTrayOpen,
  hasEditor: Boolean(editorNote),
  setPendingTrayOpen,
  setMergeSheetOpen,
  setBasketSheetOpen,
  setFilesIntent,
  setRevealPath,
  setNotice,
  openEditor,
  goMode,
  goNotes,
  refreshInbox,
});
/* Stable so memoised markdown in the note page is not invalidated
 * by a fresh callback identity on every App render. */
const handleOpenNote = useCallback(
  (slug: string, heading?: string) => {
    setReviewComplete(false);
    setDrawerOpen(false);
    setDetailsOpen(false);
    openNote(slug, { heading });
  },
  [openNote],
);

/** List selection. Exactly one note is ever open: selection replaces
 *  the main pane in place on tablet/desktop and replaces the full-page
 *  note on phone. Wikilinks replace too, keeping Back history only. */
const selectNote = useCallback(
  (
    slug: string,
    opts?: {
      query?: string;
      study?: boolean;
      evidence?: boolean;
    },
  ) => {
    setReviewComplete(false);
    setDrawerOpen(false);
    if (isPhone)
      (document.activeElement as HTMLElement | null)?.blur?.();
    if (
      topEntry?.slug === slug &&
      topEntry.query === opts?.query &&
      Boolean(topEntry.evidence) === Boolean(opts?.evidence) &&
      Boolean(topEntry.study) === Boolean(opts?.study)
    )
      return;
    /* List selection resets Back history on phone and desktop
       alike: Back returns to the list, not a previous note. */
    openListNote(slug, opts);
  },
  [isPhone, openListNote, topEntry],
);


  const scroll = useScrollSync({
    mode, topEntry, isDesktop, revealPath, notesSegment,
  });


/** Review outcome saved: next pending note this week, else the
 *  session ends on the completion state. Pilot-batch advance only
 *  for a batch note outside the week set — never a silent
 *  fall-through when the week runs out (audit P0-6). */
const advanceStudy = useCallback(
  (note: DisplayNote, outcome: Outcome) => {
    const batch = batches[batchIdx];
    const decision = advanceDecision({
      weekSet: review.state.weekSet,
      batchItems: (batch?.items ?? []).map((n) =>
        n.slug === note.slug ? { ...n, outcome } : n,
      ),
      notePath: note.repoPath,
      noteSlug: note.slug,
    });
    const nextSlug =
      decision.kind === "next-week"
        ? notes.find((n) => n.repoPath === decision.path)?.slug
        : decision.kind === "next-batch"
          ? decision.slug
          : undefined;
    if (nextSlug) {
      setReviewComplete(false);
      setNoteStack((prev) =>
        prev.map((entry, i) =>
          i === prev.length - 1
            ? { ...entry, id: ++stackIdRef.current, slug: nextSlug, heading: undefined, query: undefined, evidence: undefined, scrollY: 0 }
            : entry,
        ),
      );
      requestAnimationFrame(() => window.scrollTo({ top: 0 }));
    } else {
      setReviewComplete(decision.kind === "week-complete");
      setNoteStack([]);
      setMode("study");
      setLastMainMode("study");
      requestAnimationFrame(() => window.scrollTo({ top: 0 }));
    }
  },
  [batches, batchIdx, notes, review.state.weekSet, setNoteStack, stackIdRef],
);

const advanceAfterEditor = useCallback(
  (note: DisplayNote, outcome: ReviewOutcome) => {
    if (!topEntry?.study) return;
    advanceStudy(
      note,
      outcome === "updated" || outcome === "no-change"
        ? "done"
        : outcome === "needs-work"
          ? "needs_update"
          : outcome,
    );
  },
  [advanceStudy, topEntry],
);

const headerTitle =
  topNote && mode !== "github" && isPhone
    ? topNote.title
  : mode === "study"
    ? "Review"
    : mode === "notes"
      ? "Notes"
      : mode === "evidence"
        ? "Evidence"
      : mode === "inbox"
        ? "Inbox"
        : "GitHub";
const refreshing = ghStatus === "connecting" || inboxLoading;


  const { navItems, addItem, settingsItem } = buildNavItems({
    mode,
    hasNote: Boolean(topEntry),
    studyRemaining,
    quickAddMenu,
    connected,
    panels,
    goMode,
    goNotes,
    refreshInbox,
    setQuickAddMenu,
  });

const wordCount = topNote
  ? (topNote.body ?? "")
      .split(/\s+/)
      .filter(Boolean).length
  : 0;

  useAppKeyboard({
    quickAddMenu, setQuickAddMenu, statusSheetOpen, setStatusSheetOpen, panels,
  });

  const imageContext = useMemo(
    () => ({
      assets: vaultAssets,
      connection,
      indexUnavailable: treeFailed,
    }),
    [vaultAssets, connection, treeFailed],
  );


  const statusLabel = connected
    ? `Status, connected to ${GH_REPO}${pendingCount > 0 ? `, ${pendingCount} pending` : ""}`
    : ghStatus === "connecting"
      ? `Status, connecting to GitHub${pendingCount > 0 ? `, ${pendingCount} pending` : ""}`
      : `Status, not connected to GitHub${pendingCount > 0 ? `, ${pendingCount} pending` : ""}`;

  const shell: ShellState = {
    panels, scroll, vault, inbox, filesSync, reviewSync, review, basket,
    copilot, stateQuery, state, mode, lastMainMode, topEntry, topNote,
    canGoBack, reviewComplete, notes, visibleNotes, searchableNotes, notice, setNotice, pendingCount,
    pendingModel, pendingDrafts, pendingUpdatePaths, queueEntries, batches,
    batchIdx, setBatchIdx, notesVisited, foldersVisited, evidenceVisited,
    studyVisited, inboxVisited,
    notesSegment, chooseNotesSegment, setNotesSegment, revealPath,
    setRevealPath, filesIntent, setFilesIntent, setExtraNote, captureSource,
    setCaptureSource, editorNote, setEditorNote,
    inboxDetail, setInboxDetail, openInboxDetail, closeInboxDetail,
    mergeSheetOpen, setMergeSheetOpen, quickAddMenu, setQuickAddMenu,
    statusSheetOpen, setStatusSheetOpen, pendingTrayOpen, setPendingTrayOpen,
    basketSheetOpen, setBasketSheetOpen, quickAdd, setQuickAdd, evidenceFor,
    citable, scanBodies, headerTitle, statusLabel, wordCount, refreshing,
    navItems, addItem, settingsItem, goMode, goNotes, setMode,
    setLastMainMode, selectNote, handleOpenNote, openEditor, disconnect,
    advanceStudy, advanceAfterEditor, insertCopilotText, handlePendingAction,
    handlePendingDiscard, openDraftFromTray, submitCapture, appendCapture,
    submitSearchMiss, closeNote, backNote,
  };
  return (
    <VaultImageProvider value={imageContext}>
    <AppShell
      className={`${isPhone ? "is-phone" : isTablet ? "is-tablet" : "is-desktop"} mode-${mode}${isWide ? " is-wide" : ""}${topEntry ? " has-note" : ""}${drawerOpen ? " drawer-open" : ""}${detailsOpen ? " details-open" : ""}`}
      ribbon={<AppRibbon items={navItems} addItem={addItem} settingsItem={settingsItem} />}
      header={<ShellHeader shell={shell} />}
      alerts={<ShellAlerts shell={shell} />}
      statusbar={!isPhone ? <ShellStatusBar shell={shell} /> : null}
      overlay={<ShellOverlays shell={shell} />}
    >
      <div
        ref={listDetailRef}
        className={`workspace${leftCollapsed && isFullDesktop ? " left-collapsed" : ""}${(rightCollapsed || !topNote || mode === "github") && isFullDesktop ? " right-collapsed" : ""}`}
        style={{ "--left-panel-w": `${leftPanelW}px`, "--right-panel-w": `${rightPanelW}px` } as CSSProperties}
      >
        {isPhone && (
          <div id="mobile-nav-drawer" className="mobile-nav-drawer">
            <AppDrawerNav
              items={[...navItems, addItem, settingsItem]}
              onItem={(item) => {
                if (item.id === "add") setDrawerOpen(false);
                item.onClick();
              }}
            />
          </div>
        )}
        {(drawerOpen || (detailsOpen && !isPhone)) && !isFullDesktop && (
          <button
            type="button"
            className="drawer-scrim"
            aria-label="Close panel"
            onClick={() => { setDrawerOpen(false); setDetailsOpen(false); }}
          />
        )}
        <LeftPanel shell={shell} />
        <PanelResizer
          side="left"
          value={leftPanelW}
          min={LEFT_PANEL_MIN}
          max={LEFT_PANEL_MAX}
          defaultValue={LEFT_PANEL_DEFAULT}
          clamp={clampLeftPanelWidth}
          onChange={setLeftPanelW}
          dragRef={panelDragRef}
          onDragMove={handlePanelDrag}
        />
        <MainPane shell={shell} />
        {topNote && mode !== "github" && <RightSidebar shell={shell} />}
      </div>
    </AppShell>
    </VaultImageProvider>
  );
}
