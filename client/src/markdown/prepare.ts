import { normName } from "../lib/text";
import { UUID_RE, expandTabs } from "./shared";

/* ---------- preprocessing ---------- */

export interface Prepared {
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
export function prepare(source: string): Prepared {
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

