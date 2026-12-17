/* Files Phase 2/3 submission: staged ops (+ link rewrites computed
 * in links.ts) -> one atomic PR, or the offline outbox (files_pr
 * rows) syncing through the same path on connect. Committed ops keep
 * overlaying until the PR merges; the overlay clears itself once the
 * base tree contains their effect. Before a PR submit with link
 * rewriting on, the vault tree is re-fetched: if main moved since
 * the scan, changed bodies are re-fetched and the plan recomputed —
 * a changed affected set stops the submit for a fresh preview,
 * never forces. */
import { api } from "../api";
import { remapDraftPaths } from "../features/editor/draft-store";
import {
  applyStagedOps,
  buildTreeEntries,
  newOpId,
  opLabel,
  queuedFilesPr,
  remapPath,
} from "../features/files/ops";
import {
  type ScanBody,
  computeLinkPlan,
  linkPlanSignature,
  mergeLinkEntries,
  overlayBodies,
} from "../features/files/links";
import {
  committedMerged,
  useStagedFiles,
} from "../features/files/staged";
import { type RepoFile } from "../features/files/tree";
import { type ReviewStateApi } from "../features/review/review-state";
import {
  type GithubConnection,
  createFilesPullRequest,
  fetchPullRequest,
  fetchRepoFile,
  fetchVaultTree,
  todayLocal,
} from "../github";
import { type Notice, type State } from "./types";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export function useFilesSync({
  state,
  connected,
  connection,
  connectionRef,
  vaultFiles,
  fallbackFiles,
  bodies,
  review,
  setNotice,
  onVaultMoved,
}: {
  state: State | undefined;
  connected: boolean;
  connection: GithubConnection | null;
  connectionRef: { current: GithubConnection | null };
  vaultFiles: RepoFile[] | null;
  fallbackFiles: RepoFile[];
  /** Cached note bodies (raw) for the link scan. */
  bodies: ScanBody[];
  review: ReviewStateApi;
  setNotice: (notice: Notice) => void;
  /** Refresh the vault tree/bodies after main moved under a scan. */
  onVaultMoved: () => void;
}) {
  const queryClient = useQueryClient();
  const staged = useStagedFiles();
  const attemptedRef = useRef(new Set<number>());
  const runningRef = useRef(false);
  const [filesSyncError, setFilesSyncError] = useState<string | null>(null);
  const prCheckedRef = useRef<number | null>(null);

  const baseFiles = vaultFiles ?? fallbackFiles;
  const queued = useMemo(
    () =>
      (state?.pending ?? [])
        .map(queuedFilesPr)
        .filter((q) => q !== null),
    [state],
  );

  /* Overlay self-clears once the merged PR's effect is in the tree. */
  useEffect(() => {
    if (!vaultFiles || !staged.state.committed.length) return;
    if (committedMerged(vaultFiles, staged.state.committed)) {
      staged.clearCommitted();
      setNotice({ text: "Files PR merged — tree is up to date." });
    }
    // staged identity changes per render; state fields are the trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vaultFiles, staged.state.committed]);

  /* A closed-unmerged files PR: keep overlaying, but say so once. */
  useEffect(() => {
    const pr = staged.state.pr;
    if (!connected || !connection || !pr) return;
    if (prCheckedRef.current === pr.number) return;
    prCheckedRef.current = pr.number;
    void fetchPullRequest(connection, pr.number)
      .then((stateNow) => {
        if (stateNow.merged) {
          staged.clearCommitted();
          setNotice({
            text: `Files PR #${pr.number} merged — refresh to see the tree.`,
            url: pr.url,
            urlLabel: `PR #${pr.number}`,
          });
        } else if (stateNow.state !== "open") {
          setNotice({
            text: `Files PR #${pr.number} was closed without merging. Its changes still overlay the tree; review to open a fresh PR or stop overlaying.`,
            url: pr.url,
            urlLabel: `PR #${pr.number}`,
          });
        }
      })
      .catch(() => {
        prCheckedRef.current = null;
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected, connection, staged.state.pr]);

  const submitStaged = useCallback(
    async (mode: "pr" | "queue", updateLinks = true) => {
      const ops = staged.state.staged;
      if (!ops.length) throw new Error("Nothing staged.");
      const committed = staged.state.committed;

      const buildPlan = (mainFiles: RepoFile[], scanBodies: ScanBody[]) => {
        const committedOverlay = applyStagedOps(mainFiles, committed);
        const baseEntries = buildTreeEntries(committedOverlay, ops);
        /* Strip-on-trash is explicit in the delete confirm and
         * applies even when the Review Update-links toggle is off;
         * the toggle only gates rename/move rewriting. */
        const plan = computeLinkPlan(
          committedOverlay,
          ops,
          overlayBodies(mainFiles, committed, scanBodies),
          { updateLinks },
        );
        const entries = mergeLinkEntries(baseEntries, plan);
        return { plan, entries };
      };

      let { plan, entries } = buildPlan(baseFiles, bodies);
      if (!entries.length)
        throw new Error(
          "These staged changes cancel out — nothing to submit. Discard them or stage a real change.",
        );

      /* Main moved since the scan? Re-fetch the tree; changed or new
         markdown bodies are re-fetched and the plan recomputed. If
         the affected set changed, stop for a fresh preview. */
      const conn = connectionRef.current;
      if (mode === "pr" && conn && plan?.hasLinkOps) {
        const fresh = await fetchVaultTree(conn, null);
        const freshFiles = fresh.files;
        const baseShaByPath = new Map(baseFiles.map((f) => [f.path, f.sha]));
        const freshShaByPath = new Map(freshFiles.map((f) => [f.path, f.sha]));
        const changedMd = freshFiles.filter(
          (f) =>
            /\.md$/i.test(f.path) &&
            baseShaByPath.get(f.path) !== f.sha,
        );
        const deletedAny = baseFiles.some(
          (f) => !freshShaByPath.has(f.path),
        );
        const changedAny =
          changedMd.length > 0 ||
          deletedAny ||
          freshFiles.some((f) => baseShaByPath.get(f.path) !== f.sha);
        if (changedAny) {
          if (changedMd.length > 250) {
            onVaultMoved();
            throw new Error(
              "Stopped — the vault changed a lot on GitHub since links were scanned, so nothing was submitted and your staged changes are kept. The tree is refreshing; check the updated link preview, then submit again.",
            );
          }
          const freshBodies: ScanBody[] = bodies.filter(
            (b) => b.sha !== undefined && freshShaByPath.get(b.path) === b.sha,
          );
          for (let i = 0; i < changedMd.length; i += 6) {
            const batch = changedMd.slice(i, i + 6);
            const fetched = await Promise.all(
              batch.map(async (f) => {
                const file = await fetchRepoFile(conn, f.path);
                return { path: f.path, text: file.raw, sha: f.sha };
              }),
            );
            freshBodies.push(...fetched);
          }
          const committedNowMerged = committedMerged(freshFiles, committed);
          const rebuilt = committedNowMerged
            ? (() => {
                const baseEntries = buildTreeEntries(freshFiles, ops);
                const freshPlan = computeLinkPlan(freshFiles, ops, freshBodies, { updateLinks });
                return {
                  plan: freshPlan,
                  entries: mergeLinkEntries(baseEntries, freshPlan),
                };
              })()
            : buildPlan(freshFiles, freshBodies);
          if (
            linkPlanSignature(rebuilt.plan, rebuilt.entries) !==
            linkPlanSignature(plan, entries)
          ) {
            onVaultMoved();
            throw new Error(
              "Stopped — the vault changed on GitHub since links were scanned, so nothing was submitted and your staged changes are kept. The tree is refreshing; check the updated link preview, then submit again.",
            );
          }
          plan = rebuilt.plan;
          entries = rebuilt.entries;
        }
      }

      const summaryLines = ops.map(opLabel);
      if (plan.totalLinks > 0)
        summaryLines.push(
          plan.strippedLinks === plan.totalLinks
            ? `Strip ${plan.totalLinks} link${plan.totalLinks === 1 ? "" : "s"} to display text in ${plan.affectedFiles} file${plan.affectedFiles === 1 ? "" : "s"}`
            : `Update ${plan.totalLinks} link${plan.totalLinks === 1 ? "" : "s"} in ${plan.affectedFiles} file${plan.affectedFiles === 1 ? "" : "s"}${
                plan.strippedLinks > 0
                  ? ` (${plan.strippedLinks} stripped to display text)`
                  : ""
              }`,
        );
      if (plan.ambiguous.length > 0)
        summaryLines.push(
          `${plan.ambiguous.length} ambiguous link${plan.ambiguous.length === 1 ? "" : "s"} left unchanged (duplicate names — see panel preview)`,
        );
      if (!updateLinks && ops.some((op) => op.kind === "rename" || op.kind === "move"))
        summaryLines.push("Links not updated (turned off in Review)");
      const summary = `Files: ${ops.length} change${ops.length === 1 ? "" : "s"}`;
      const linkRewriteOps = plan.rewrites.map((r) => ({
        id: newOpId(),
        kind: "link-rewrite" as const,
        path: r.path,
        content: r.after,
      }));
      if (mode === "queue" || !connectionRef.current) {
        const queuedRow = await api.queueFilesPr({
          summary,
          summaryLines,
          entries: entries.map((e) => ({
            path: e.path,
            sha: e.sha,
            content: e.content,
            fromPath: e.fromPath,
            baseSha: e.baseSha,
            overwrite: e.overwrite,
          })),
          ops: ops as unknown as Record<string, unknown>[],
        });
        staged.markCommitted(null, queuedRow.id, linkRewriteOps);
        await queryClient.invalidateQueries({ queryKey: ["state"] });
        setNotice({
          text: "Queued — opens as one files PR when GitHub connects.",
        });
        return;
      }
      const pr = await createFilesPullRequest(connectionRef.current, {
        entries,
        summaryLines,
        date: todayLocal(),
        reuseBranch: staged.state.pr?.branch ?? null,
      });
      staged.markCommitted(
        { number: pr.number, url: pr.url, branch: pr.branch },
        null,
        linkRewriteOps,
      );
      setNotice({
        text: pr.reusedPr
          ? `Added to files PR #${pr.number}.`
          : `Files PR #${pr.number} opened.`,
        url: pr.url,
        urlLabel: `PR #${pr.number}`,
      });
    },
    [staged, baseFiles, bodies, connectionRef, queryClient, setNotice, onVaultMoved],
  );

  /* Offline-queued batches sync on connect, same atomic path.
   * force = manual retry from the Pending tray after a failure. */
  const syncQueued = useCallback(async (force = false) => {
    const conn = connectionRef.current;
    if (!conn || runningRef.current) return;
    const pending = queued.filter(
      (q) => force || !attemptedRef.current.has(q.pendingId),
    );
    if (!pending.length) return;
    runningRef.current = true;
    setFilesSyncError(null);
    try {
      for (const item of pending) {
        attemptedRef.current.add(item.pendingId);
        const pr = await createFilesPullRequest(conn, {
          entries: item.entries,
          summaryLines: item.summaryLines.length
            ? item.summaryLines
            : item.ops.length
              ? item.ops.map(opLabel)
              : [item.summary],
          date: todayLocal(),
          reuseBranch: staged.state.pr?.branch ?? null,
        });
        await api.markSynced({ ids: [item.pendingId] });
        if (staged.state.queuedId === item.pendingId)
          staged.markQueuedSynced({
            number: pr.number,
            url: pr.url,
            branch: pr.branch,
          });
        setNotice({
          text: `Queued file changes synced — PR #${pr.number}.`,
          url: pr.url,
          urlLabel: `PR #${pr.number}`,
        });
      }
    } catch (e) {
      const message =
        e instanceof Error
          ? `Queued file changes could not sync: ${e.message} They stay in Pending.`
          : "Queued file changes could not sync. They stay in Pending.";
      setFilesSyncError(message);
      setNotice({ text: message });
    } finally {
      runningRef.current = false;
      await queryClient.invalidateQueries({ queryKey: ["state"] });
    }
  }, [queued, connectionRef, queryClient, setNotice, staged]);

  useEffect(() => {
    if (connected && queued.length) void syncQueued();
  }, [connected, connection, queued.length, syncQueued]);

  /** Review queue + drafts + outbox paths follow a rename/move. */
  const remapLocal = useCallback(
    (from: string, to: string, folder: boolean) => {
      review.remapPaths((path) => remapPath(path, from, to, folder));
      void remapDraftPaths((path) =>
        remapPath(path, from, to, folder),
      ).catch(() => {});
      void api
        .remapPendingPath({ from, to, folder })
        .then(() => queryClient.invalidateQueries({ queryKey: ["state"] }))
        .catch(() => {});
    },
    [review, queryClient],
  );

  /** Staged-created note content at a path, for the note-page Edit. */
  const stagedContentAt = useCallback(
    (path: string): string | null => {
      const overlay = applyStagedOps(baseFiles, [
        ...staged.state.committed,
        ...staged.state.staged,
      ]);
      return overlay.find((f) => f.path === path)?.content ?? null;
    },
    [baseFiles, staged.state],
  );

  const saveStagedContent = useCallback(
    (path: string, content: string) => {
      staged.stage({ id: newOpId(), kind: "edit", path, content });
      setNotice({ text: "Staged note saved — review in Pending when ready." });
    },
    [staged, setNotice],
  );

  /** Original paths hidden by a staged/committed trash op, so
   * Lookup and the review queue drop them before the PR merges. */
  const trashedPaths = useMemo(() => {
    const overlay = applyStagedOps(baseFiles, [
      ...staged.state.committed,
      ...staged.state.staged,
    ]);
    return new Set(
      overlay
        .filter((f) => f.staged === "trashed" && f.stagedFrom)
        .map((f) => f.stagedFrom as string),
    );
  }, [baseFiles, staged.state]);

  return {
    staged,
    trashedPaths,
    submitStaged,
    remapLocal,
    stagedContentAt,
    saveStagedContent,
    stagedCount: staged.state.staged.length,
    syncQueuedFiles: () => void syncQueued(true),
    filesSyncError,
  };
}
