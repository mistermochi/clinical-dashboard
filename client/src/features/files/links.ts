/* Files Phase 3: wikilink / markdown-link rewriting (pure).
 *
 * Staged ops are simulated in order over the base file list, so
 * rename A->B then B->C composes, a linking note can itself be
 * renamed, and an edit staged before a rename is rewritten while an
 * edit staged after it is taken as authored. At each rename/move
 * step every known markdown body (cached bodies + staged contents)
 * is scanned: links are resolved against the file set BEFORE the
 * step (Obsidian rules — case-insensitive path-suffix matching, .md
 * optional) and, when the written form would no longer resolve to
 * the same file AFTER the step, re-rendered in the same style
 * (bare stays bare, path-form keeps its segment count, relative
 * markdown links are recomputed), extended to the shortest unique
 * suffix when the preserved form would be ambiguous.
 *
 * Ambiguous links (the written form matches several files, e.g.
 * duplicate basenames) are never guessed: they are reported when a
 * staged op would have needed to rewrite them. Broken links are
 * left untouched. Code fences, inline code, HTML comments and
 * Obsidian %% comments%% are masked. Frontmatter wikilink values
 * are rewritten like body links. Alias/heading/block suffixes,
 * embed sizes and Logseq attribute blocks are preserved because
 * only the target segment is replaced.
 */
import { type StagedOp, type TreeEntry } from "./ops";
import { type RepoFile } from "./tree";

export interface ScanBody {
  path: string;
  text: string;
  sha?: string;
}

export interface ChangedLine {
  line: number;
  before: string;
  after: string;
}

export interface LinkRewrite {
  /** Final path of the affected file (after all staged ops). */
  path: string;
  /** Path in the base tree it came from (same unless itself renamed). */
  originPath: string;
  /** Blob SHA of the origin file in the base tree, "" when created. */
  originSha: string;
  /** Content as staged without link rewriting. */
  before: string;
  /** Content with links updated — what lands in the commit. */
  after: string;
  linkCount: number;
  changedLines: ChangedLine[];
}

export interface AmbiguousLink {
  /** Final path of the note containing the link. */
  sourcePath: string;
  /** The link target as written. */
  target: string;
  /** Final paths of every file the written form could mean. */
  candidates: string[];
  line: string;
}

export interface LinkPlan {
  rewrites: LinkRewrite[];
  ambiguous: AmbiguousLink[];
  totalLinks: number;
  /** Of totalLinks, how many a trash-with-strip op removes. */
  strippedLinks: number;
  affectedFiles: number;
  /** Markdown files whose content was known and scanned. */
  scannedFiles: number;
  /** Markdown files with no loaded body — links there are not updated. */
  unscannedFiles: number;
  /** True when any staged op can affect links (rename/move rewrite
   * or trash strip). */
  hasLinkOps: boolean;
}

const baseOf = (path: string) => path.split("/").pop() ?? path;
const dirOf = (path: string) =>
  path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
const isMd = (path: string) => /\.md$/i.test(path);
const stripMd = (path: string) => path.replace(/\.md$/i, "");
const key = (s: string) => s.normalize("NFC").toLowerCase();

interface FileState {
  id: number;
  path: string;
  sha: string;
  originPath: string | null;
  /** Current content (with rewrites applied so far), when known. */
  content?: string;
  /** Content as staged, without link rewriting. */
  before?: string;
  /** Links rewritten/stripped in this file so far in the batch. */
  linkChanges: number;
}

/* ---------- masking: code fences, inline code, comments ---------- */

function maskedRanges(text: string): [number, number][] {
  const ranges: [number, number][] = [];
  // Fenced code blocks, line based.
  let offset = 0;
  let fence: { ch: string; len: number; start: number } | null = null;
  for (const line of text.split("\n")) {
    const m = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (fence) {
      if (m && (m[1] ?? "")[0] === fence.ch && (m[1] ?? "").length >= fence.len) {
        ranges.push([fence.start, offset + line.length]);
        fence = null;
      }
    } else if (m) {
      fence = {
        ch: (m[1] ?? "`")[0] ?? "`",
        len: (m[1] ?? "").length,
        start: offset,
      };
    }
    offset += line.length + 1;
  }
  if (fence) ranges.push([fence.start, text.length]);
  const inRange = (pos: number) =>
    ranges.some(([a, b]) => pos >= a && pos < b);
  for (const m of text.matchAll(/<!--[\s\S]*?-->/g))
    if (!inRange(m.index)) ranges.push([m.index, m.index + m[0].length]);
  for (const m of text.matchAll(/%%[\s\S]*?%%/g))
    if (!inRange(m.index)) ranges.push([m.index, m.index + m[0].length]);
  // Inline code spans: a backtick run closed by a run of equal length.
  let i = 0;
  while (i < text.length) {
    if (text[i] !== "`" || inRange(i)) {
      i++;
      continue;
    }
    let j = i;
    while (j < text.length && text[j] === "`") j++;
    const run = j - i;
    let k = j;
    let closed = -1;
    while (k < text.length) {
      if (text[k] === "`") {
        let e = k;
        while (e < text.length && text[e] === "`") e++;
        if (e - k === run) {
          closed = e;
          break;
        }
        k = e;
      } else k++;
    }
    if (closed > 0) {
      ranges.push([i, closed]);
      i = closed;
    } else i = j;
  }
  return ranges.sort((a, b) => a[0] - b[0]);
}

