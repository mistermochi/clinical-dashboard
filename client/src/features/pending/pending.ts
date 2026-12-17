/* Unified Pending tray model (Simplify Phase C).
 *
 * One place lists everything waiting on the user, grouped by the
 * flow that finishes it. Pure: App feeds it the live slices (staged
 * file ops, citation basket, editor drafts, outbox rows, the paused
 * merge) and routes each group's action back into the existing flow
 * — no engine is rewritten here.
 *
 * The count definition (also shown in the tray header): every item
 * waiting on you, counted once — staged file changes, editor
 * drafts, basket picks and queued actions. A merge-needed update is
 * the same queued row, so it moves to its own group instead of
 * counting twice. Already-submitted work (open PRs, Inbox issues)
 * is not pending and never counts.
 */
import { buildDiffModel, diffSummaryText } from "../editor/diff-model";
import { type StagedOp, opLabel } from "../files/ops";

export const PENDING_DEFINITION =
  "Counts everything waiting on you, once: staged file changes, editor drafts, basket picks and queued actions. Open PRs and Inbox issues are already submitted, so they don't count.";

export type PendingGroupId =
  | "merge"
  | "staged"
  | "drafts"
  | "basket"
  | "capture"
  | "updates"
  | "files-pr"
  | "inbox"
  | "other";

export interface PendingItem {
  key: string;
  label: string;
  detail?: string;
  /** Editor-draft items: repo path, for per-item Open/Discard. */
  draftPath?: string;
}

export interface PendingGroup {
  id: PendingGroupId;
  title: string;
  count: number;
  summary: string;
  items: PendingItem[];
  /** Primary action into the existing flow; null = nothing to tap. */
  actionLabel: string | null;
  secondaryLabel: string | null;
  /** Discard-all label where discarding is safe; else null. */
  discardLabel: string | null;
}

export interface PendingModel {
  groups: PendingGroup[];
  total: number;
}

/** Structural slice of an outbox row (state.pending). */
export interface PendingRowInput {
  id: number;
  kind: string;
  noteTitle: string;
  detail: Record<string, unknown>;
  createdAt: string;
}

/** Structural slice of an editor draft (draft-store). */
export interface DraftInput {
  path: string;
  draftText: string;
  originalText: string | null;
  draftFrontmatter?: string | null;
  originalFrontmatter?: string | null;
  pendingImages?: unknown[];
  updatedAt: number;
}

export interface PendingInput {
  stagedOps: StagedOp[];
  basket: { key: string; title: string }[];
  drafts: DraftInput[];
  rows: PendingRowInput[];
  /** Outbox id of the queued update paused for merge review. */
  mergeNeededPendingId: number | null;
  connected: boolean;
}

export const KIND_LABEL: Record<string, string> = {
  done: "Done",
  uncertain: "Uncertain",
  lookup_later: "Look up later",
  needs_update: "Needs update",
  flag_accepted: "Flag accepted",
  flag_dismissed: "Flag dismissed",
  search_miss: "Search miss",
  update_pr: "Update PR",
  files_pr: "Files PR",
};

/** Plain detail line for a queued row (moved from the sync panel). */
export function queueDetail(p: PendingRowInput): string {
  const d = p.detail;
  const parts: string[] = [];
  if (typeof d.uncertainty === "string") parts.push(d.uncertainty);
  if (typeof d.flagReason === "string") parts.push(d.flagReason);
  if (typeof d.evidenceLastChecked === "string")
    parts.push(`evidence_last_checked → ${d.evidenceLastChecked}`);
  if (typeof d.reviewDue === "string") parts.push(`review_due → ${d.reviewDue}`);
  if (p.kind === "update_pr" && d.update && typeof d.update === "object") {
    const u = d.update as Record<string, unknown>;
    const refs = Array.isArray(u.references) ? u.references.length : 0;
    if (u.source === "capture")
      parts.push(
        refs > 0
          ? `${refs} captured source${refs === 1 ? "" : "s"} to cite`
          : "captured source to cite",
      );
    else {
      parts.push(u.outcome === "no-change" ? "no change needed" : "note updated");
      if (refs > 0)
        parts.push(`${refs} reference${refs === 1 ? "" : "s"} to add`);
    }
    if (typeof u.practiceChange === "string" && u.practiceChange)
      parts.push(u.practiceChange);
    // Shared ChangeSet presentation: the same diff summary the
    // editor's review shows, when both sides are queued.
    if (typeof u.editedBody === "string" && typeof u.baseBody === "string") {
      const summary = diffSummaryText(buildDiffModel(u.baseBody, u.editedBody));
      if (summary !== "No changes") parts.push(summary);
    }
    parts.push("opens as a PR when GitHub connects");
  }
  if (p.kind === "files_pr") parts.push("opens as a files PR when GitHub connects");
  if (typeof d.repoPath === "string") parts.push(d.repoPath);
  return parts.join(" · ");
}

