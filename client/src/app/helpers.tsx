/* Moved verbatim from App.tsx (refactor Pass 2): lines 238-319. */
import { type DisplayNote } from "./types";

export const REPO = "https://github.com/mistermochi/Obsidian/blob/main/";

/* ---------- helpers ---------- */
export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function dueLabel(due: string): string {
  if (!due) return "not set";
  const [y = "", m = "1", d = "1"] = due.split("-");
  return `${Number(d)} ${MONTHS[Number(m) - 1] ?? ""} ${y}`;
}
export function instantLabel(iso: string): string {
  const dt = new Date(iso);
  return `${dt.getDate()} ${MONTHS[dt.getMonth()]} ${dt.getFullYear()}, ${dt.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
}
export function cap(s: string): string {
  if (!s) return "Not set";
  return s.charAt(0).toUpperCase() + s.slice(1);
}
export function githubUrl(note: DisplayNote): string {
  return REPO + note.repoPath.split("/").map(encodeURIComponent).join("/");
}
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}


/* ---------- full-text search ---------- */
export function normText(s: string): string {
  return s.toLowerCase().replace(/[’]/g, "'");
}
export function queryTerms(query: string): string[] {
  return normText(query).trim().split(/\s+/).filter(Boolean);
}
export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
/** Render text with query terms wrapped in <mark>. */
export function Highlighted({ text, query }: { text: string; query?: string }) {
  const terms = query ? queryTerms(query) : [];
  if (!terms.length) return <>{text}</>;
  const pattern = new RegExp(
    `(${terms.slice().sort((a, b) => b.length - a.length).map(escapeRegExp).join("|")})`,
    "gi",
  );
  const parts = text.split(pattern);
  return (
    <>
      {parts.map((part, i) =>
        terms.includes(normText(part)) ? <mark key={i}>{part}</mark> : <span key={i}>{part}</span>,
      )}
    </>
  );
}
export function cleanMdLine(s: string): string {
  // Logseq property lines are metadata, not searchable body text.
  if (
    /^\s*(?:id|collapsed|background-color|created-at|updated-at|heading|hl-page|hl-color|logseq\.[\w-]+)::/i.test(
      s,
    )
  )
    return "";
  return s
    .replace(/%%[\s\S]*?%%/g, "")
    .replace(
      /\{\{\s*embed\s+\(\([0-9a-fA-F-]{36}\)\)\s*\}\}|\(\([0-9a-fA-F-]{36}\)\)/g,
      " ",
    )
    .replace(/\bid::\s*[0-9a-fA-F-]{36}\b/gi, " ")
    .replace(/!?\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|([^\]]+))?\]\]/g, (_m, a: string, b?: string) => b ?? a)
    .replace(/!?\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\[\^[^\]]+\]/g, "")
    .replace(/(\*\*|__|~~|==)(.+?)\1/g, "$2")
    .replace(/[*_]([^*_]+)[*_]/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^\s*#{1,6}\s+/, "")
    .replace(/^\s*[-*+]\s+(\[[ xX]\]\s+)?/, "")
    .replace(/^\s*\d+[.)]\s+/, "")
    .replace(/^\s*>\s?(\[!\w+\][+-]?\s*)?/, "")
    .replace(/:?-{3,}:?/g, " ")
    .replace(/\|/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Clipboard with a textarea fallback (moved from basket.tsx so
 * settings can copy without the evidence graph). */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}
