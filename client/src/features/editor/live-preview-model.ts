/* Live-preview decoration scanner (editor Phase 5).
 *
 * Pure text in, decoration specs out — the document is never touched,
 * so the round-trip gate holds with decorations on by construction.
 * The CodeMirror layer (live-preview.ts) turns specs into Decoration
 * ranges for the visible viewport only; this scanner still walks every
 * line (notes max ~244 lines) so fence/table state is right at the
 * viewport edge, but only emits specs intersecting the given ranges.
 *
 * Cursor lines reveal their syntax (Obsidian behaviour): no marker
 * hiding or widgets there, except the checkbox widget, which is the
 * control itself. Line styling (heading size, quote/callout tint,
 * table/code/prop quieting) applies on cursor lines too.
 * Tables render as a block widget while the cursor/selection is
 * outside them; entering the table range (tap, arrow keys, a
 * selection spanning it) reveals the source lines instead. The
 * widget is decoration only — source text is never rewritten, so
 * ragged rows pad visually and the diff stays exact. */

export type LpSpec =
  | { kind: "hide"; from: number; to: number }
  | { kind: "mark"; from: number; to: number; className: string }
  | { kind: "line"; from: number; className: string }
  | {
      kind: "checkbox";
      from: number;
      to: number;
      checked: boolean;
      /** Offset of the x/space character a toggle rewrites. */
      charPos: number;
    }
  | {
      kind: "image";
      from: number;
      to: number;
      src: string;
      alt: string;
      width?: number;
    }
  | { kind: "blockref"; from: number; to: number }
  | { kind: "hr"; from: number; to: number }
  | { kind: "table"; from: number; to: number; table: LpTable };

export type LpTableAlign = "left" | "center" | "right" | null;

export interface LpTableCell {
  /** Trimmed cell source (inline markdown, escapes intact). */
  text: string;
  /** Document offsets of the trimmed cell content; a tap on the
   * rendered cell puts the cursor at `from`. Padded ragged cells
   * point at the end of their source row. */
  from: number;
  to: number;
}

export interface LpTable {
  header: LpTableCell[];
  aligns: LpTableAlign[];
  /** Body rows, padded/truncated to the header width (visual only). */
  rows: LpTableCell[][];
  /** Visual indent of the header line, in columns (tab = to 4). */
  indentCols: number;
  /** Header line carries a list marker (`- | A | B |`). */
  listMarker: boolean;
  startLine: number;
  endLine: number;
}

/** Inline nodes for a rendered table cell (DOM built by the widget;
 * no raw HTML from the note is ever injected). */
export type LpInlineNode =
  | { type: "text"; text: string }
  | {
      type: "strong" | "em" | "strike" | "highlight";
      children: LpInlineNode[];
    }
  | { type: "code" | "math"; text: string }
  | { type: "wiki"; label: string; resolved: boolean }
  | { type: "link"; href: string; children: LpInlineNode[] }
  | { type: "tag" | "footnote"; text: string }
  | { type: "br" }
  | { type: "element"; tag: string; children: LpInlineNode[] };

export interface LpOptions {
  /** 0-based line numbers the selection touches: syntax revealed. */
  cursorLines: ReadonlySet<number>;
  /** Lowercased note titles + aliases, for wikilink resolved/broken. */
  resolvedNames: ReadonlySet<string>;
  /** Visible ranges; specs are emitted only for intersecting lines. */
  ranges?: readonly { from: number; to: number }[];
}

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i;
const LOGSEQ_PROP =
  /^[ \t]*[A-Za-z][\w.-]*::(?:[ \t]|$)/;

interface Ctx {
  opts: LpOptions;
  specs: LpSpec[];
  emit: boolean;
  reveal: boolean;
}

function hide(ctx: Ctx, from: number, to: number) {
  if (ctx.emit && !ctx.reveal && to > from)
    ctx.specs.push({ kind: "hide", from, to });
}
function mark(ctx: Ctx, from: number, to: number, className: string) {
  if (ctx.emit && to > from)
    ctx.specs.push({ kind: "mark", from, to, className });
}
function lineClass(ctx: Ctx, from: number, className: string) {
  if (ctx.emit) ctx.specs.push({ kind: "line", from, className });
}

