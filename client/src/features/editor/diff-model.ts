/* Whole-change diff model (editor Phase 2). Pure and testable:
 * jsdiff computes the exact line diff between the original text and
 * the draft/built note; this module shapes it for review — summary
 * (sections changed, +N −M), frontmatter field-by-field, word-level
 * highlighting on paired changed lines, and collapsed unchanged
 * context. Nothing here edits either side: what is reviewed is
 * byte-for-byte what the existing PR path submits (CRLF normalised
 * to LF, the same known normalisation as the editor round-trip). */
import { diffLines, diffWordsWithSpace } from "diff";

export interface DiffSegment {
  text: string;
  changed: boolean;
}

export interface DiffRow {
  kind: "context" | "add" | "remove";
  text: string;
  /** 1-based line number in the original file, null for additions. */
  oldLine: number | null;
  /** 1-based line number in the new file, null for removals. */
  newLine: number | null;
  /** Word-level segments when this line pairs with a changed line. */
  segments: DiffSegment[] | null;
}

export type DiffItem =
  | { kind: "row"; row: DiffRow }
  | { kind: "gap"; rows: DiffRow[] };

export interface SplitItem {
  left: DiffRow | null;
  right: DiffRow | null;
  gapRows: DiffRow[] | null;
}

export interface FrontmatterFieldChange {
  key: string;
  from: string | null;
  to: string | null;
}

export interface DiffModel {
  changed: boolean;
  addedLines: number;
  removedLines: number;
  /** Markdown sections containing a change, in order. */
  sections: string[];
  frontmatter: {
    /** Either side has a frontmatter block (well-formed or not). */
    present: boolean;
    changes: FrontmatterFieldChange[];
    /** Named problem when a block cannot be parsed field-by-field. */
    malformed: string | null;
    beforeRaw: string | null;
    afterRaw: string | null;
  };
  /** Unified display items with unchanged context collapsed. */
  items: DiffItem[];
  /** Side-by-side display items with unchanged context collapsed. */
  splitItems: SplitItem[];
}

const CONTEXT_LINES = 3;

