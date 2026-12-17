/* Files Phase 2: staged-ops state, persisted on this device.
 *
 * `staged` ops overlay the tree and land as one PR on Review;
 * `committed` ops are already in the open files PR (or queued offline
 * in the outbox) and keep overlaying until the PR merges, so new and
 * renamed notes stay visible/editable. Further staged ops then commit
 * onto the same branch/PR. Discard/undo only touch staged ops.
 */
import { storageGet, storageSet } from "../../storage";
import { type StagedOp, effectiveOps } from "./ops";
import { type RepoFile } from "./tree";
import { useCallback, useEffect, useState } from "react";

export const STAGED_STORAGE_KEY = "clinical-notes.files.staged.v1";
const STAGED_EVENT = "clinical-notes:files-staged-changed";

export interface FilesPrRecord {
  number: number;
  url: string;
  branch: string;
}

export interface StagedState {
  staged: StagedOp[];
  committed: StagedOp[];
  pr: FilesPrRecord | null;
  /** Outbox row id while the committed batch waits to sync offline. */
  queuedId: number | null;
}

const EMPTY: StagedState = { staged: [], committed: [], pr: null, queuedId: null };

let cache: StagedState | null = null;

export function loadStagedState(): StagedState {
  if (cache) return cache;
  try {
    const raw = storageGet(STAGED_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<StagedState>) : null;
    cache = parsed
      ? {
          staged: Array.isArray(parsed.staged) ? parsed.staged : [],
          committed: Array.isArray(parsed.committed) ? parsed.committed : [],
          pr: parsed.pr ?? null,
          queuedId: parsed.queuedId ?? null,
        }
      : EMPTY;
  } catch {
    cache = EMPTY;
  }
  return cache;
}

export function saveStagedState(state: StagedState): void {
  cache = state;
  storageSet(STAGED_STORAGE_KEY, JSON.stringify(state));
  window.dispatchEvent(new Event(STAGED_EVENT));
}