/** A draft counts only when it actually differs from its base. */
export function isChangedDraft(draft: DraftInput): boolean {
  if ((draft.pendingImages?.length ?? 0) > 0) return true;
  if ((draft.draftFrontmatter ?? null) !== (draft.originalFrontmatter ?? null))
    return true;
  if (draft.originalText === null) return draft.draftText.trim().length > 0;
  return draft.draftText !== draft.originalText;
}

export function draftTitle(path: string): string {
  const base = path.split("/").pop() ?? path;
  return base.replace(/\.md$/i, "") || path;
}

function draftDetail(draft: DraftInput): string {
  const parts: string[] = [draft.path];
  if (draft.originalText !== null && draft.draftText !== draft.originalText) {
    const summary = diffSummaryText(
      buildDiffModel(draft.originalText, draft.draftText),
    );
    if (summary !== "No changes") parts.push(summary);
  }
  if ((draft.draftFrontmatter ?? null) !== (draft.originalFrontmatter ?? null))
    parts.push("properties changed");
  const images = draft.pendingImages?.length ?? 0;
  if (images > 0) parts.push(`${images} image${images === 1 ? "" : "s"} to upload`);
  return parts.join(" · ");
}

function rowItem(row: PendingRowInput): PendingItem {
  return {
    key: `row-${row.id}`,
    label: row.noteTitle,
    detail: queueDetail(row) || undefined,
  };
}

function isCaptureRow(row: PendingRowInput): boolean {
  if (row.kind !== "update_pr") return false;
  const update = row.detail.update;
  return (
    Boolean(update) &&
    typeof update === "object" &&
    (update as Record<string, unknown>).source === "capture"
  );
}

const INBOX_KINDS = new Set(["uncertain", "lookup_later", "search_miss"]);

