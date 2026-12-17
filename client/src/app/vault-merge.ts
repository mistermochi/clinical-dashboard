/* Moved verbatim from App.tsx (refactor Pass 2): lines 5052-5194. */
import { storageGet } from "../storage";
import { type LiveNote, TOKEN_STORAGE_KEY, type VaultEntry, normalizeToken, parseVaultPath, slugify } from "../github";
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
 * Saved pilot notes keep their summary, flag, outcome and slug. Duplicate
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
        excerpt: [],
        summary: [],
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
