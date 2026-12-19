// Note frontmatter parsing/rendering and the practice-change log (split from github.ts).

/* ---------- frontmatter ---------- */

export interface Frontmatter {
  fields: Record<string, string>;
  lists: Record<string, string[]>;
  body: string;
}

export function parseFrontmatter(raw: string): Frontmatter {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*\r?\n?/);
  if (!match) return { fields: {}, lists: {}, body: raw };
  const fields: Record<string, string> = {};
  const lists: Record<string, string[]> = {};
  let currentList: string | null = null;
  for (const line of (match[1] ?? "").split(/\r?\n/)) {
    const item = line.match(/^\s+-\s+(.*)$/);
    if (item && currentList) {
      (lists[currentList] ??= []).push(stripQuotes((item[1] ?? "").trim()));
      continue;
    }
    const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!kv) {
      currentList = null;
      continue;
    }
    const key = kv[1] ?? "";
    const value = (kv[2] ?? "").trim();
    if (value === "") {
      currentList = key;
      lists[key] ??= [];
      fields[key] = "";
    } else if (value.startsWith("[") && value.endsWith("]")) {
      currentList = null;
      const inner = value.slice(1, -1).trim();
      lists[key] = inner
        ? inner.split(",").map((s) => stripQuotes(s.trim())).filter(Boolean)
        : [];
      fields[key] = value;
    } else {
      currentList = null;
      fields[key] = stripQuotes(value);
    }
  }
  return { fields, lists, body: raw.slice(match[0].length) };
}

function stripQuotes(value: string): string {
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1);
  }
  return value;
}

export function nullableDate(value: string | undefined): string | null {
  if (!value || value === "null" || value === "~") return null;
  return /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null;
}

export interface ReviewFrontmatterInput {
  id?: string;
  specialty?: string;
  depth?: string;
  volatility?: string;
  /** Null/undefined leaves any existing status untouched. */
  status?: string | null;
  evidenceSources?: string[];
  /** Undefined leaves the existing value untouched (plain edits and
   *  captures are not a review, so they must not bump the dates). */
  evidenceLastChecked?: string;
  reviewDue?: string;
}

const FRONTMATTER_ORDER = [
  "id",
  "specialty",
  "depth",
  "volatility",
  "status",
  "evidence_sources",
  "evidence_last_checked",
  "review_due",
] as const;

function yamlScalar(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  if (
    /^[A-Za-z][A-Za-z0-9 _\-/().]*$/.test(value) &&
    !/^(true|false|null|yes|no|on|off)$/i.test(value)
  )
    return value;
  return JSON.stringify(value);
}

function renderFrontmatterField(key: string, value: string | string[]): string[] {
  if (Array.isArray(value)) {
    if (!value.length) return [`${key}: []`];
    return [`${key}:`, ...value.map((item) => `  - ${yamlScalar(item)}`)];
  }
  return [`${key}: ${yamlScalar(value)}`];
}

/**
 * Merge review fields into a note's frontmatter, preserving every other
 * line (unknown fields, comments, ordering) exactly. Existing keys are
 * replaced in place — including block-list values — and missing pilot
 * schema fields are appended in canonical order. A note with no
 * frontmatter gains one.
 */
export function applyReviewFrontmatter(
  raw: string,
  input: ReviewFrontmatterInput,
): string {
  const values: Record<string, string | string[] | undefined> = {
    id: input.id,
    specialty: input.specialty,
    depth: input.depth,
    volatility: input.volatility,
    status: input.status ?? undefined,
    evidence_sources: input.evidenceSources,
    evidence_last_checked: input.evidenceLastChecked,
    review_due: input.reviewDue,
  };
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*\r?\n?/);
  if (!match) {
    const lines = FRONTMATTER_ORDER.flatMap((key) => {
      const value = values[key];
      return value === undefined ? [] : renderFrontmatterField(key, value);
    });
    return `---\n${lines.join("\n")}\n---\n\n${raw}`;
  }
  const fmLines = (match[1] ?? "").split(/\r?\n/);
  for (const key of FRONTMATTER_ORDER) {
    const value = values[key];
    if (value === undefined) continue;
    const rendered = renderFrontmatterField(key, value);
    const start = fmLines.findIndex((line) =>
      new RegExp(`^${key}:`).test(line),
    );
    if (start === -1) {
      fmLines.push(...rendered);
      continue;
    }
    let end = start + 1;
    while (
      end < fmLines.length &&
      (/^\s+-\s/.test(fmLines[end] ?? "") || /^\s+\S/.test(fmLines[end] ?? ""))
    )
      end++;
    fmLines.splice(start, end - start, ...rendered);
  }
  return `---\n${fmLines.join("\n")}\n---\n${raw.slice(match[0].length)}`;
}

