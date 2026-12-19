/* Shell composition (refactor Pass 2): navigation, vault, inbox and
   capture state live in app/ hooks; screens live in features/. */
import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { useServerState } from "./app/server-state";
import { GH_REPO, type GithubConnection } from "./github";
import { type CaptureInput, type CaptureResult, type DisplayNote, type Notice, type Outcome } from "./app/types";
import { useNoteStack } from "./app/use-note-stack";
import { useVaultConnection } from "./app/use-vault-connection";
import { VaultImageProvider } from "./vault-image";
import { useInboxSync } from "./app/use-inbox-sync";
import { useCapture } from "./app/use-capture";
import { studyBatches } from "./features/study/batches";
import { scoreQueue } from "./features/review/queue";
import { useBasketSessionTracking, useReviewState, type ReviewOutcome, type ReviewStateApi } from "./features/review/review-state";
import { frontmatterOverridesFor } from "./features/editor/merge";
import { useReviewSync } from "./app/use-review-sync";
import { NotePage } from "./features/note/note-page";
import { ErrorBoundary } from "./ui/error-boundary";
import { DETAILS_SECTIONS_STORAGE, NoteDetails, parseOpenSections, type DetailsSection } from "./features/note/note-details";
import { headingSlug } from "./markdown";
import { Lookup } from "./features/lookup/lookup";
import { useFilesSync } from "./app/use-files-sync";
import { shareParamsFromSearch, sharePrefill } from "./features/capture/share-params";
import { folderPaths } from "./features/files/ops";
import type { InsertMode } from "./features/copilot/openrouter";
import { useCopilot } from "./features/copilot/use-copilot";
import { useBasket } from "./features/evidence/basket-store";
import {
  type PendingGroup,
  buildPendingModel,
  draftTitle,
} from "./features/pending/pending";
import { PendingTray } from "./features/pending/pending-tray";
import { usePendingDrafts } from "./features/pending/use-pending-drafts";
import { IconBack, IconBasket, IconBook, IconDrawer, IconExt, IconFile, IconFocus, IconFolder, IconGear, IconInbox, IconPanelLeft, IconPanelRight, IconPlus, IconRefresh, IconX } from "./ui/icons";
import { Button, IconButton, Notice as NoticeBanner, SegmentedToggle, Sheet } from "./ui/primitives";
import { storageGet, storageSet } from "./storage";
import {
  LEFT_COLLAPSED_STORAGE,
  LEFT_PANEL_DEFAULT,
  LEFT_PANEL_MAX,
  LEFT_PANEL_MIN,
  LEFT_PANEL_STORAGE,
  RIGHT_COLLAPSED_STORAGE,
  RIGHT_PANEL_DEFAULT,
  RIGHT_PANEL_MAX,
  RIGHT_PANEL_MIN,
  RIGHT_PANEL_STORAGE,
  clampLeftPanelWidth,
  clampRightPanelWidth,
  nextRowIndex,
  parseCollapsed,
  parseLeftPanelWidth,
  parseRightPanelWidth,
} from "./app/desktop-panel";
import { AppDrawerNav, AppRibbon, AppShell, AppStatusBar, type NavItem } from "./ui/app-shell";
import { navigatePath, parseRoute, routePath, usePathname } from "./app/routing";

/* Heavy surfaces load on first use, not at shell start: Evidence
 * (engine + landmark registry + cited-source scan), Files (tree/ops/
 * trash UI), the editor, capture and merge review. Each stays mounted
 * after its first visit, so in-progress state survives tab switches
 * exactly as before. */
const EvidenceHome = lazy(() =>
  import("./features/evidence/evidence-home").then((m) => ({
    default: m.EvidenceHome,
  })),
);
const Files = lazy(() =>
  import("./features/files/files").then((m) => ({ default: m.Files })),
);
const UpdateEditor = lazy(() =>
  import("./features/review/update-editor").then((m) => ({
    default: m.UpdateEditor,
  })),
);
const CaptureSheet = lazy(() =>
  import("./features/capture/capture-sheet").then((m) => ({
    default: m.CaptureSheet,
  })),
);
const MergeReview = lazy(() =>
  import("./features/editor/merge-review").then((m) => ({
    default: m.MergeReview,
  })),
);
const StagedNoteEditor = lazy(() =>
  import("./features/files/op-sheets").then((m) => ({
    default: m.StagedNoteEditor,
  })),
);
const BasketPanel = lazy(() =>
  import("./features/evidence/basket").then((m) => ({
    default: m.BasketPanel,
  })),
);
/* Per-note Evidence: a right-sidebar section below Properties, so
 * the note and its evidence read side by side. Loads on first
 * expand of that section (see the latch in App), keeping the
 * evidence engine out of the shell's initial execution graph. */