function isMasked(ranges: [number, number][], pos: number): boolean {
  return ranges.some(([a, b]) => pos >= a && pos < b);
}

/* ---------- resolution indexes ---------- */

interface Index {
  /** Every path suffix (with and without .md), lowercased -> file ids. */
  suffix: Map<string, number[]>;
  /** Full path lowercased (and without .md) -> file id. */
  exact: Map<string, number>;
  pathById: Map<number, string>;
}

function buildIndex(files: FileState[], pathOf: (f: FileState) => string): Index {
  const suffix = new Map<string, number[]>();
  const exact = new Map<string, number>();
  const pathById = new Map<number, string>();
  const add = (k: string, id: number) => {
    const list = suffix.get(k);
    if (list) {
      if (!list.includes(id)) list.push(id);
    } else suffix.set(k, [id]);
  };
  for (const f of files) {
    const path = pathOf(f);
    pathById.set(f.id, path);
    exact.set(key(path), f.id);
    if (isMd(path)) exact.set(key(stripMd(path)), f.id);
    const parts = path.split("/");
    for (let i = 0; i < parts.length; i++) {
      const suf = parts.slice(i).join("/");
      add(key(suf), f.id);
      if (isMd(suf)) add(key(stripMd(suf)), f.id);
    }
  }
  return { suffix, exact, pathById };
}

/**
 * Obsidian wikilink resolution: the written target matches a file
 * when it equals a path suffix of that file (case-insensitive, .md
 * optional). An exact-extension match wins over a stem-only match
 * ([[image_1.png]] never means image_1.png.md, and vice versa).
 */