/** Wikilink target (before |alias, #heading, ^block) resolved? */
function wikiResolved(ctx: Ctx, target: string): boolean {
  const base = target.split("#")[0]?.split("^")[0]?.trim() ?? "";
  if (!base) return true; // [[#Heading]] is this note
  return ctx.opts.resolvedNames.has(base.toLowerCase());
}

/** Emit chip specs for [[target|alias]] spanning [from, to). */
function wikiChip(
  ctx: Ctx,
  from: number,
  to: number,
  inner: string,
  innerFrom: number,
) {
  const pipe = inner.indexOf("|");
  const target = pipe === -1 ? inner : inner.slice(0, pipe);
  const displayFrom = pipe === -1 ? innerFrom : innerFrom + pipe + 1;
  hide(ctx, from, displayFrom);
  hide(ctx, to - 2, to);
  mark(
    ctx,
    displayFrom,
    to - 2,
    wikiResolved(ctx, target) ? "lp-wiki" : "lp-wiki lp-wiki-broken",
  );
}

const RE = {
  embed: /!\[\[([^\]]+)\]\]/y,
  mdImage: /!\[([^\]]*)\]\(([^)\s]+)(?:[ \t]+"[^"]*")?\)/y,
  wiki: /\[\[([^\]]+)\]\]/y,
  footnote: /\[\^[^\]]+\]/y,
  mdLink: /\[([^\]]+)\]\(([^)\s]+)(?:[ \t]+"[^"]*")?\)/y,
  blockRef: /\{\{embed[ \t]*\(\([0-9a-f-]{36}\)\)\}\}|\(\([0-9a-f-]{36}\)\)/iy,
  code: /(`+)(.+?)\1/y,
  comment: /%%.+?%%/y,
  highlight: /==(.+?)==/y,
  boldStar: /\*\*(.+?)\*\*/y,
  boldUnder: /__(.+?)__/y,
  strike: /~~(.+?)~~/y,
  italicStar: /\*([^*]+?)\*/y,
  italicUnder: /_([^_]+?)_/y,
  autolink: /<(https?:\/\/[^>\s]+)>/y,
  tag: /#[\p{L}0-9][\p{L}0-9/_-]*/uy,
};

function tryRe(re: RegExp, text: string, i: number): RegExpExecArray | null {
  re.lastIndex = i;
  return re.exec(text);
}

/**
 * Inline scan of one line segment. `base` is the segment's offset in
 * the document. Recursion into emphasis inners is depth-limited.
 */
function scanInline(
  ctx: Ctx,
  text: string,
  base: number,
  depth: number,
): void {
  let i = 0;
  while (i < text.length) {
    const ch = text[i] ?? "";
    const at = base + i;
    let m: RegExpExecArray | null;

    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === "!" && (m = tryRe(RE.embed, text, i))) {
      const inner = m[1] ?? "";
      const pipe = inner.indexOf("|");
      const target = (pipe === -1 ? inner : inner.slice(0, pipe)).trim();
      const alias = pipe === -1 ? "" : inner.slice(pipe + 1).trim();
      if (IMAGE_EXT.test(target)) {
        if (ctx.emit && !ctx.reveal) {
          const width = /^\d+$/.test(alias)
            ? Number.parseInt(alias, 10)
            : undefined;
          ctx.specs.push({
            kind: "image",
            from: at,
            to: at + m[0].length,
            src: target,
            alt: width ? target.split("/").pop() ?? target : alias || target,
            width,
          });
        }
      } else {
        // Transclusion ![[Note]] renders as a chip, like a wikilink.
        wikiChip(ctx, at + 1, at + m[0].length, inner, at + 3);
        hide(ctx, at, at + 1);
      }
      i += m[0].length;
      continue;
    }
    if (ch === "!" && (m = tryRe(RE.mdImage, text, i))) {
      if (ctx.emit && !ctx.reveal)
        ctx.specs.push({
          kind: "image",
          from: at,
          to: at + m[0].length,
          src: m[2] ?? "",
          alt: m[1] ?? "",
        });
      i += m[0].length;
      continue;
    }
    if (ch === "[" && (m = tryRe(RE.wiki, text, i))) {
      wikiChip(ctx, at, at + m[0].length, m[1] ?? "", at + 2);
      i += m[0].length;
      continue;
    }
    if (ch === "[" && (m = tryRe(RE.footnote, text, i))) {
      mark(ctx, at, at + m[0].length, "lp-footnote");
      i += m[0].length;
      continue;
    }
    if (ch === "[" && (m = tryRe(RE.mdLink, text, i))) {
      const label = m[1] ?? "";
      hide(ctx, at, at + 1);
      hide(ctx, at + 1 + label.length, at + m[0].length);
      mark(ctx, at + 1, at + 1 + label.length, "lp-link");
      i += m[0].length;
      continue;
    }
    if ((ch === "{" || ch === "(") && (m = tryRe(RE.blockRef, text, i))) {
      if (ctx.emit && !ctx.reveal)
        ctx.specs.push({ kind: "blockref", from: at, to: at + m[0].length });
      else mark(ctx, at, at + m[0].length, "lp-quiet");
      i += m[0].length;
      continue;
    }
    if (ch === "`" && (m = tryRe(RE.code, text, i))) {
      const ticks = (m[1] ?? "").length;
      hide(ctx, at, at + ticks);
      hide(ctx, at + m[0].length - ticks, at + m[0].length);
      mark(ctx, at + ticks, at + m[0].length - ticks, "lp-code-inline");
      i += m[0].length;
      continue;
    }
    if (ch === "%" && (m = tryRe(RE.comment, text, i))) {
      hide(ctx, at, at + m[0].length);
      i += m[0].length;
      continue;
    }
    if (ch === "<" && (m = tryRe(RE.autolink, text, i))) {
      hide(ctx, at, at + 1);
      hide(ctx, at + m[0].length - 1, at + m[0].length);
      mark(ctx, at + 1, at + m[0].length - 1, "lp-link");
      i += m[0].length;
      continue;
    }
    // Emphasis family: markers hidden off the cursor line, inner
    // styled, inner scanned recursively for nested constructs.
    const emphasis: [RegExp, string, number][] = [
      [RE.highlight, "lp-highlight", 2],
      [RE.boldStar, "lp-strong", 2],
      [RE.boldUnder, "lp-strong", 2],
      [RE.strike, "lp-strike", 2],
      [RE.italicStar, "lp-em", 1],
      [RE.italicUnder, "lp-em", 1],
    ];
    let matched = false;
    if ("=*~_".includes(ch)) {
      for (const [re, className, markerLen] of emphasis) {
        const hit = tryRe(re, text, i);
        if (!hit) continue;
        const inner = hit[1] ?? "";
        // Intraword underscores are not emphasis (snake_case stays).
        if (
          re === RE.italicUnder &&
          i > 0 &&
          /[\p{L}0-9]/u.test(text[i - 1] ?? "")
        )
          continue;
        if (!inner.trim() || inner.startsWith(" ") || inner.endsWith(" "))
          continue;
        hide(ctx, at, at + markerLen);
        hide(ctx, at + hit[0].length - markerLen, at + hit[0].length);
        mark(ctx, at + markerLen, at + hit[0].length - markerLen, className);
        if (depth < 3)
          scanInline(ctx, inner, at + markerLen, depth + 1);
        i += hit[0].length;
        matched = true;
        break;
      }
      if (matched) continue;
    }
    if (ch === "#") {
      const prev = i === 0 ? "" : (text[i - 1] ?? "");
      if (prev === "" || /[\s(]/.test(prev)) {
        const hit = tryRe(RE.tag, text, i);
        // A tag needs a non-digit; #2027 is a year, not a tag.
        if (hit && /[^\d#/-]/.test(hit[0].slice(1))) {
          mark(ctx, at, at + hit[0].length, "lp-tag");
          i += hit[0].length;
          continue;
        }
      }
    }
    i++;
  }
}