export function buildPendingModel(input: PendingInput): PendingModel {
  const { connected } = input;
  const groups: PendingGroup[] = [];
  const push = (group: PendingGroup) => {
    if (group.count > 0) groups.push(group);
  };

  const mergeRow =
    input.mergeNeededPendingId === null
      ? undefined
      : input.rows.find((r) => r.id === input.mergeNeededPendingId);
  push({
    id: "merge",
    title: "Needs merge review",
    count: mergeRow ? 1 : 0,
    summary:
      "A queued update paused because the note changed on GitHub. Combine the versions to finish it — nothing was overwritten.",
    items: mergeRow ? [rowItem(mergeRow)] : [],
    actionLabel: "Review merge",
    secondaryLabel: null,
    discardLabel: null,
  });

  push({
    id: "staged",
    title: "Staged file changes",
    count: input.stagedOps.length,
    summary: connected
      ? "File changes on this device, not submitted yet. Review them together and open one PR."
      : "File changes on this device, not submitted yet. Review them together; they queue as one PR until GitHub connects.",
    items: input.stagedOps.map((op) => ({
      key: `op-${op.id}`,
      label: opLabel(op),
    })),
    actionLabel: "Review in Notes",
    secondaryLabel: null,
    discardLabel: "Discard all",
  });

  const changedDrafts = input.drafts
    .filter(isChangedDraft)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  push({
    id: "drafts",
    title: "Editor drafts",
    count: changedDrafts.length,
    summary:
      "Unsaved writing on this device. Open a draft to keep writing, review the diff and submit it.",
    items: changedDrafts.map((draft) => ({
      key: `draft-${draft.path}`,
      label: draftTitle(draft.path),
      detail: draftDetail(draft),
      draftPath: draft.path,
    })),
    actionLabel: "Open latest draft",
    secondaryLabel: null,
    discardLabel: null,
  });

  push({
    id: "basket",
    title: "Citation basket",
    count: input.basket.length,
    summary: "Picked references waiting to be cited into a note.",
    items: input.basket.map((item) => ({
      key: `basket-${item.key}`,
      label: item.title,
    })),
    actionLabel: "Review & cite",
    secondaryLabel: null,
    discardLabel: "Clear basket",
  });

  const rest = input.rows.filter((r) => r !== mergeRow);
  const captureRows = rest.filter(isCaptureRow);
  const updateRows = rest.filter(
    (r) => r.kind === "update_pr" && !isCaptureRow(r),
  );
  const filesRows = rest.filter((r) => r.kind === "files_pr");
  const inboxRows = rest.filter((r) => INBOX_KINDS.has(r.kind));
  const otherRows = rest.filter(
    (r) =>
      r.kind !== "update_pr" && r.kind !== "files_pr" && !INBOX_KINDS.has(r.kind),
  );

  const queuedSummary = (what: string) =>
    connected
      ? `${what} Still queued — sync to finish now.`
      : `${what} Finishes automatically when GitHub connects.`;
  const syncAction = connected ? "Sync now" : "Connect GitHub";

  push({
    id: "capture",
    title: "Captured sources",
    count: captureRows.length,
    summary: queuedSummary("Sources captured into a note's References, waiting to land as a PR."),
    items: captureRows.map(rowItem),
    actionLabel: syncAction,
    secondaryLabel: null,
    discardLabel: null,
  });

  push({
    id: "updates",
    title: "Queued note updates",
    count: updateRows.length,
    summary: queuedSummary("Note updates saved offline, waiting to open as PRs."),
    items: updateRows.map(rowItem),
    actionLabel: syncAction,
    secondaryLabel: null,
    discardLabel: null,
  });

  push({
    id: "files-pr",
    title: "Queued file batches",
    count: filesRows.length,
    summary: queuedSummary("Staged file batches queued offline, each waiting to open as one PR."),
    items: filesRows.map((row) => {
      const payload = row.detail.filesPr;
      const lines =
        payload && typeof payload === "object" &&
        Array.isArray((payload as Record<string, unknown>).summaryLines)
          ? ((payload as Record<string, unknown>).summaryLines as unknown[])
              .filter((l): l is string => typeof l === "string")
          : [];
      return {
        key: `row-${row.id}`,
        label: row.noteTitle,
        detail: lines.length ? lines.join(" · ") : queueDetail(row) || undefined,
      };
    }),
    actionLabel: syncAction,
    secondaryLabel: null,
    discardLabel: null,
  });

  push({
    id: "inbox",
    title: "Queued Inbox captures",
    count: inboxRows.length,
    summary: queuedSummary("Questions waiting to become Inbox issues."),
    items: inboxRows.map((row) => {
      const capture = row.detail.capture;
      const question =
        capture && typeof capture === "object" &&
        typeof (capture as Record<string, unknown>).question === "string"
          ? ((capture as Record<string, unknown>).question as string)
          : typeof row.detail.uncertainty === "string"
            ? row.detail.uncertainty
            : typeof row.detail.query === "string"
              ? row.detail.query
              : row.noteTitle;
      return {
        key: `row-${row.id}`,
        label: question,
        detail: `${KIND_LABEL[row.kind] ?? row.kind}${row.noteTitle && row.noteTitle !== question ? ` · ${row.noteTitle}` : ""}`,
      };
    }),
    actionLabel: "Open Inbox",
    secondaryLabel: connected ? "Sync now" : null,
    discardLabel: null,
  });

  push({
    id: "other",
    title: "Queued actions",
    count: otherRows.length,
    summary:
      "Review actions recorded on this device, waiting to sync. Export them below if you need a copy.",
    items: otherRows.map((row) => ({
      key: `row-${row.id}`,
      label: row.noteTitle,
      detail:
        [KIND_LABEL[row.kind] ?? row.kind, queueDetail(row)]
          .filter(Boolean)
          .join(" · ") || undefined,
    })),
    actionLabel: null,
    secondaryLabel: null,
    discardLabel: null,
  });

  return {
    groups,
    total: groups.reduce((sum, g) => sum + g.count, 0),
  };
}
