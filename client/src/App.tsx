/* Shell composition: composes domain hooks into memoised per-domain slices
 * (vault, review, inbox, pending, nav, copilot, overlays) and passes each
 * pane only the narrow slices it reads. */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { GH_REPO } from "./github/base";
import type { InboxIssue } from "./github/inbox";
import type { InsertMode } from "./lib/openrouter";
import { STORAGE_KEYS, storageGet, storageSet } from "./storage";
import { VaultImageProvider } from "./vault-image";
import { useCopilot } from "./features/copilot/use-copilot";
import { useBasket } from "./features/evidence/basket-store";
import { useStagedFiles } from "./features/files/staged";
import { scoreQueue } from "./features/review/queue";
import {
  advanceDecision,
  useReviewState,
  type ReviewOutcome,
} from "./features/review/review-state";
import { studyBatches } from "./features/study/batches";
import { AppDrawerNav, AppRibbon, AppShell } from "./ui/app-shell";
import { useModalTrap } from "./ui/primitives";
import {
  LEFT_PANEL_DEFAULT,
  LEFT_PANEL_MAX,
  LEFT_PANEL_MIN,
  clampLeftPanelWidth,
} from "./app/desktop-panel";
import { useEffectiveVault } from "./app/effective-vault";
import { LeftPanel } from "./app/left-panel";
import { MainPane } from "./app/main-pane";
import { ShellOverlays } from "./app/overlays";
import { RightSidebar } from "./app/right-sidebar";
import { useServerState } from "./app/server-state";
import type { SettingsSection } from "./features/settings/settings-nav";
import { ShellAlerts } from "./app/shell-alerts";
import { buildNavItems, PanelResizer, ShellHeader, ShellStatusBar } from "./app/shell-chrome";
import type {
  CopilotSlice,
  InboxSlice,
  NavSlice,
  OverlaysSlice,
  PendingSlice,
  ReviewSlice,
  VaultSlice,
} from "./app/shell-state";
import type { DisplayNote, Notice, Outcome } from "./app/types";
import { useAppKeyboard } from "./app/use-app-keyboard";
import { useCapture } from "./app/use-capture";
import { useFilesSync } from "./app/use-files-sync";
import { useInboxSync } from "./app/use-inbox-sync";
import { useNoteStack } from "./app/use-note-stack";
import { usePendingTray } from "./app/use-pending-tray";
import { useReviewSync } from "./app/use-review-sync";
import { useRouteSync } from "./app/use-route-sync";
import { useScrollSync } from "./app/use-scroll-sync";
import { useShellOverlays } from "./app/use-shell-overlays";
import { useShellPanels } from "./app/use-shell-panels";
import { useVaultConnection } from "./app/use-vault-connection";