function resolveWiki(index: Index, target: string): number[] {
  const t = key(target.replace(/^\//, ""));
  const hits = index.suffix.get(t) ?? [];
  if (hits.length <= 1) return hits;
  const targetHasExt = /\.[^/.]+$/.test(baseOf(target));
  const exactExt = hits.filter((id) => {
    const path = index.pathById.get(id);
    if (!path) return false;
    const suf = path.split("/").slice(-target.split("/").length).join("/");
    return key(suf) === t;
  });
  if (targetHasExt && exactExt.length) return exactExt;
  if (!targetHasExt) {
    const mdHits = hits.filter((id) => {
      const path = index.pathById.get(id);
      return path ? isMd(path) : false;
    });
    if (mdHits.length) return mdHits;
  }
  return hits;
}

/** Normalise a relative path against a folder; null when it escapes. */
function joinRelative(dir: string, rel: string): string | null {
  const parts = dir ? dir.split("/") : [];
  for (const seg of rel.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(seg);
  }
  return parts.join("/");
}

function relativePath(fromDir: string, toPath: string): string {
  const from = fromDir ? fromDir.split("/") : [];
  const to = toPath.split("/");
  let common = 0;
  while (
    common < from.length &&
    common < to.length - 1 &&
    key(from[common] ?? "") === key(to[common] ?? "")
  )
    common++;
  const ups = from.length - common;
  return [...Array<string>(ups).fill(".."), ...to.slice(common)].join("/");
}

/* ---------- rendering a rewritten target ---------- */

/**
 * Shortest suffix of `afterPath` (at least `minSegments` long) that
 * resolves to exactly this file in the after-state. .md is kept or
 * dropped to match how the link was written.
 */
function renderSuffix(
  afterPath: string,
  minSegments: number,
  keepMd: boolean,
  afterIndex: Index,
  selfId: number,
): string {
  const display = keepMd || !isMd(afterPath) ? afterPath : stripMd(afterPath);
  const parts = display.split("/");
  for (let n = Math.max(1, minSegments); n <= parts.length; n++) {
    const candidate = parts.slice(-n).join("/");
    const hits = resolveWiki(afterIndex, candidate);
    if (hits.length === 1 && hits[0] === selfId) return candidate;
  }
  return display;
}

/* ---------- one rename/move step over all known bodies ---------- */

interface StepContext {
  files: FileState[];
  filesAfter: FileState[];
  beforeIndex: Index;
  afterIndex: Index;
  movedIds: Set<number>;
  afterPath: Map<number, string>;
  ambiguous: {
    sourceId: number;
    target: string;
    candidateIds: number[];
    line: string;
  }[];
}

function rewriteBody(source: FileState, ctx: StepContext): void {
  if (source.content === undefined || !isMd(source.path)) return;
  if (source.path.startsWith(".trash/")) return; // trash is not updated
  const text = source.content;
  const { beforeIndex, afterIndex, filesAfter } = ctx;
  const afterById = new Map(filesAfter.map((f) => [f.id, f]));
  const sourceAfterDir = dirOf(ctx.afterPath.get(source.id) ?? source.path);
  const masks = maskedRanges(text);
  const replacements: { start: number; end: number; text: string }[] = [];

  const lineAt = (pos: number) => {
    const start = text.lastIndexOf("\n", pos - 1) + 1;
    const end = text.indexOf("\n", pos);
    return text.slice(start, end === -1 ? text.length : end).trim();
  };

  /* Wikilinks and embeds: ![[target#heading|alias]] */
  for (const m of text.matchAll(/(!?)\[\[([^\]\n]+)\]\]/g)) {
    const start = m.index;
    if (isMasked(masks, start)) continue;
    const inner = m[2] ?? "";
    // First pipe separates the alias/display text; in tables it is
    // escaped ([[Old\|alias]]) and the backslash belongs to the
    // separator, not the target.
    const aliasAt = inner.indexOf("|");
    const escapedPipe = aliasAt > 0 && inner[aliasAt - 1] === "\\";
    const rawTarget =
      aliasAt >= 0
        ? inner.slice(0, escapedPipe ? aliasAt - 1 : aliasAt)
        : inner;
    const hashAt = rawTarget.indexOf("#");
    const targetCore = (hashAt >= 0 ? rawTarget.slice(0, hashAt) : rawTarget).trim();
    const suffix = hashAt >= 0 ? rawTarget.slice(hashAt) : "";
    if (!targetCore) continue; // [[#Heading]] self-link
    const aliasPart = aliasAt >= 0 ? inner.slice(aliasAt + 1) : null;

    const isRelative = targetCore.startsWith("./") || targetCore.startsWith("../");
    let candidates: number[];
    if (isRelative) {
      const joined = joinRelative(dirOf(source.path), targetCore);
      const id =
        joined !== null
          ? (beforeIndex.exact.get(key(joined)) ??
            beforeIndex.exact.get(key(`${joined}.md`)))
          : undefined;
      candidates = id === undefined ? [] : [id];
    } else {
      candidates = resolveWiki(beforeIndex, targetCore);
    }
    if (!candidates.length) continue; // broken link: untouched
    if (candidates.length > 1) {
      // Ambiguous: report only when this step would have had to
      // rewrite the link if it meant one of the moved candidates.
      const affected = candidates.filter((id) => ctx.movedIds.has(id));
      // Report only when the written form would stop matching the
      // moved candidate (title renamed, path suffix changed). A bare
      // link to a merely moved duplicate still matches it exactly as
      // ambiguously as before — nothing to warn about.
      const written = key(targetCore.replace(/^\//, ""));
      const wouldChange = affected.some((id) => {
        const after = afterById.get(id);
        if (!after) return false;
        const parts = after.path.split("/");
        const segments = targetCore.replace(/^\//, "").split("/").length;
        const suffix = parts.slice(-segments).join("/");
        return key(suffix) !== written && key(stripMd(suffix)) !== written;
      });
      if (affected.length && wouldChange)
        ctx.ambiguous.push({
          sourceId: source.id,
          target: targetCore,
          candidateIds: candidates,
          line: lineAt(start),
        });
      continue;
    }
    const targetId = candidates[0] as number;
    // Keep the written form when it still resolves to the same file
    // after the step (bare link + move, suffix still valid, …).
    if (!isRelative) {
      const still = resolveWiki(afterIndex, targetCore);
      if (still.length === 1 && still[0] === targetId) continue;
    } else {
      const joinedAfter = joinRelative(sourceAfterDir, targetCore);
      const stillId =
        joinedAfter !== null
          ? (afterIndex.exact.get(key(joinedAfter)) ??
            afterIndex.exact.get(key(`${joinedAfter}.md`)))
          : undefined;
      if (stillId === targetId) continue;
    }
    const targetAfter = afterById.get(targetId);
    if (!targetAfter) continue;
    let rendered: string;
    if (isRelative) {
      const rel = relativePath(sourceAfterDir, targetAfter.path);
      const display =
        /\.md$/i.test(targetCore) || !isMd(targetAfter.path)
          ? rel
          : stripMd(rel);
      rendered =
        targetCore.startsWith("./") && !display.startsWith("..")
          ? `./${display}`
          : display;
    } else if (targetCore.startsWith("/")) {
      rendered = `/${renderSuffix(targetAfter.path, targetAfter.path.split("/").length, /\.md$/i.test(targetCore), afterIndex, targetId)}`;
    } else {
      rendered = renderSuffix(
        targetAfter.path,
        targetCore.split("/").length,
        /\.md$/i.test(targetCore),
        afterIndex,
        targetId,
      );
    }
    if (rendered === targetCore) continue;
    const rebuilt =
      `${m[1] ?? ""}[[${rendered}${suffix}` +
      (aliasPart !== null
        ? `${escapedPipe ? "\\|" : "|"}${aliasPart}`
        : "") +
      "]]";
    replacements.push({ start, end: start + m[0].length, text: rebuilt });
  }

  /* Markdown links/images + reference definitions. */
  const rewriteDest = (
    rawDest: string,
  ): string | null => {
    const angled = rawDest.startsWith("<") && rawDest.endsWith(">");
    const dest = angled ? rawDest.slice(1, -1) : rawDest;
    if (!dest || dest.startsWith("#")) return null;
    if (/^[a-z][a-z0-9+.-]*:/i.test(dest) || dest.startsWith("//"))
      return null; // external / mailto / data:
    const hashAt = dest.indexOf("#");
    const fragment = hashAt >= 0 ? dest.slice(hashAt) : "";
    const pathPart = hashAt >= 0 ? dest.slice(0, hashAt) : dest;
    if (!pathPart) return null;
    let decoded = pathPart;
    try {
      decoded = decodeURIComponent(pathPart);
    } catch {
      /* keep as written */
    }
    const lookup = (index: Index, joined: string | null): number | undefined =>
      joined === null
        ? undefined
        : (index.exact.get(key(joined)) ??
          index.exact.get(key(`${joined}.md`)));
    type Style = "root" | "relative" | "vault";
    let style: Style;
    let targetId: number | undefined;
    if (decoded.startsWith("/")) {
      style = "root";
      targetId = lookup(beforeIndex, decoded.slice(1));
    } else {
      const relJoined = joinRelative(dirOf(source.path), decoded);
      targetId = lookup(beforeIndex, relJoined);
      if (targetId !== undefined) style = "relative";
      else {
        targetId = lookup(beforeIndex, decoded);
        style = "vault";
      }
    }
    if (targetId === undefined) return null; // broken: untouched
    // Still resolves to the same file from the source's new home?
    const stillId =
      style === "root"
        ? lookup(afterIndex, decoded.slice(1))
        : style === "vault"
          ? lookup(afterIndex, decoded)
          : lookup(afterIndex, joinRelative(sourceAfterDir, decoded));
    if (stillId === targetId) return null;
    const targetAfter = afterById.get(targetId);
    if (!targetAfter) return null;
    const keepMd = /\.md$/i.test(decoded);
    let renderedPath: string;
    if (style === "root") {
      renderedPath = `/${keepMd || !isMd(targetAfter.path) ? targetAfter.path : stripMd(targetAfter.path)}`;
    } else if (style === "vault") {
      renderedPath =
        keepMd || !isMd(targetAfter.path)
          ? targetAfter.path
          : stripMd(targetAfter.path);
    } else {
      const rel = relativePath(sourceAfterDir, targetAfter.path);
      renderedPath =
        keepMd || !isMd(targetAfter.path) ? rel : stripMd(rel);
      if (decoded.startsWith("./") && !renderedPath.startsWith(".."))
        renderedPath = `./${renderedPath}`;
    }
    if (angled) {
      const rendered = `<${renderedPath}${fragment}>`;
      return rendered === rawDest ? null : rendered;
    }
    let encodedPath = renderedPath;
    if (/[\s()]/.test(encodedPath) || /%20/i.test(pathPart))
      encodedPath = encodedPath
        .split("/")
        .map((seg) =>
          seg
            .replace(/%/g, "%25")
            .replace(/ /g, "%20")
            .replace(/\(/g, "%28")
            .replace(/\)/g, "%29")
            .replace(/#/g, "%23"),
        )
        .join("/");
    const rendered = encodedPath + fragment;
    return rendered === dest ? null : rendered;
  };

  for (const m of text.matchAll(
    /(!?)\[((?:\\.|[^\]\\])*)\]\(\s*(<[^>\n]*>|[^\s)]+)((?:\s+[^)]*)?)\)/g,
  )) {
    if (isMasked(masks, m.index)) continue;
    // Wikilinks were handled above; [[x]](y) is not a markdown link.
    if ((m[2] ?? "").startsWith("[")) continue;
    const next = rewriteDest(m[3] ?? "");
    if (next === null) continue;
    const destStart = m.index + m[0].indexOf(m[3] ?? "");
    replacements.push({
      start: destStart,
      end: destStart + (m[3] ?? "").length,
      text: next,
    });
  }
  for (const m of text.matchAll(
    /^([ \t]{0,3}\[(?!\^)[^\]\n]+\]:[ \t]*)(<[^>\n]*>|\S+)(.*)$/gm,
  )) {
    if (isMasked(masks, m.index)) continue;
    const next = rewriteDest(m[2] ?? "");
    if (next === null) continue;
    const destStart = m.index + (m[1] ?? "").length;
    replacements.push({
      start: destStart,
      end: destStart + (m[2] ?? "").length,
      text: next,
    });
  }

  if (!replacements.length) return;
  replacements.sort((a, b) => b.start - a.start);
  let out = text;
  let lastStart = Infinity;
  let applied = 0;
  for (const r of replacements) {
    if (r.end > lastStart) continue; // overlap guard
    out = out.slice(0, r.start) + r.text + out.slice(r.end);
    lastStart = r.start;
    applied++;
  }
  source.content = out;
  source.linkChanges += applied;
}

/* ---------- trash strip: links to display text (Phase 4) ---------- */

/** Resolve a markdown-link destination to a file id, or undefined. */
function resolveDest(
  index: Index,
  sourcePath: string,
  rawDest: string,
): number | undefined {
  const angled = rawDest.startsWith("<") && rawDest.endsWith(">");
  const dest = angled ? rawDest.slice(1, -1) : rawDest;
  if (!dest || dest.startsWith("#")) return undefined;
  if (/^[a-z][a-z0-9+.-]*:/i.test(dest) || dest.startsWith("//"))
    return undefined;
  const pathPart = dest.split("#")[0] ?? "";
  if (!pathPart) return undefined;
  let decoded = pathPart;
  try {
    decoded = decodeURIComponent(pathPart);
  } catch {
    /* keep as written */
  }
  const lookup = (joined: string | null): number | undefined =>
    joined === null
      ? undefined
      : (index.exact.get(key(joined)) ?? index.exact.get(key(`${joined}.md`)));
  if (decoded.startsWith("/")) return lookup(decoded.slice(1));
  return (
    lookup(joinRelative(dirOf(sourcePath), decoded)) ?? lookup(decoded)
  );
}

interface StripContext {
  beforeIndex: Index;
  trashedIds: Set<number>;
  ambiguous: StepContext["ambiguous"];
}

/**
 * Strip every link in `source` that resolves to a trashed file,
 * keeping the display text: [[Old|alias]] -> alias, [[Old]] -> Old,
 * ![[img.png|200]] -> img.png, [text](path) -> text, ![alt](path)
 * -> alt, reference usages -> their text with the definition line
 * blanked. Ambiguous links (duplicate basenames) are reported and
 * left unchanged, never guessed. Returns links stripped.
 */
function stripBody(source: FileState, ctx: StripContext): number {
  if (source.content === undefined || !isMd(source.path)) return 0;
  if (source.path.startsWith(".trash/")) return 0;
  if (ctx.trashedIds.has(source.id)) return 0; // travels to trash intact
  const text = source.content;
  const masks = maskedRanges(text);
  const replacements: { start: number; end: number; text: string }[] = [];
  const lineAt = (pos: number) => {
    const start = text.lastIndexOf("\n", pos - 1) + 1;
    const end = text.indexOf("\n", pos);
    return text.slice(start, end === -1 ? text.length : end).trim();
  };

  for (const m of text.matchAll(/(!?)\[\[([^\]\n]+)\]\]/g)) {
    const start = m.index;
    if (isMasked(masks, start)) continue;
    const embed = (m[1] ?? "") === "!";
    const inner = m[2] ?? "";
    const aliasAt = inner.indexOf("|");
    const escapedPipe = aliasAt > 0 && inner[aliasAt - 1] === "\\";
    const rawTarget =
      aliasAt >= 0 ? inner.slice(0, escapedPipe ? aliasAt - 1 : aliasAt) : inner;
    const hashAt = rawTarget.indexOf("#");
    const targetCore = (hashAt >= 0 ? rawTarget.slice(0, hashAt) : rawTarget).trim();
    if (!targetCore) continue;
    const aliasPart = aliasAt >= 0 ? inner.slice(aliasAt + 1) : null;
    const isRelative =
      targetCore.startsWith("./") || targetCore.startsWith("../");
    let candidates: number[];
    if (isRelative) {
      const joined = joinRelative(dirOf(source.path), targetCore);
      const id =
        joined !== null
          ? (ctx.beforeIndex.exact.get(key(joined)) ??
            ctx.beforeIndex.exact.get(key(`${joined}.md`)))
          : undefined;
      candidates = id === undefined ? [] : [id];
    } else {
      candidates = resolveWiki(ctx.beforeIndex, targetCore);
    }
    if (!candidates.length) continue;
    if (candidates.length > 1) {
      if (candidates.some((id) => ctx.trashedIds.has(id)))
        ctx.ambiguous.push({
          sourceId: source.id,
          target: targetCore,
          candidateIds: candidates,
          line: lineAt(start),
        });
      continue;
    }
    if (!ctx.trashedIds.has(candidates[0] as number)) continue;
    const display =
      aliasPart !== null && !(embed && /^\d+(x\d+)?$/.test(aliasPart.trim()))
        ? aliasPart
        : stripMd(baseOf(targetCore));
    replacements.push({ start, end: start + m[0].length, text: display });
  }

  /* Reference definitions pointing at a trashed file: blank the
   * definition, strip [text][label] usages to their text. */
  const deadLabels = new Set<string>();
  for (const m of text.matchAll(
    /^([ \t]{0,3}\[(?!\^)([^\]\n]+)\]:[ \t]*)(<[^>\n]*>|\S+)(.*)$/gm,
  )) {
    if (isMasked(masks, m.index)) continue;
    const id = resolveDest(ctx.beforeIndex, source.path, m[3] ?? "");
    if (id === undefined || !ctx.trashedIds.has(id)) continue;
    deadLabels.add(key((m[2] ?? "").trim()));
    replacements.push({ start: m.index, end: m.index + m[0].length, text: "" });
  }
  if (deadLabels.size) {
    for (const m of text.matchAll(/(!?)\[((?:\\.|[^\]\\])*)\]\[([^\]\n]*)\]/g)) {
      if (isMasked(masks, m.index)) continue;
      const label = (m[3] ?? "").trim() || (m[2] ?? "").trim();
      if (!deadLabels.has(key(label))) continue;
      replacements.push({
        start: m.index,
        end: m.index + m[0].length,
        text: m[2] ?? "",
      });
    }
  }

  for (const m of text.matchAll(
    /(!?)\[((?:\\.|[^\]\\])*)\]\(\s*(<[^>\n]*>|[^\s)]+)((?:\s+[^)]*)?)\)/g,
  )) {
    if (isMasked(masks, m.index)) continue;
    if ((m[2] ?? "").startsWith("[")) continue;
    const id = resolveDest(ctx.beforeIndex, source.path, m[3] ?? "");
    if (id === undefined || !ctx.trashedIds.has(id)) continue;
    replacements.push({
      start: m.index,
      end: m.index + m[0].length,
      text: m[2] ?? "",
    });
  }

  if (!replacements.length) return 0;
  replacements.sort((a, b) => b.start - a.start);
  let out = text;
  let lastStart = Infinity;
  let applied = 0;
  for (const r of replacements) {
    if (r.end > lastStart) continue;
    out = out.slice(0, r.start) + r.text + out.slice(r.end);
    lastStart = r.start;
    applied++;
  }
  source.content = out;
  source.linkChanges += applied;
  return applied;
}