function normalise(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

/** Split a jsdiff change value into lines (no trailing-newline phantom). */
function splitChange(value: string): string[] {
  if (value === "") return [];
  const lines = value.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

function sectionOf(line: string, current: string): string {
  const heading = line.match(/^#{1,6}\s+(.+?)\s*#*\s*$/);
  if (!heading) return current;
  return (heading[1] ?? "")
    .replace(/[*_`~]/g, "")
    .replace(/\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g, "$1")
    .trim();
}

/* ---------- frontmatter ---------- */

interface FrontmatterParse {
  present: boolean;
  malformed: string | null;
  rawBlock: string | null;
  fields: { key: string; display: string }[];
  body: string;
  /** Lines before the body, so diff line numbers match the file. */
  bodyLineOffset: number;
}

function parseFrontmatterBlock(raw: string): FrontmatterParse {
  const none: FrontmatterParse = {
    present: false,
    malformed: null,
    rawBlock: null,
    fields: [],
    body: raw,
    bodyLineOffset: 0,
  };
  if (!/^---\n/.test(raw) && raw !== "---") return none;
  const match = raw.match(/^---\n([\s\S]*?)\n---[ \t]*(\n|$)/);
  if (!match) {
    return {
      present: true,
      malformed: "Frontmatter has no closing --- line.",
      rawBlock: raw.split("\n").slice(0, 30).join("\n"),
      fields: [],
      body: raw,
      bodyLineOffset: 0,
    };
  }
  const inner = match[1] ?? "";
  const prefix = match[0];
  const fields: { key: string; lines: string[] }[] = [];
  const seen = new Set<string>();
  let malformed: string | null = null;
  let current: { key: string; lines: string[] } | null = null;
  for (const line of inner.split("\n")) {
    const kv = line.match(/^([A-Za-z0-9_-]+):(.*)$/);
    if (kv) {
      const key = kv[1] ?? "";
      if (seen.has(key))
        malformed = `Frontmatter repeats the field "${key}".`;
      seen.add(key);
      current = { key, lines: [(kv[2] ?? "").trim()] };
      fields.push(current);
      continue;
    }
    if (/^\s+\S/.test(line) || /^\s*-\s/.test(line)) {
      if (current) current.lines.push(line.trim());
      else malformed = "Frontmatter has a list item before any field.";
      continue;
    }
    if (line.trim() === "" || line.trim().startsWith("#")) continue;
    malformed = `Frontmatter line is not a field: "${line.trim()}".`;
  }
  return {
    present: true,
    malformed,
    rawBlock: `---\n${inner}\n---`,
    fields: fields.map((field) => {
      const [inline = "", ...rest] = field.lines;
      const items = rest
        .map((line) => line.replace(/^-\s+/, "").trim())
        .filter(Boolean);
      const display = inline
        ? items.length
          ? `${inline} ${items.join("; ")}`
          : inline
        : items.length
          ? items.join("; ")
          : "(empty)";
      return { key: field.key, display };
    }),
    body: raw.slice(prefix.length),
    bodyLineOffset: prefix.split("\n").length - 1,
  };
}

function frontmatterChanges(
  before: FrontmatterParse,
  after: FrontmatterParse,
): FrontmatterFieldChange[] {
  const beforeMap = new Map(before.fields.map((f) => [f.key, f.display]));
  const afterMap = new Map(after.fields.map((f) => [f.key, f.display]));
  const keys = [
    ...before.fields.map((f) => f.key),
    ...after.fields.map((f) => f.key).filter((key) => !beforeMap.has(key)),
  ];
  const changes: FrontmatterFieldChange[] = [];
  for (const key of keys) {
    const from = beforeMap.get(key) ?? null;
    const to = afterMap.get(key) ?? null;
    if (from !== to) changes.push({ key, from, to });
  }
  return changes;
}

/* ---------- word pairing ---------- */

function wordSegments(
  removed: string,
  added: string,
): { removed: DiffSegment[]; added: DiffSegment[]; similarity: number } {
  const parts = diffWordsWithSpace(removed, added);
  const removedSegments: DiffSegment[] = [];
  const addedSegments: DiffSegment[] = [];
  let common = 0;
  for (const part of parts) {
    if (part.added) {
      addedSegments.push({ text: part.value, changed: true });
    } else if (part.removed) {
      removedSegments.push({ text: part.value, changed: true });
    } else {
      common += part.value.length;
      removedSegments.push({ text: part.value, changed: false });
      addedSegments.push({ text: part.value, changed: false });
    }
  }
  const longest = Math.max(removed.length, added.length, 1);
  return {
    removed: removedSegments,
    added: addedSegments,
    similarity: common / longest,
  };
}

/** Pair removed/added lines in one change block for word highlighting. */
function pairBlock(
  removed: DiffRow[],
  added: DiffRow[],
): Map<DiffRow, DiffRow> {
  const pairs = new Map<DiffRow, DiffRow>();
  const usedAdded = new Set<DiffRow>();
  const candidates: {
    from: DiffRow;
    to: DiffRow;
    similarity: number;
    removedSegments: DiffSegment[];
    addedSegments: DiffSegment[];
  }[] = [];
  for (const from of removed) {
    for (const to of added) {
      if (!from.text.trim() || !to.text.trim()) continue;
      const { removed: rs, added: as, similarity } = wordSegments(
        from.text,
        to.text,
      );
      if (similarity >= 0.35)
        candidates.push({
          from,
          to,
          similarity,
          removedSegments: rs,
          addedSegments: as,
        });
    }
  }
  candidates.sort((a, b) => b.similarity - a.similarity);
  for (const candidate of candidates) {
    if (pairs.has(candidate.from) || usedAdded.has(candidate.to)) continue;
    pairs.set(candidate.from, candidate.to);
    usedAdded.add(candidate.to);
    candidate.from.segments = candidate.removedSegments;
    candidate.to.segments = candidate.addedSegments;
  }
  return pairs;
}

/* ---------- model ---------- */

export function buildDiffModel(beforeRaw: string, afterRaw: string): DiffModel {
  const beforeText = normalise(beforeRaw);
  const afterText = normalise(afterRaw);
  const beforeFm = parseFrontmatterBlock(beforeText);
  const afterFm = parseFrontmatterBlock(afterText);
  const malformed = beforeFm.malformed ?? afterFm.malformed;
  const fmPresent = beforeFm.present || afterFm.present;
  // Well-formed frontmatter is reviewed field-by-field, so the line
  // diff covers the body only. Malformed frontmatter stays in the
  // line diff raw, so nothing is hidden.
  const separateFm = fmPresent && !malformed;
  const beforeBody = separateFm ? beforeFm.body : beforeText;
  const afterBody = separateFm ? afterFm.body : afterText;
  const oldOffset = separateFm ? beforeFm.bodyLineOffset : 0;
  const newOffset = separateFm ? afterFm.bodyLineOffset : 0;

  const rows: DiffRow[] = [];
  const rowSections: string[] = [];
  let oldLine = oldOffset;
  let newLine = newOffset;
  let beforeSection = "Opening";
  let afterSection = "Opening";
  for (const change of diffLines(beforeBody, afterBody)) {
    for (const text of splitChange(change.value)) {
      if (change.added) {
        afterSection = sectionOf(text, afterSection);
        newLine++;
        rows.push({
          kind: "add",
          text,
          oldLine: null,
          newLine,
          segments: null,
        });
        rowSections.push(afterSection);
      } else if (change.removed) {
        beforeSection = sectionOf(text, beforeSection);
        oldLine++;
        rows.push({
          kind: "remove",
          text,
          oldLine,
          newLine: null,
          segments: null,
        });
        rowSections.push(beforeSection);
      } else {
        beforeSection = sectionOf(text, beforeSection);
        afterSection = sectionOf(text, afterSection);
        oldLine++;
        newLine++;
        rows.push({
          kind: "context",
          text,
          oldLine,
          newLine,
          segments: null,
        });
        rowSections.push(afterSection);
      }
    }
  }

  // Change blocks: pair lines for word highlight, collect sections.
  const sections: string[] = [];
  const pairOf = new Map<DiffRow, DiffRow>();
  let addedLines = 0;
  let removedLines = 0;
  let i = 0;
  while (i < rows.length) {
    if (rows[i]?.kind === "context") {
      i++;
      continue;
    }
    const blockStart = i;
    const removed: DiffRow[] = [];
    const added: DiffRow[] = [];
    while (i < rows.length && rows[i]?.kind !== "context") {
      const row = rows[i] as DiffRow;
      if (row.kind === "remove") removed.push(row);
      else added.push(row);
      i++;
    }
    removedLines += removed.length;
    addedLines += added.length;
    for (const [from, to] of pairBlock(removed, added)) pairOf.set(from, to);
    const blockRows = added.length ? added : removed;
    for (const row of blockRows) {
      const section = rowSections[rows.indexOf(row)] ?? "Opening";
      if (!sections.includes(section)) sections.push(section);
    }
    void blockStart;
  }

  const fmChanges = separateFm
    ? frontmatterChanges(beforeFm, afterFm)
    : [];
  const changed =
    beforeText !== afterText &&
    (addedLines > 0 || removedLines > 0 || fmChanges.length > 0 || !!malformed);

  // Collapse unchanged runs far from any change.
  const items: DiffItem[] = [];
  const splitItems: SplitItem[] = [];
  if (addedLines > 0 || removedLines > 0) {
    const keep = rows.map((row, index) => {
      if (row.kind !== "context") return true;
      for (
        let d = 1;
        d <= CONTEXT_LINES;
        d++
      ) {
        if (
          (rows[index - d] && rows[index - d]?.kind !== "context") ||
          (rows[index + d] && rows[index + d]?.kind !== "context")
        )
          return true;
      }
      return false;
    });
    let index = 0;
    while (index < rows.length) {
      if (!keep[index]) {
        const gap: DiffRow[] = [];
        while (index < rows.length && !keep[index]) {
          gap.push(rows[index] as DiffRow);
          index++;
        }
        items.push({ kind: "gap", rows: gap });
        splitItems.push({ left: null, right: null, gapRows: gap });
        continue;
      }
      const row = rows[index] as DiffRow;
      if (row.kind === "context") {
        items.push({ kind: "row", row });
        splitItems.push({ left: row, right: row, gapRows: null });
        index++;
        continue;
      }
      // One change block: unified in diff order; split aligns pairs.
      const block: DiffRow[] = [];
      while (
        index < rows.length &&
        keep[index] &&
        rows[index]?.kind !== "context"
      ) {
        block.push(rows[index] as DiffRow);
        index++;
      }
      for (const blockRow of block) items.push({ kind: "row", row: blockRow });
      const pairedAdded = new Set<DiffRow>();
      for (const blockRow of block) {
        if (blockRow.kind !== "remove") continue;
        const paired = pairOf.get(blockRow) ?? null;
        if (paired) pairedAdded.add(paired);
        splitItems.push({ left: blockRow, right: paired, gapRows: null });
      }
      for (const blockRow of block) {
        if (blockRow.kind === "add" && !pairedAdded.has(blockRow))
          splitItems.push({ left: null, right: blockRow, gapRows: null });
      }
    }
  }

  return {
    changed,
    addedLines,
    removedLines,
    sections,
    frontmatter: {
      present: fmPresent,
      changes: fmChanges,
      malformed,
      beforeRaw: beforeFm.rawBlock,
      afterRaw: afterFm.rawBlock,
    },
    items,
    splitItems,
  };
}

export function diffSummaryText(model: DiffModel): string {
  if (!model.changed) return "No changes";
  const parts: string[] = [];
  if (model.sections.length)
    parts.push(
      `${model.sections.length} section${model.sections.length === 1 ? "" : "s"} changed`,
    );
  if (model.frontmatter.changes.length)
    parts.push(
      `${model.frontmatter.changes.length} propert${model.frontmatter.changes.length === 1 ? "y" : "ies"} changed`,
    );
  if (model.addedLines > 0 || model.removedLines > 0 || parts.length === 0)
    parts.push(`+${model.addedLines} −${model.removedLines} lines`);
  return parts.join(" · ");
}
