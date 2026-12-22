/* Queued captures: pure pending-row decoding, split from inbox.tsx
 * so the shell's inbox sync does not pull the Inbox screen into the
 * initial bundle. */
import { type Pending } from "../../app/types";
import type { CaptureDraft, InboxKind } from "../../github/inbox";
import { parseVaultPath } from "../../github/vault";

export interface QueuedCapture {
  pendingId: number;
  draft: CaptureDraft;
  createdAt: string;
}

export function queuedCapture(p: Pending): QueuedCapture | null {
  if (!["uncertain", "lookup_later", "search_miss"].includes(p.kind)) return null;
  const capture = p.detail.capture;
  if (capture && typeof capture === "object") {
    const c = capture as Record<string, unknown>;
    if (typeof c.question === "string" && c.question.trim()) {
      const kind: InboxKind =
        c.kind === "lookup-later" || c.kind === "search-miss" ? c.kind : "uncertainty";
      return {
        pendingId: p.id,
        createdAt: p.createdAt,
        draft: {
          kind,
          question: c.question,
          context: typeof c.context === "string" ? c.context : "",
          priorityHigh: c.priorityHigh === true,
          noteTitle: typeof c.noteTitle === "string" ? c.noteTitle : null,
          notePath: typeof c.notePath === "string" ? c.notePath : null,
          specialty: typeof c.specialty === "string" ? c.specialty : null,
        },
      };
    }
  }
  if (p.kind === "search_miss") {
    const query = typeof p.detail.query === "string" ? p.detail.query : p.noteTitle;
    return {
      pendingId: p.id,
      createdAt: p.createdAt,
      draft: { kind: "search-miss", question: query },
    };
  }
  if (typeof p.detail.uncertainty === "string" && p.detail.uncertainty.trim()) {
    const notePath = typeof p.detail.repoPath === "string" ? p.detail.repoPath : null;
    return {
      pendingId: p.id,
      createdAt: p.createdAt,
      draft: {
        kind: p.kind === "lookup_later" ? "lookup-later" : "uncertainty",
        question: p.detail.uncertainty,
        noteTitle: p.noteTitle || null,
        notePath,
        specialty: notePath ? parseVaultPath(notePath).folderSpecialty || null : null,
      },
    };
  }
  return null;
}
