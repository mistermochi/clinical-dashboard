import type { ReactNode } from "react";
import {
  IMAGE_FILE_RE,
  parseEmbedSize,
  parseLogseqImageAttrs,
  type ImageDimensions,
} from "../image-resolve";
import { normName } from "../lib/text";
import { VaultImage } from "../vault-image";
import {
  type Ctx,
  UUID_RE,
  extIcon,
  highlightedText,
  resolveNote,
  safeHref,
  scrollToHeading,
} from "./shared";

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
export function parseInline(text: string, ctx: Ctx, keyPrefix: string, depth = 0): ReactNode[] {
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

