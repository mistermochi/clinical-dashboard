// Obsidian-flavoured markdown rendering for note summaries and originals.
//
// Hand-rolled parser producing React nodes only: raw HTML from a note is
// never injected, so scripts and event handlers in note text are inert.
// Supports headings, paragraphs, nested/task lists, tables, blockquotes,
// Obsidian callouts, fenced/inline code, horizontal rules, bold/italic/
// strikethrough/==highlight==, inline + reference + autolinks, images,
// footnotes, #tags, wikilinks (resolved against loaded notes), embeds,
// %%comments%%, and $math$ rendered as styled text. Tab indentation
// (Logseq/Roam-style vaults) is expanded to spaces before parsing, and
// Logseq artefacts — ((block refs)) and id::/collapsed:: property lines —
// render as a quiet chip / not at all instead of raw body text.

import { memo, useId, type ReactNode } from "react";
import {
  IMAGE_FILE_RE,
  parseEmbedSize,
  parseLogseqImageAttrs,
  type ImageDimensions,
} from "./image-resolve";
import { VaultImage } from "./vault-image";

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

function normName(s: string): string {
  return s
    .toLowerCase()
    .replace(/[’]/g, "'")
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function headingSlug(text: string): string {
  return normName(text.replace(/[*_`~=[\]]/g, "")).replace(/[^a-z0-9]+/g, "-");
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Expand tabs to spaces at 4-column tab stops. Must run before any
 * indentation maths: counting a tab as 4 columns and then slicing that
 * many characters off the raw line eats real text ("\t- Physiological"
 * sliced by 4 loses "\t- P").
 */
function expandTabs(line: string): string {
  if (!line.includes("\t")) return line;
  let out = "";
  for (const ch of line) {
    if (ch === "\t") out += " ".repeat(4 - (out.length % 4));
    else out += ch;
  }
  return out;
}

const UUID_RE = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";

/** Plain text with search terms wrapped in <mark>. */
function highlightedText(text: string, query: string | undefined, key: string): ReactNode {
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

function resolveNote(target: string, notes: MdNoteRef[]): MdNoteRef | undefined {
  const base = (target.split("/").pop() ?? target).replace(/\.md$/i, "").trim();
  const wanted = normName(base);
  if (!wanted) return undefined;
  return noteIndex(notes).get(wanted);
}

function safeHref(url: string): string | null {
  const u = url.trim();
  if (/^(https?:|mailto:|tel:)/i.test(u) || u.startsWith("#")) return u;
  return null;
}


/* ---------- inline parsing ---------- */

interface Ctx {
  query?: string;
  notes: MdNoteRef[];
  onOpenNote?: (slug: string, heading?: string) => void;
  repoPath?: string;
  footnotes: Map<string, string>;
  footnoteOrder: string[];
  linkRefs: Map<string, string>;
  uid: string;
}

function extIcon(): ReactNode {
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

function scrollToHeading(heading: string) {
  const el = document.querySelector(`[data-md-heading="${headingSlug(heading)}"]`);
  el?.scrollIntoView({ behavior: "smooth", block: "start" });
}

/** Render a wikilink / embed target. `embed` = ![[...]] transclusion. */
function wikilinkNode(
  inner: string,
  embed: boolean,
  ctx: Ctx,
  key: string,
  dimensions: ImageDimensions = {},
): ReactNode {
  const [targetPart = "", ...aliasParts] = inner.split("|");
  const alias = aliasParts.join("|").trim();
  const hashIdx = targetPart.indexOf("#");
  const target = (hashIdx === -1 ? targetPart : targetPart.slice(0, hashIdx)).trim();
  const heading = hashIdx === -1 ? undefined : targetPart.slice(hashIdx + 1).trim();
  const label = alias || (heading && !target ? heading : target.split("/").pop() ?? target);

  // [[#Heading]] — same-note anchor.
  if (!target && heading) {
    return (
      <button
        key={key}
        type="button"
        className="md-wikilink"
        onClick={() => scrollToHeading(heading)}
      >
        {label}
      </button>
    );
  }

  // ![[image.png]] / ![[image.png|385]] — image embed: resolved
  // vault-wide against the asset index and rendered inline (the repo
  // is private, so bytes come through the authenticated Contents API).
  if (embed && IMAGE_FILE_RE.test(target)) {
    const size = alias ? parseEmbedSize(alias) : null;
    return (
      <VaultImage
        key={key}
        src={target}
        alt={alias && !size ? alias : (target.split("/").pop() ?? target)}
        repoPath={ctx.repoPath}
        dimensions={{ ...size, ...dimensions }}
      />
    );
  }

  // ![[file.pdf]] — non-image attachment: named placeholder. No repo
  // path is guessed for it, so there is no link to 404.
  if (embed && /\.[a-z0-9]{2,5}$/i.test(target) && !/\.md$/i.test(target)) {
    return (
      <span key={key} className="md-embed md-embed-broken">
        Embedded file: {target}
      </span>
    );
  }

  const resolved = resolveNote(target, ctx.notes);
  if (!resolved) {
    return (
      <span
        key={key}
        className={embed ? "md-embed md-embed-broken" : "md-wikilink-broken"}
        title={`Note not found: ${target}`}
      >
        {embed ? `Embedded note not found: ${label}` : label}
      </span>
    );
  }
  if (embed) {
    return (
      <button
        key={key}
        type="button"
        className="md-embed"
        onClick={() => ctx.onOpenNote?.(resolved.slug, heading)}
        aria-label={`Open embedded note ${resolved.title}`}
      >
        <span className="md-embed-label">Embedded note</span>
        <span className="md-embed-title">
          {label}
          {heading ? ` › ${heading}` : ""}
        </span>
      </button>
    );
  }
  return (
    <button
      key={key}
      type="button"
      className="md-wikilink"
      onClick={() => ctx.onOpenNote?.(resolved.slug, heading)}
      aria-label={`Open note ${resolved.title}${heading ? `, heading ${heading}` : ""}`}
    >
      {label}
    </button>
  );
}

function imageNode(
  alt: string,
  url: string,
  ctx: Ctx,
  key: string,
  dimensions: ImageDimensions = {},
): ReactNode {
  // External URLs render as-is; repo references (bare Logseq filenames
  // included) resolve vault-wide and render inline. VaultImage owns
  // both, plus the named placeholders for anything unresolved.
  return (
    <VaultImage
      key={key}
      src={url}
      alt={alt}
      repoPath={ctx.repoPath}
      dimensions={dimensions}
    />
  );
}

function linkNode(
  label: string,
  url: string,
  ctx: Ctx,
  key: string,
  plainLabel = false,
): ReactNode {
  const href = safeHref(url);
  // Autolink labels are the URL itself; re-parsing would recurse forever.
  const inner = plainLabel
    ? highlightedText(label, ctx.query, `${key}-t`)
    : parseInline(label, ctx, `${key}-t`);
  if (!href) return <span key={key}>{inner}</span>;
  if (href.startsWith("#")) {
    return (
      <button
        key={key}
        type="button"
        className="md-wikilink"
        onClick={() => scrollToHeading(decodeURIComponent(href.slice(1)).replace(/-/g, " "))}
      >
        {inner}
      </button>
    );
  }
  const external = /^https?:/i.test(href);
  return (
    <a
      key={key}
      className="md-link"
      href={href}
      {...(external ? { target: "_blank", rel: "noopener" } : {})}
    >
      {inner}
      {external && <>{"\u2060"}{extIcon()}</>}
    </a>
  );
}

const SAFE_INLINE_TAGS = new Set(["br", "sup", "sub", "kbd", "mark", "u", "s", "small", "b", "i", "em", "strong"]);

/**
 * Recursive inline parser. Scans for the earliest construct; plain runs go
 * through search highlighting. `depth` guards pathological nesting.
 */
function parseInline(text: string, ctx: Ctx, keyPrefix: string, depth = 0): ReactNode[] {
  const out: ReactNode[] = [];
  let buf = "";
  let i = 0;
  let seq = 0;
  const key = () => `${keyPrefix}-${seq++}`;
  const flush = () => {
    if (buf) {
      out.push(highlightedText(buf, ctx.query, key()));
      buf = "";
    }
  };
  const push = (node: ReactNode) => {
    flush();
    out.push(node);
  };

  while (i < text.length) {
    const rest = text.slice(i);
    const ch = text[i] ?? "";

    // Hard line break marker inserted by block assembly.
    if (ch === "\u0001") {
      push(<br key={key()} />);
      i++;
      continue;
    }
    // Escape: \* \[ etc.
    if (ch === "\\" && i + 1 < text.length && /[\\`*_{}[\]()#+\-.!|~=<]/.test(text[i + 1] ?? "")) {
      buf += text[i + 1];
      i += 2;
      continue;
    }
    // Code span: `code` or ``code with ` inside``
    if (ch === "`") {
      const m = rest.match(/^(`+)([\s\S]*?)\1(?![`])/);
      if (m) {
        push(
          <code key={key()} className="md-code">
            {(m[2] ?? "").replace(/^ (.*) $/, "$1")}
          </code>,
        );
        i += m[0].length;
        continue;
      }
    }
    // Logseq/Roam block reference ((uuid)) and {{embed ((uuid))}} — the
    // target block is not resolvable here, so show a quiet chip instead
    // of the raw uuid.
    if (ch === "(" || rest.startsWith("{{")) {
      const m =
        rest.match(new RegExp(`^\\(\\((${UUID_RE})\\)\\)`)) ??
        rest.match(new RegExp(`^\\{\\{\\s*embed\\s+\\(\\((${UUID_RE})\\)\\)\\s*\\}\\}`, "i"));
      if (m) {
        push(
          <span
            key={key()}
            className="md-blockref"
            title={`Block reference ${m[1] ?? ""}`}
          >
            block ref
          </span>,
        );
        i += m[0].length;
        continue;
      }
    }
    // Embed ![[...]], optionally followed by a Logseq attribute block
    // (![[image.png]]{:width 385}) whose dimensions size the image.
    if (rest.startsWith("![[")) {
      const end = rest.indexOf("]]", 3);
      if (end !== -1) {
        const attrs = parseLogseqImageAttrs(rest.slice(end + 2));
        push(
          wikilinkNode(rest.slice(3, end), true, ctx, key(), attrs.dimensions),
        );
        i += end + 2 + attrs.consumed;
        continue;
      }
    }
    // Image ![alt](url "title"), ![alt](<path with spaces.png>), a bare
    // path containing spaces (Pasted image ….png), and the Logseq form
    // ![image.png](image_….png){:height 409, :width 385}.
    if (rest.startsWith("![")) {
      const m = rest.match(/^!\[([^\]]*)\]\(\s*(?:<([^>]+)>|([^)]+?))\s*\)/);
      if (m) {
        const url = (m[2] ?? m[3] ?? "").replace(/\s+"[^"]*"$/, "").trim();
        const attrs = parseLogseqImageAttrs(rest.slice(m[0].length));
        push(imageNode(m[1] ?? "", url, ctx, key(), attrs.dimensions));
        i += m[0].length + attrs.consumed;
        continue;
      }
      // Reference-style image ![alt][id] / ![id]
      const ref = rest.match(/^!\[([^\]]*)\]\[([^\]]*)\]/);
      const refUrl = ref
        ? ctx.linkRefs.get(normName(ref[2] || ref[1] || ""))
        : undefined;
      if (ref && refUrl) {
        const attrs = parseLogseqImageAttrs(rest.slice(ref[0].length));
        push(imageNode(ref[1] ?? "", refUrl, ctx, key(), attrs.dimensions));
        i += ref[0].length + attrs.consumed;
        continue;
      }
      const shortcut = rest.match(/^!\[([^\]]+)\](?![(\[])/);
      const shortcutUrl = shortcut
        ? ctx.linkRefs.get(normName(shortcut[1] ?? ""))
        : undefined;
      if (shortcut && shortcutUrl) {
        push(imageNode(shortcut[1] ?? "", shortcutUrl, ctx, key()));
        i += shortcut[0].length;
        continue;
      }
    }
    // Wikilink [[Note]], [[Note|alias]], [[Note#Heading]]
    if (rest.startsWith("[[")) {
      const end = rest.indexOf("]]", 2);
      if (end !== -1) {
        push(wikilinkNode(rest.slice(2, end), false, ctx, key()));
        i += end + 2;
        continue;
      }
    }
    // Footnote reference [^id]
    if (rest.startsWith("[^")) {
      const m = rest.match(/^\[\^([^\]\s]+)\]/);
      if (m && ctx.footnotes.has(m[1] ?? "")) {
        const id = m[1] ?? "";
        if (!ctx.footnoteOrder.includes(id)) ctx.footnoteOrder.push(id);
        const num = ctx.footnoteOrder.indexOf(id) + 1;
        push(
          <sup key={key()} className="md-fn-ref">
            <a href={`#${ctx.uid}-fn-${id}`} aria-label={`Footnote ${num}`}>
              {num}
            </a>
          </sup>,
        );
        i += m[0].length;
        continue;
      }
    }
    // Inline link [text](url) / reference link [text][id] / [id]
    if (ch === "[") {
      const m = rest.match(/^\[([^\]]+)\]\(\s*([^)\s]+)(?:\s+"[^"]*")?\s*\)/);
      if (m) {
        push(linkNode(m[1] ?? "", m[2] ?? "", ctx, key()));
        i += m[0].length;
        continue;
      }
      const ref = rest.match(/^\[([^\]]+)\]\[([^\]]*)\]/);
      if (ref) {
        const url = ctx.linkRefs.get(normName(ref[2] || ref[1] || ""));
        if (url) {
          push(linkNode(ref[1] ?? "", url, ctx, key()));
          i += ref[0].length;
          continue;
        }
      }
      const shortcut = rest.match(/^\[([^\]]+)\]/);
      if (shortcut) {
        const url = ctx.linkRefs.get(normName(shortcut[1] ?? ""));
        if (url) {
          push(linkNode(shortcut[1] ?? "", url, ctx, key()));
          i += shortcut[0].length;
          continue;
        }
      }
    }
    // Autolink <https://…> / <email> and safe inline HTML tags
    if (ch === "<") {
      const auto = rest.match(/^<((?:https?:\/\/|mailto:)[^>\s]+)>/i);
      if (auto) {
        const url = auto[1] ?? "";
        push(linkNode(url.replace(/^mailto:/i, ""), url, ctx, key(), true));
        i += auto[0].length;
        continue;
      }
      const email = rest.match(/^<([\w.+-]+@[\w-]+\.[\w.]+)>/);
      if (email) {
        push(linkNode(email[1] ?? "", `mailto:${email[1]}`, ctx, key(), true));
        i += email[0].length;
        continue;
      }
      // HTML <img src="…" alt="…" width="…"> from migrated notes: the
      // src goes through the same vault resolution as markdown images;
      // every other attribute (onerror included) is ignored.
      const imgTag = rest.match(/^<img\b[^>]*>/i);
      if (imgTag) {
        const attr = (name: string): string =>
          imgTag[0].match(
            new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"),
          )?.slice(1).find((v) => v !== undefined) ?? "";
        const src = attr("src");
        if (src) {
          const width = Number.parseInt(attr("width"), 10);
          const height = Number.parseInt(attr("height"), 10);
          push(
            imageNode(attr("alt"), src, ctx, key(), {
              width: width > 0 ? width : undefined,
              height: height > 0 ? height : undefined,
            }),
          );
          i += imgTag[0].length;
          continue;
        }
      }
      const tag = rest.match(/^<\/?([a-zA-Z][a-zA-Z0-9]*)\b[^>]*\/?>/);
      if (tag) {
        const name = (tag[1] ?? "").toLowerCase();
        if (name === "br") {
          push(<br key={key()} />);
          i += tag[0].length;
          continue;
        }
        if (SAFE_INLINE_TAGS.has(name) && !tag[0].startsWith("</")) {
          const close = new RegExp(`</${name}\\s*>`, "i");
          const after = rest.slice(tag[0].length);
          const closeMatch = after.match(close);
          if (closeMatch && closeMatch.index !== undefined) {
            const innerText = after.slice(0, closeMatch.index);
            const inner =
              depth < 8 ? parseInline(innerText, ctx, key(), depth + 1) : [innerText];
            const Tag = name as "sup" | "sub" | "kbd" | "mark" | "u" | "s" | "small" | "b" | "i" | "em" | "strong";
            push(<Tag key={key()}>{inner}</Tag>);
            i += tag[0].length + closeMatch.index + closeMatch[0].length;
            continue;
          }
        }
        // Any other tag (script included) is dropped, keeping inner text.
        i += tag[0].length;
        continue;
      }
    }
    // Bold **text** / __text__
    if ((rest.startsWith("**") || rest.startsWith("__")) && depth < 8) {
      const delim = rest.slice(0, 2);
      const end = rest.indexOf(delim, 2);
      if (end > 2) {
        push(<strong key={key()}>{parseInline(rest.slice(2, end), ctx, key(), depth + 1)}</strong>);
        i += end + 2;
        continue;
      }
    }
    // Strikethrough ~~text~~
    if (rest.startsWith("~~") && depth < 8) {
      const end = rest.indexOf("~~", 2);
      if (end > 2) {
        push(<s key={key()}>{parseInline(rest.slice(2, end), ctx, key(), depth + 1)}</s>);
        i += end + 2;
        continue;
      }
    }
    // Highlight ==text==
    if (rest.startsWith("==") && depth < 8) {
      const end = rest.indexOf("==", 2);
      if (end > 2) {
        push(
          <mark key={key()} className="md-hl">
            {parseInline(rest.slice(2, end), ctx, key(), depth + 1)}
          </mark>,
        );
        i += end + 2;
        continue;
      }
    }
    // Italic *text* / _text_ (underscore not inside a word)
    if ((ch === "*" || ch === "_") && depth < 8) {
      const prevOk = ch === "*" || i === 0 || /[\s(\[{>\"']/.test(text[i - 1] ?? "");
      if (prevOk) {
        const re = ch === "*" ? /^\*([^*\n]+)\*/ : /^_([^_\n]+)_(?![\w])/;
        const m = rest.match(re);
        if (m && (m[1] ?? "").trim()) {
          push(<em key={key()}>{parseInline(m[1] ?? "", ctx, key(), depth + 1)}</em>);
          i += m[0].length;
          continue;
        }
      }
    }
    // Inline math $…$ — styled text, no typesetting engine.
    if (ch === "$" && depth < 8) {
      const m = rest.match(/^\$([^$\n]+)\$/);
      if (m && /[\\^_{}=<>]/.test(m[1] ?? "")) {
        push(
          <span key={key()} className="md-math">
            {m[1]}
          </span>,
        );
        i += m[0].length;
        continue;
      }
    }
    // Bare URL autolink
    if ((rest.startsWith("http://") || rest.startsWith("https://")) && (i === 0 || /[\s(]/.test(text[i - 1] ?? ""))) {
      const m = rest.match(/^https?:\/\/[^\s<>\]]+/);
      if (m) {
        const url = m[0].replace(/[.,;:!?]+$/, "").replace(/\)$/, (s) =>
          m[0].includes("(") ? s : "",
        );
        push(linkNode(url, url, ctx, key(), true));
        i += url.length;
        continue;
      }
    }
    // Tag #tag / #nested/tag (needs a letter, boundary before)
    if (ch === "#" && (i === 0 || /[\s(\[{>\"']/.test(text[i - 1] ?? ""))) {
      const m = rest.match(/^#([A-Za-z][\w/-]*)/);
      if (m) {
        push(
          <span key={key()} className="md-tag">
            #{m[1]}
          </span>,
        );
        i += m[0].length;
        continue;
      }
    }

    buf += ch;
    i++;
  }
  flush();
  return out;
}

/* ---------- block parsing ---------- */

const CALLOUT_TYPES: Record<string, { label: string; tone: string }> = {
  note: { label: "Note", tone: "note" },
  abstract: { label: "Abstract", tone: "abstract" },
  summary: { label: "Summary", tone: "abstract" },
  tldr: { label: "TL;DR", tone: "abstract" },
  info: { label: "Info", tone: "info" },
  todo: { label: "Todo", tone: "info" },
  tip: { label: "Tip", tone: "tip" },
  hint: { label: "Hint", tone: "tip" },
  important: { label: "Important", tone: "tip" },
  success: { label: "Success", tone: "success" },
  check: { label: "Check", tone: "success" },
  done: { label: "Done", tone: "success" },
  question: { label: "Question", tone: "question" },
  help: { label: "Help", tone: "question" },
  faq: { label: "FAQ", tone: "question" },
  warning: { label: "Warning", tone: "warning" },
  caution: { label: "Caution", tone: "warning" },
  attention: { label: "Attention", tone: "warning" },
  failure: { label: "Failure", tone: "danger" },
  fail: { label: "Fail", tone: "danger" },
  missing: { label: "Missing", tone: "danger" },
  danger: { label: "Danger", tone: "danger" },
  error: { label: "Error", tone: "danger" },
  bug: { label: "Bug", tone: "danger" },
  example: { label: "Example", tone: "example" },
  quote: { label: "Quote", tone: "quote" },
  cite: { label: "Cite", tone: "quote" },
};

function calloutIcon(tone: string): ReactNode {
  const paths: Record<string, ReactNode> = {
    note: (
      <>
        <path d="M12 20h9" />
        <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
      </>
    ),
    abstract: (
      <>
        <rect x="5" y="4" width="14" height="17" rx="2" />
        <path d="M9 4a2 2 0 0 1 6 0" />
        <path d="M9 11h6M9 15h4" />
      </>
    ),
    info: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 11v5" />
        <path d="M12 8h.01" />
      </>
    ),
    tip: (
      <>
        <path d="M9 18h6" />
        <path d="M10 22h4" />
        <path d="M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.4 1 2.3h6c0-.9.4-1.8 1-2.3A7 7 0 0 0 12 2Z" />
      </>
    ),
    success: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="m8.5 12.5 2.5 2.5 5-5.5" />
      </>
    ),
    question: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3" />
        <path d="M12 17h.01" />
      </>
    ),
    warning: (
      <>
        <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
        <path d="M12 9v4" />
        <path d="M12 17h.01" />
      </>
    ),
    danger: (
      <>
        <path d="M7.9 2h8.2L22 7.9v8.2L16.1 22H7.9L2 16.1V7.9Z" />
        <path d="M12 8v4" />
        <path d="M12 16h.01" />
      </>
    ),
    example: (
      <>
        <path d="M8 6h13M8 12h13M8 18h13" />
        <path d="M3.5 6h.01M3.5 12h.01M3.5 18h.01" />
      </>
    ),
    quote: (
      <>
        <path d="M10 8c-3 1-5 3.5-5 7v1h5v-6H7.5C8 9 9 8.5 10 8.2Z" />
        <path d="M20 8c-3 1-5 3.5-5 7v1h5v-6h-2.5c.5-1 1.5-1.5 2.5-1.8Z" />
      </>
    ),
  };
  return (
    <svg
      className="md-callout-ic"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[tone] ?? paths.note}
    </svg>
  );
}

function indentOf(line: string): number {
  const m = line.match(/^[\t ]*/);
  return (m?.[0] ?? "").replace(/\t/g, "    ").length;
}

function splitTableRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const cells: string[] = [];
  let cur = "";
  let inCode = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i] ?? "";
    if (c === "\\" && s[i + 1] === "|") {
      cur += "|";
      i++;
    } else if (c === "`") {
      inCode = !inCode;
      cur += c;
    } else if (c === "|" && !inCode) {
      cells.push(cur.trim());
      cur = "";
    } else {
      cur += c;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function isTableSeparator(line: string): boolean {
  const cells = splitTableRow(line);
  return cells.length > 0 && cells.every((c) => /^:?-{1,}:?$/.test(c));
}

const LIST_RE = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;

/**
 * A table starts at a pipe line followed by a separator row — but never
 * at a list item: "- | Dinitrate | Mononitrate |" is a list item whose
 * content is a table header, not a table whose first header cell is "-"
 * (that misread shifted every column and pushed the last one out).
 */
function isTableStart(lines: string[], i: number): boolean {
  const line = lines[i] ?? "";
  return (
    line.includes("|") &&
    !LIST_RE.test(line) &&
    i + 1 < lines.length &&
    isTableSeparator(lines[i + 1] ?? "")
  );
}

function isBlockStart(lines: string[], i: number): boolean {
  const line = lines[i] ?? "";
  const t = line.trim();
  if (!t) return true;
  if (/^(```|~~~)/.test(t)) return true;
  if (t.startsWith("$$")) return true;
  if (/^#{1,6}\s+/.test(t)) return true;
  if (/^>/.test(t)) return true;
  if (/^([-*_])(\s*\1){2,}\s*$/.test(t)) return true;
  if (LIST_RE.test(line)) return true;
  if (isTableStart(lines, i)) return true;
  return false;
}

function parseBlocks(lines: string[], ctx: Ctx, keyPrefix: string, depth = 0): ReactNode[] {
  const out: ReactNode[] = [];
  let i = 0;
  let seq = 0;
  const key = () => `${keyPrefix}-${seq++}`;

  while (i < lines.length) {
    const line = lines[i] ?? "";
    const t = line.trim();
    if (!t) {
      i++;
      continue;
    }

    // Fenced code
    const fence = t.match(/^(```+|~~~+)\s*([\w+-]*)\s*$/);
    if (fence) {
      const marker = (fence[1] ?? "```").slice(0, 3);
      const lang = fence[2] ?? "";
      const buf: string[] = [];
      i++;
      while (i < lines.length && !(lines[i] ?? "").trim().startsWith(marker)) {
        buf.push(lines[i] ?? "");
        i++;
      }
      i++; // closing fence (or EOF)
      out.push(
        <div key={key()} className="md-codeblock">
          {lang && <span className="md-codeblock-lang">{lang}</span>}
          <pre>
            <code>{buf.join("\n")}</code>
          </pre>
        </div>,
      );
      continue;
    }

    // Display math $$ … $$
    if (t.startsWith("$$")) {
      const buf: string[] = [];
      const sameLine = t.length > 4 && t.endsWith("$$");
      if (sameLine) {
        buf.push(t.slice(2, -2));
        i++;
      } else {
        if (t.length > 2) buf.push(t.slice(2));
        i++;
        while (i < lines.length && !(lines[i] ?? "").trim().startsWith("$$")) {
          buf.push(lines[i] ?? "");
          i++;
        }
        i++;
      }
      out.push(
        <div key={key()} className="md-mathblock">
          {buf.join("\n").trim()}
        </div>,
      );
      continue;
    }

    // ATX heading
    const heading = t.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (heading) {
      const level = (heading[1] ?? "#").length;
      const text = heading[2] ?? "";
      const Tag = `h${Math.min(level + 1, 6)}` as "h2" | "h3" | "h4" | "h5" | "h6";
      out.push(
        <Tag key={key()} className={`md-h md-h${level}`} data-md-heading={headingSlug(text)}>
          {parseInline(text, ctx, key())}
        </Tag>,
      );
      i++;
      continue;
    }

    // Horizontal rule
    if (/^([-*_])(\s*\1){2,}\s*$/.test(t)) {
      out.push(<hr key={key()} className="md-hr" />);
      i++;
      continue;
    }

    // Table (a list item holding a table is handled by the list branch)
    if (isTableStart(lines, i)) {
      const header = splitTableRow(line);
      const aligns = splitTableRow(lines[i + 1] ?? "").map((c) =>
        c.startsWith(":") && c.endsWith(":")
          ? "center"
          : c.endsWith(":")
            ? "right"
            : c.startsWith(":")
              ? "left"
              : undefined,
      );
      i += 2;
      const rows: string[][] = [];
      while (
        i < lines.length &&
        (lines[i] ?? "").trim() &&
        (lines[i] ?? "").includes("|") &&
        !LIST_RE.test(lines[i] ?? "")
      ) {
        rows.push(splitTableRow(lines[i] ?? ""));
        i++;
      }
      out.push(
        <div key={key()} className="md-table-wrap">
          <table className="md-table">
            <thead>
              <tr>
                {header.map((cell, ci) => (
                  <th key={ci} style={aligns[ci] ? { textAlign: aligns[ci] } : undefined}>
                    {parseInline(cell, ctx, `${key()}-h${ci}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, ri) => (
                <tr key={ri}>
                  {header.map((_, ci) => (
                    <td key={ci} style={aligns[ci] ? { textAlign: aligns[ci] } : undefined}>
                      {parseInline(row[ci] ?? "", ctx, `${key()}-r${ri}c${ci}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // Blockquote / callout
    if (/^>/.test(t)) {
      const buf: string[] = [];
      while (i < lines.length) {
        const l = lines[i] ?? "";
        if (/^\s*>/.test(l)) {
          buf.push(l.replace(/^\s*>\s?/, ""));
          i++;
        } else if (l.trim() && buf.length && !isBlockStart(lines, i)) {
          buf.push(l); // lazy continuation
          i++;
        } else break;
      }
      const first = (buf[0] ?? "").trim();
      const callout = first.match(/^\[!(\w+)\]([+-])?\s*(.*)$/);
      const meta = callout ? CALLOUT_TYPES[(callout[1] ?? "").toLowerCase()] : undefined;
      if (callout && meta) {
        const fold = callout[2];
        const title = (callout[3] ?? "").trim() || meta.label;
        const body = parseBlocks(buf.slice(1), ctx, key(), depth + 1);
        const head = (
          <>
            {calloutIcon(meta.tone)}
            <span>{parseInline(title, ctx, key())}</span>
          </>
        );
        if (fold) {
          out.push(
            <details
              key={key()}
              className={`md-callout md-callout-${meta.tone}`}
              {...(fold === "+" ? { open: true } : {})}
            >
              <summary className="md-callout-head">{head}</summary>
              <div className="md-callout-body">{body}</div>
            </details>,
          );
        } else {
          out.push(
            <div key={key()} className={`md-callout md-callout-${meta.tone}`} role="note">
              <div className="md-callout-head">{head}</div>
              {body.length > 0 && <div className="md-callout-body">{body}</div>}
            </div>,
          );
        }
      } else {
        out.push(
          <blockquote key={key()} className="md-quote">
            {parseBlocks(buf, ctx, key(), depth + 1)}
          </blockquote>,
        );
      }
      continue;
    }

    // List (nested, ordered, task)
    if (LIST_RE.test(line) && depth < 12) {
      const baseIndent = indentOf(line);
      const ordered = /^\s*\d/.test(line);
      const startNum = ordered ? parseInt(line.trim(), 10) : undefined;
      const items: { task?: boolean; content: string[] }[] = [];
      while (i < lines.length) {
        const l = lines[i] ?? "";
        const m = l.match(LIST_RE);
        // Table held by the current item ("- | Dinitrate | … |" then
        // separator/body rows). Rows may align under the content
        // ("\t  | -- |"), sit at the marker's indent, or be unindented;
        // keep them with the item instead of ending the list. A sibling
        // bullet is never swallowed: it does not start with "|".
        const current = items[items.length - 1];
        if (current && l.trim()) {
          const content = current.content;
          const lastLine = content[content.length - 1] ?? "";
          const sepIdx = content.findIndex(
            (c, ci) =>
              ci > 0 && isTableSeparator(c) && (content[ci - 1] ?? "").includes("|"),
          );
          const inTableBody =
            sepIdx !== -1 &&
            content.slice(sepIdx + 1).every((c) => !c.trim() || c.includes("|"));
          const awaitingSeparator =
            sepIdx === -1 && lastLine.includes("|") && !isTableSeparator(lastLine);
          if (
            (awaitingSeparator && isTableSeparator(l)) ||
            (inTableBody && l.trim().startsWith("|")) ||
            (inTableBody &&
              indentOf(l) <= baseIndent &&
              l.includes("|") &&
              !LIST_RE.test(l) &&
              !/^(#{1,6}\s|>|```|~~~)/.test(l.trim()))
          ) {
            current.content.push(l.trim());
            i++;
            continue;
          }
        }
        if (m && indentOf(l) === baseIndent && /^\d/.test(m[2] ?? "") === ordered) {
          let text = m[3] ?? "";
          let task: boolean | undefined;
          const taskMatch = text.match(/^\[([ xX])\]\s+(.*)$/);
          if (taskMatch) {
            task = (taskMatch[1] ?? " ").toLowerCase() === "x";
            text = taskMatch[2] ?? "";
          }
          items.push({ task, content: [text] });
          i++;
          continue;
        }
        if (!l.trim()) {
          // Blank line(s): list continues if the next non-blank line is
          // an item/continuation. Looking past consecutive blanks matters
          // when a hidden Logseq property line (id:: …) sits between a
          // parent item and its tab-indented children.
          let j = i;
          while (j < lines.length && !(lines[j] ?? "").trim()) j++;
          const next = lines[j] ?? "";
          const nm = next.match(LIST_RE);
          if (
            j < lines.length &&
            ((nm && indentOf(next) >= baseIndent) || indentOf(next) > baseIndent)
          ) {
            items[items.length - 1]?.content.push("");
            i = j;
            continue;
          }
          break;
        }
        if (indentOf(l) > baseIndent && items.length) {
          const dedent = Math.min(indentOf(l), baseIndent + 4);
          items[items.length - 1]?.content.push(l.slice(dedent));
          i++;
          continue;
        }
        break;
      }
      const ListTag = ordered ? "ol" : "ul";
      out.push(
        <ListTag
          key={key()}
          className="md-list"
          {...(ordered && startNum && startNum !== 1 ? { start: startNum } : {})}
        >
          {items.map((item, idx) => {
            const hasBlocks =
              item.content.length > 1 &&
              (item.content.some(
                (c) => LIST_RE.test(c) || /^>/.test(c.trim()) || /^#{1,6}\s/.test(c.trim()),
              ) ||
                // A table inside the item: header line + separator row.
                item.content.some((_, ci) => isTableStart(item.content, ci)));
            return (
              <li key={idx} className={item.task !== undefined ? "md-task" : undefined}>
                {item.task !== undefined && (
                  <input
                    type="checkbox"
                    className="md-checkbox"
                    checked={item.task}
                    disabled
                    aria-label={item.task ? "Done" : "Not done"}
                  />
                )}
                {hasBlocks ? (
                  parseBlocks(item.content, ctx, `${key()}-i${idx}`, depth + 1)
                ) : (
                  parseInline(item.content.join(" ").trim(), ctx, `${key()}-i${idx}`)
                )}
              </li>
            );
          })}
        </ListTag>,
      );
      continue;
    }

    // HTML block: dangerous containers dropped entirely; other tags
    // stripped, inner text parsed as markdown.
    if (/^<\/?[a-zA-Z]/.test(t)) {
      const buf: string[] = [];
      while (i < lines.length && (lines[i] ?? "").trim()) {
        buf.push(lines[i] ?? "");
        i++;
      }
      const joined = buf.join("\n");
      const cleaned = joined
        .replace(/<(script|style|iframe|object|form|noscript)[\s\S]*?<\/\1\s*>/gi, "")
        .replace(/<\/?(details|summary|div|span|table|thead|tbody|tr|td|th|p|section|article)[^>]*>/gi, "\n");
      // No-progress guard: a line starting with an unstripped tag or
      // angle-bracket placeholder (the condition template's
      // "<Textbook first: …>" guidance lines, a lone <br>/<img>) cleans
      // to itself — recursing on it never terminates. Render it as a
      // paragraph instead; inline parsing drops unknown tags and
      // keeps the text. Depth cap is the same guard for nesting.
      if (cleaned.trim() === joined.trim() || depth >= 12) {
        // Angle-bracket placeholders ("<Textbook first: …>") are
        // guidance text, not tags: keep them visible with guillemets
        // instead of inline parsing swallowing them as one tag.
        const text = buf
          .map((l) => l.trim())
          .join(" ")
          .replace(/^<(?=[A-Za-z][^>]*\s)/, "‹")
          .replace(/>$/, "›");
        out.push(
          <p key={key()} className="md-p">
            {parseInline(text, ctx, key())}
          </p>,
        );
        continue;
      }
      const inner = parseBlocks(cleaned.split("\n"), ctx, key(), depth + 1);
      out.push(...inner);
      continue;
    }

    // Setext heading (text line underlined with === or ---)
    const next = (lines[i + 1] ?? "").trim();
    if (/^=+$/.test(next) || /^-+$/.test(next)) {
      const level = next.startsWith("=") ? 1 : 2;
      const Tag = `h${level + 1}` as "h2" | "h3";
      out.push(
        <Tag key={key()} className={`md-h md-h${level}`} data-md-heading={headingSlug(t)}>
          {parseInline(t, ctx, key())}
        </Tag>,
      );
      i += 2;
      continue;
    }

    // Paragraph: collect until blank line or next block.
    const buf: string[] = [line];
    i++;
    while (i < lines.length && (lines[i] ?? "").trim() && !isBlockStart(lines, i)) {
      buf.push(lines[i] ?? "");
      i++;
    }
    const text = buf
      .map((l) => {
        const hardBreak = /(?:\s{2}|\\ )$/.test(l) || l.endsWith("\\");
        return l.trim().replace(/\\$/, "") + (hardBreak ? "\u0001" : "");
      })
      .join(" ")
      .replace(/ \u0001/g, "\u0001");
    out.push(
      <p key={key()} className="md-p">
        {parseInline(text, ctx, key())}
      </p>,
    );
  }
  return out;
}

/* ---------- preprocessing ---------- */

interface Prepared {
  lines: string[];
  footnotes: Map<string, string>;
  linkRefs: Map<string, string>;
}

// Logseq/Roam property lines that are metadata, not body text. Dataview
// inline fields with clinical values (dose:: 5mg) are deliberately kept.
const PROPERTY_LINE =
  /^\s*(?:id|collapsed|background-color|created-at|updated-at|heading|hl-page|hl-color|logseq\.[\w-]+)::\s*.*$/i;

/**
 * Strip %%comments%%, expand tab indentation, drop Logseq property
 * lines, extract footnote + link reference definitions. Fenced code
 * content is left byte-for-byte alone.
 */
function prepare(source: string): Prepared {
  const noComments = source.replace(/%%[\s\S]*?%%/g, "");
  const footnotes = new Map<string, string>();
  const linkRefs = new Map<string, string>();
  const lines: string[] = [];
  const rawLines = noComments.split(/\r?\n/);
  let inFence = false;
  for (let i = 0; i < rawLines.length; i++) {
    const raw = rawLines[i] ?? "";
    if (/^\s*(```|~~~)/.test(raw)) {
      inFence = !inFence;
      lines.push(expandTabs(raw));
      continue;
    }
    if (inFence) {
      lines.push(raw);
      continue;
    }
    // Expand tabs first so list indentation maths slices spaces, never
    // text; strip an inline id:: <uuid> wherever it sits on the line.
    const line = expandTabs(raw).replace(
      new RegExp(`\\s*\\bid::\\s*${UUID_RE}\\b`, "gi"),
      "",
    );
    if (PROPERTY_LINE.test(line)) {
      lines.push(""); // keep block separation, hide the metadata
      continue;
    }
    const fn = line.match(/^\[\^([^\]\s]+)\]:\s*(.*)$/);
    if (fn) {
      const parts = [fn[2] ?? ""];
      while (
        i + 1 < rawLines.length &&
        /^(?: {4}|\t)/.test(rawLines[i + 1] ?? "") &&
        (rawLines[i + 1] ?? "").trim()
      ) {
        i++;
        parts.push((rawLines[i] ?? "").trim());
      }
      footnotes.set(fn[1] ?? "", parts.join(" "));
      continue;
    }
    const ref = line.match(/^\[([^\]]+)\]:\s*(\S+)(?:\s+"[^"]*")?\s*$/);
    if (ref && !line.startsWith("[^")) {
      linkRefs.set(normName(ref[1] ?? ""), ref[2] ?? "");
      continue;
    }
    lines.push(line);
  }
  return { lines, footnotes, linkRefs };
}

/* ---------- public components ---------- */

function MarkdownView({
  source,
  query,
  notes = [],
  onOpenNote,
  repoPath,
  className,
}: MarkdownProps) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const { lines, footnotes, linkRefs } = prepare(source);
  const ctx: Ctx = {
    query,
    notes,
    onOpenNote,
    repoPath,
    footnotes,
    footnoteOrder: [],
    linkRefs,
    uid,
  };
  const blocks = parseBlocks(lines, ctx, "md");
  const usedFootnotes = ctx.footnoteOrder.filter((id) => footnotes.has(id));
  return (
    <div className={`md${className ? ` ${className}` : ""}`}>
      {blocks}
      {usedFootnotes.length > 0 && (
        <div className="md-footnotes">
          <ol>
            {usedFootnotes.map((id) => (
              <li key={id} id={`${uid}-fn-${id}`}>
                {parseInline(footnotes.get(id) ?? "", ctx, `fn-${id}`)}{" "}
                <a href={`#${uid}-fn-${id}`} className="md-fn-back" aria-label="Back to text">
                  ↩
                </a>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

/** Inline-only markdown for headings, excerpt lines and the like. */
function InlineMarkdownView({
  text,
  query,
  notes = [],
  onOpenNote,
  repoPath,
}: Omit<MarkdownProps, "source" | "className"> & { text: string }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const ctx: Ctx = {
    query,
    notes,
    onOpenNote,
    repoPath,
    footnotes: new Map(),
    footnoteOrder: [],
    linkRefs: new Map(),
    uid,
  };
  const cleaned = expandTabs(text)
    .replace(new RegExp(`\\s*\\bid::\\s*${UUID_RE}\\b`, "gi"), "")
    .trim();
  return <>{parseInline(cleaned, ctx, "inl")}</>;
}

/* Memoised: re-parsing a whole note body on every unrelated App
 * render (menus, notices, basket) was pure waste; props are the
 * source text, query, note index and a stable open-note callback.
 * VaultImage inside still updates via context. */
export const Markdown = memo(MarkdownView);
export const InlineMarkdown = memo(InlineMarkdownView);
