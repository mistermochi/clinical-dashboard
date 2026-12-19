/* Obsidian wikilink model shared by the MDXEditor node, autocomplete
 * and tests. Pure functions: parsing never rewrites the raw source,
 * so an untouched [[Target|alias]] round-trips byte-for-byte. */

export interface EditorNoteRef {
  slug?: string;
  title: string;
  aliases: readonly string[];
  body?: string;
}

export interface WikiLinkParts {
  embed: boolean;
  /** Target including any #heading / ^block suffix, trimmed. */
  target: string;
  alias: string | null;
  /** Exact source text, e.g. ![[scan.png|400]]. */
  raw: string;
}

export type WikiSegment =
  | { kind: "text"; text: string }
  | { kind: "wiki"; parts: WikiLinkParts };

const WIKI_RE = /(!?)\[\[([^\[\]\n]+)\]\]/g;

export function parseWikiInner(
  inner: string,
  embed: boolean,
  raw?: string,
): WikiLinkParts | null {
  const pipe = inner.indexOf("|");
  const target = (pipe === -1 ? inner : inner.slice(0, pipe)).trim();
  const alias = pipe === -1 ? null : inner.slice(pipe + 1).trim();
  if (!target) return null;
  return {
    embed,
    target,
    alias: alias === "" ? null : alias,
    raw: raw ?? formatWikiLink({ embed, target, alias }),
  };
}

export function formatWikiLink(parts: {
  embed: boolean;
  target: string;
  alias?: string | null;
}): string {
  const target = parts.target.trim();
  const alias = parts.alias?.trim();
  return `${parts.embed ? "!" : ""}[[${target}${alias ? `|${alias}` : ""}]]`;
}

/** Split plain text into text / wikilink segments. Escaped \[\[ and
 *  incomplete [[… (still being typed) stay text. */
export function splitWikiLinks(text: string): WikiSegment[] {
  const segments: WikiSegment[] = [];
  let cursor = 0;
  for (const match of text.matchAll(WIKI_RE)) {
    const index = match.index ?? 0;
    if (index > 0 && text[index - 1] === "\\") continue;
    const parts = parseWikiInner(match[2] ?? "", match[1] === "!", match[0]);
    if (!parts) continue;
    if (index > cursor)
      segments.push({ kind: "text", text: text.slice(cursor, index) });
    segments.push({ kind: "wiki", parts });
    cursor = index + match[0].length;
  }
  if (cursor < text.length)
    segments.push({ kind: "text", text: text.slice(cursor) });
  return segments;
}

export function containsWikiLink(text: string): boolean {
  return splitWikiLinks(text).some((s) => s.kind === "wiki");
}

/** Count wikilink/embed occurrences (preservation measurement). */
export function countWikiLinks(text: string): number {
  return splitWikiLinks(text).filter((s) => s.kind === "wiki").length;
}

export function wikiHeading(target: string): string | undefined {
  const hash = target.indexOf("#");
  if (hash === -1) return undefined;
  const heading = target.slice(hash + 1).trim();
  return heading || undefined;
}

export function wikiTargetBase(target: string): string {
  const cut = target.search(/[#^]/);
  return (cut === -1 ? target : target.slice(0, cut)).trim();
}

export function wikiLabel(parts: WikiLinkParts): string {
  if (parts.alias) return parts.alias;
  const base = wikiTargetBase(parts.target);
  const heading = wikiHeading(parts.target);
  if (!base && heading) return heading;
  const leaf = base.split("/").pop() ?? base;
  return heading ? `${leaf} › ${heading}` : leaf;
}

function normName(s: string): string {
  return s
    .toLowerCase()
    .replace(/[’]/g, "'")
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Resolve a wikilink target against the vault index (title, slug or
 *  alias; first note wins on duplicates, as in Obsidian). */
export function resolveWikiNote(
  target: string,
  notes: readonly EditorNoteRef[],
): EditorNoteRef | undefined {
  const base = wikiTargetBase(target)
    .split("/")
    .pop()
    ?.replace(/\.md$/i, "")
    .trim();
  if (!base) return undefined;
  const wanted = normName(base);
  for (const note of notes) {
    const names = [note.title, note.slug ?? "", ...note.aliases];
    if (names.some((name) => name && normName(name) === wanted)) return note;
  }
  return undefined;
}

export const WIKI_IMAGE_RE = /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i;

export function isImageEmbed(parts: WikiLinkParts): boolean {
  return parts.embed && WIKI_IMAGE_RE.test(wikiTargetBase(parts.target));
}

/** MDXEditor table cells are stored as markdown strings, bypassing the
 *  Lexical wikilink node, so serialisation escapes their brackets.
 *  Unescape \[\[…]] back to [[…]] outside code fences / inline code,
 *  where the escaped form is literal text the user wrote. */
export function unescapeWikiLinks(serialised: string): string {
  const unescape = (text: string) =>
    text.replace(/\\\[\\\[([^\[\]\n]+?)(?:\\\]\\\]|\]\])/g, "[[$1]]");
  const parts = serialised.split(/(^```[^\n]*\n[\s\S]*?^```[ \t]*$|^~~~[^\n]*\n[\s\S]*?^~~~[ \t]*$)/m);
  return parts
    .map((part, index) => {
      if (index % 2 === 1) return part; // fenced code block
      return part
        .split(/(`[^`\n]+`)/g)
        .map((seg, i) => (i % 2 === 1 ? seg : unescape(seg)))
        .join("");
    })
    .join("");
}
