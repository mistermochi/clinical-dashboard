/**
 * Shared pure text normalization helpers used across client modules.
 * Extracted to eliminate duplicated copies and break app/types <-> app/helpers.
 */

export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function normName(s: string): string {
  return s
    .toLowerCase()
    .replace(/[’]/g, "'")
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function cap(s: string): string {
  if (!s) return "Not set";
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Lowercase and normalize curly apostrophes (search/link matching). */
export function normNoteText(s: string): string {
  return s.toLowerCase().replace(/[’]/g, "'");
}