/* ---------- tables ---------- */

const ESCAPABLE = /[\\`*_{}[\]()#+\-.!|~=<>:]/;

/**
 * Split one table row line into cells with document offsets.
 * `prefixLen` characters (indent / list marker) are skipped first.
 * Escaped pipes (\|) and pipes inside code spans are not delimiters,
 * matching the note-view reader. Outer pipes are optional.
 */
function splitTableRow(
  line: string,
  lineFrom: number,
  prefixLen: number,
): { cells: LpTableCell[]; hadPipe: boolean } {
  const content = line.slice(prefixLen);
  const delimiters: number[] = [];
  let codeTicks = 0;
  let i = 0;
  while (i < content.length) {
    const ch = content[i] ?? "";
    if (ch === "\\" && ESCAPABLE.test(content[i + 1] ?? "")) {
      i += 2;
      continue;
    }
    if (ch === "`") {
      let run = 0;
      while (content[i + run] === "`") run++;
      if (codeTicks === 0) codeTicks = run;
      else if (run === codeTicks) codeTicks = 0;
      i += run;
      continue;
    }
    if (ch === "|" && codeTicks === 0) delimiters.push(i);
    i++;
  }
  if (!delimiters.length) {
    const lead = content.length - content.trimStart().length;
    const text = content.trim();
    return {
      hadPipe: false,
      cells: [
        {
          text,
          from: lineFrom + prefixLen + lead,
          to: lineFrom + prefixLen + lead + text.length,
        },
      ],
    };
  }
  const bounds = [-1, ...delimiters, content.length];
  let segments: { start: number; end: number }[] = [];
  for (let s = 0; s + 1 < bounds.length; s++)
    segments.push({ start: (bounds[s] ?? -1) + 1, end: bounds[s + 1] ?? 0 });
  // Drop the empty segment outside a leading / trailing pipe.
  if (content.trimStart().startsWith("|")) segments = segments.slice(1);
  if (
    segments.length &&
    /(^|[^\\])\|[ \t]*$/.test(content) &&
    codeTicks === 0
  )
    segments = segments.slice(0, -1);
  const cells = segments.map((seg) => {
    const raw = content.slice(seg.start, seg.end);
    const lead = raw.length - raw.trimStart().length;
    const text = raw.trim();
    const from = lineFrom + prefixLen + seg.start + lead;
    return { text, from, to: from + text.length };
  });
  return { cells, hadPipe: true };
}

