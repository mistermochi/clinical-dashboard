import { useCallback, useEffect, useState } from "react";
import { shareParamsFromSearch, sharePrefill } from "../features/capture/share-params";
import type { InboxIssue } from "../github/inbox";

import type { CaptureSource, EditorNoteState } from "./types";
import type { Mode } from "./vault-merge";

/**
 * Shell overlay state (sheets, trays, editor/inbox detail targets),
 * share-sheet URL prefill, and per-mode visited latches.
 */
export function useShellOverlays(
  mode: Mode,
  notesSegment: "search" | "folders",
) {
  const [captureSource, setCaptureSource] = useState<CaptureSource | null>(null);
  const [quickAddMenu, setQuickAddMenu] = useState(false);
  const [statusSheetOpen, setStatusSheetOpen] = useState(false);
  const [pendingTrayOpen, setPendingTrayOpen] = useState(false);
  const [basketSheetOpen, setBasketSheetOpen] = useState(false);
  const [mergeSheetOpen, setMergeSheetOpen] = useState(false);
  const [editorNote, setEditorNote] = useState<EditorNoteState | null>(null);
  const [inboxDetail, setInboxDetail] = useState<InboxIssue | null>(null);

  const openInboxDetail = useCallback((issue: InboxIssue) => {
    setInboxDetail(issue);
  }, []);
  const closeInboxDetail = useCallback(() => {
    setInboxDetail(null);
  }, []);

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

  /* Visited latches start from the cold-load mode too: a deep link
   * to /evidence must mount Evidence on first paint, not after an
   * effect flips the latch. */
  const [notesVisited, setNotesVisited] = useState(() => mode === "notes");
  useEffect(() => {
    if (mode === "notes") setNotesVisited(true);
  }, [mode]);
  const [studyVisited, setStudyVisited] = useState(() => mode === "study");
  useEffect(() => {
    if (mode === "study") setStudyVisited(true);
  }, [mode]);
  const [inboxVisited, setInboxVisited] = useState(() => mode === "inbox");
  useEffect(() => {
    if (mode === "inbox") setInboxVisited(true);
  }, [mode]);
  const [evidenceVisited, setEvidenceVisited] = useState(
    () => mode === "evidence",
  );
  useEffect(() => {
    if (mode === "evidence") setEvidenceVisited(true);
  }, [mode]);
  const [foldersVisited, setFoldersVisited] = useState(
    () => mode === "notes" && notesSegment === "folders",
  );
  useEffect(() => {
    if (mode === "notes" && notesSegment === "folders")
      setFoldersVisited(true);
  }, [mode, notesSegment]);

  return {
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
  };
}
