/* Moved verbatim from App.tsx (refactor Pass 2): lines 5052-5194. */
import { storageGet } from "../storage";
import { type OverlayFile, type StagedOp } from "../features/files/ops";
import { displayName, fileKind } from "../features/files/tree";
import { isTrashPath } from "../features/files/trash";
import { type LiveNote, TOKEN_STORAGE_KEY, slugify } from "../github/base";
import { type VaultEntry, liveNoteFromRaw, parseVaultPath } from "../github/vault";
import { normalizeToken } from "../github/token";

import { type DisplayNote, type Note } from "./types";

export type Mode = "study" | "notes" | "evidence" | "inbox" | "github";

export function readStoredToken(): string | null {
  const stored = storageGet(TOKEN_STORAGE_KEY);
  return stored ? normalizeToken(stored) || null : null;
}

export function savedDisplay(note: Note): DisplayNote {
  const parsed = parseVaultPath(note.repoPath);
  return {
    ...note,
    noteType: parsed.noteType || "condition",
    folderSpecialty: parsed.folderSpecialty || note.specialty,
    bodyLoaded: false,
    vault: false,
  };
}

/**
 * Merge the vault index with saved pilot notes and whichever bodies are
 * loaded/cached so far. Every vault entry is searchable by title/folder
 * immediately; a body (frontmatter, aliases, full text) joins when loaded.
 * Saved notes keep their flag, outcome and slug. Duplicate
 * titles across folders get disambiguated slugs; wikilinks still resolve
 * by title, first match winning as in Obsidian.
 */
export function mergeNotes(
  saved: Note[],
  entries: VaultEntry[] | null,
  bodies: ReadonlyMap<string, LiveNote>,
): DisplayNote[] {
  if (!entries) return saved.map(savedDisplay);
  const byPath = new Map(saved.map((n) => [n.repoPath.toLowerCase(), n]));
  const byTitle = new Map(saved.map((n) => [n.title.toLowerCase(), n]));
  const usedSaved = new Set<number>();
  const usedSlugs = new Set<string>(saved.map((n) => n.slug));

  const uniqueSlug = (base: string, entry: VaultEntry): string => {
    const root = base || slugify(entry.title) || "note";
    if (!usedSlugs.has(root)) {
      usedSlugs.add(root);
      return root;
    }
    const qualified = `${root}-${slugify(entry.folderSpecialty || entry.noteType) || entry.noteType}`;
    if (!usedSlugs.has(qualified)) {
      usedSlugs.add(qualified);
      return qualified;
    }
    let i = 2;
    while (usedSlugs.has(`${qualified}-${i}`)) i++;
    const slug = `${qualified}-${i}`;
    usedSlugs.add(slug);
    return slug;
  };

  const merged: DisplayNote[] = entries.map((rawEntry) => {
    const parsedEntry = parseVaultPath(rawEntry.path);
    const entry: VaultEntry = {
      ...rawEntry,
      noteType: parsedEntry.noteType,
      folderSpecialty: parsedEntry.folderSpecialty,
    };
    const body = bodies.get(entry.path);
    const currentBody = body && body.sha === entry.sha ? body : undefined;
    const match =
      byPath.get(entry.path.toLowerCase()) ??
      byTitle.get(entry.title.toLowerCase());
    if (!match) {
      return {
        id: 0,
        // Slug from the filename, stable before and after the body loads.
        slug: uniqueSlug(slugify(entry.title), entry),
        title: currentBody?.title || entry.title,
        specialty: currentBody?.specialty || entry.folderSpecialty,
        volatility: currentBody?.volatility ?? "",
        depth: currentBody?.depth ?? "",
        status: currentBody?.status ?? "",
        reviewDue: currentBody?.reviewDue ?? "",
        batchDue: currentBody?.reviewDue || "9999-12-31",
        evidenceLastChecked: currentBody?.evidenceLastChecked ?? null,
        evidenceSources: currentBody?.evidenceSources ?? [],
        keywords: "",
        aliases: currentBody?.aliases ?? [],
        repoPath: entry.path,
        outcome: null,
        outcomeAt: null,
        flag: null,
        uncertainties: [],
        body: currentBody?.body,
        live: Boolean(currentBody),
        noteType: entry.noteType,
        folderSpecialty: entry.folderSpecialty,
        sha: entry.sha,
        bodyLoaded: Boolean(currentBody),
        vault: true,
      };
    }
    usedSaved.add(match.id);
    return {
      ...match,
      specialty: currentBody?.specialty || match.specialty,
      volatility: currentBody?.volatility || match.volatility,
      depth: currentBody?.depth || match.depth,
      status: currentBody?.status || match.status,
      reviewDue: currentBody?.reviewDue || match.reviewDue,
      evidenceLastChecked:
        currentBody?.evidenceLastChecked ?? match.evidenceLastChecked,
      evidenceSources: currentBody?.evidenceSources.length
        ? currentBody.evidenceSources
        : match.evidenceSources,
      aliases: [
        ...new Set([...match.aliases, ...(currentBody?.aliases ?? [])]),
      ],
      repoPath: entry.path,
      body: currentBody?.body,
      live: Boolean(currentBody),
      noteType: entry.noteType,
      folderSpecialty: entry.folderSpecialty,
      sha: entry.sha,
      bodyLoaded: Boolean(currentBody),
      vault: true,
    };
  });
  // Saved pilot notes missing from the vault index stay visible.
  for (const note of saved) if (!usedSaved.has(note.id)) merged.push(savedDisplay(note));
  return merged;
}

