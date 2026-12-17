/* Thumb-toolbar formatting transforms (editor Phase 1).
 *
 * Pure text + selection in, text + selection out, so they are unit
 * testable without CodeMirror. The editor applies the result as a
 * single minimal change (common prefix/suffix), which keeps untouched
 * regions byte-identical and the whole action one undo step. */

export type FormatAction =
  | "bold"
  | "italic"
  | "heading"
  | "list"
  | "checkbox"
  | "wikilink";

export interface FormatResult {
  text: string;
  from: number;
  to: number;
}

function wrap(
  text: string,
  from: number,
  to: number,
  open: string,
  close: string,
  placeholder: string,
): FormatResult {
  const selected = text.slice(from, to);
  // Already wrapped, markers inside the selection: unwrap.
  if (
    selected.length >= open.length + close.length &&
    selected.startsWith(open) &&
    selected.endsWith(close) &&
    selected.slice(open.length, selected.length - close.length).length > 0
  ) {
    const inner = selected.slice(open.length, selected.length - close.length);
    return {
      text: text.slice(0, from) + inner + text.slice(to),
      from,
      to: from + inner.length,
    };
  }
  // Already wrapped, markers just outside the selection: unwrap.
  if (
    from >= open.length &&
    text.slice(from - open.length, from) === open &&
    text.slice(to, to + close.length) === close &&
    // For single-* italic, **bold** outside must not count as italic.
    !(open === "*" && text[from - 2] === "*")
  ) {
    return {
      text:
        text.slice(0, from - open.length) +
        selected +
        text.slice(to + close.length),
      from: from - open.length,
      to: to - open.length,
    };
  }
  const inner = selected || placeholder;
  return {
    text: text.slice(0, from) + open + inner + close + text.slice(to),
    from: from + open.length,
    to: from + open.length + inner.length,
  };
}

/** Lines touched by the selection, as [start, end) offsets per line. */
function touchedLines(
  text: string,
  from: number,
  to: number,
): { start: number; end: number }[] {
  const lines: { start: number; end: number }[] = [];
  let start = text.lastIndexOf("\n", from - 1) + 1;
  // A selection ending exactly at a line start does not touch that line.
  const limit = to > from && text[to - 1] === "\n" ? to - 1 : to;
  while (start <= limit) {
    const nl = text.indexOf("\n", start);
    const end = nl === -1 ? text.length : nl;
    lines.push({ start, end });
    if (nl === -1) break;
    start = nl + 1;
  }
  return lines;
}

function mapLines(
  text: string,
  from: number,
  to: number,
  map: (line: string) => string,
): FormatResult {
  const lines = touchedLines(text, from, to);
  const first = lines[0];
  const last = lines[lines.length - 1];
  if (!first || !last) return { text, from, to };
  const block = lines.map((l) => map(text.slice(l.start, l.end))).join("\n");
  const next = text.slice(0, first.start) + block + text.slice(last.end);
  return { text: next, from: first.start, to: first.start + block.length };
}

const INDENT = /^([ \t]*)/;

function heading(text: string, from: number, to: number): FormatResult {
  // Cycle the cursor line: plain -> ## -> ### -> plain. Vault notes use
  // ## for sections; the note title is the H1.
  const lines = touchedLines(text, from, from);
  const line = lines[0];
  if (!line) return { text, from, to };
  const current = text.slice(line.start, line.end);
  const match = current.match(/^(#{1,6})[ \t]+/);
  const level = match ? (match[1] ?? "").length : 0;
  const stripped = match ? current.slice(match[0].length) : current;
  const nextLevel = level === 0 ? 2 : level === 2 ? 3 : 0;
  const nextLine = nextLevel ? `${"#".repeat(nextLevel)} ${stripped}` : stripped;
  const delta = nextLine.length - current.length;
  return {
    text: text.slice(0, line.start) + nextLine + text.slice(line.end),
    from: Math.max(line.start, from + delta),
    to: Math.max(line.start, to + delta),
  };
}

function list(text: string, from: number, to: number): FormatResult {
  const lines = touchedLines(text, from, to);
  const allListed = lines.every((l) =>
    /^[ \t]*[-*+][ \t]+/.test(text.slice(l.start, l.end)),
  );
  return mapLines(text, from, to, (line) => {
    if (allListed) return line.replace(/^([ \t]*)[-*+][ \t]+/, "$1");
    if (!line.trim()) return line;
    const indent = line.match(INDENT)?.[1] ?? "";
    return `${indent}- ${line.slice(indent.length)}`;
  });
}

function checkbox(text: string, from: number, to: number): FormatResult {
  const lines = touchedLines(text, from, to);
  const allChecked = lines.every((l) =>
    /^[ \t]*[-*+][ \t]+\[[ xX]\][ \t]/.test(text.slice(l.start, l.end)),
  );
  return mapLines(text, from, to, (line) => {
    if (allChecked)
      return line.replace(/^([ \t]*[-*+][ \t]+)\[[ xX]\][ \t]/, "$1");
    if (/^[ \t]*[-*+][ \t]+/.test(line))
      return line.replace(/^([ \t]*[-*+][ \t]+)/, "$1[ ] ");
    if (!line.trim()) return line;
    const indent = line.match(INDENT)?.[1] ?? "";
    return `${indent}- [ ] ${line.slice(indent.length)}`;
  });
}

export function applyFormat(
  text: string,
  from: number,
  to: number,
  action: FormatAction,
): FormatResult {
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  switch (action) {
    case "bold":
      return wrap(text, lo, hi, "**", "**", "bold");
    case "italic":
      return wrap(text, lo, hi, "*", "*", "italic");
    case "wikilink":
      return wrap(text, lo, hi, "[[", "]]", "");
    case "heading":
      return heading(text, lo, hi);
    case "list":
      return list(text, lo, hi);
    case "checkbox":
      return checkbox(text, lo, hi);
  }
}
