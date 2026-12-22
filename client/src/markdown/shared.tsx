import type { ReactNode } from "react";
import { escapeRegExp, normName } from "../lib/text";

export interface MdNoteRef {
  slug: string;
  title: string;
  aliases: string[];
}

export interface MarkdownProps {
  source: string;
  /** Search query whose terms get <mark> highlighting in plain text. */
  query?: string;
  /** Loaded notes, for resolving [[wikilinks]] and ![[embeds]]. */
  notes?: MdNoteRef[];
  /** Open a resolved wikilink target in place, optionally at a heading. */
  onOpenNote?: (slug: string, heading?: string) => void;
  /** Repo path of the note being rendered, for relative image/embed links. */
  repoPath?: string;
  className?: string;
}

/* ---------- shared helpers ---------- */

export function headingSlug(text: string): string {
  return normName(text.replace(/[*_`~=[\]]/g, "")).replace(/[^a-z0-9]+/g, "-");
}

/**
 * Expand tabs to spaces at 4-column tab stops. Must run before any
 * indentation maths: counting a tab as 4 columns and then slicing that
 * many characters off the raw line eats real text ("\t- Physiological"
 * sliced by 4 loses "\t- P").
 */
export function expandTabs(line: string): string {
  if (!line.includes("\t")) return line;
  let out = "";
  for (const ch of line) {
    if (ch === "\t") out += " ".repeat(4 - (out.length % 4));
    else out += ch;
  }
  return out;
}

export const UUID_RE = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";

/** Plain text with search terms wrapped in <mark>. */
export function highlightedText(text: string, query: string | undefined, key: string): ReactNode {
  const terms = query
    ? query.toLowerCase().replace(/[’]/g, "'").trim().split(/\s+/).filter(Boolean)
    : [];
  if (!terms.length) return text;
  const pattern = new RegExp(
    `(${terms.slice().sort((a, b) => b.length - a.length).map(escapeRegExp).join("|")})`,
    "gi",
  );
  const parts = text.split(pattern);
  if (parts.length === 1) return text;
  return (
    <span key={key}>
      {parts.map((part, i) =>
        terms.includes(part.toLowerCase().replace(/[’]/g, "'")) ? (
          <mark key={i}>{part}</mark>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </span>
  );
}

/* Name → note index per notes array, so wikilinks resolve vault-wide
   (hundreds of notes, titles + aliases) without a linear scan per link.
   First note wins on a duplicate name, as in Obsidian. */
const noteIndexCache = new WeakMap<MdNoteRef[], Map<string, MdNoteRef>>();
function noteIndex(notes: MdNoteRef[]): Map<string, MdNoteRef> {
  let index = noteIndexCache.get(notes);
  if (index) return index;
  index = new Map();
  for (const note of notes) {
    for (const name of [note.title, note.slug, ...note.aliases]) {
      const key = normName(name);
      if (key && !index.has(key)) index.set(key, note);
    }
  }
  noteIndexCache.set(notes, index);
  return index;
}

export function resolveNote(target: string, notes: MdNoteRef[]): MdNoteRef | undefined {
  const base = (target.split("/").pop() ?? target).replace(/\.md$/i, "").trim();
  const wanted = normName(base);
  if (!wanted) return undefined;
  return noteIndex(notes).get(wanted);
}

export function safeHref(url: string): string | null {
  const u = url.trim();
  if (/^(https?:|mailto:|tel:)/i.test(u) || u.startsWith("#")) return u;
  return null;
}


export interface Ctx {
  query?: string;
  notes: MdNoteRef[];
  onOpenNote?: (slug: string, heading?: string) => void;
  repoPath?: string;
  footnotes: Map<string, string>;
  footnoteOrder: string[];
  linkRefs: Map<string, string>;
  uid: string;
}

export function extIcon(): ReactNode {
  return (
    <svg
      className="md-ext-ic"
      width="11"
      height="11"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M15 3h6v6" />
      <path d="M10 14 21 3" />
      <path d="M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5" />
    </svg>
  );
}

export function scrollToHeading(heading: string) {
  const el = document.querySelector(`[data-md-heading="${headingSlug(heading)}"]`);
  el?.scrollIntoView({ behavior: "smooth", block: "start" });
}
