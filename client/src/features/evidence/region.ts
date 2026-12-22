/* Region filter helpers (refactor Pass 2), hierarchy HK > Global > UK/US > AUS > EU. */
import type { EvidenceItem, EvidenceRegion } from "../../evidence/types";
import { regionForItem } from "../../evidence/region";

export type RegionFilter = "ALL" | "HK" | "GLOBAL" | "UKUS" | "AUS" | "EU";
export const REGION_FILTERS: { id: RegionFilter; label: string }[] = [
  { id: "ALL", label: "All regions" },
  { id: "HK", label: "HK" },
  { id: "GLOBAL", label: "Global" },
  { id: "UKUS", label: "UK/US" },
  { id: "AUS", label: "AUS" },
  { id: "EU", label: "EU" },
];
export function regionMatches(item: EvidenceItem, filter: RegionFilter): boolean {
  if (filter === "ALL") return true;
  const region: EvidenceRegion = item.region ?? regionForItem(item);
  if (filter === "UKUS") return region === "UK" || region === "US";
  return region === filter;
}
