import type { ReactNode } from "react";
import { parseInline } from "./inline";
import { type Ctx, headingSlug } from "./shared";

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
  if (/^#{1,6}\s+/.test(t)) return true;
  if (/^>/.test(t)) return true;
  if (/^([-*_])(\s*\1){2,}\s*$/.test(t)) return true;
  if (LIST_RE.test(line)) return true;
  if (isTableStart(lines, i)) return true;
  return false;
}

export function parseBlocks(lines: string[], ctx: Ctx, keyPrefix: string, depth = 0): ReactNode[] {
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

