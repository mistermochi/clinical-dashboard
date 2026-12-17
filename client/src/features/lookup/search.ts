/* Moved verbatim from App.tsx (refactor Pass 2): lines 320-481. */
import { cleanMdLine, normText, queryTerms } from "../../app/helpers";
import { type DisplayNote, typeLabel } from "../../app/types";

export interface SearchLine {
  source: "Summary" | "Original";
  text: string;
}
export interface NoteSearchIndex {
  lines: SearchLine[];
  /** normText per line, parallel to `lines` (snippet ranking). */
  lineNorms: string[];
  summaryText: string;
  originalText: string;
  folderText: string;
  titleText: string;
  aliasTexts: string[];
  keywordsText: string;
  /** Everything a term may match, joined once per note version instead
   * of re-concatenating the whole body on every keystroke. */
  haystack: string;
}
/* Cleaned search text per note version, so searching hundreds of cached
   bodies per keystroke does not re-clean every line every time. */
export const searchIndexCache = new Map<string, NoteSearchIndex>();
export function noteSearchIndex(note: DisplayNote): NoteSearchIndex {
  const key = `${note.repoPath}|${note.sha ?? ""}|${note.summary.length}|${note.excerpt.length}|${note.body?.length ?? 0}|${note.title}|${note.aliases.join(",")}|${note.keywords}`;
  const cached = searchIndexCache.get(key);
  if (cached) return cached;
  const lines: SearchLine[] = [];
  for (const [heading, section] of note.summary) {
    lines.push({ source: "Summary", text: heading });
    for (const line of section) lines.push({ source: "Summary", text: cleanMdLine(line) });
  }
  if (note.body) {
    for (const raw of note.body.split(/\r?\n/)) {
      const text = cleanMdLine(raw);
      if (text) lines.push({ source: "Original", text });
    }
  } else {
    for (const e of note.excerpt) lines.push({ source: "Original", text: cleanMdLine(e) });
  }
  const kept = lines.filter(
    (l) => l.text.length > 1 && !/^[\s:|-]+$/.test(l.text) && !/^```/.test(l.text),
  );
  const summaryText = normText(
    kept.filter((l) => l.source === "Summary").map((l) => l.text).join(" "),
  );
  const originalText = normText(
    kept.filter((l) => l.source === "Original").map((l) => l.text).join(" "),
  );
  const folderText = normText(
    `${typeLabel(note.noteType)} ${note.folderSpecialty} ${note.specialty} ${note.repoPath.replace(/[/_-]+/g, " ")}`,
  );
  const titleText = normText(note.title);
  const aliasTexts = note.aliases.map(normText);
  const keywordsText = normText(note.keywords);
  const index: NoteSearchIndex = {
    lines: kept,
    lineNorms: kept.map((l) => normText(l.text)),
    summaryText,
    originalText,
    folderText,
    titleText,
    aliasTexts,
    keywordsText,
    haystack: `${titleText} ${aliasTexts.join(" ")} ${keywordsText} ${folderText} ${summaryText} ${originalText}`,
  };
  // Evict oldest versions one by one; clearing the whole cache would
  // force a full-vault index rebuild on the next keystroke.
  while (searchIndexCache.size >= 900) {
    const oldest = searchIndexCache.keys().next().value;
    if (oldest === undefined) break;
    searchIndexCache.delete(oldest);
  }
  searchIndexCache.set(key, index);
  return index;
}
export function countOccurrences(
  haystack: string,
  needle: string,
  cap = 20,
): number {
  if (!needle) return 0;
  let count = 0;
  let idx = haystack.indexOf(needle);
  while (idx !== -1 && count < cap) {
    count++;
    idx = haystack.indexOf(needle, idx + needle.length);
  }
  return count;
}
export function snippetWindow(text: string, terms: string[]): string {
  if (text.length <= 190) return text;
  const lower = normText(text);
  let first = -1;
  for (const t of terms) {
    const i = lower.indexOf(t);
    if (i !== -1 && (first === -1 || i < first)) first = i;
  }
  if (first <= 60) return `${text.slice(0, 187).trimEnd()}…`;
  const start = Math.max(0, first - 60);
  return `…${text.slice(start, start + 187).trim()}…`;
}
export interface NoteSearchResult {
  note: DisplayNote;
  score: number;
  snippets: { source: string; text: string }[];
  matchedSummary: boolean;
  matchedOriginal: boolean;
}
/** Snippet lines for one matched note (see searchNote). */
export function searchSnippets(
  note: DisplayNote,
  query: string,
): { source: string; text: string }[] {
  const terms = queryTerms(query);
  if (!terms.length) return [];
  const phrase = terms.join(" ");
  const { lines, lineNorms, folderText, titleText: title, aliasTexts: aliases } =
    noteSearchIndex(note);
  const snippets: { source: string; text: string }[] = [];
  const aliasHitIdx = aliases.findIndex((a) => a.includes(phrase));
  const aliasHit = aliasHitIdx >= 0 ? note.aliases[aliasHitIdx] : undefined;
  if (aliasHit && title !== phrase) snippets.push({ source: "Alias", text: aliasHit });
  else if (!title.includes(phrase) && folderText.includes(phrase))
    snippets.push({
      source: "Folder",
      text: `${typeLabel(note.noteType)}${note.folderSpecialty ? ` · ${note.folderSpecialty}` : ""} · ${note.repoPath}`,
    });
  const candidates = lines
    .map((line, i) => {
      const lower = lineNorms[i] ?? "";
      return {
        line,
        phraseHit: lower.includes(phrase),
        termHits: terms.filter((t) => lower.includes(t)).length,
      };
    })
    .filter((c) => c.termHits > 0)
    .sort(
      (a, b) =>
        Number(b.phraseHit) - Number(a.phraseHit) ||
        b.termHits - a.termHits ||
        (a.line.source === b.line.source ? 0 : a.line.source === "Summary" ? -1 : 1) ||
        a.line.text.length - b.line.text.length,
    );
  const seen = new Set<string>();
  const take = (c: (typeof candidates)[number]) => {
    const key = normText(c.line.text).slice(0, 60);
    if (seen.has(key)) return false;
    seen.add(key);
    snippets.push({ source: c.line.source, text: snippetWindow(c.line.text, terms) });
    return true;
  };
  for (const c of candidates) {
    if (snippets.length >= 2) break;
    // Prefer the second snippet from the other source (summary vs original).
    const firstSource = snippets.find(
      (x) => x.source !== "Alias" && x.source !== "Folder",
    )?.source;
    if (firstSource && c.line.source === firstSource) continue;
    take(c);
  }
  for (const c of candidates) {
    if (snippets.length >= 2) break;
    take(c);
  }
  return snippets;
}

/**
 * Full-text match across title, aliases, summary and original body.
 * `snippets: false` skips snippet ranking (the expensive per-line
 * pass) for callers that score the whole vault but only display a
 * page of results; fill those in with searchSnippets.
 */
export function searchNote(
  note: DisplayNote,
  query: string,
  opts: { snippets?: boolean } = {},
): NoteSearchResult | null {
  const terms = queryTerms(query);
  if (!terms.length) return null;
  const phrase = terms.join(" ");
  const {
    summaryText,
    originalText,
    folderText,
    titleText: title,
    aliasTexts: aliases,
    keywordsText,
    haystack,
  } = noteSearchIndex(note);
  if (!terms.every((t) => haystack.includes(t))) return null;

  let score = 0;
  if (title === phrase) score += 120;
  else if (title.includes(phrase)) score += 70;
  if (aliases.includes(phrase)) score += 110;
  else if (aliases.some((a) => a.includes(phrase))) score += 55;
  let matchedSummary = false;
  let matchedOriginal = false;
  for (const t of terms) {
    if (title.includes(t)) score += 18;
    if (aliases.some((a) => a.includes(t))) score += 14;
    const inSummary = countOccurrences(summaryText, t, 6);
    const inOriginal = countOccurrences(originalText, t, 6);
    if (inSummary > 0) matchedSummary = true;
    if (inOriginal > 0) matchedOriginal = true;
    score += inSummary * 3;
    score += inOriginal * 2;
    if (keywordsText.includes(t)) score += 4;
    if (folderText.includes(t)) score += 5;
  }
  if (summaryText.includes(phrase)) score += 12;
  if (originalText.includes(phrase)) score += 8;

  const snippets =
    opts.snippets === false ? [] : searchSnippets(note, query);
  return {
    note,
    score,
    snippets,
    matchedSummary,
    matchedOriginal,
  };
}

/* ---------- related notes ---------- */
/** Curated pilot relations (adjacency, symmetric). */
