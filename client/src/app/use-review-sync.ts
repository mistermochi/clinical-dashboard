/* Offline review-loop updates: queued update_pr outbox rows open as
 * PRs when GitHub connects, same pattern as queued Inbox captures.
 * A note changed since queueing pauses the sync in a named
 * merge-review state (Phase 4): the row stays queued, the merge is
 * reviewed in the sync panel, and the combined version then saves
 * through the same atomic commit path. */
import { api } from "../api";
import {
  type FrontmatterOverrides,
  type MergeContext,
  hasMalformedFrontmatter,
} from "../features/editor/merge";
import { savePanelPr } from "../features/editor/pr-record";
import {
  type QueuedUpdate,
  queuedUpdate,
} from "../features/review/queued-update";
import { type ReviewStateApi } from "../features/review/review-state";
import {
  type GithubConnection,
  UpdateMergeNeededError,
  addMonths,
  createUpdatePullRequest,
  parseFrontmatter,
  reviewMonthsFor,
  todayLocal,
} from "../github";
import { type Notice, type State } from "./types";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export interface QueuedMergeNeeded {
  item: QueuedUpdate;
  context: MergeContext;
}

interface MergeResolution {
  resolved: string;
  diffAgainst: string;
  overrides: FrontmatterOverrides;
}

