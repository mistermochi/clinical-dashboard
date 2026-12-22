import { liveNoteFromRaw } from "../github";
import type { DisplayNote } from "./types";

/** Resolve the active open note, overlaying staged content or fetched body
 *  for extra notes opened outside the main clinical/ index. */
export function resolveTopNote({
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
