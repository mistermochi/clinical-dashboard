/* The shell wiring object (tranche B): App builds this once per
 * render from its hooks and hands it to the chrome/overlay/screen
 * components, instead of drilling ~170 individual props. Values are
 * the same references App used inline before; nothing is memoised
 * differently. Type-only module — no runtime code. */
import type { Dispatch, SetStateAction } from "react";
import type { NavItem } from "../ui/app-shell";
import type {
  CaptureSource, DisplayNote, EditorNoteState, Notice, Outcome,
  SelectNote, State,
} from "./types";
import type { Mode, NoteStackEntry } from "./vault-merge";
import type { ShellPanels } from "./use-shell-panels";
import type { ScrollSync } from "./use-scroll-sync";
import type { useServerState } from "./server-state";
import type { useVaultConnection } from "./use-vault-connection";
import type { useInboxSync } from "./use-inbox-sync";
import type { InboxIssue } from "../github";
import type { useFilesSync } from "./use-files-sync";
import type { useReviewSync } from "./use-review-sync";
import type { useCapture } from "./use-capture";
import type { useBasket } from "../features/evidence/basket-store";
import type { usePendingDrafts } from "../features/pending/use-pending-drafts";
import type { PendingGroup, PendingModel } from "../features/pending/pending";
import type { ReviewOutcome, ReviewStateApi } from "../features/review/review-state";
import type { scoreQueue } from "../features/review/queue";
import type { studyBatches } from "../features/study/batches";
import type { CopilotApi } from "../features/copilot/use-copilot";
import type { InsertMode } from "../features/copilot/openrouter";

export interface ShellState {
  panels: ShellPanels;
  scroll: ScrollSync;
  vault: ReturnType<typeof useVaultConnection>;
  inbox: ReturnType<typeof useInboxSync>;
  filesSync: ReturnType<typeof useFilesSync>;
  reviewSync: ReturnType<typeof useReviewSync>;
  review: ReviewStateApi;
  basket: ReturnType<typeof useBasket>;
  copilot: CopilotApi;
  stateQuery: ReturnType<typeof useServerState>;
  state: State | undefined;
  mode: Mode;
  lastMainMode: Mode;
  topEntry: NoteStackEntry | undefined;
  topNote: DisplayNote | undefined;
  canGoBack: boolean;
  /** Week session just exhausted: show the completion state. */
  reviewComplete: boolean;
  notes: DisplayNote[];
  visibleNotes: DisplayNote[];
  searchableNotes: DisplayNote[];
  notice: Notice | null;
  setNotice: Dispatch<SetStateAction<Notice | null>>;
  pendingCount: number;
  pendingModel: PendingModel;
  pendingDrafts: ReturnType<typeof usePendingDrafts>;
  pendingUpdatePaths: ReadonlySet<string>;
  queueEntries: ReturnType<typeof scoreQueue>;
  batches: ReturnType<typeof studyBatches>;
  batchIdx: number;
  setBatchIdx: Dispatch<SetStateAction<number>>;
  notesVisited: boolean;
  foldersVisited: boolean;
  evidenceVisited: boolean;
  studyVisited: boolean;
  inboxVisited: boolean;
  notesSegment: "search" | "folders";
  chooseNotesSegment: (segment: "search" | "folders") => void;
  setNotesSegment: (segment: "search" | "folders") => void;
  revealPath: string | null;
  setRevealPath: Dispatch<SetStateAction<string | null>>;
  filesIntent: "review" | null;
  setFilesIntent: Dispatch<SetStateAction<"review" | null>>;
  setExtraNote: Dispatch<SetStateAction<DisplayNote | null>>;
  captureSource: CaptureSource | null;
  setCaptureSource: Dispatch<SetStateAction<CaptureSource | null>>;
  editorNote: EditorNoteState | null;
  setEditorNote: Dispatch<SetStateAction<EditorNoteState | null>>;
  inboxDetail: InboxIssue | null;
  setInboxDetail: Dispatch<SetStateAction<InboxIssue | null>>;
  openInboxDetail: (issue: InboxIssue) => void;
  closeInboxDetail: () => void;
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
  evidenceFor: string | null;
  citable: { slug: string; title: string; repoPath: string; text: string | null }[];
  scanBodies: { path: string; text: string; sha: string }[];
  headerTitle: string;
  statusLabel: string;
  wordCount: number;
  refreshing: boolean;
  navItems: NavItem[];
  addItem: NavItem;
  settingsItem: NavItem;
  goMode: (next: Mode) => void;
  goNotes: (segment?: "search" | "folders") => void;
  setMode: Dispatch<SetStateAction<Mode>>;
  setLastMainMode: Dispatch<SetStateAction<Mode>>;
  selectNote: SelectNote;
  handleOpenNote: (slug: string, heading?: string) => void;
  openEditor: (note: DisplayNote, reviewContext: boolean) => void;
  disconnect: () => void;
  advanceStudy: (note: DisplayNote, outcome: Outcome) => void;
  advanceAfterEditor: (note: DisplayNote, outcome: ReviewOutcome) => void;
  insertCopilotText: (mode: InsertMode, text: string) => void;
  handlePendingAction: (group: PendingGroup) => void;
  handlePendingDiscard: (group: PendingGroup) => void;
  openDraftFromTray: (path: string) => void;
  submitCapture: ReturnType<typeof useCapture>["submitCapture"];
  appendCapture: ReturnType<typeof useCapture>["appendCapture"];
  submitSearchMiss: ReturnType<typeof useCapture>["submitSearchMiss"];
  closeNote: () => void;
  backNote: () => void;
}