/** Set evidence_last_checked and review_due in the note's frontmatter, preserving everything else. */
export function updateReviewFrontmatter(
  raw: string,
  evidenceLastChecked: string,
  reviewDue: string,
): string {
  return applyReviewFrontmatter(raw, { evidenceLastChecked, reviewDue });
}

function evidenceSourceKey(source: string): string {
  const doi = source.match(/10\.\d{4,9}\/[^\s)\]}>"']+/)?.[0];
  if (doi) return `doi:${doi.toLowerCase()}`;
  const url = source.match(/https?:\/\/[^\s)\]}>"']+/)?.[0];
  if (url) return `url:${url.toLowerCase().replace(/\/$/, "")}`;
  return `title:${source.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()}`;
}

/** Merge cited sources into evidence_sources, deduped by DOI, then URL, then title. */
export function mergeEvidenceSources(
  existing: string[],
  additions: string[],
): string[] {
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const source of [...existing, ...additions]) {
    const trimmed = source.trim();
    if (!trimmed) continue;
    const key = evidenceSourceKey(trimmed);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(trimmed);
  }
  return merged;
}

export interface FrontmatterChange {
  key: string;
  from: string | null;
  to: string;
}

export interface BuiltNoteUpdate {
  text: string;
  addedRefs: number;
  skippedRefs: number;
  frontmatterChanges: FrontmatterChange[];
}

/**
 * Build the exact note text an update PR will contain: optional body
 * replacement, references appended (duplicates skipped), frontmatter
 * merged. Pure, so the editor's diff preview and the PR agree.
 */
export function buildUpdatedNote(
  raw: string,
  opts: {
    editedBody?: string | null;
    references?: string[];
    frontmatter: ReviewFrontmatterInput;
  },
): BuiltNoteUpdate {
  const match = raw.match(/^---\r?\n[\s\S]*?\r?\n---[ \t]*\r?\n?/);
  const prefix = match ? match[0] : "";
  const originalBody = match ? raw.slice(match[0].length) : raw;
  const body =
    opts.editedBody != null
      ? `${opts.editedBody.replace(/\s+$/, "")}\n`
      : originalBody;
  const withRefs = appendReferencesToNote(
    `${prefix}${body}`,
    opts.references ?? [],
  );
  const text = applyReviewFrontmatter(withRefs.text, opts.frontmatter);
  const before = parseFrontmatter(raw);
  const after = parseFrontmatter(text);
  const frontmatterChanges: FrontmatterChange[] = [];
  for (const key of FRONTMATTER_ORDER) {
    const fromList = before.lists[key];
    const toList = after.lists[key];
    const from =
      key === "evidence_sources"
        ? fromList && fromList.length
          ? fromList.join("; ")
          : null
        : (before.fields[key] ?? null) || null;
    const to =
      key === "evidence_sources"
        ? (toList ?? []).join("; ")
        : (after.fields[key] ?? "");
    if (to && from !== to) frontmatterChanges.push({ key, from, to });
  }
  return {
    text,
    addedRefs: withRefs.added,
    skippedRefs: withRefs.skipped,
    frontmatterChanges,
  };
}

/**
 * Append a reference to a note's References/Evidence section (created
 * if absent) on a branch, then open a PR. Never commits to main.
 * Returns the PR link; if the reference is already in the note,
 * returns alreadyPresent with no branch/PR created.
 */
