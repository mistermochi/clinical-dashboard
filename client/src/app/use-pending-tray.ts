import { useCallback, useMemo, type Dispatch, type SetStateAction } from "react";
import { useBasket } from "../features/evidence/basket-store";
import { buildPendingModel, draftTitle, type PendingGroup } from "../features/pending/pending";
import { usePendingDrafts } from "../features/pending/use-pending-drafts";
import type { DisplayNote, Notice, State } from "./types";
import type { Mode } from "./vault-merge";
import type { useFilesSync } from "./use-files-sync";
import type { useReviewSync } from "./use-review-sync";

/**
 * Pending tray model + routing actions for staged file ops, drafts,
 * basket items, merges, and queued server outbox items.
 */
export function usePendingTray({
  notes,
  state,
  connected,
  filesSync,
  reviewSync,
  basket,
  pendingTrayOpen,
  hasEditor,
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
}: {
  notes: DisplayNote[];
  state: State | undefined;
  connected: boolean;
  filesSync: ReturnType<typeof useFilesSync>;
  reviewSync: ReturnType<typeof useReviewSync>;
  basket: ReturnType<typeof useBasket>;
  pendingTrayOpen: boolean;
  hasEditor: boolean;
  setPendingTrayOpen: Dispatch<SetStateAction<boolean>>;
  setMergeSheetOpen: Dispatch<SetStateAction<boolean>>;
  setBasketSheetOpen: Dispatch<SetStateAction<boolean>>;
  setFilesIntent: Dispatch<SetStateAction<"review" | null>>;
  setRevealPath: Dispatch<SetStateAction<string | null>>;
  setNotice: Dispatch<SetStateAction<Notice | null>>;
  openEditor: (note: DisplayNote, reviewContext: boolean) => void;
  goMode: (next: Mode) => void;
  goNotes: (segment?: "search" | "folders") => void;
  refreshInbox: () => Promise<void>;
}) {
  const pendingDrafts = usePendingDrafts(
    `${pendingTrayOpen ? "tray" : "closed"}-${hasEditor ? "editor" : "no-editor"}`,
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
    [notes, openEditor, goNotes, setNotice, setPendingTrayOpen, setRevealPath],
  );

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
    [
      connected,
      filesSync,
      goMode,
      goNotes,
      openDraftFromTray,
      refreshInbox,
      reviewSync,
      setBasketSheetOpen,
      setFilesIntent,
      setMergeSheetOpen,
      setPendingTrayOpen,
    ],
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
    [basket, filesSync.staged, setNotice],
  );

  return {
    pendingDrafts,
    pendingModel,
    pendingCount,
    pendingUpdatePaths,
    openDraftFromTray,
    handlePendingAction,
    handlePendingDiscard,
  };
}
