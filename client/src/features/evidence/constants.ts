/* Shared evidence constants and formatting helpers extracted from basket.tsx
 * so consumers needing keys/filters/labels don't pull the lazy BasketPanel UI
 * chunk into their bundle. */
import { cap, dueLabel } from "../../app/helpers";
import type { EvidenceItem, EvidenceTypeFilter } from "../../evidence/types";

import { STORAGE_KEYS } from "../../storage";

export const EVIDENCE_EMAIL_KEY = STORAGE_KEYS.evidenceEmail;
export const RECENT_SEARCHES_KEY = STORAGE_KEYS.evidenceRecent;

export const TYPE_FILTERS: { id: EvidenceTypeFilter; label: string }[] = [
  { id: "guideline", label: "Guidelines" },
  { id: "review", label: "Reviews & meta-analyses" },
  { id: "trial", label: "Trials" },
];

export const WINDOWS: { months: number; label: string }[] = [
  { months: 12, label: "1y" },
  { months: 36, label: "3y" },
  { months: 60, label: "5y" },
  { months: 120, label: "10y" },
  { months: 0, label: "All" },
];

export function evidenceDateLabel(item: EvidenceItem): string {
  if (item.date && /^\d{4}-\d{2}-\d{2}$/.test(item.date)) return dueLabel(item.date);
  return item.year;
}

export function evidenceTypeLabel(item: EvidenceItem): string | null {
  const meaningful = item.types.filter(
    (t) => !/journal article/i.test(t) && !/english abstract/i.test(t),
  );
  const first = meaningful[0];
  return first ? cap(first.toLowerCase()) : null;
}