/* ---------- op simulation ---------- */

function initialState(baseFiles: RepoFile[], bodies: ScanBody[]): FileState[] {
  const bodyByPath = new Map(bodies.map((b) => [b.path, b.text]));
  return baseFiles.map((f, i) => {
    const content =
      (f as RepoFile).content ?? (isMd(f.path) ? bodyByPath.get(f.path) : undefined);
    return {
      id: i,
      path: f.path,
      sha: f.sha,
      originPath: f.path,
      content,
      before: content,
      linkChanges: 0,
    };
  });
}

function simulate(
  baseFiles: RepoFile[],
  ops: StagedOp[],
  bodies: ScanBody[],
  mode: { renames: boolean; strip: boolean },
): {
  files: FileState[];
  ambiguous: StepContext["ambiguous"];
  hasLinkOps: boolean;
  strippedLinks: number;
} {
  const files = initialState(baseFiles, bodies);
  let nextId = files.length;
  const ambiguous: StepContext["ambiguous"] = [];
  let hasLinkOps = false;
  let strippedLinks = 0;

  for (const op of ops) {
    switch (op.kind) {
      case "create-note": {
        if (files.some((f) => f.path === op.path)) break;
        files.push({
          id: nextId++,
          path: op.path,
          sha: "",
          originPath: null,
          content: op.content,
          before: op.content,
          linkChanges: 0,
        });
        break;
      }
      case "create-folder": {
        const keep = `${op.path}/.gitkeep`;
        if (files.some((f) => f.path === keep || f.path.startsWith(`${op.path}/`)))
          break;
        files.push({
          id: nextId++,
          path: keep,
          sha: "",
          originPath: null,
          linkChanges: 0,
        });
        break;
      }
      case "duplicate": {
        const src = files.find((f) => f.path === op.from);
        if (!src || files.some((f) => f.path === op.to)) break;
        files.push({
          id: nextId++,
          path: op.to,
          sha: src.sha,
          originPath: null,
          content: src.content,
          before: src.before,
          linkChanges: src.linkChanges,
        });
        break;
      }
      case "edit":
      case "link-rewrite": {
        const target = files.find((f) => f.path === op.path);
        if (!target) break;
        target.content = op.content;
        target.before = op.content;
        target.linkChanges = 0;
        break;
      }
      case "trash": {
        if (op.from === ".trash" || op.from.startsWith(".trash/")) break;
        if (!op.to.startsWith(".trash/")) break;
        const targets = op.folder
          ? files.filter((f) => f.path.startsWith(`${op.from}/`))
          : files.filter((f) => f.path === op.from);
        if (!targets.length) break;
        const targetSet = new Set(targets);
        if (
          files.some(
            (f) =>
              !targetSet.has(f) &&
              (f.path === op.to || f.path.startsWith(`${op.to}/`)),
          )
        )
          break;
        if (op.linkMode === "strip") {
          hasLinkOps = true;
          if (mode.strip) {
            const ctx: StripContext = {
              beforeIndex: buildIndex(files, (f) => f.path),
              trashedIds: new Set(targets.map((f) => f.id)),
              ambiguous,
            };
            for (const f of files) strippedLinks += stripBody(f, ctx);
          }
        }
        for (const f of targets) {
          if (f.originPath === null) {
            // Created in this batch: trashing nets out (ops.ts).
            files.splice(files.indexOf(f), 1);
          } else {
            f.path = op.folder
              ? `${op.to}/${f.path.slice(op.from.length + 1)}`
              : op.to;
          }
        }
        break;
      }
      case "restore": {
        if (!op.from.startsWith(".trash/")) break;
        if (op.to === ".trash" || op.to.startsWith(".trash/")) break;
        const targets = op.folder
          ? files.filter((f) => f.path.startsWith(`${op.from}/`))
          : files.filter((f) => f.path === op.from);
        if (!targets.length) break;
        const targetSet = new Set(targets);
        if (
          files.some(
            (f) =>
              !targetSet.has(f) &&
              baseOf(f.path) !== ".gitkeep" &&
              (op.folder
                ? f.path === op.to || f.path.startsWith(`${op.to}/`)
                : f.path === op.to),
          )
        )
          break;
        for (const f of targets)
          f.path = op.folder
            ? `${op.to}/${f.path.slice(op.from.length + 1)}`
            : op.to;
        break;
      }
      case "permanent-delete": {
        if (!op.path.startsWith(".trash/")) break;
        const targets = op.folder
          ? files.filter((f) => f.path.startsWith(`${op.path}/`))
          : files.filter((f) => f.path === op.path);
        for (const f of targets) files.splice(files.indexOf(f), 1);
        break;
      }
      case "empty-trash": {
        const targets = files.filter((f) => f.path.startsWith(".trash/"));
        for (const f of targets) files.splice(files.indexOf(f), 1);
        break;
      }
      case "rename":
      case "move": {
        const moved = op.folder
          ? files.filter((f) => f.path.startsWith(`${op.from}/`))
          : files.filter((f) => f.path === op.from);
        if (!moved.length) break;
        if (
          op.folder
            ? files.some(
                (f) =>
                  (f.path === op.to || f.path.startsWith(`${op.to}/`)) &&
                  !f.path.startsWith(`${op.from}/`),
              )
            : op.to !== op.from && files.some((f) => f.path === op.to)
        )
          break;
        hasLinkOps = true;
        const afterPath = new Map<number, string>(
          moved.map((f) => [
            f.id,
            op.folder ? `${op.to}/${f.path.slice(op.from.length + 1)}` : op.to,
          ]),
        );
        if (mode.renames) {
          const filesAfter = files.map((f) => ({
            ...f,
            path: afterPath.get(f.id) ?? f.path,
          }));
          const ctx: StepContext = {
            files,
            filesAfter,
            beforeIndex: buildIndex(files, (f) => f.path),
            afterIndex: buildIndex(filesAfter, (f) => f.path),
            movedIds: new Set(moved.map((f) => f.id)),
            afterPath,
            ambiguous,
          };
          for (const f of files) rewriteBody(f, ctx);
        }
        for (const f of moved) f.path = afterPath.get(f.id) ?? f.path;
        break;
      }
    }
  }
  return { files, ambiguous, hasLinkOps, strippedLinks };
}