export function App() {
  const nav = useNoteStack();
  const {
    mode, setMode, lastMainMode, setLastMainMode, batchIdx, setBatchIdx,
    noteStack, setNoteStack, canGoBack, quickAdd, setQuickAdd, stackIdRef,
    goMode, openNote, openListNote, reconcileNote, backNote, closeNote,
  } = nav;

  const stateQuery = useServerState();
  const state = stateQuery.data;
  const [notice, setNotice] = useState<Notice | null>(null);

  const vault = useVaultConnection({ state, goMode });
  const {
    ghStatus, connection, connectionRef, vaultAssets, vaultFiles, bodies,
    treeFailed, ensureBody, refreshLive, notes, indexedCount, connected,
  } = vault;

  const inbox = useInboxSync({ state, connected, connection, connectionRef, setNotice });
  const { inboxIssues, inboxLoading, queuedCaptures, refreshInbox, clearInbox } = inbox;
  const { submitCapture, appendCapture, submitSearchMiss } = useCapture({
    connected, connection, inboxIssues, refreshInbox, setNotice,
  });

  const review = useReviewState();
  const reviewSync = useReviewSync({
    state, connected, connection, connectionRef, review, setNotice,
  });

  const [extraNote, setExtraNote] = useState<DisplayNote | null>(null);
  const [revealPath, setRevealPath] = useState<string | null>(null);
  const [filesIntent, setFilesIntent] = useState<"review" | null>(null);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>("github");
  const [notesSegment, setNotesSegmentState] = useState<"search" | "folders">(
    () => (storageGet(STORAGE_KEYS.notesSegment) === "folders" ? "folders" : "search"),
  );

  // Single staged-ops store + single memoised effective-vault selector layer
  const staged = useStagedFiles();
  const effective = useEffectiveVault({
    notes,
    vaultFiles,
    bodies,
    stagedState: staged.state,
    extraNote,
  });
  const filesSync = useFilesSync({
    state,
    connected,
    connection,
    connectionRef,
    vaultFiles,
    staged,
    effective,
    review,
    setNotice,
    onVaultMoved: refreshLive,
  });

  const {
    captureSource, setCaptureSource, quickAddMenu, setQuickAddMenu,
    statusSheetOpen, setStatusSheetOpen, pendingTrayOpen, setPendingTrayOpen,
    basketSheetOpen, setBasketSheetOpen, mergeSheetOpen, setMergeSheetOpen,
    editorNote, setEditorNote, inboxDetail, openInboxDetail, closeInboxDetail,
    notesVisited, studyVisited, inboxVisited, evidenceVisited, foldersVisited,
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
  const goNotes = useCallback(
    (segment?: "search" | "folders") => {
      if (segment) setNotesSegment(segment);
      goMode("notes");
    },
    [goMode, setNotesSegment],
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
    return scoreQueue(effective.visibleNotes, { issues: inboxIssues, searchMisses, queuedByPath });
  }, [effective.visibleNotes, inboxIssues, state, queuedCaptures]);

  useEffect(() => {
    if (!state || !queueEntries.length) return;
    const indexingComplete =
      !vault.indexing &&
      (!vault.vaultEntries || indexedCount >= vault.vaultEntries.length);
    review.ensureWeek(queueEntries, indexingComplete);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, queueEntries, vault.indexing, vault.vaultEntries, indexedCount]);

  const openEditor = useCallback(
    (note: DisplayNote, reviewContext: boolean) => {
      if (noteStack[0]?.slug !== note.slug)
        openListNote(note.slug, { study: reviewContext });
      setEditorNote({ note, reviewContext });
    },
    [noteStack, openListNote, setEditorNote],
  );
  const disconnect = useCallback(() => {
    vault.disconnect();
    clearInbox();
    setNotice({ text: "Disconnected." });
  }, [vault, clearInbox]);

  const batches = useMemo(
    () => studyBatches(effective.visibleNotes),
    [effective.visibleNotes],
  );
  const topEntry = noteStack[noteStack.length - 1];
  const topNote = useMemo(
    () => effective.resolveTopNote(topEntry?.slug),
    [effective, topEntry?.slug],
  );

  useRouteSync({
    mode, setMode, setLastMainMode, reconcileNote, closeNote,
    topSlug: topEntry?.slug ?? null,
  });

  const studyRemaining = review.weekRemaining;
  const [reviewComplete, setReviewComplete] = useState(false);
  const [evidenceFor, setEvidenceFor] = useState<string | null>(null);
  const topSlug = topNote?.slug;
  useEffect(() => {
    if (topSlug && openSections.has("evidence") && rightVisible)
      setEvidenceFor(topSlug);
  }, [topSlug, openSections, rightVisible]);

  const basket = useBasket();
  const copilot = useCopilot({
    note: topNote ?? null,
    allNotes: notes,
    basketItems: basket.items,
  });
  useEffect(() => {
    if (topNote && openSections.has("copilot") && rightVisible)
      ensureBody(topNote);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topSlug, openSections, rightVisible]);

  const insertCopilotText = useCallback(
    (insertMode: InsertMode, text: string) => {
      if (!topNote) return;
      const content = effective.stagedContentAt(topNote.repoPath);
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
        initialInsert: { mode: insertMode, text },
      });
    },
    [topNote, effective, setDetailsOpen, setEditorNote],
  );

  const {
    pendingDrafts, pendingModel, pendingCount, pendingUpdatePaths,
    openDraftFromTray, handlePendingAction, handlePendingDiscard,
  } = usePendingTray({
    notes, state, connected, filesSync, reviewSync, basket,
    pendingTrayOpen, hasEditor: Boolean(editorNote),
    setPendingTrayOpen, setMergeSheetOpen, setBasketSheetOpen,
    setFilesIntent, setRevealPath, setNotice,
    openEditor, goMode, goNotes, refreshInbox,
  });

  const handleOpenNote = useCallback(
    (slug: string, heading?: string) => {
      setReviewComplete(false);
      setDrawerOpen(false);
      setDetailsOpen(false);
      closeInboxDetail();
      openNote(slug, { heading });
    },
    [openNote, closeInboxDetail, setDrawerOpen, setDetailsOpen],
  );

  const selectNote = useCallback(
    (
      slug: string,
      opts?: { query?: string; study?: boolean; evidence?: boolean },
    ) => {
      setReviewComplete(false);
      setDrawerOpen(false);
      closeInboxDetail();
      if (isPhone) (document.activeElement as HTMLElement | null)?.blur?.();
      if (
        topEntry?.slug === slug &&
        topEntry.query === opts?.query &&
        Boolean(topEntry.evidence) === Boolean(opts?.evidence) &&
        Boolean(topEntry.study) === Boolean(opts?.study)
      )
        return;
      openListNote(slug, opts);
    },
    [isPhone, openListNote, closeInboxDetail, topEntry, setDrawerOpen],
  );

  const selectInboxIssue = useCallback(
    (issue: InboxIssue) => {
      setDrawerOpen(false);
      setDetailsOpen(false);
      if (isPhone) (document.activeElement as HTMLElement | null)?.blur?.();
      closeNote();
      openInboxDetail(issue);
      requestAnimationFrame(() => window.scrollTo({ top: 0 }));
    },
    [isPhone, setDrawerOpen, setDetailsOpen, closeNote, openInboxDetail],
  );

  useEffect(() => {
    if (mode !== "inbox") closeInboxDetail();
  }, [mode, closeInboxDetail]);

  const hasInboxDetail = Boolean(inboxDetail && mode === "inbox");

  const scroll = useScrollSync({
    mode, topEntry, isDesktop, revealPath, notesSegment,
    inboxDetailNumber: hasInboxDetail ? inboxDetail?.number ?? null : null,
  });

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
              ? {
                  ...entry,
                  id: ++stackIdRef.current,
                  slug: nextSlug,
                  heading: undefined,
                  query: undefined,
                  evidence: undefined,
                  scrollY: 0,
                }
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
    [batches, batchIdx, notes, review.state.weekSet, setNoteStack, stackIdRef, setMode, setLastMainMode],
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
    hasInboxDetail && inboxDetail && isPhone
      ? inboxDetail.title
      : topNote && mode !== "github" && isPhone
        ? topNote.title
        : mode === "study"
          ? "Review"
          : mode === "notes"
            ? "Notes"
            : mode === "evidence"
              ? "Evidence"
              : mode === "inbox"
                ? "Inbox"
                : "Settings";
  const refreshing = ghStatus === "connecting" || inboxLoading;

  const { navItems, addItem, settingsItem } = buildNavItems({
    mode, hasNote: Boolean(topEntry || hasInboxDetail), studyRemaining, quickAddMenu, connected,
    panels, goMode, goNotes, refreshInbox, setQuickAddMenu, closeInboxDetail,
  });

  const wordCount = useMemo(
    () => (topNote ? (topNote.body ?? "").split(/\s+/).filter(Boolean).length : 0),
    [topNote],
  );

  useAppKeyboard({
    quickAddMenu, setQuickAddMenu, statusSheetOpen, setStatusSheetOpen, panels,
  });

  const imageContext = useMemo(
    () => ({ assets: vaultAssets, connection, indexUnavailable: treeFailed }),
    [vaultAssets, connection, treeFailed],
  );

  const statusLabel = connected
    ? `Status, connected to ${GH_REPO}${pendingCount > 0 ? `, ${pendingCount} pending` : ""}`
    : ghStatus === "connecting"
      ? `Status, connecting to GitHub${pendingCount > 0 ? `, ${pendingCount} pending` : ""}`
      : `Status, not connected to GitHub${pendingCount > 0 ? `, ${pendingCount} pending` : ""}`;

  // Memoised per-domain slices replace the 95-field ShellState god-object.
  const vaultSlice = useMemo<VaultSlice>(
    () => ({ vault, effective, stateQuery, state, disconnect }),
    [vault, effective, stateQuery, state, disconnect],
  );
  const reviewSlice = useMemo<ReviewSlice>(
    () => ({
      review, reviewSync, queueEntries, batches, batchIdx, setBatchIdx,
      reviewComplete, advanceStudy, advanceAfterEditor,
    }),
    [review, reviewSync, queueEntries, batches, batchIdx, setBatchIdx, reviewComplete, advanceStudy, advanceAfterEditor],
  );
  const inboxSlice = useMemo<InboxSlice>(
    () => ({
      inbox, submitCapture, appendCapture, submitSearchMiss,
      inboxDetail, openInboxDetail: selectInboxIssue, closeInboxDetail,
    }),
    [inbox, submitCapture, appendCapture, submitSearchMiss, inboxDetail, selectInboxIssue, closeInboxDetail],
  );
  const pendingSlice = useMemo<PendingSlice>(
    () => ({
      filesSync, basket, pendingCount, pendingModel, pendingDrafts,
      pendingUpdatePaths, handlePendingAction, handlePendingDiscard,
      openDraftFromTray,
    }),
    [filesSync, basket, pendingCount, pendingModel, pendingDrafts, pendingUpdatePaths, handlePendingAction, handlePendingDiscard, openDraftFromTray],
  );
  const navSlice = useMemo<NavSlice>(
    () => ({
      mode, lastMainMode, topEntry, topNote, canGoBack, notesSegment,
      chooseNotesSegment, setNotesSegment, revealPath, setRevealPath,
      filesIntent, setFilesIntent, setExtraNote, goMode, goNotes, setMode,
      setLastMainMode, selectNote, handleOpenNote, openEditor, closeNote,
      backNote,
    }),
    [mode, lastMainMode, topEntry, topNote, canGoBack, notesSegment, chooseNotesSegment, setNotesSegment, revealPath, filesIntent, goMode, goNotes, setMode, setLastMainMode, selectNote, handleOpenNote, openEditor, closeNote, backNote],
  );
  const overlaysSlice = useMemo<OverlaysSlice>(
    () => ({
      notice, setNotice, captureSource, setCaptureSource, editorNote,
      setEditorNote, mergeSheetOpen, setMergeSheetOpen, quickAddMenu,
      setQuickAddMenu, statusSheetOpen, setStatusSheetOpen, pendingTrayOpen,
      setPendingTrayOpen, basketSheetOpen, setBasketSheetOpen, quickAdd,
      setQuickAdd, notesVisited, foldersVisited, evidenceVisited, studyVisited,
      inboxVisited,
    }),
    [notice, captureSource, setCaptureSource, editorNote, setEditorNote, mergeSheetOpen, setMergeSheetOpen, quickAddMenu, setQuickAddMenu, statusSheetOpen, setStatusSheetOpen, pendingTrayOpen, setPendingTrayOpen, basketSheetOpen, setBasketSheetOpen, quickAdd, setQuickAdd, notesVisited, foldersVisited, evidenceVisited, studyVisited, inboxVisited],
  );
  const copilotSlice = useMemo<CopilotSlice>(
    () => ({ copilot, insertCopilotText }),
    [copilot, insertCopilotText],
  );

  return (
    <VaultImageProvider value={imageContext}>
      <AppShell
        className={`${isPhone ? "is-phone" : isTablet ? "is-tablet" : "is-desktop"} mode-${mode}${isWide ? " is-wide" : ""}${topEntry ? " has-note" : ""}${hasInboxDetail ? " has-inbox-detail" : ""}${drawerOpen ? " drawer-open" : ""}${detailsOpen ? " details-open" : ""}`}
        ribbon={<AppRibbon items={navItems} addItem={addItem} settingsItem={settingsItem} />}
        header={
          <ShellHeader
            panels={panels}
            mode={mode}
            lastMainMode={lastMainMode}
            topEntry={topEntry}
            topNote={topNote}
            editingNote={Boolean(
              editorNote &&
                topEntry &&
                topNote &&
                editorNote.note.repoPath === topNote.repoPath &&
                mode !== "github" &&
                !hasInboxDetail,
            )}
            headerTitle={headerTitle}
            statusLabel={statusLabel}
            connected={connected}
            ghStatus={ghStatus}
            canGoBack={canGoBack}
            pendingCount={pendingCount}
            statusSheetOpen={statusSheetOpen}
            inboxDetail={inboxDetail}
            backNote={backNote}
            closeNote={closeNote}
            goMode={goMode}
            setStatusSheetOpen={setStatusSheetOpen}
            setPendingTrayOpen={setPendingTrayOpen}
            openEditor={openEditor}
            closeInboxDetail={closeInboxDetail}
          />
        }
        alerts={
          <ShellAlerts
            notice={notice}
            setNotice={setNotice}
            mode={mode}
            ghError={vault.ghError}
            setGhError={vault.setGhError}
            statePending={stateQuery.isPending}
            stateError={stateQuery.isError}
            refetchState={stateQuery.refetch}
          />
        }
        statusbar={
          !isPhone ? (
            <ShellStatusBar
              statusLabel={statusLabel}
              statusSheetOpen={statusSheetOpen}
              connected={connected}
              ghStatus={ghStatus}
              baseBranch={connection?.baseBranch ?? "main"}
              indexing={vault.indexing}
              indexedCount={indexedCount}
              vaultTotal={vault.vaultEntries?.length ?? 0}
              pendingCount={pendingCount}
              basketCount={basket.items.length}
              hasTopNote={Boolean(topNote)}
              wordCount={wordCount}
              setStatusSheetOpen={setStatusSheetOpen}
              setPendingTrayOpen={setPendingTrayOpen}
              showSidebarSection={panels.showSidebarSection}
            />
          ) : null
        }
        overlay={
          <ShellOverlays
            overlays={overlaysSlice}
            vaultSlice={vaultSlice}
            inboxSlice={inboxSlice}
            pendingSlice={pendingSlice}
            reviewSync={reviewSync}
            goMode={goMode}
            refreshing={refreshing}
          />
        }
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
          <LeftPanel
            panels={panels}
            scroll={scroll}
            navSlice={navSlice}
            vaultSlice={vaultSlice}
            reviewSlice={reviewSlice}
            inboxSlice={inboxSlice}
            pendingSlice={pendingSlice}
            overlays={overlaysSlice}
            copilotSlice={copilotSlice}
            settingsSection={settingsSection}
            onSettingsSectionChange={setSettingsSection}
          />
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
          <MainPane
            panels={panels}
            scroll={scroll}
            navSlice={navSlice}
            vaultSlice={vaultSlice}
            reviewSlice={reviewSlice}
            inboxSlice={inboxSlice}
            pendingSlice={pendingSlice}
            copilotSlice={copilotSlice}
            overlays={overlaysSlice}
            settingsSection={settingsSection}
            onSettingsSectionChange={setSettingsSection}
          />
          {topNote && mode !== "github" && (
            <RightSidebar
              panels={panels}
              rightSidebarBodyRef={scroll.rightSidebarBodyRef}
              topNote={topNote}
              vault={vault}
              review={review}
              basketCount={basket.items.length}
              copilotSlice={copilotSlice}
              evidenceFor={evidenceFor}
              submitCapture={submitCapture}
              setNotice={setNotice}
              handleOpenNote={handleOpenNote}
              goMode={goMode}
            />
          )}
        </div>
      </AppShell>
    </VaultImageProvider>
  );
}