const EvidenceView = lazy(() =>
  import("./features/evidence/evidence-view").then((m) => ({
    default: m.EvidenceView,
  })),
);
const CopilotPanel = lazy(() =>
  import("./features/copilot/copilot-panel").then((m) => ({
    default: m.CopilotPanel,
  })),
);
const GithubPanel = lazy(() =>
  import("./features/settings/github-panel").then((m) => ({
    default: m.GithubPanel,
  })),
);
/* Review (+ Study inside it), Inbox and the quick-add CaptureForm
 * are not the default /notes route: lazy like Evidence/Files.
 * They already unmounted on mode switch, so behaviour is unchanged
 * apart from a first-visit Loading… in the list pane. */
const ReviewHome = lazy(() =>
  import("./features/review/review-home").then((m) => ({
    default: m.ReviewHome,
  })),
);
const Inbox = lazy(() =>
  import("./features/inbox/inbox").then((m) => ({ default: m.Inbox })),
);
const CaptureForm = lazy(() =>
  import("./features/inbox/capture-form").then((m) => ({
    default: m.CaptureForm,
  })),
);

/** Sidebar Evidence for one note, with the review-session stamps
 *  the old Evidence view carried: evidence-opened time and basket
 *  picks collected while this note's evidence is showing. Keyed by
 *  note slug by the caller, so each note starts a fresh session. */
function NoteEvidence({
  note,
  allNotes,
  github,
  review,
  onCapture,
  onNotice,
}: {
  note: DisplayNote;
  allNotes: DisplayNote[];
  github: GithubConnection | null;
  review: ReviewStateApi;
  onCapture: (input: CaptureInput) => Promise<CaptureResult>;
  onNotice: (notice: Notice) => void;
}) {
  const basket = useBasket();
  useBasketSessionTracking(
    note.repoPath,
    basket.items.map((i) => i.key),
    review.recordBasketKeys,
  );
  useEffect(() => {
    review.markEvidenceOpened(note.repoPath);
  }, [note.repoPath, review]);
  return (
    <Suspense fallback={<p className="state-msg" role="status">Loading…</p>}>
      <EvidenceView
        note={note}
        allNotes={allNotes}
        github={github}
        onCapture={onCapture}
        onNotice={onNotice}
      />
    </Suspense>
  );
}


