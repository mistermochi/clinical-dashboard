/* Single effective-vault selector layer: combines live GitHub index,
 * cached bodies, staged/committed file ops, and any extra note opened
 * outside clinical/ into one memoised view consumed by the shell,
 * review queue, lookup, files sync, evidence, and note pane. */
import { useCallback, useMemo } from "react";
import {
  applyStagedOps,
  type OverlayFile,
  type StagedOp,
} from "../features/files/ops";
import type { StagedState } from "../features/files/staged";
import type { RepoFile } from "../features/files/tree";
import type { LiveNote } from "../github/base";
import { liveNoteFromRaw } from "../github/vault";
import type { DisplayNote } from "./types";
import { overlayStagedNotes } from "./vault-merge";

export interface ScanBody {
  path: string;
  text: string;
  sha: string;
}

export interface CitableNote {
  slug: string;
  title: string;
  repoPath: string;
  text: string | null;
}

export interface EffectiveVault {
  fallbackFiles: RepoFile[];
  baseFiles: RepoFile[];
  allOps: StagedOp[];
  overlayFiles: OverlayFile[];
  trashedPaths: ReadonlySet<string>;
  visibleNotes: DisplayNote[];
  searchableNotes: DisplayNote[];
  scanBodies: ScanBody[];
  citable: CitableNote[];
  stagedContentAt: (path: string) => string | null;
  resolveTopNote: (topSlug: string | undefined) => DisplayNote | undefined;
}

/** Pure selector for resolving the active note, overlaying staged content
 *  or fetched body for extra notes outside the main clinical/ index. */
export function selectTopNote({
  topSlug,
  searchableNotes,
  notes,
  extraNote,
  stagedContentAt,
  bodies,
}: {
  topSlug: string | undefined;
  searchableNotes: DisplayNote[];
  notes: DisplayNote[];
  extraNote: DisplayNote | null;
  stagedContentAt: (path: string) => string | null;
  bodies: ReadonlyMap<string, { body: string; sha: string }>;
}): DisplayNote | undefined {
  if (!topSlug) return undefined;
  const hit =
    searchableNotes.find((n) => n.slug === topSlug) ??
    notes.find((n) => n.slug === topSlug);
  if (hit) return hit;
  if (!extraNote || extraNote.slug !== topSlug) return undefined;

  const stagedRaw = stagedContentAt(extraNote.repoPath);
  if (stagedRaw !== null) {
    const live = liveNoteFromRaw(extraNote.repoPath, extraNote.sha ?? "", stagedRaw);
    return {
      ...extraNote,
      title: live.title || extraNote.title,
      specialty: live.specialty || extraNote.specialty,
      volatility: live.volatility || extraNote.volatility,
      depth: live.depth || extraNote.depth,
      status: live.status || extraNote.status,
      reviewDue: live.reviewDue || extraNote.reviewDue,
      evidenceLastChecked:
        live.evidenceLastChecked ?? extraNote.evidenceLastChecked,
      evidenceSources: live.evidenceSources.length
        ? live.evidenceSources
        : extraNote.evidenceSources,
      aliases: live.aliases,
      body: live.body,
      bodyLoaded: true,
      live: true,
    };
  }
  const cached = bodies.get(extraNote.repoPath);
  return {
    ...extraNote,
    body: cached?.body ?? extraNote.body,
    bodyLoaded: cached?.sha === extraNote.sha || extraNote.bodyLoaded,
  };
}

/** React hook deriving the single memoised EffectiveVault view from
 *  live vault data, staged file ops, and the optional extra note. */
export function useEffectiveVault({
  notes,
  vaultFiles,
  bodies,
  stagedState,
  extraNote,
}: {
  notes: DisplayNote[];
  vaultFiles: RepoFile[] | null;
  bodies: ReadonlyMap<string, LiveNote>;
  stagedState: StagedState;
  extraNote: DisplayNote | null;
}): EffectiveVault {
  const fallbackFiles = useMemo<RepoFile[]>(
    () =>
      notes.map((n) => ({
        path: n.repoPath,
        sha: n.sha ?? "",
        size: 0,
      })),
    [notes],
  );

  const baseFiles = vaultFiles ?? fallbackFiles;

  const scanBodies = useMemo<ScanBody[]>(
    () =>
      [...bodies.values()].map((n) => ({
        path: n.repoPath,
        text: n.raw,
        sha: n.sha,
      })),
    [bodies],
  );

  const citable = useMemo<CitableNote[]>(
    () =>
      notes.map((n) => ({
        slug: n.slug,
        title: n.title,
        repoPath: n.repoPath,
        text: bodies.get(n.repoPath)?.raw ?? n.body ?? null,
      })),
    [notes, bodies],
  );

  const allOps = useMemo(
    () => [...stagedState.committed, ...stagedState.staged],
    [stagedState.committed, stagedState.staged],
  );

  const overlayFiles = useMemo(
    () => applyStagedOps(baseFiles, allOps),
    [baseFiles, allOps],
  );

  const stagedContentByPath = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of overlayFiles) {
      if (f.content !== undefined) map.set(f.path, f.content);
    }
    return map;
  }, [overlayFiles]);

  const stagedContentAt = useCallback(
    (path: string): string | null => stagedContentByPath.get(path) ?? null,
    [stagedContentByPath],
  );

  const trashedPaths = useMemo(
    () =>
      new Set(
        overlayFiles
          .filter((f) => f.staged === "trashed" && f.stagedFrom)
          .map((f) => f.stagedFrom as string),
      ),
    [overlayFiles],
  );

  const visibleNotes = useMemo(
    () =>
      trashedPaths.size
        ? notes.filter((n) => !trashedPaths.has(n.repoPath))
        : notes,
    [notes, trashedPaths],
  );

  const searchableNotes = useMemo(
    () => overlayStagedNotes(notes, overlayFiles, allOps, trashedPaths),
    [notes, overlayFiles, allOps, trashedPaths],
  );

  const resolveTopNote = useCallback(
    (topSlug: string | undefined) =>
      selectTopNote({
        topSlug,
        searchableNotes,
        notes,
        extraNote,
        stagedContentAt,
        bodies,
      }),
    [searchableNotes, notes, extraNote, stagedContentAt, bodies],
  );

  return useMemo(
    () => ({
      fallbackFiles,
      baseFiles,
      allOps,
      overlayFiles,
      trashedPaths,
      visibleNotes,
      searchableNotes,
      scanBodies,
      citable,
      stagedContentAt,
      resolveTopNote,
    }),
    [
      fallbackFiles,
      baseFiles,
      allOps,
      overlayFiles,
      trashedPaths,
      visibleNotes,
      searchableNotes,
      scanBodies,
      citable,
      stagedContentAt,
      resolveTopNote,
    ],
  );
}
