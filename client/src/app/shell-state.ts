/* Per-domain shell slice types replacing the monolithic 95-field ShellState.
 * Each pane accepts only the narrow domain slices it actually reads, so
 * updates in one domain (e.g. an overlay toggle or notice) do not force
 * unrelated panes or memos to churn. Type-only module — no runtime code. */
import type { Dispatch, SetStateAction } from "react";
import type { InboxIssue } from "../github/inbox";
import type { InsertMode } from "../lib/openrouter";
import type { CopilotApi } from "../features/copilot/use-copilot";
import type { useBasket } from "../features/evidence/basket-store";
import type { PendingGroup, PendingModel } from "../features/pending/pending";
import type { usePendingDrafts } from "../features/pending/use-pending-drafts";
import type { scoreQueue } from "../features/review/queue";
import type { ReviewOutcome, ReviewStateApi } from "../features/review/review-state";
import type { studyBatches } from "../features/study/batches";
import type { EffectiveVault } from "./effective-vault";
import type { useServerState } from "./server-state";
import type {
  CaptureSource,
  DisplayNote,
  EditorNoteState,
  Notice,
  Outcome,
  SelectNote,
  State,
} from "./types";
import type { useCapture } from "./use-capture";
import type { useFilesSync } from "./use-files-sync";
import type { useInboxSync } from "./use-inbox-sync";
import type { useReviewSync } from "./use-review-sync";
import type { useVaultConnection } from "./use-vault-connection";
import type { Mode, NoteStackEntry } from "./vault-merge";

export interface VaultSlice {
  vault: ReturnType<typeof useVaultConnection>;
  effective: EffectiveVault;
  stateQuery: ReturnType<typeof useServerState>;
  state: State | undefined;
  disconnect: () => void;
}

export interface ReviewSlice {
  review: ReviewStateApi;
  reviewSync: ReturnType<typeof useReviewSync>;
  queueEntries: ReturnType<typeof scoreQueue>;
  batches: ReturnType<typeof studyBatches>;
  batchIdx: number;
  setBatchIdx: Dispatch<SetStateAction<number>>;
  reviewComplete: boolean;
  advanceStudy: (note: DisplayNote, outcome: Outcome) => void;
  advanceAfterEditor: (note: DisplayNote, outcome: ReviewOutcome) => void;
}

export interface InboxSlice {
  inbox: ReturnType<typeof useInboxSync>;
  submitCapture: ReturnType<typeof useCapture>["submitCapture"];
  appendCapture: ReturnType<typeof useCapture>["appendCapture"];
  submitSearchMiss: ReturnType<typeof useCapture>["submitSearchMiss"];
  inboxDetail: InboxIssue | null;
  openInboxDetail: (issue: InboxIssue) => void;
  closeInboxDetail: () => void;
}

export interface PendingSlice {
  filesSync: ReturnType<typeof useFilesSync>;
  basket: ReturnType<typeof useBasket>;
  pendingCount: number;
  pendingModel: PendingModel;
  pendingDrafts: ReturnType<typeof usePendingDrafts>;
  pendingUpdatePaths: ReadonlySet<string>;
  handlePendingAction: (group: PendingGroup) => void;
  handlePendingDiscard: (group: PendingGroup) => void;
  openDraftFromTray: (path: string) => void;
}

export interface NavSlice {
  mode: Mode;
  lastMainMode: Mode;
  topEntry: NoteStackEntry | undefined;
  topNote: DisplayNote | undefined;
  canGoBack: boolean;
  notesSegment: "search" | "folders";
  chooseNotesSegment: (segment: "search" | "folders") => void;
  setNotesSegment: (segment: "search" | "folders") => void;
  revealPath: string | null;
  setRevealPath: Dispatch<SetStateAction<string | null>>;
  filesIntent: "review" | null;
  setFilesIntent: Dispatch<SetStateAction<"review" | null>>;
  setExtraNote: Dispatch<SetStateAction<DisplayNote | null>>;
  goMode: (next: Mode) => void;
  goNotes: (segment?: "search" | "folders") => void;
  setMode: Dispatch<SetStateAction<Mode>>;
  setLastMainMode: Dispatch<SetStateAction<Mode>>;
  selectNote: SelectNote;
  handleOpenNote: (slug: string, heading?: string) => void;
  openEditor: (note: DisplayNote, reviewContext: boolean) => void;
  closeNote: () => void;
  backNote: () => void;
}

export interface OverlaysSlice {
  notice: Notice | null;
  setNotice: Dispatch<SetStateAction<Notice | null>>;
  captureSource: CaptureSource | null;
  setCaptureSource: Dispatch<SetStateAction<CaptureSource | null>>;
  editorNote: EditorNoteState | null;
  setEditorNote: Dispatch<SetStateAction<EditorNoteState | null>>;
  mergeSheetOpen: boolean;
  setMergeSheetOpen: Dispatch<SetStateAction<boolean>>;
  quickAddMenu: boolean;
  setQuickAddMenu: Dispatch<SetStateAction<boolean>>;
  statusSheetOpen: boolean;
  setStatusSheetOpen: Dispatch<SetStateAction<boolean>>;
  pendingTrayOpen: boolean;
  setPendingTrayOpen: Dispatch<SetStateAction<boolean>>;
  basketSheetOpen: boolean;
  setBasketSheetOpen: Dispatch<SetStateAction<boolean>>;
  quickAdd: boolean;
  setQuickAdd: Dispatch<SetStateAction<boolean>>;
  notesVisited: boolean;
  foldersVisited: boolean;
  evidenceVisited: boolean;
  studyVisited: boolean;
  inboxVisited: boolean;
}

export interface CopilotSlice {
  copilot: CopilotApi;
  insertCopilotText: (mode: InsertMode, text: string) => void;
}