export function App() {

  const nav = useNoteStack();
  const { mode, setMode, lastMainMode, setLastMainMode, batchIdx, setBatchIdx, noteStack, setNoteStack, canGoBack, quickAdd, setQuickAdd, stackIdRef, goMode, openNote, backNote, closeNote } = nav;
  const stateQuery = useServerState();
  const state = stateQuery.data;
  const [notice, setNotice] = useState<Notice | null>(null);
  const vault = useVaultConnection({ state, goMode });
  const { ghStatus, connection, connectionRef, vaultEntries, vaultAssets, vaultFiles, bodies, treeFailed, liveLoadedAt, bodyLoadingPaths, bodyErrors, ghError, setGhError, ensureBody, connect, refreshLive, notes, indexedCount, connected, vaultScope } = vault;
  const inbox = useInboxSync({ state, connected, connection, connectionRef, setNotice });
  const { inboxIssues, inboxLoading, inboxError, inboxSyncing, inboxSyncError, queuedCaptures, refreshInbox, handleIssueChanged, syncQueuedCaptures, clearInbox } = inbox;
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
  const [captureSource, setCaptureSource] = useState<{
    fixedNote: DisplayNote | null;
    input: string;
    titleHint: string;
  } | null>(null);
  const [quickAddMenu, setQuickAddMenu] = useState(false);
  const [statusSheetOpen, setStatusSheetOpen] = useState(false);
  const [pendingTrayOpen, setPendingTrayOpen] = useState(false);
  const [basketSheetOpen, setBasketSheetOpen] = useState(false);
  /* Share-sheet / iOS Shortcut entry: ?title=&text=&url= opens the
   * capture sheet prefilled, then the params leave the address bar. */
  useEffect(() => {
    const share = shareParamsFromSearch(window.location.search);
    if (!share) return;
    const prefill = sharePrefill(share);
    setCaptureSource({
      fixedNote: null,
      input: prefill.input,
      titleHint: prefill.titleHint,
    });
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${window.location.hash}`,
    );
  }, []);
  const [stagedEdit, setStagedEdit] = useState<{
    path: string;
    content: string;
  } | null>(null);
  const [mergeSheetOpen, setMergeSheetOpen] = useState(false);
  /* The one editor, with whether it carries review context. */
  const [editorNote, setEditorNote] = useState<{
    note: DisplayNote;
    reviewContext: boolean;
    /** Copilot reply to place in the draft once (explicit tap). */
    initialInsert?: { mode: InsertMode; text: string } | null;
  } | null>(null);
  // A note opened from Files outside clinical/ is not in the notes
  // index; it rides the reading stack as an extra shell whose body
  // joins from the vault body cache once fetched.
  const [extraNote, setExtraNote] = useState<DisplayNote | null>(null);
  const [revealPath, setRevealPath] = useState<string | null>(null);
  /* One-shot intent for the Notes Folders segment (open staged
   * Review, or the new-note sheet from the header +). Files consumes
   * and clears it, so returning later does not reopen anything. */
  const [filesIntent, setFilesIntent] = useState<"review" | "new-note" | null>(
    null,
  );
  /* Notes = Search | Folders, one tab. The last segment persists on
   * the device; both segments stay mounted once Notes has been
   * visited, so search text, filters and tree state survive segment
   * and tab switches. */
  const [notesSegment, setNotesSegmentState] = useState<"search" | "folders">(
    () =>
      storageGet("clinical-notes.notes.segment") === "folders"
        ? "folders"
        : "search",
  );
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
    else setDrawerOpen((v) => !v);
  }, [isFullDesktop]);
  const toggleRight = useCallback(() => {
    if (isFullDesktop) setRightCollapsed((v) => !v);
    else setDetailsOpen((v) => !v);
  }, [isFullDesktop]);
  /** Reveal the right sidebar (uncollapse on desktop, open the
   *  drawer below it) with one section expanded and scrolled to. */
  const showSidebarSection = useCallback(
    (id: DetailsSection) => {
      openSection(id);
      if (isFullDesktop) setRightCollapsed(false);
      else setDetailsOpen(true);
      requestAnimationFrame(() =>
        document
          .querySelector(`[data-details-section="${id}"]`)
          ?.scrollIntoView({ block: "start" }),
      );
    },
    [isFullDesktop, openSection],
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
  const listPaneRef = useRef<HTMLDivElement>(null);
  const detailPaneRef = useRef<HTMLDivElement>(null);
  const mainPaneRef = useRef<HTMLElement>(null);
  const rightSidebarBodyRef = useRef<HTMLDivElement>(null);
  const panelDragRef = useRef(false);
  const [notesVisited, setNotesVisited] = useState(false);
  useEffect(() => {
    if (mode === "notes") setNotesVisited(true);
  }, [mode]);
  const [evidenceVisited, setEvidenceVisited] = useState(false);
  useEffect(() => {
    if (mode === "evidence") setEvidenceVisited(true);
  }, [mode]);
  const [foldersVisited, setFoldersVisited] = useState(false);
  useEffect(() => {
    if (mode === "notes" && notesSegment === "folders")
      setFoldersVisited(true);
  }, [mode, notesSegment]);
  const setNotesSegment = useCallback((segment: "search" | "folders") => {
    setNotesSegmentState(segment);
    storageSet("clinical-notes.notes.segment", segment);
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
      const content = filesSync.stagedContentAt(note.repoPath);
      if (content !== null)
        setStagedEdit({ path: note.repoPath, content });
      else {
        // Inline edit lives in the note pane: open the note first
        // when Edit was tapped from a list (Review queue, tray).
        if (noteStack[0]?.slug !== note.slug)
          openNote(note.slug, { study: reviewContext });
        setEditorNote({ note, reviewContext });
      }
    },
    [filesSync, noteStack, openNote],
  );
  const disconnect = useCallback(() => {
    vault.disconnect();
    clearInbox();
    setNotice({ text: "Disconnected." });
  }, [vault, clearInbox]);

const batches = useMemo(() => studyBatches(visibleNotes), [visibleNotes]);
const topEntry = noteStack[noteStack.length - 1];
const topNote = topEntry
  ? (notes.find((n) => n.slug === topEntry.slug) ??
    (extraNote && extraNote.slug === topEntry.slug
      ? {
          ...extraNote,
          body: bodies.get(extraNote.repoPath)?.body ?? extraNote.body,
          bodyLoaded:
            bodies.get(extraNote.repoPath)?.sha === extraNote.sha ||
            extraNote.bodyLoaded,
        }
      : undefined))
  : undefined;
/* URL <-> navigation sync (app/routing.ts history): deep links and refresh
 * restore mode + open note; browser back/forward drive the same
 * state. Settings keeps the note internally (right panel hidden)
 * so Back returns to it. */
const pathname = usePathname();
const navigate = navigatePath;
const routeInitRef = useRef(true);
useEffect(() => {
  const parsed = parseRoute(pathname);
  if (!parsed) {
    navigate("/notes", { replace: true });
    return;
  }
  const currentSlug = mode === "github" ? null : (topEntry?.slug ?? null);
  if (parsed.mode === mode && parsed.slug === currentSlug) return;
  setMode(parsed.mode);
  if (parsed.mode !== "github") setLastMainMode(parsed.mode);
  if (parsed.slug) {
    setNoteStack([
      {
        id: ++stackIdRef.current,
        slug: parsed.slug,
        study: parsed.mode === "study" ? true : undefined,
        scrollY: 0,
      },
    ]);
  } else if (parsed.mode !== "github") {
    closeNote();
  }
  // location is the trigger; mode/topEntry read at change time.
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, [pathname]);
useEffect(() => {
  if (routeInitRef.current) {
    routeInitRef.current = false;
    return;
  }
  const path = routePath(mode, topEntry?.slug ?? null);
  if (path !== pathname) navigate(path);
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, [mode, topEntry?.slug]);
const studyRemaining = review.weekRemaining;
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
const pendingDrafts = usePendingDrafts(
  `${pendingTrayOpen ? "tray" : "closed"}-${editorNote ? "editor" : "no-editor"}-${stagedEdit ? "staged" : "no-staged"}`,
);
const queuedMerge = reviewSync.mergeNeeded;
const pendingModel = useMemo(
  () =>
    buildPendingModel({
      stagedOps: filesSync.staged.state.staged,
      basket: basket.items,
      drafts: pendingDrafts.drafts,
      rows: state?.pending ?? [],
      mergeNeededPendingId: queuedMerge?.item.pendingId ?? null,
      connected,
    }),
  [
    filesSync.staged.state.staged,
    basket.items,
    pendingDrafts.drafts,
    state,
    queuedMerge,
    connected,
  ],
);
const pendingCount = pendingModel.total;
const pendingUpdatePaths = useMemo(
  () => new Set(reviewSync.queuedUpdates.map((q) => q.notePath)),
  [reviewSync.queuedUpdates],
);
/* Stable so memoised markdown in the note page is not invalidated
 * by a fresh callback identity on every App render. */
const handleOpenNote = useCallback(
  (slug: string, heading?: string) => {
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
    setDrawerOpen(false);
    if (isPhone) {
      (document.activeElement as HTMLElement | null)?.blur?.();
      openNote(slug, opts);
      return;
    }
    if (
      topEntry?.slug === slug &&
      topEntry.query === opts?.query &&
      Boolean(topEntry.evidence) === Boolean(opts?.evidence) &&
      Boolean(topEntry.study) === Boolean(opts?.study)
    )
      return;
    setNoteStack([
      {
        id: ++stackIdRef.current,
        slug,
        query: opts?.query,
        study: opts?.study,
        evidence: opts?.evidence,
        scrollY: 0,
      },
    ]);
  },
  [isPhone, openNote, setNoteStack, stackIdRef, topEntry],
);

/* Each desktop pane scrolls on its own. The detail pane restores the
 * scroll position of the note being returned to (back chain) and
 * starts at the top for a fresh selection; heading/search-match
 * entries leave scrolling to the note page's own scrollIntoView. */
const detailScrollRef = useRef(new Map<number, number>());
/* The scroller is .main-pane (detail-pane is plain content inside
 * it) on every viewport — resetting detailPane.scrollTop was a
 * no-op, so notes opened at the previous note's scroll offset. */
useLayoutEffect(() => {
  const pane = mainPaneRef.current;
  if (!pane) return;
  if (mode === "github" || !topEntry) { pane.scrollTop = 0; return; }
  if (topEntry.heading || topEntry.query) return;
  pane.scrollTop = detailScrollRef.current.get(topEntry.id) ?? 0;
}, [mode, topEntry]);
/* Right sidebar starts at top for each note (Actions first). */
useLayoutEffect(() => {
  if (rightSidebarBodyRef.current) rightSidebarBodyRef.current.scrollTop = 0;
}, [topEntry?.slug]);
/* Keep the selected row visible in the left list (wikilink/back
 * navigation can land on a row scrolled out of view). */
useEffect(() => {
  if (!isDesktop || !topEntry) return;
  const row = listPaneRef.current?.querySelector<HTMLElement>(
    `[data-note-row="${CSS.escape(topEntry.slug)}"]`,
  );
  row?.scrollIntoView({ block: "nearest" });
}, [isDesktop, topEntry?.slug]);

/* Left-panel scroll is remembered per tab/segment, so switching
 * Review <-> Notes <-> Folders returns each list where it was left. */
const leftScrollRef = useRef(new Map<string, number>());
const leftKey = mode === "notes" ? `notes:${notesSegment}` : mode;
const prevLeftKeyRef = useRef(leftKey);
useEffect(() => {
  if (prevLeftKeyRef.current === leftKey) return;
  prevLeftKeyRef.current = leftKey;
  if (!isDesktop || revealPath) return;
  const pane = listPaneRef.current;
  if (pane) pane.scrollTop = leftScrollRef.current.get(leftKey) ?? 0;
}, [isDesktop, leftKey, revealPath]);

/** ArrowUp/ArrowDown in the left panel moves the selection (and the
 *  note in the right pane) through the visible note rows. From the
 *  search field, ArrowDown drops into the first result. */
const handleListKeyDown = useCallback(
  (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!isDesktop || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
    const target = e.target as HTMLElement;
    const inField = target.closest("input, textarea, select");
    if (inField && !(e.key === "ArrowDown" && target.tagName === "INPUT"))
      return;
    const pane = listPaneRef.current;
    if (!pane) return;
    const seen = new Set<string>();
    const rows = Array.from(
      pane.querySelectorAll<HTMLElement>("[data-note-row]"),
    ).filter((row) => {
      const key = row.dataset.noteRow ?? "";
      if (!key || seen.has(key) || row.getClientRects().length === 0)
        return false;
      seen.add(key);
      return true;
    });
    if (rows.length === 0) return;
    const focusedRow = target.closest<HTMLElement>("[data-note-row]");
    let current = focusedRow ? rows.indexOf(focusedRow) : -1;
    if (current < 0)
      current = rows.findIndex(
        (row) => row.getAttribute("aria-current") === "page",
      );
    const next = nextRowIndex(current, e.key === "ArrowDown" ? 1 : -1, rows.length);
    const row = rows[next];
    if (!row) return;
    e.preventDefault();
    row.focus();
    row.scrollIntoView({ block: "nearest" });
    if (next !== current) row.click();
  },
  [isDesktop],
);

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

const openDraftFromTray = useCallback(
  (path: string) => {
    const note = notes.find((n) => n.repoPath === path);
    setPendingTrayOpen(false);
    if (note) {
      openEditor(note, false);
    } else {
      setRevealPath(path);
      goNotes("folders");
      setNotice({
        text: `Draft for ${draftTitle(path)} — open the note, then Edit, to resume it.`,
      });
    }
  },
  [notes, openEditor, goNotes],
);

/** Tray group actions route into the existing flows, unchanged. */
const handlePendingAction = useCallback(
  (group: PendingGroup) => {
    switch (group.id) {
      case "merge":
        setPendingTrayOpen(false);
        setMergeSheetOpen(true);
        break;
      case "staged":
        setPendingTrayOpen(false);
        setFilesIntent("review");
        goNotes("folders");
        break;
      case "drafts": {
        const latest = group.items[0]?.draftPath;
        if (latest) openDraftFromTray(latest);
        break;
      }
      case "basket":
        setBasketSheetOpen(true);
        break;
      case "capture":
      case "updates":
        if (connected) void reviewSync.syncQueuedUpdates(true);
        else {
          setPendingTrayOpen(false);
          goMode("github");
        }
        break;
      case "files-pr":
        if (connected) filesSync.syncQueuedFiles();
        else {
          setPendingTrayOpen(false);
          goMode("github");
        }
        break;
      case "inbox":
        setPendingTrayOpen(false);
        goMode("inbox");
        if (connected) void refreshInbox();
        break;
      case "other":
        break;
    }
  },
  [connected, filesSync, goMode, goNotes, openDraftFromTray, refreshInbox, reviewSync],
);

const handlePendingDiscard = useCallback(
  (group: PendingGroup) => {
    if (group.id === "staged") {
      const removed = filesSync.staged.discardStaged();
      setNotice({
        text: `Discarded ${removed.length} staged file change${removed.length === 1 ? "" : "s"}.`,
      });
    } else if (group.id === "basket") {
      basket.clear();
      setNotice({ text: "Citation basket cleared." });
    }
  },
  [basket, filesSync.staged],
);

/** Review outcome saved: next pending note this week, else the pilot
 * batch, else back to the Review home. */
const advanceStudy = useCallback(
  (note: DisplayNote, outcome: Outcome) => {
    const week = review.state.weekSet;
    const currentIdx = week.findIndex((i) => i.path === note.repoPath);
    let nextNote: DisplayNote | undefined;
    for (let step = 1; step <= week.length; step++) {
      const item = week[(currentIdx + step + week.length) % week.length];
      if (item && item.status === "pending" && item.path !== note.repoPath) {
        nextNote = notes.find((n) => n.repoPath === item.path);
        if (nextNote) break;
      }
    }
    if (!nextNote) {
      const batch = batches[batchIdx];
      const items = (batch?.items ?? []).map((n) =>
        n.slug === note.slug ? { ...n, outcome } : n,
      );
      const idx = items.findIndex((n) => n.slug === note.slug);
      for (let step = 1; step <= items.length; step++) {
        const cand = items[(idx + step) % items.length];
        if (cand && !cand.outcome && cand.slug !== note.slug) {
          nextNote = cand;
          break;
        }
      }
    }
    if (nextNote) {
      const slug = nextNote.slug;
      setNoteStack((prev) =>
        prev.map((entry, i) =>
          i === prev.length - 1
            ? { ...entry, id: ++stackIdRef.current, slug, heading: undefined, query: undefined, evidence: undefined, scrollY: 0 }
            : entry,
        ),
      );
      requestAnimationFrame(() => window.scrollTo({ top: 0 }));
    } else {
      setNoteStack([]);
      setMode("study");
      setLastMainMode("study");
      requestAnimationFrame(() => window.scrollTo({ top: 0 }));
    }
  },
  [batches, batchIdx, notes, review.state.weekSet],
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
  topNote && isPhone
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

const switchMode = (next: typeof mode, segment?: "search" | "folders") => {
    if (mode === next && !topEntry) {
      toggleLeft();
      return;
    }
    if (segment) goNotes(segment);
    else goMode(next);
    if (isFullDesktop) setLeftCollapsed(false);
    else if (isTablet) setDrawerOpen(true);
    else setDrawerOpen(false);
    setDetailsOpen(false);
  };
const navItems: NavItem[] = [
  {
    id: "study",
    label: "Review",
    icon: IconBook,
    badge: studyRemaining,
    ariaLabel: studyRemaining > 0 ? `Review, ${studyRemaining} remaining this week` : "Review",
    current: mode === "study",
    expanded: mode === "study" ? leftVisible : undefined,
    onClick: () => switchMode("study"),
  },
  {
    id: "notes",
    label: "Notes",
    icon: IconFolder,
    current: mode === "notes",
    expanded: mode === "notes" ? leftVisible : undefined,
    onClick: () => switchMode("notes"),
  },
  {
    id: "evidence",
    label: "Evidence",
    icon: IconFile,
    current: mode === "evidence",
    expanded: mode === "evidence" ? leftVisible : undefined,
    onClick: () => switchMode("evidence"),
  },
  {
    id: "inbox",
    label: "Inbox",
    icon: IconInbox,
    current: mode === "inbox",
    expanded: mode === "inbox" ? leftVisible : undefined,
    onClick: () => {
      switchMode("inbox");
      if (connected) void refreshInbox();
    },
  },
];
const addItem: NavItem = {
  id: "add",
  label: "Add",
  icon: IconPlus,
  ariaLabel: "Add",
  expanded: quickAddMenu,
  onClick: () => setQuickAddMenu(true),
};
const settingsItem: NavItem = {
  id: "github",
  label: "GitHub settings",
  shortLabel: "GitHub",
  icon: IconGear,
  current: mode === "github",
  onClick: () => switchMode("github"),
};
const wordCount = topNote
  ? (topNote.body ?? "")
      .split(/\s+/)
      .filter(Boolean).length
  : 0;

  /* Keyboard: / focuses search, Esc closes drawers/menus,
   * Ctrl/Cmd+\ toggles the left panel, +Shift the right, focus mode
   * collapses both. Never hijack typing in fields or the editor. */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = Boolean(
        target?.closest("input, textarea, select, [contenteditable]"),
      );
      if (e.key === "Escape") {
        if (quickAddMenu) setQuickAddMenu(false);
        else if (statusSheetOpen) setStatusSheetOpen(false);
        else if (drawerOpen) setDrawerOpen(false);
        else if (detailsOpen) setDetailsOpen(false);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "\\") {
        e.preventDefault();
        if (e.shiftKey) toggleRight();
        else toggleLeft();
        return;
      }
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "/") {
        const field = document.querySelector<HTMLInputElement>(
          ".left-sidebar input[type='search'], .main-pane input[type='search']",
        );
        if (field) {
          e.preventDefault();
          if (isFullDesktop) setLeftCollapsed(false);
          else if (!isPhone) setDrawerOpen(true);
          requestAnimationFrame(() => field.focus());
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [quickAddMenu, statusSheetOpen, drawerOpen, detailsOpen, toggleLeft, toggleRight, isFullDesktop, isPhone]);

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
  return (
    <VaultImageProvider value={imageContext}>
    <AppShell
      className={`${isPhone ? "is-phone" : isTablet ? "is-tablet" : "is-desktop"}${isWide ? " is-wide" : ""}${topEntry ? " has-note" : ""}${drawerOpen ? " drawer-open" : ""}${detailsOpen ? " details-open" : ""}`}
      ribbon={<AppRibbon items={navItems} addItem={addItem} settingsItem={settingsItem} />}
      header={(
      <header className="app-header">
        <div className="app-header-inner">
          {!isFullDesktop && (
            <IconButton
              type="button"
              aria-label={
                isPhone
                  ? drawerOpen
                    ? "Close menu"
                    : "Open menu"
                  : drawerOpen
                    ? "Close panel"
                    : "Open panel"
              }
              aria-expanded={drawerOpen}
              onClick={() => setDrawerOpen((v) => !v)}
            >
              {IconDrawer}
            </IconButton>
          )}
          {topEntry ? (
            <IconButton
              type="button"
              aria-label={canGoBack ? "Back" : "Close note"}
              onClick={canGoBack ? backNote : closeNote}
            >
              {IconBack}
            </IconButton>
          ) : mode === "github" && isPhone ? (
            <IconButton
              type="button"
              aria-label="Back"
              onClick={() => goMode(lastMainMode)}
            >
              {IconBack}
            </IconButton>
          ) : null}
          <h1 className="app-title">
            {topNote && !isPhone ? topNote.title : headerTitle}
          </h1>
          {topNote && !isPhone && (
            <span className="app-header-path mono">{topNote.repoPath}</span>
          )}
          <div className="app-header-actions">
            {isPhone && (
              <>
                {topEntry && (
                  <IconButton
                    type="button"
                    aria-label={detailsOpen ? "Close note actions" : "Note actions and details"}
                    aria-expanded={detailsOpen}
                    onClick={() => setDetailsOpen((v) => !v)}
                  >
                    {IconPanelRight}
                  </IconButton>
                )}
                <button
                  type="button"
                  className="status-compact"
                  aria-label={statusLabel}
                  aria-expanded={statusSheetOpen}
                  onClick={() => setStatusSheetOpen(true)}
                >
                  <span
                    className={`gh-dot${connected ? " is-on" : ghStatus === "connecting" ? " is-busy" : ""}`}
                    aria-hidden="true"
                  />
                  {pendingCount > 0 && <span aria-hidden="true">{pendingCount}</span>}
                </button>
              </>
            )}
            {!isPhone && (
              <>
                <IconButton
                  type="button"
                  aria-label={leftVisible ? "Collapse left panel" : "Expand left panel"}
                  aria-expanded={leftVisible}
                  title="Toggle left panel (Ctrl/Cmd+\\)"
                  onClick={toggleLeft}
                >
                  {IconPanelLeft}
                </IconButton>
                {topNote && mode !== "github" && (
                <IconButton
                  type="button"
                  aria-label={rightVisible ? "Collapse right panel" : "Expand right panel"}
                  aria-expanded={rightVisible}
                  title="Toggle right panel (Ctrl/Cmd+Shift+\\)"
                  onClick={toggleRight}
                >
                  {IconPanelRight}
                </IconButton>
                )}
                <IconButton
                  type="button"
                  aria-label="Focus mode"
                  title="Focus mode: collapse both panels"
                  onClick={focusMode}
                >
                  {IconFocus}
                </IconButton>
              </>
            )}
          </div>
        </div>
      </header>
      )}
      statusbar={!isPhone ? (
        <AppStatusBar>
          <button
            type="button"
            className="status-item"
            aria-label={statusLabel}
            aria-expanded={statusSheetOpen}
            onClick={() => setStatusSheetOpen(true)}
          >
            <span className={`gh-dot${connected ? " is-on" : ghStatus === "connecting" ? " is-busy" : ""}`} aria-hidden="true" />
            {connected ? GH_REPO : ghStatus === "connecting" ? "Connecting…" : "Not connected"}
          </button>
          <span className="status-item status-static">{connection?.baseBranch ?? "main"}</span>
          <button
            type="button"
            className="status-item"
            aria-label={`Pending changes, ${pendingCount}`}
            onClick={() => setPendingTrayOpen(true)}
          >
            Pending {pendingCount}
          </button>
          <button
            type="button"
            className="status-item"
            aria-label={`Citation basket, ${basket.items.length} picked`}
            onClick={() => showSidebarSection("basket")}
          >
            {IconBasket} Basket {basket.items.length}
          </button>
          <span className="status-spacer" />
          {vault.indexing && <span className="status-item status-static">Indexing {indexedCount}/{vaultEntries?.length ?? 0}</span>}
          {topNote && wordCount > 0 && (
            <span className="status-item status-static">{wordCount.toLocaleString()} words</span>
          )}
          <span className="status-item status-static">
            {connected ? "Synced" : "Offline"}
          </span>
        </AppStatusBar>
      ) : null}
      overlay={
        <>
          {quickAddMenu && (
            <Sheet variant="menu" label="Add" onClose={() => setQuickAddMenu(false)}>
              <div className="quick-add-menu">
                <button
                  type="button"
                  className="quick-add-option"
                  onClick={() => {
                    setQuickAddMenu(false);
                    setCaptureSource({ fixedNote: null, input: "", titleHint: "" });
                  }}
                >
                  <span className="quick-add-option-title">Source to note</span>
                  <span className="quick-add-option-sub">
                    Paste a link, DOI, PMID, or quote into a note's References
                  </span>
                </button>
                <button
                  type="button"
                  className="quick-add-option"
                  onClick={() => {
                    setQuickAddMenu(false);
                    setQuickAdd(true);
                  }}
                >
                  <span className="quick-add-option-title">Uncertainty</span>
                  <span className="quick-add-option-sub">
                    Log a question for the Inbox
                  </span>
                </button>
                <button
                  type="button"
                  className="quick-add-option"
                  onClick={() => {
                    setQuickAddMenu(false);
                    setFilesIntent("new-note");
                    goNotes("folders");
                  }}
                >
                  <span className="quick-add-option-title">New note</span>
                  <span className="quick-add-option-sub">
                    Create a note in Notes, staged for one PR
                  </span>
                </button>
              </div>
            </Sheet>
          )}
          {statusSheetOpen && (
            <Sheet variant="menu" label="Status" onClose={() => setStatusSheetOpen(false)}>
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
                    {IconRefresh} Refresh vault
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
                    setPendingTrayOpen(true);
                  }}
                >
                  <span className="quick-add-option-title">
                    {IconFolder} Pending changes
                    {pendingCount > 0 ? ` (${pendingCount})` : ""}
                  </span>
                  <span className="quick-add-option-sub">
                    {pendingCount > 0
                      ? "Staged files, drafts, basket and queued actions in one tray"
                      : "Nothing waiting on you"}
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
                    {IconGear} GitHub settings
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
            <Sheet label="Citation basket" onClose={() => setBasketSheetOpen(false)}>
              <div className="refine-sheet-head">
                <h2 className="refine-sheet-title">
                  Basket ({basket.items.length})
                </h2>
                <Button
                  variant="text"
                  type="button"
                  onClick={() => setBasketSheetOpen(false)}
                >
                  Close
                </Button>
              </div>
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
            <Sheet label="Quick add" onClose={() => setQuickAdd(false)}>
              <Suspense fallback={<p className="state-msg" role="status">Loading…</p>}>
              <CaptureForm
                note={null}
                connected={connected}
                issues={inboxIssues}
                onSubmit={submitCapture}
                onAppend={appendCapture}
                onCancel={() => setQuickAdd(false)}
              />
              </Suspense>
            </Sheet>
          )}
          {stagedEdit && (
            <Suspense fallback={null}>
            <StagedNoteEditor
              path={stagedEdit.path}
              initialContent={stagedEdit.content}
              notes={notes}
              onSave={(content) =>
                filesSync.saveStagedContent(stagedEdit.path, content)
              }
              onClose={() => setStagedEdit(null)}
            />
            </Suspense>
          )}
          {mergeSheetOpen && queuedMerge && (
            <Sheet
              variant="dialog"
              label={`Combine versions — ${queuedMerge.item.noteTitle}`}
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
              />
              </Suspense>
            </Sheet>
          )}
        </>
      }
    >
      <div
        ref={listDetailRef}
        className={`workspace${leftCollapsed && isFullDesktop ? " left-collapsed" : ""}${(rightCollapsed || !topNote || mode === "github") && isFullDesktop ? " right-collapsed" : ""}`}
        style={{ "--left-panel-w": `${leftPanelW}px`, "--right-panel-w": `${rightPanelW}px` } as CSSProperties}
      >
        {(drawerOpen || (detailsOpen && !isPhone)) && !isFullDesktop && (
          <button
            type="button"
            className="drawer-scrim"
            aria-label="Close panel"
            onClick={() => { setDrawerOpen(false); setDetailsOpen(false); }}
          />
        )}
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
          {state && mode === "study" && (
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
          {state && mode === "inbox" && (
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
              onOpenNote={(slug, heading) =>
                heading ? handleOpenNote(slug, heading) : selectNote(slug)
              }
              onNotice={setNotice}
              onIssueChanged={handleIssueChanged}
              goGithub={() => goMode("github")}
              onOpenPending={() => setPendingTrayOpen(true)}
            />
            </Suspense>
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
        <div
          className="panel-resizer panel-resizer--left"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize left panel"
          aria-valuemin={LEFT_PANEL_MIN}
          aria-valuemax={LEFT_PANEL_MAX}
          aria-valuenow={leftPanelW}
          tabIndex={0}
          onPointerDown={(e) => {
            panelDragRef.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={handlePanelDrag}
          onPointerUp={() => { panelDragRef.current = false; }}
          onPointerCancel={() => { panelDragRef.current = false; }}
          onDoubleClick={() => setLeftPanelW(LEFT_PANEL_DEFAULT)}
          onKeyDown={(e) => {
            const step = e.shiftKey ? 48 : 16;
            if (e.key === "ArrowLeft") { e.preventDefault(); setLeftPanelW((w) => clampLeftPanelWidth(w - step)); }
            else if (e.key === "ArrowRight") { e.preventDefault(); setLeftPanelW((w) => clampLeftPanelWidth(w + step)); }
          }}
        />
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
        {topNote && mode !== "github" && (<>
        <div
          className="panel-resizer panel-resizer--right"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize right panel"
          aria-valuemin={RIGHT_PANEL_MIN}
          aria-valuemax={RIGHT_PANEL_MAX}
          aria-valuenow={rightPanelW}
          tabIndex={0}
          onPointerDown={(e) => {
            rightDragRef.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={handleRightPanelDrag}
          onPointerUp={() => { rightDragRef.current = false; }}
          onPointerCancel={() => { rightDragRef.current = false; }}
          onDoubleClick={() => setRightPanelW(RIGHT_PANEL_DEFAULT)}
          onKeyDown={(e) => {
            const step = e.shiftKey ? 48 : 16;
            if (e.key === "ArrowLeft") { e.preventDefault(); setRightPanelW((w) => clampRightPanelWidth(w + step)); }
            else if (e.key === "ArrowRight") { e.preventDefault(); setRightPanelW((w) => clampRightPanelWidth(w - step)); }
          }}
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
        </>)}
      </div>
    </AppShell>
    </VaultImageProvider>
  );
}