export function useStagedFiles() {
  const [state, setState] = useState<StagedState>(() => loadStagedState());
  useEffect(() => {
    const sync = () => {
      cache = null;
      setState(loadStagedState());
    };
    window.addEventListener(STAGED_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(STAGED_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const update = useCallback((fn: (prev: StagedState) => StagedState) => {
    const prev = loadStagedState();
    const next = fn(prev);
    if (next === prev) return;
    saveStagedState(next);
    setState(next);
  }, []);

  const stage = useCallback(
    (op: StagedOp) => update((prev) => ({ ...prev, staged: [...prev.staged, op] })),
    [update],
  );

  /** Bulk stage (Phase 5): several composed ops land in one update. */
  const stageMany = useCallback(
    (ops: StagedOp[]) =>
      update((prev) => ({ ...prev, staged: [...prev.staged, ...ops] })),
    [update],
  );

  /** Undo one staged op; later ops depending on it drop too. Returns removed ops. */
  const undo = useCallback(
    (id: string, baseFiles: RepoFile[]): StagedOp[] => {
      const prev = loadStagedState();
      const remaining = prev.staged.filter((op) => op.id !== id);
      const effective = effectiveOps(
        // Dependencies are judged against base + committed overlay.
        baseFiles,
        [...prev.committed, ...remaining],
      );
      const keepIds = new Set(effective.map((op) => op.id));
      const kept = remaining.filter((op) => keepIds.has(op.id));
      const removed = prev.staged.filter((op) => !keepIds.has(op.id));
      update((p) => ({ ...p, staged: kept }));
      return removed;
    },
    [update],
  );

  const discardStaged = useCallback((): StagedOp[] => {
    const removed = loadStagedState().staged;
    update((prev) => ({ ...prev, staged: [] }));
    return removed;
  }, [update]);

  /** Staged batch landed in a PR (or the offline queue): keep overlaying. */
  const markCommitted = useCallback(
    (
      pr: FilesPrRecord | null,
      queuedId: number | null,
      extraCommitted: StagedOp[] = [],
    ) =>
      update((prev) => ({
        staged: [],
        committed: [...prev.committed, ...prev.staged, ...extraCommitted],
        pr: pr ?? prev.pr,
        queuedId: queuedId ?? prev.queuedId,
      })),
    [update],
  );

  /** Offline-queued batch synced: record its PR. */
  const markQueuedSynced = useCallback(
    (pr: FilesPrRecord) =>
      update((prev) => ({ ...prev, pr, queuedId: null })),
    [update],
  );

  /** PR merged/closed or overlay abandoned: drop the committed batch. */
  const clearCommitted = useCallback((): StagedOp[] => {
    const removed = loadStagedState().committed;
    update((prev) => ({ ...prev, committed: [], pr: null, queuedId: null }));
    return removed;
  }, [update]);

  return {
    state,
    stage,
    stageMany,
    undo,
    discardStaged,
    markCommitted,
    markQueuedSynced,
    clearCommitted,
  };
}

export type StagedFilesApi = ReturnType<typeof useStagedFiles>;

/**
 * True when every committed op's effect is already in the base tree
 * (the PR merged): creates exist, rename targets exist and sources
 * are gone. Then the overlay can clear itself. Composed ops that
 * net out in one batch (create-then-trash, trash-then-permanent,
 * empty-then-trash, trash-then-recreate) count as merged when a
 * later committed op explains the missing/present path.
 */
export function committedMerged(
  baseFiles: RepoFile[],
  committed: StagedOp[],
): boolean {
  if (!committed.length) return false;
  const paths = new Set(baseFiles.map((f) => f.path));
  const under = (prefix: string) =>
    [...paths].some((p) => p.startsWith(`${prefix}/`));
  /** A later op moves/trashes/deletes `path` away again. */
  const laterRemoves = (idx: number, path: string) =>
    committed.slice(idx + 1).some((op) => {
      switch (op.kind) {
        case "rename":
        case "move":
        case "trash":
        case "restore":
          return op.folder
            ? path === op.from || path.startsWith(`${op.from}/`)
            : path === op.from;
        case "permanent-delete":
          return op.folder
            ? path === op.path || path.startsWith(`${op.path}/`)
            : path === op.path;
        case "empty-trash":
          return path.startsWith(".trash/");
        default:
          return false;
      }
    });
  /** A later op creates/restores something at `path` again. */
  const laterCreates = (idx: number, path: string) =>
    committed.slice(idx + 1).some((op) => {
      switch (op.kind) {
        case "create-note":
        case "create-folder":
          return path === op.path || path.startsWith(`${op.path}/`);
        case "duplicate":
          return path === op.to;
        case "rename":
        case "move":
        case "trash":
        case "restore":
          return op.folder
            ? path === op.to || path.startsWith(`${op.to}/`)
            : path === op.to;
        default:
          return false;
      }
    });

  /** An earlier op created `path` in this same batch (so trashing
   * it netted out and no trash copy ever landed). */
  const earlierCreates = (idx: number, path: string) =>
    committed.slice(0, idx).some((op) => {
      switch (op.kind) {
        case "create-note":
        case "create-folder":
          return path === op.path || path.startsWith(`${op.path}/`);
        case "duplicate":
          return path === op.to;
        default:
          return false;
      }
    });

  for (let idx = 0; idx < committed.length; idx++) {
    const op = committed[idx] as StagedOp;
    switch (op.kind) {
      case "create-note":
        if (!paths.has(op.path) && !laterRemoves(idx, op.path)) return false;
        break;
      case "create-folder":
        if (!under(op.path) && !laterRemoves(idx, op.path)) return false;
        break;
      case "duplicate":
        if (!paths.has(op.to) && !laterRemoves(idx, op.to)) return false;
        break;
      case "edit":
      case "link-rewrite":
        break;
      case "rename":
      case "move":
      case "trash":
      case "restore": {
        const destThere = op.folder ? under(op.to) : paths.has(op.to);
        const sourceThere = op.folder ? under(op.from) : paths.has(op.from);
        if (
          !destThere &&
          !laterRemoves(idx, op.to) &&
          !(op.kind === "trash" && earlierCreates(idx, op.from))
        )
          return false;
        if (sourceThere && !laterCreates(idx, op.from)) return false;
        break;
      }
      case "permanent-delete": {
        const there = op.folder ? under(op.path) : paths.has(op.path);
        if (there && !laterCreates(idx, op.path)) return false;
        break;
      }
      case "empty-trash": {
        const leftover = [...paths].filter(
          (p) => p.startsWith(".trash/") && !laterCreates(idx, p),
        );
        if (leftover.length) return false;
        break;
      }
    }
  }
  return true;
}