/** Link tokens (wikilinks, markdown links, reference definitions),
 * code/comments masked — for net changed-link counting. */
function linkTokens(text: string): string[] {
  const masks = maskedRanges(text);
  const out: string[] = [];
  for (const m of text.matchAll(/(!?)\[\[([^\]\n]+)\]\]/g))
    if (!isMasked(masks, m.index)) out.push(m[0]);
  for (const m of text.matchAll(
    /(!?)\[((?:\\.|[^\]\\])*)\]\(\s*(<[^>\n]*>|[^\s)]+)((?:\s+[^)]*)?)\)/g,
  ))
    if (!isMasked(masks, m.index) && !(m[2] ?? "").startsWith("["))
      out.push(m[0]);
  for (const m of text.matchAll(
    /^([ \t]{0,3}\[(?!\^)[^\]\n]+\]:[ \t]*)(<[^>\n]*>|\S+)(.*)$/gm,
  ))
    if (!isMasked(masks, m.index)) out.push(m[0].trim());
  return out;
}

/** Net links changed between before/after (A->B->C counts once;
 * a stripped link counts as removed). */
function netLinkChanges(before: string, after: string): number {
  const afterCounts = new Map<string, number>();
  for (const token of linkTokens(after))
    afterCounts.set(token, (afterCounts.get(token) ?? 0) + 1);
  let changed = 0;
  for (const token of linkTokens(before)) {
    const remaining = afterCounts.get(token) ?? 0;
    if (remaining > 0) afterCounts.set(token, remaining - 1);
    else changed++;
  }
  return changed;
}

