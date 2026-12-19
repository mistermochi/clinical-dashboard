/* Moved verbatim from App.tsx (refactor Pass 2): lines 154-237. */
import { type ApiResponse, api } from "../api";
import { type CaptureDraft, type InboxIssue, type InboxKind } from "../github";
import { cap } from "./helpers";
import type { InsertMode } from "../features/copilot/openrouter";
/**
 * Input limits mirroring shared/actions.ts (the Muse space generated
 * these from the zod schemas with a build macro; here they are literal
 * and must be kept in sync with the schema max lengths).
 */
export const FIELDS = {
  logSearchMiss: {
    query: { maxLength: 200, required: true },
  },
  queueInboxCapture: {
    question: { maxLength: 500, required: true },
    context: { maxLength: 2000 },
  },
} as const;

export type State = ApiResponse<typeof api, "getState">;
export type Note = State["notes"][number];
/**
 * A note as displayed: a saved pilot note, a whole-vault entry whose body
 * may not be loaded yet, or the two merged. `bodyLoaded` distinguishes
 * "body searched/readable" from "title/path only, body still to fetch".
 */
export type DisplayNote = Note & {
  body?: string;
  live?: boolean;
  noteType: string;
  folderSpecialty: string;
  sha?: string;
  bodyLoaded: boolean;
  vault: boolean;
};

export const TYPE_LABEL: Record<string, string> = {
  condition: "Condition",
  presentation: "Presentation",
  investigation: "Investigation",
  treatment: "Treatment",
};
export const TYPE_ORDER = ["condition", "presentation", "investigation", "treatment"];
export function typeLabel(noteType: string): string {
  return TYPE_LABEL[noteType] ?? cap(noteType || "Other");
}
export function typeRank(noteType: string): number {
  const idx = TYPE_ORDER.indexOf(noteType);
  return idx === -1 ? TYPE_ORDER.length : idx;
}
export type Pending = State["pending"][number];
export type Outcome = "done" | "uncertain" | "needs_update" | "skipped";
export interface Notice {
  text: string;
  url?: string;
  urlLabel?: string;
}

/** One Inbox capture as the form produces it, before it becomes an issue. */
export interface CaptureInput {
  kind: InboxKind;
  question: string;
  context: string;
  priorityHigh: boolean;
  note: DisplayNote | null;
}
export type CaptureResult =
  | { status: "created"; issue: { number: number; url: string } }
  | { status: "appended"; issue: InboxIssue }
  | { status: "queued" };

export const KIND_LABEL_UI: Record<InboxKind, string> = {
  uncertainty: "Uncertainty",
  "lookup-later": "Look up later",
  "search-miss": "Search miss",
};

export function draftFromCapture(input: CaptureInput): CaptureDraft {
  return {
    kind: input.kind,
    question: input.question,
    context: input.context,
    priorityHigh: input.priorityHigh,
    noteTitle: input.note?.title ?? null,
    notePath: input.note?.repoPath ?? null,
    specialty:
      input.note?.folderSpecialty || input.note?.specialty || null,
  };
}

/** Whole days since an ISO instant, for Inbox age labels. */
export function ageDays(iso: string): number {
  return Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000));
}
export function ageLabel(iso: string): string {
  const days = ageDays(iso);
  if (days === 0) return "today";
  if (days === 1) return "1d ago";
  return `${days}d ago`;
}

/** Shell overlay state shapes (moved from App.tsx, tranche B). */
export interface CaptureSource {
  fixedNote: DisplayNote | null;
  input: string;
  titleHint: string;
}
export interface StagedEdit {
  path: string;
  content: string;
}
/** The one editor, with whether it carries review context. */
export interface EditorNoteState {
  note: DisplayNote;
  reviewContext: boolean;
  /** Copilot reply to place in the draft once (explicit tap). */
  initialInsert?: { mode: InsertMode; text: string } | null;
}
/** List selection callback shared by the shell screens. */
export type SelectNote = (
  slug: string,
  opts?: { query?: string; study?: boolean; evidence?: boolean },
) => void;