export function useReviewSync({
  state,
  connected,
  connection,
  connectionRef,
  review,
  setNotice,
}: {
  state: State | undefined;
  connected: boolean;
  connection: GithubConnection | null;
  connectionRef: { current: GithubConnection | null };
  review: ReviewStateApi;
  setNotice: (notice: Notice) => void;
}) {
  const queryClient = useQueryClient();
  const [syncError, setSyncError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [mergeNeeded, setMergeNeeded] = useState<QueuedMergeNeeded | null>(
    null,
  );
  const attemptedRef = useRef(new Set<number>());
  const runningRef = useRef(false);
  const queued = useMemo(
    () =>
      (state?.pending ?? [])
        .map(queuedUpdate)
        .filter((q): q is QueuedUpdate => q !== null && q.notePath !== ""),
    [state],
  );

  const submitQueued = useCallback(
    async (
      conn: GithubConnection,
      item: QueuedUpdate,
      resolution?: MergeResolution,
      context?: MergeContext,
    ) => {
      const checkedDate = todayLocal();
      const theirsBody = resolution
        ? context?.bodyOnly
          ? resolution.diffAgainst
          : parseFrontmatter(resolution.diffAgainst).body.trim()
        : null;
      const resolvedBody = resolution
        ? context?.bodyOnly
          ? resolution.resolved
          : parseFrontmatter(resolution.resolved).body.trim()
        : null;
      const pr = await createUpdatePullRequest(conn, {
        note: {
          title: item.noteTitle,
          slug: item.noteSlug,
          repoPath: item.notePath,
        },
        outcome:
          resolution && resolvedBody !== null && theirsBody !== null &&
          resolvedBody.trim() !== theirsBody.trim()
            ? "updated"
            : item.outcome,
        editedBody: resolution
          ? resolvedBody !== null &&
            resolvedBody.trim() !== (theirsBody ?? "").trim()
            ? resolvedBody
            : null
          : item.editedBody,
        baseBody: resolution ? theirsBody : item.baseBody,
        baseRaw: resolution
          ? context?.bodyOnly
            ? null
            : resolution.diffAgainst
          : item.baseRaw,
        ancestorRaw: resolution
          ? (context?.mainRaw ?? null)
          : item.ancestorRaw,
        frontmatterOverrides: resolution
          ? resolution.overrides
          : item.frontmatterOverrides,
        combinedWithNewer: Boolean(resolution) || item.combinedWithNewer,
        exactNoteText: resolution
          ? !context?.bodyOnly &&
            (hasMalformedFrontmatter(resolution.resolved) ||
              hasMalformedFrontmatter(resolution.diffAgainst))
            ? resolution.resolved
            : null
          : item.exactNoteText,
        baseSnapshot: resolution
          ? (context?.snapshot ?? item.baseSnapshot)
          : item.baseSnapshot,
        references: item.references,
        evidenceSourceAdditions: item.evidenceSourceAdditions,
        practiceChange: item.practiceChange,
        checkedDate,
        reviewDue:
          item.reviewDueEdited && item.reviewDue
            ? item.reviewDue
            : addMonths(checkedDate, reviewMonthsFor(item.volatility)),
        volatility: item.volatility,
        depth: item.depth,
        specialty: item.specialty,
        setActive: item.setActive,
        pendingImages: item.pendingImages,
      });
      await api.markSynced({ ids: [item.pendingId] });
      review.recordOutcome(
        {
          repoPath: item.notePath,
          slug: item.noteSlug,
          title: item.noteTitle,
        },
        item.outcome,
        { prUrl: pr.url },
      );
      savePanelPr({
        path: item.notePath,
        branch: pr.branch,
        number: pr.number,
        url: pr.url,
        recordedAt: Date.now(),
      });
      setNotice({
        text:
          (pr.reusedPr
            ? `Queued update synced — updated existing PR for ${item.noteTitle}.`
            : `Queued update synced — PR opened for ${item.noteTitle}.`) +
          (pr.mergeable === false
            ? " It needs attention on GitHub because the note also changed there."
            : ""),
        url: pr.url,
        urlLabel: `PR #${pr.number}`,
      });
      return pr;
    },
    [review, setNotice],
  );

  const syncQueuedUpdates = useCallback(
    async (force: boolean) => {
      const conn = connectionRef.current;
      if (!conn || runningRef.current) return;
      const pending = queued.filter(
        (q) => force || !attemptedRef.current.has(q.pendingId),
      );
      if (!pending.length) return;
      runningRef.current = true;
      setSyncing(true);
      setSyncError(null);
      const submitted = new Set<number>();
      try {
        for (const item of pending) {
          attemptedRef.current.add(item.pendingId);
          try {
            await submitQueued(conn, item);
            submitted.add(item.pendingId);
          } catch (e) {
            if (e instanceof UpdateMergeNeededError) {
              setMergeNeeded({ item, context: e.merge });
              setSyncError(
                `Queued update for ${item.noteTitle} needs merge review — the note changed on GitHub since it was queued. It stays in Pending until you combine the versions.`,
              );
              setNotice({
                text: `Queued update for ${item.noteTitle} needs merge review — open Pending (status pill, top right) to combine versions.`,
              });
              return;
            }
            throw e;
          }
        }
        // Preserve a paused merge whose row is still queued and was
        // skipped as already attempted (e.g. reconnect sync): only
        // clear it once that row actually submitted or left the queue.
        setMergeNeeded((prev) =>
          prev &&
          !submitted.has(prev.item.pendingId) &&
          queued.some((q) => q.pendingId === prev.item.pendingId)
            ? prev
            : null,
        );
      } catch (e) {
        setSyncError(
          e instanceof Error
            ? `Update sync stopped: ${e.message} Queued updates stay in Pending.`
            : "Update sync stopped. Queued updates stay in Pending.",
        );
      } finally {
        runningRef.current = false;
        setSyncing(false);
        await queryClient.invalidateQueries({ queryKey: ["state"] });
      }
    },
    [queued, queryClient, setNotice, connectionRef, submitQueued],
  );

  /** Save the reviewed combined version for the paused queued update,
   *  then continue syncing whatever remains. A further change raises
   *  a fresh merge state instead of overwriting. */
  const resolveQueuedMerge = useCallback(
    async (resolution: MergeResolution) => {
      const conn = connectionRef.current;
      if (!conn || !mergeNeeded || runningRef.current) return;
      runningRef.current = true;
      setSyncing(true);
      try {
        await submitQueued(
          conn,
          mergeNeeded.item,
          resolution,
          mergeNeeded.context,
        );
        setMergeNeeded(null);
        setSyncError(null);
      } catch (e) {
        if (e instanceof UpdateMergeNeededError) {
          setMergeNeeded({ item: mergeNeeded.item, context: e.merge });
          setSyncError(
            `Queued update for ${mergeNeeded.item.noteTitle} changed again on GitHub — review the updated merge. It stays in Pending.`,
          );
          throw new Error(
            "The note changed again on GitHub. Review the updated merge below.",
          );
        }
        throw e;
      } finally {
        runningRef.current = false;
        setSyncing(false);
        await queryClient.invalidateQueries({ queryKey: ["state"] });
      }
      // Continue with any remaining queued updates.
      void syncQueuedUpdates(false);
    },
    [connectionRef, mergeNeeded, queryClient, submitQueued, syncQueuedUpdates],
  );

  useEffect(() => {
    if (connected && queued.length > 0) void syncQueuedUpdates(false);
  }, [connected, connection, queued.length, syncQueuedUpdates]);

  return {
    queuedUpdates: queued,
    pendingUpdateCount: queued.length,
    updateSyncError: syncError,
    updateSyncing: syncing,
    syncQueuedUpdates,
    mergeNeeded,
    resolveQueuedMerge,
  };
}