function indentColsOf(ws: string): number {
  let col = 0;
  for (const ch of ws) col += ch === "\t" ? 4 - (col % 4) : 1;
  return col;
}

const TABLE_HEADER_PREFIX =
  /^([ \t]*)(?:([-*+]|\d{1,9}[.)])[ \t]+)?/;
const TABLE_ROW_STOP =
  /^[ \t]*(?:```|~~~|#{1,6}[ \t]|>|([-*_])(?:[ \t]*\1){2,}[ \t]*$)/;
const LIST_ITEM = /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+/;

/**
 * Parse a GFM table starting at `start`, or null when the separator
 * row is malformed (bad delimiter cell, column-count mismatch) —
 * malformed tables stay source-visible. The header may sit in a list
 * item (`- | A | B |`, separator/body indented or not); body rows
 * continue while they carry a pipe and are not another block.
 */
function parseTable(
  lines: string[],
  offsets: number[],
  start: number,
): { table: LpTable; from: number; to: number } | null {
  const headerLine = lines[start] ?? "";
  const prefix = headerLine.match(TABLE_HEADER_PREFIX);
  if (!prefix) return null;
  const prefixLen = prefix[0].length;
  const header = splitTableRow(headerLine, offsets[start] ?? 0, prefixLen);
  if (!header.hadPipe || !header.cells.length) return null;

  const sepLine = lines[start + 1];
  if (sepLine === undefined) return null;
  const sepIndent = sepLine.match(/^[ \t]*/)?.[0].length ?? 0;
  const sep = splitTableRow(sepLine, offsets[start + 1] ?? 0, sepIndent);
  if (sep.cells.length !== header.cells.length) return null;
  if (header.cells.length > 1 && !sep.hadPipe) return null;
  const aligns: LpTableAlign[] = [];
  for (const cell of sep.cells) {
    if (!/^:?-+:?$/.test(cell.text)) return null;
    aligns.push(
      cell.text.startsWith(":") && cell.text.endsWith(":")
        ? "center"
        : cell.text.endsWith(":")
          ? "right"
          : cell.text.startsWith(":")
            ? "left"
            : null,
    );
  }

  const rows: LpTableCell[][] = [];
  let end = start + 1;
  for (let n = start + 2; n < lines.length; n++) {
    const line = lines[n] ?? "";
    if (!line.trim()) break;
    if (TABLE_ROW_STOP.test(line) || LOGSEQ_PROP.test(line)) break;
    if (LIST_ITEM.test(line) && !line.trimStart().startsWith("|")) break;
    const rowIndent = line.match(/^[ \t]*/)?.[0].length ?? 0;
    const row = splitTableRow(line, offsets[n] ?? 0, rowIndent);
    if (!row.hadPipe) break;
    const lineTo = (offsets[n] ?? 0) + line.length;
    const cells = row.cells.slice(0, header.cells.length);
    while (cells.length < header.cells.length)
      cells.push({ text: "", from: lineTo, to: lineTo });
    rows.push(cells);
    end = n;
  }

  return {
    from: offsets[start] ?? 0,
    to: (offsets[end] ?? 0) + (lines[end] ?? "").length,
    table: {
      header: header.cells,
      aligns,
      rows,
      indentCols: indentColsOf(prefix[1] ?? ""),
      listMarker: prefix[2] !== undefined,
      startLine: start,
      endLine: end,
    },
  };
}

/** Cheap gate so parseTable only runs where a table could start. */
function couldStartTable(lines: string[], n: number): boolean {
  const line = lines[n] ?? "";
  const next = lines[n + 1] ?? "";
  return (
    line.includes("|") &&
    next.includes("-") &&
    /^[ \t]*\|?[ \t:|-]+$/.test(next)
  );
}

const SAFE_CELL_TAGS = new Set([
  "sup", "sub", "kbd", "mark", "u", "s", "small", "b", "i", "em", "strong",
]);

/**
 * Inline markdown for one table cell, as a node tree the widget
 * turns into DOM with textContent — note HTML is never injected.
 * Wikilink aliases arrive escaped in tables ([[Note\|alias]]).
 */
export function parseCellInline(
  text: string,
  resolvedNames: ReadonlySet<string>,
  depth = 0,
): LpInlineNode[] {
  const out: LpInlineNode[] = [];
  let buf = "";
  let i = 0;
  const flush = () => {
    if (buf) out.push({ type: "text", text: buf });
    buf = "";
  };
  const push = (node: LpInlineNode) => {
    flush();
    out.push(node);
  };
  const inner = (s: string) =>
    depth < 4
      ? parseCellInline(s, resolvedNames, depth + 1)
      : [{ type: "text" as const, text: s }];

  while (i < text.length) {
    const rest = text.slice(i);
    const ch = text[i] ?? "";
    let m: RegExpMatchArray | null;

    if (ch === "\\" && ESCAPABLE.test(text[i + 1] ?? "")) {
      buf += text[i + 1];
      i += 2;
      continue;
    }
    if (ch === "%" && (m = rest.match(/^%%[\s\S]*?%%/))) {
      i += m[0].length;
      continue;
    }
    if (ch === "`" && (m = rest.match(/^(`+)([\s\S]*?)\1(?!`)/))) {
      push({
        type: "code",
        text: (m[2] ?? "").replace(/\\\|/g, "|").replace(/^ (.*) $/, "$1"),
      });
      i += m[0].length;
      continue;
    }
    // Embed / wikilink, alias pipe escaped or not.
    if (
      (rest.startsWith("![[") || rest.startsWith("[[")) &&
      (m = rest.match(/^(!?)\[\[([\s\S]*?)\]\]/))
    ) {
      const body = m[2] ?? "";
      const pipeAt = body.search(/\\?\||#/);
      const target = (pipeAt === -1 ? body : body.slice(0, pipeAt)).trim();
      const aliasMatch = body.match(/\\?\|([\s\S]*)$/);
      const alias = aliasMatch?.[1]?.trim() ?? "";
      const heading = body.match(/#([^\\|]*)/)?.[1]?.trim() ?? "";
      const label =
        alias ||
        (heading && !target
          ? heading
          : (target.split("/").pop() ?? target));
      push({
        type: "wiki",
        label,
        resolved:
          !target ||
          resolvedNames.has(target.toLowerCase()),
      });
      i += m[0].length;
      continue;
    }
    if (ch === "[" && (m = rest.match(/^\[\^([^\]\s]+)\]/))) {
      push({ type: "footnote", text: m[1] ?? "" });
      i += m[0].length;
      continue;
    }
    // Markdown image: a filename chip, not a picture in the cell.
    if (ch === "!" && (m = rest.match(/^!\[([^\]]*)\]\([^)]*\)/))) {
      push({ type: "wiki", label: m[1] || "image", resolved: true });
      i += m[0].length;
      continue;
    }
    if (
      ch === "[" &&
      (m = rest.match(/^\[([^\]]+)\]\(\s*([^)\s]+)(?:\s+"[^"]*")?\s*\)/))
    ) {
      const href = m[2] ?? "";
      if (/^(https?:|mailto:|tel:)/i.test(href))
        push({ type: "link", href, children: inner(m[1] ?? "") });
      else buf += m[1] ?? "";
      i += m[0].length;
      continue;
    }
    if (ch === "<") {
      if ((m = rest.match(/^<br\s*\/?>/i))) {
        push({ type: "br" });
        i += m[0].length;
        continue;
      }
      if ((m = rest.match(/^<((?:https?:\/\/|mailto:)[^>\s]+)>/i))) {
        const href = m[1] ?? "";
        push({
          type: "link",
          href,
          children: [{ type: "text", text: href.replace(/^mailto:/i, "") }],
        });
        i += m[0].length;
        continue;
      }
      if ((m = rest.match(/^<\/?([a-zA-Z][a-zA-Z0-9]*)\b[^>]*\/?>/))) {
        const tag = (m[1] ?? "").toLowerCase();
        if (SAFE_CELL_TAGS.has(tag) && !m[0].startsWith("</")) {
          const close = new RegExp(`</${tag}\\s*>`, "i");
          const after = rest.slice(m[0].length);
          const closeMatch = after.match(close);
          if (closeMatch && closeMatch.index !== undefined) {
            push({
              type: "element",
              tag,
              children: inner(after.slice(0, closeMatch.index)),
            });
            i += m[0].length + closeMatch.index + closeMatch[0].length;
            continue;
          }
        }
        i += m[0].length; // other tags dropped, inner text kept
        continue;
      }
    }
    const emphasis: [RegExp, "strong" | "em" | "strike" | "highlight"][] = [
      [/^==([\s\S]+?)==/, "highlight"],
      [/^\*\*([\s\S]+?)\*\*(?!\*)/, "strong"],
      [/^__([\s\S]+?)__/, "strong"],
      [/^~~([\s\S]+?)~~/, "strike"],
      [/^\*([^*\n]+?)\*/, "em"],
      [/^_([^_\n]+?)_(?![\w])/, "em"],
    ];
    if ("=*~_".includes(ch)) {
      let matched = false;
      for (const [re, type] of emphasis) {
        const hit = rest.match(re);
        if (!hit) continue;
        const body = hit[1] ?? "";
        if (
          type === "em" &&
          ch === "_" &&
          i > 0 &&
          /[\p{L}0-9]/u.test(text[i - 1] ?? "")
        )
          continue;
        if (!body.trim() || body.startsWith(" ") || body.endsWith(" "))
          continue;
        push({ type, children: inner(body) });
        i += hit[0].length;
        matched = true;
        break;
      }
      if (matched) continue;
    }
    if (ch === "$" && (m = rest.match(/^\$([^$\n]+)\$/))) {
      if (/[\\^_{}=<>]/.test(m[1] ?? "")) {
        push({ type: "math", text: m[1] ?? "" });
        i += m[0].length;
        continue;
      }
    }
    if (
      (rest.startsWith("http://") || rest.startsWith("https://")) &&
      (i === 0 || /[\s(]/.test(text[i - 1] ?? ""))
    ) {
      const hit = rest.match(/^https?:\/\/[^\s<>\]]+/);
      if (hit) {
        const href = hit[0].replace(/[.,;:!?]+$/, "");
        push({
          type: "link",
          href,
          children: [{ type: "text", text: href }],
        });
        i += href.length;
        continue;
      }
    }
    if (
      ch === "#" &&
      (i === 0 || /[\s(]/.test(text[i - 1] ?? "")) &&
      (m = rest.match(/^#[\p{L}0-9][\p{L}0-9/_-]*/u)) &&
      /[^\d#/-]/.test(m[0].slice(1))
    ) {
      push({ type: "tag", text: m[0] });
      i += m[0].length;
      continue;
    }
    buf += ch;
    i++;
  }
  flush();
  return out;
}

export function scanLivePreview(text: string, opts: LpOptions): LpSpec[] {
  const specs: LpSpec[] = [];
  const lines = text.split("\n");
  const offsets: number[] = [];
  for (let n = 0, at = 0; n < lines.length; n++) {
    offsets.push(at);
    at += (lines[n] ?? "").length + 1;
  }
  const intersects = (from: number, to: number) =>
    !opts.ranges || opts.ranges.some((r) => from <= r.to && to >= r.from);
  let inFence = false;
  let fenceMarker = "";
  let calloutType: string | null = null;

  for (let n = 0; n < lines.length; n++) {
    const lineText = lines[n] ?? "";
    const lineFrom = offsets[n] ?? 0;
    const lineTo = lineFrom + lineText.length;
    const emit = intersects(lineFrom, lineTo);
    const ctx: Ctx = {
      opts,
      specs,
      emit,
      reveal: opts.cursorLines.has(n),
    };

    // Fence state is tracked for every line, visible or not, so the
    // viewport edge is correct.
    const fence = lineText.match(/^[ \t]*(`{3,}|~{3,})/);
    if (fence) {
      const marker = (fence[1] ?? "")[0] ?? "`";
      if (!inFence) {
        inFence = true;
        fenceMarker = marker;
      } else if (marker === fenceMarker) inFence = false;
      lineClass(ctx, lineFrom, "lp-code-line");
      continue;
    }
    if (inFence) {
      lineClass(ctx, lineFrom, "lp-code-line");
      continue;
    }

    // Tables are one unit: a block widget while the cursor/selection
    // is outside the table's lines, quiet source lines while inside.
    // Detection runs even off-viewport so body lines at the viewport
    // edge never get inline decorations inside the replaced range.
    if (couldStartTable(lines, n)) {
      const parsed = parseTable(lines, offsets, n);
      if (parsed) {
        const { table, from, to } = parsed;
        let reveal = false;
        for (let ln = table.startLine; ln <= table.endLine; ln++)
          if (opts.cursorLines.has(ln)) reveal = true;
        if (reveal) {
          for (let ln = table.startLine; ln <= table.endLine; ln++) {
            const at = offsets[ln] ?? 0;
            if (intersects(at, at + (lines[ln] ?? "").length))
              specs.push({ kind: "line", from: at, className: "lp-table-line" });
          }
        } else if (intersects(from, to)) {
          specs.push({ kind: "table", from, to, table });
        }
        calloutType = null;
        n = table.endLine;
        continue;
      }
      // Malformed separator: fall through, source stays visible.
    }

    if (!emit) continue;

    if (!lineText.trim()) {
      calloutType = null;
      continue;
    }

    // Logseq property line: quiet chip, no inline scan.
    if (LOGSEQ_PROP.test(lineText)) {
      lineClass(ctx, lineFrom, "lp-prop-line");
      const trimmedFrom = lineFrom + (lineText.length - lineText.trimStart().length);
      mark(ctx, trimmedFrom, lineTo, "lp-prop");
      continue;
    }

    // Horizontal rule.
    if (/^[ \t]{0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(lineText)) {
      if (!ctx.reveal)
        specs.push({ kind: "hr", from: lineFrom, to: lineTo });
      else lineClass(ctx, lineFrom, "lp-quiet-line");
      continue;
    }

    // Heading: marker hidden off cursor line, size from line class.
    const heading = lineText.match(/^(#{1,6})[ \t]+/);
    if (heading) {
      const level = (heading[1] ?? "").length;
      lineClass(ctx, lineFrom, `lp-heading lp-h${level}`);
      hide(ctx, lineFrom, lineFrom + heading[0].length);
      scanInline(ctx, lineText.slice(heading[0].length), lineFrom + heading[0].length, 0);
      continue;
    }

    // Blockquote / callout.
    const quote = lineText.match(/^([ \t]*(?:>[ \t]?)+)(.*)$/);
    if (!quote) calloutType = null;
    if (quote) {
      const prefix = quote[1] ?? "";
      const rest = quote[2] ?? "";
      const callout = rest.match(/^\[!(\w+)\][+-]?[ \t]*/);
      if (callout) {
        const type = (callout[1] ?? "note").toLowerCase();
        calloutType = type;
        lineClass(ctx, lineFrom, `lp-callout lp-callout-${type}`);
        hide(ctx, lineFrom, lineFrom + prefix.length + callout[0].length);
        const titleFrom = lineFrom + prefix.length + callout[0].length;
        if (rest.length > callout[0].length)
          mark(ctx, titleFrom, lineTo, "lp-callout-title");
        scanInline(ctx, rest.slice(callout[0].length), titleFrom, 0);
      } else if (calloutType) {
        // Callout body lines keep the callout tint.
        lineClass(ctx, lineFrom, `lp-callout lp-callout-${calloutType}`);
        hide(ctx, lineFrom, lineFrom + prefix.length);
        scanInline(ctx, rest, lineFrom + prefix.length, 0);
      } else {
        lineClass(ctx, lineFrom, "lp-quote");
        hide(ctx, lineFrom, lineFrom + prefix.length);
        scanInline(ctx, rest, lineFrom + prefix.length, 0);
      }
      continue;
    }

    // Footnote definition label.
    const footnoteDef = lineText.match(/^\[\^[^\]]+\]:/);
    if (footnoteDef) {
      lineClass(ctx, lineFrom, "lp-footnote-def");
      mark(ctx, lineFrom, lineFrom + footnoteDef[0].length, "lp-footnote");
      scanInline(
        ctx,
        lineText.slice(footnoteDef[0].length),
        lineFrom + footnoteDef[0].length,
        0,
      );
      continue;
    }

    // Checkbox: widget replaces [ ] / [x] even on the cursor line.
    const checkbox = lineText.match(/^([ \t]*[-*+][ \t]+)\[([ xX])\](?=[ \t])/);
    let scanFrom = 0;
    if (checkbox) {
      const bracketFrom = lineFrom + (checkbox[1] ?? "").length;
      specs.push({
        kind: "checkbox",
        from: bracketFrom,
        to: bracketFrom + 3,
        checked: (checkbox[2] ?? " ").toLowerCase() === "x",
        charPos: bracketFrom + 1,
      });
      scanFrom = (checkbox[1] ?? "").length + 3;
    }

    scanInline(ctx, lineText.slice(scanFrom), lineFrom + scanFrom, 0);
  }
  return specs;
}