/**
 * Link plan for a staged batch. `updateLinks: false` (Review toggle
 * off) skips rename/move rewriting, but a trash op staged with
 * "strip inbound links" still strips — that choice was explicit in
 * the delete confirm, not governed by the toggle.
 */
export function computeLinkPlan(
  baseFiles: RepoFile[],
  ops: StagedOp[],
  bodies: ScanBody[],
  opts: { updateLinks?: boolean } = {},
): LinkPlan {
  const { files, ambiguous, hasLinkOps, strippedLinks } = simulate(
    baseFiles,
    ops,
    bodies,
    { renames: opts.updateLinks !== false, strip: true },
  );
  const rewrites: LinkRewrite[] = [];
  let scanned = 0;
  let unscanned = 0;
  for (const f of files) {
    if (!isMd(f.path) || baseOf(f.path).startsWith(".")) continue;
    if (f.path.startsWith(".trash/")) continue;
    if (f.content === undefined) {
      unscanned++;
      continue;
    }
    scanned++;
    if (f.before === undefined || f.before === f.content) continue;
    const beforeLines = f.before.split("\n");
    const afterLines = f.content.split("\n");
    const changedLines: ChangedLine[] = [];
    const max = Math.max(beforeLines.length, afterLines.length);
    for (let i = 0; i < max; i++) {
      if (beforeLines[i] !== afterLines[i])
        changedLines.push({
          line: i + 1,
          before: beforeLines[i] ?? "",
          after: afterLines[i] ?? "",
        });
    }
    rewrites.push({
      path: f.path,
      originPath: f.originPath ?? f.path,
      originSha: f.originPath ? f.sha : "",
      before: f.before,
      after: f.content,
      linkCount: Math.max(netLinkChanges(f.before, f.content), 1),
      changedLines,
    });
  }
  rewrites.sort((a, b) => a.path.localeCompare(b.path));
  const byId = new Map(files.map((f) => [f.id, f]));
  const seenAmbiguous = new Set<string>();
  const ambiguousOut: AmbiguousLink[] = [];
  for (const a of ambiguous) {
    const source = byId.get(a.sourceId);
    if (!source) continue;
    const dedupeKey = `${source.path}\n${a.target}\n${a.line}`;
    if (seenAmbiguous.has(dedupeKey)) continue;
    seenAmbiguous.add(dedupeKey);
    ambiguousOut.push({
      sourcePath: source.path,
      target: a.target,
      candidates: a.candidateIds
        .map((id) => byId.get(id)?.path)
        .filter((p): p is string => Boolean(p)),
      line: a.line,
    });
  }
  return {
    rewrites,
    ambiguous: ambiguousOut,
    totalLinks: rewrites.reduce((sum, r) => sum + r.linkCount, 0),
    strippedLinks,
    affectedFiles: rewrites.length,
    scannedFiles: scanned,
    unscannedFiles: unscanned,
    hasLinkOps,
  };
}