/**
 * Project staged and committed file ops onto the DisplayNote list so
 * Notes search immediately reflects newly created notes, staged edits,
 * link rewrites, duplicates, renames, moves, restores, and trashes.
 */
export function overlayStagedNotes(
  notes: DisplayNote[],
  overlayFiles: OverlayFile[],
  ops: StagedOp[],
  trashedPaths: ReadonlySet<string>,
): DisplayNote[] {
  if (!ops.length) {
    return trashedPaths.size
      ? notes.filter((n) => !trashedPaths.has(n.repoPath))
      : notes;
  }

  // Trace each current path back to its original pre-staged path so
  // chained ops (e.g. rename A→B→C or rename+edit) still match `notes`.
  const originByPath = new Map<string, string>();
  for (const n of notes) originByPath.set(n.repoPath.toLowerCase(), n.repoPath);
  for (const f of overlayFiles) {
    const key = f.path.toLowerCase();
    if (!originByPath.has(key)) originByPath.set(key, f.path);
  }
  for (const op of ops) {
    switch (op.kind) {
      case "create-note":
      case "create-folder":
        originByPath.delete(op.path.toLowerCase());
        break;
      case "duplicate": {
        const srcOrig = originByPath.get(op.from.toLowerCase());
        if (srcOrig) originByPath.set(op.to.toLowerCase(), srcOrig);
        break;
      }
      case "rename":
      case "move":
      case "restore":
      case "trash": {
        if (op.folder) {
          const prefix = `${op.from.toLowerCase()}/`;
          const moved: [string, string][] = [];
          for (const [k, orig] of originByPath) {
            if (k.startsWith(prefix)) {
              moved.push([k, orig]);
            }
          }
          for (const [k] of moved) originByPath.delete(k);
          for (const [k, orig] of moved) {
            const rel = k.slice(prefix.length);
            originByPath.set(`${op.to.toLowerCase()}/${rel}`, orig);
          }
        } else {
          const fromKey = op.from.toLowerCase();
          const orig = originByPath.get(fromKey);
          originByPath.delete(fromKey);
          if (orig) originByPath.set(op.to.toLowerCase(), orig);
        }
        break;
      }
      case "permanent-delete":
      case "empty-trash":
      case "edit":
      case "link-rewrite":
        break;
    }
  }

  const noteByPath = new Map(notes.map((n) => [n.repoPath.toLowerCase(), n]));
  const takenSlugs = new Set(notes.map((n) => n.slug));
  const consumedOriginKeys = new Set<string>();
  const seenResultPaths = new Set<string>();
  const result: DisplayNote[] = [];

  const nextFilesSlug = (path: string): string => {
    let slug = `files-${slugify(path.replace(/\.md$/i, "")) || "note"}`;
    let i = 2;
    while (takenSlugs.has(slug)) slug = `${slug}-${i++}`;
    takenSlugs.add(slug);
    return slug;
  };

  for (const file of overlayFiles) {
    if (isTrashPath(file.path) || fileKind(file.path) !== "note") continue;
    const pathKey = file.path.toLowerCase();
    seenResultPaths.add(pathKey);

    const exact = noteByPath.get(pathKey);
    if (!file.staged) {
      if (exact) {
        consumedOriginKeys.add(pathKey);
        result.push(exact);
      }
      continue;
    }

    const origPath = originByPath.get(pathKey);
    const baseNote = origPath ? noteByPath.get(origPath.toLowerCase()) : exact;
    const live =
      file.content !== undefined
        ? liveNoteFromRaw(file.path, file.sha, file.content)
        : undefined;
    const parsed = parseVaultPath(file.path);

    if (file.staged === "copy") {
      result.push({
        id: 0,
        slug: nextFilesSlug(file.path),
        title: live?.title || displayName(file.path),
        specialty:
          live?.specialty || parsed.folderSpecialty || baseNote?.specialty || "",
        volatility: live?.volatility || baseNote?.volatility || "",
        depth: live?.depth || baseNote?.depth || "",
        status: live?.status || baseNote?.status || "",
        reviewDue: live?.reviewDue || baseNote?.reviewDue || "",
        batchDue:
          live?.reviewDue || baseNote?.reviewDue || "9999-12-31",
        evidenceLastChecked:
          live?.evidenceLastChecked ?? baseNote?.evidenceLastChecked ?? null,
        evidenceSources: live?.evidenceSources.length
          ? live.evidenceSources
          : (baseNote?.evidenceSources ?? []),
        keywords: baseNote?.keywords ?? "",
        aliases: live ? live.aliases : (baseNote?.aliases ?? []),
        repoPath: file.path,
        outcome: null,
        outcomeAt: null,
        flag: null,
        uncertainties: [],
        body: live ? live.body : baseNote?.body,
        live: live ? true : Boolean(baseNote?.live),
        noteType: parsed.noteType || baseNote?.noteType || "other",
        folderSpecialty:
          parsed.folderSpecialty || baseNote?.folderSpecialty || "",
        sha: file.sha || baseNote?.sha,
        bodyLoaded: live ? true : Boolean(baseNote?.bodyLoaded),
        vault: true,
      });
      continue;
    }

    if (baseNote) {
      consumedOriginKeys.add(baseNote.repoPath.toLowerCase());
      const moved =
        baseNote.repoPath.toLowerCase() !== pathKey;
      result.push({
        ...baseNote,
        repoPath: file.path,
        title:
          live?.title || (moved ? displayName(file.path) : baseNote.title),
        noteType: parsed.noteType || baseNote.noteType,
        folderSpecialty: parsed.folderSpecialty || baseNote.folderSpecialty,
        specialty: live
          ? live.specialty || parsed.folderSpecialty || baseNote.specialty
          : baseNote.specialty,
        volatility: live ? live.volatility || baseNote.volatility : baseNote.volatility,
        depth: live ? live.depth || baseNote.depth : baseNote.depth,
        status: live ? live.status || baseNote.status : baseNote.status,
        reviewDue: live ? live.reviewDue || baseNote.reviewDue : baseNote.reviewDue,
        evidenceLastChecked: live
          ? (live.evidenceLastChecked ?? baseNote.evidenceLastChecked)
          : baseNote.evidenceLastChecked,
        evidenceSources:
          live && live.evidenceSources.length
            ? live.evidenceSources
            : baseNote.evidenceSources,
        aliases: live ? live.aliases : baseNote.aliases,
        body: live ? live.body : baseNote.body,
        bodyLoaded: live ? true : baseNote.bodyLoaded,
        live: live ? true : baseNote.live,
        sha: file.sha || baseNote.sha,
      });
      continue;
    }

    result.push({
      id: 0,
      slug: nextFilesSlug(file.path),
      title: live?.title || displayName(file.path),
      specialty: live?.specialty || parsed.folderSpecialty || "",
      volatility: live?.volatility ?? "",
      depth: live?.depth ?? "",
      status: live?.status ?? "",
      reviewDue: live?.reviewDue ?? "",
      batchDue: live?.reviewDue || "9999-12-31",
      evidenceLastChecked: live?.evidenceLastChecked ?? null,
      evidenceSources: live?.evidenceSources ?? [],
      keywords: "",
      aliases: live?.aliases ?? [],
      repoPath: file.path,
      outcome: null,
      outcomeAt: null,
      flag: null,
      uncertainties: [],
      body: live?.body,
      live: Boolean(live),
      noteType: parsed.noteType || "other",
      folderSpecialty: parsed.folderSpecialty || "",
      sha: file.sha || undefined,
      bodyLoaded: Boolean(live),
      vault: true,
    });
  }

  for (const note of notes) {
    const key = note.repoPath.toLowerCase();
    if (
      !trashedPaths.has(note.repoPath) &&
      !consumedOriginKeys.has(key) &&
      !seenResultPaths.has(key)
    ) {
      result.push(note);
    }
  }
  return result;
}

export interface NoteStackEntry {
  id: number;
  slug: string;
  heading?: string;
  query?: string;
  study?: boolean;
  /** Open with the sidebar Evidence section expanded (review-loop
   *  evidence check); the note itself always shows in the main pane. */
  evidence?: boolean;
  scrollY: number;
}
