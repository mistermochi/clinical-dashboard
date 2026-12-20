/* Source-preserving reconcile: MDXEditor serialisation normalises
 * formatting (tabs, wikilinks escaped). Align original vs serialised
 * mdast blocks; untouched blocks keep original source byte-for-byte,
 * changed blocks take serialised slice. Spike v2: 59% -> 3.4% churn. */
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfm } from "micromark-extension-gfm";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { math } from "micromark-extension-math";
import { mathFromMarkdown } from "mdast-util-math";
import { toString } from "mdast-util-to-string";

type Node = {
  type: string;
  children?: Node[];
  position?: { start: { offset: number }; end: { offset: number } };
};

export const parse = (md: string): Node[] =>
  (fromMarkdown(md, {
    extensions: [gfm(), math()],
    mdastExtensions: [gfmFromMarkdown(), mathFromMarkdown()],
  }).children ?? []) as Node[];

const fp = (n: Node) =>
  n.type +
  "|" +
  toString(n as never)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

function align(A: Node[], B: Node[]): Map<number, number> {
  const fa = A.map(fp);
  const fb = B.map(fp);
  const m = A.length;
  const n = B.length;
  const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i--)
    for (let j = n - 1; j >= 0; j--)
      dp[i]![j] =
        fa[i] === fb[j]
          ? dp[i + 1]![j + 1]! + 1
          : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
  const match = new Map<number, number>();
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (fa[i] === fb[j]) {
      match.set(i, j);
      i++;
      j++;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) i++;
    else j++;
  }
  return match;
}

function reconcileBlocks(
  orig: string,
  A: Node[],
  ser: string,
  B: Node[],
  endOffset: number,
): string {
  const match = align(A, B);
  const usedB = new Set(match.values());
  const spareB = B.filter((_, idx) => !usedB.has(idx));
  let out = "";
  let cursor = A.length ? A[0]!.position!.start.offset : endOffset;
  let spareIdx = 0;
  for (let a = 0; a < A.length; a++) {
    const node = A[a]!;
    const start = node.position!.start.offset;
    const end = node.position!.end.offset;
    out += orig.slice(cursor, start);
    if (match.has(a)) {
      out += orig.slice(start, end);
    } else if (spareIdx < spareB.length) {
      const s = spareB[spareIdx++]!;
      if (
        node.type === s.type &&
        node.children &&
        s.children &&
        node.children.length > 1
      ) {
        out += reconcileBlocks(orig, node.children, ser, s.children, end);
        // Preserve any original tail of the parent block (e.g. list
        // marker gaps) not covered by children.
        const lastChildEnd =
          node.children[node.children.length - 1]!.position!.end.offset;
        if (lastChildEnd < end) out += orig.slice(lastChildEnd, end);
      } else {
        out += ser.slice(s.position!.start.offset, s.position!.end.offset);
      }
    }
    cursor = end;
  }
  out += orig.slice(cursor, endOffset);
  while (spareIdx < spareB.length) {
    const s = spareB[spareIdx++]!;
    out +=
      "\n\n" + ser.slice(s.position!.start.offset, s.position!.end.offset);
  }
  return out;
}

export function reconcileMarkdown(original: string, serialised: string): string {
  if (original === serialised) return original;
  try {
    return reconcileBlocks(
      original,
      parse(original),
      serialised,
      parse(serialised),
      original.length,
    );
  } catch {
    return serialised;
  }
}

/**
 * Same as reconcileMarkdown, but the original side is pre-parsed once per
 * edit session (baseRef.current never changes mid-session) so the mdast
 * parse of the original is not repeated on every keystroke. Only the
 * serialised output — which changes on every change — is parsed here.
 */
export function reconcileMarkdownFromNodes(
  original: string,
  originalNodes: Node[],
  serialised: string,
): string {
  if (original === serialised) return original;
  try {
    return reconcileBlocks(
      original,
      originalNodes,
      serialised,
      parse(serialised),
      original.length,
    );
  } catch {
    return serialised;
  }
}