/**
 * Bodies as they stand after `ops` (committed batch overlay): keys
 * follow renames, staged/link-rewrite contents replace cached text.
 * No rewriting is applied — committed link-rewrite ops already carry
 * the exact branch content.
 */
export function overlayBodies(
  baseFiles: RepoFile[],
  ops: StagedOp[],
  bodies: ScanBody[],
): ScanBody[] {
  const { files } = simulate(baseFiles, ops, bodies, { renames: false, strip: false });
  return files
    .filter(
      (f) =>
        isMd(f.path) &&
        !f.path.startsWith(".trash/") &&
        f.content !== undefined,
    )
    .map((f) => ({ path: f.path, text: f.content as string, sha: f.sha }));
}

/**
 * Fold link rewrites into the net tree entries so they land in the
 * same atomic commit: a rewritten file that already has a content
 * entry gets its content replaced; a renamed file's SHA-reuse entry
 * becomes a content entry (delete of the old path stays); an
 * otherwise-unchanged linking file becomes a guarded overwrite
 * (baseSha must still match on the target tree).
 */
export function mergeLinkEntries(
  entries: TreeEntry[],
  plan: LinkPlan,
): TreeEntry[] {
  if (!plan.rewrites.length) return entries;
  const out = entries.map((e) => ({ ...e }));
  for (const rewrite of plan.rewrites) {
    const existing = out.find((e) => e.path === rewrite.path);
    if (existing) {
      existing.content = rewrite.after;
      existing.sha = null;
      existing.overwrite = true;
      // Keep a replace-guard baseSha (add landing on a just-trashed
      // path) — it names the file being replaced on the target tree.
      if (rewrite.originSha && !existing.baseSha)
        existing.baseSha = rewrite.originSha;
    } else {
      out.push({
        path: rewrite.path,
        sha: null,
        content: rewrite.after,
        overwrite: true,
        ...(rewrite.originSha ? { baseSha: rewrite.originSha } : {}),
      });
    }
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

/** Stable signature of a plan + entries, for main-moved comparison. */
export function linkPlanSignature(plan: LinkPlan, entries: TreeEntry[]): string {
  return JSON.stringify({
    rewrites: plan.rewrites.map((r) => [r.path, r.after]),
    ambiguous: plan.ambiguous.map((a) => [a.sourcePath, a.target, a.candidates]),
    entries: entries.map((e) => [e.path, e.sha, e.content ?? null, e.baseSha ?? null]),
  });
}