export function appendReferenceToNote(raw: string, reference: string): { text: string; alreadyPresent: boolean } {
  const doi = reference.match(/10\.\d{4,9}\/[^\s)\]}>"']+/)?.[0];
  if (doi && raw.includes(doi)) return { text: raw, alreadyPresent: true };
  // Web-guideline references carry no DOI: the link target is the identity.
  const link = reference.match(/\]\((https?:\/\/[^)\s]+)\)/)?.[1];
  if (link && raw.includes(link)) return { text: raw, alreadyPresent: true };
  const heading = raw.match(/^#{1,3}\s+(References|Evidence|Reference|Bibliography)\s*$/im);
  if (heading && heading.index !== undefined) {
    const insertAt = heading.index + heading[0].length;
    const after = raw.slice(insertAt);
    const nextHeading = after.search(/\n#{1,3}\s+/);
    const sectionEnd = nextHeading === -1 ? raw.length : insertAt + nextHeading;
    const before = raw.slice(0, sectionEnd).replace(/\s+$/, "");
    const rest = raw.slice(sectionEnd);
    return { text: `${before}\n${reference}\n${rest.startsWith("\n") ? rest : `\n${rest}`}`, alreadyPresent: false };
  }
  const trimmed = raw.replace(/\s+$/, "");
  return { text: `${trimmed}\n\n## References\n\n${reference}\n`, alreadyPresent: false };
}

/** Append many references at once (citation basket), skipping any
 *  already in the note. Counts what was added vs skipped. */
export function appendReferencesToNote(
  raw: string,
  references: string[],
): { text: string; added: number; skipped: number } {
  let text = raw;
  let added = 0;
  let skipped = 0;
  for (const reference of references) {
    const next = appendReferenceToNote(text, reference);
    if (next.alreadyPresent) skipped++;
    else {
      text = next.text;
      added++;
    }
  }
  return { text, added, skipped };
}

export const PRACTICE_LOG_PATH = "system/logs/practice-changes.md";

const MONTH_NAMES = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
];

function headingDate(line: string): string | null {
  const iso = line.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const named = line
    .toLowerCase()
    .match(
      /(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{4})/,
    );
  if (named) {
    const month = MONTH_NAMES.indexOf(named[1] ?? "") + 1;
    return `${named[2]}-${String(month).padStart(2, "0")}-01`;
  }
  return null;
}

/**
 * Append a practice-change bullet to the log, following its existing
 * shape: under today's date heading if one exists, else a new date
 * section placed at the top of a newest-first log or the end of an
 * oldest-first one.
 */
export function appendPracticeChange(
  raw: string,
  date: string,
  noteTitle: string,
  line: string,
): string {
  const bullet = `- [[${noteTitle}]]: ${line.trim()}`;
  if (!raw.trim()) return `# Practice changes\n\n## ${date}\n\n${bullet}\n`;
  const lines = raw.replace(/\s+$/, "").split(/\r?\n/);
  const headingIdx = lines
    .map((l, i) => (/^#{1,3}\s+/.test(l) ? i : -1))
    .filter((i) => i >= 0);
  const todayIdx = headingIdx.find(
    (i) => headingDate(lines[i] ?? "") === date,
  );
  if (todayIdx !== undefined) {
    const next = headingIdx.find((i) => i > todayIdx) ?? lines.length;
    const section = lines.slice(todayIdx, next);
    while (section.length && !(section[section.length - 1] ?? "").trim())
      section.pop();
    return [
      ...lines.slice(0, todayIdx),
      ...section,
      bullet,
      "",
      ...lines.slice(next),
    ]
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .replace(/\s+$/, "\n");
  }
  const dated = headingIdx
    .map((i) => ({ i, date: headingDate(lines[i] ?? "") }))
    .filter((h): h is { i: number; date: string } => h.date !== null);
  const first = dated[0];
  const last = dated[dated.length - 1];
  const newestFirst = Boolean(first && last && first.date > last.date);
  const section = [`## ${date}`, "", bullet, ""];
  if (newestFirst && first) {
    return [
      ...lines.slice(0, first.i),
      ...section,
      ...lines.slice(first.i),
    ].join("\n").replace(/\s+$/, "\n");
  }
  return [...lines, "", ...section].join("\n").replace(/\s+$/, "\n");
}
