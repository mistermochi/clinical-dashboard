// Shared evidence types + region hierarchy constants (split from evidence.ts).

export type EvidenceTier = 1 | 2 | 3 | 4;
export type EvidenceTypeFilter = "guideline" | "review" | "trial";
/**
 * Guideline region hierarchy (2026-12-16, clinician-set):
 * HK > Global standard > UK/US > AUS > EU > Other. Global standards
 * (GINA, GOLD, KDIGO, WHO) sit above UK/US and are badged
 * "Global standard" — never silently treated as EU.
 */
export type EvidenceRegion = "HK" | "UK" | "US" | "GLOBAL" | "AUS" | "EU" | "OTHER";
export const REGION_RANK: Record<EvidenceRegion, number> = {
  HK: 0, GLOBAL: 1, UK: 2, US: 2, AUS: 3, EU: 4, OTHER: 5,
};
export const REGION_BADGE: Record<EvidenceRegion, string | null> = {
  HK: "HK", UK: "UK", US: "US", GLOBAL: "Global standard",
  AUS: "AU", EU: "EU", OTHER: null,
};
/** Where the search concept matched: title, abstract, MeSH only, or nowhere. */
export type EvidenceMatch = "title" | "abstract" | "mesh" | "none";

export interface EvidenceItem {
  /** Stable identity for the seen-set: doi:… / pmid:… / title:… */
  key: string;
  pmid: string | null;
  doi: string | null;
  title: string;
  journal: string;
  /** ISO date when known (may be a future epub/print date), else "". */
  date: string;
  year: string;
  authors: string;
  types: string[];
  tier: EvidenceTier;
  abstract: string;
  url: string;
  sources: string[];
  citedBy: number | null;
  openAccess: boolean;
  au: boolean;
  /** MeSH descriptors (Europe PMC core records), split by major topic. */
  meshMajor: string[];
  meshMinor: string[];
  /** Concept-match score within tier; see scoreEvidenceItem. */
  relevance: number;
  match: EvidenceMatch;
  /** Concept centrality (v2 gate): >=4 on-topic, 2-3.5 related, <2 tangential. */
  centrality?: number;
  centralityBand?: "on-topic" | "related" | "tangential";
  /** Transparent "why this ranked" badges. */
  why?: string[];
  authorList?: string[];
  volume?: string;
  issue?: string;
  pages?: string;
  keywords?: string[];
  issuer?: string | null;
  oaUrl?: string | null;
  oaVersion?: string | null;
  retracted?: boolean;
  correctionFlag?: string | null;
  fwci?: number | null;
  citationPercentile?: number | null;
  citedBySource?: string | null;
  studyDesigns?: string[];
  /** Publication language code/name when the source gives it (eng, fre…). */
  language?: string | null;
  /** Author affiliations text (issuer/AU detection). */
  affiliation?: string;
  /** MeSH qualifiers, e.g. diagnosis, therapy (presentation handling). */
  meshQualifiers?: string[];
  /** OpenAlex venue signals. */
  venueCore?: boolean | null;
  venueDoaj?: boolean | null;
  publisher?: string | null;
  venueChecked?: boolean;
  /** Narrow sub-aspect of a broad topic, e.g. "Physical activity focus". */
  aspect?: string | null;
  /** Older editions of the same guideline, grouped under this item. */
  versions?: EvidenceItem[];
  /** Guideline older than the reviews/trials window (landmark lane). */
  landmark?: boolean;
  /** Curated landmark-registry entry (web guideline, verified link). */
  registry?: boolean;
  /** Paid source shown as link-out only (Therapeutic Guidelines). */
  paid?: boolean;
  /** Registry link last verified live (YYYY-MM-DD). */
  verifiedOn?: string;
  /** Region tier in the HK > Global > UK/US > AUS > EU hierarchy. */
  region?: EvidenceRegion;
  /** Guideline-site result from domain-restricted web discovery. */
  web?: boolean;
  /** Web-search snippet (guideline-site items only). */
  snippet?: string;
}

/** How a term is searched: title/abstract phrase, MeSH descriptor, or
 *  its significant words ANDed in title/abstract (widen step 3). */
export type EvidenceTermField = "tiab" | "mesh" | "words";
export interface EvidenceTerm {
  text: string;
  field: EvidenceTermField;
}
export type EvidenceGroups = EvidenceTerm[][];

/** Scholar-style operators parsed from the free-text query box:
 *  title:term, author:name, journal:name, year:2024, year:2020-2026,
 *  "exact phrase", -exclude. Mapped to PubMed field tags and Europe
 *  PMC fields; anything unmapped is named, never silently dropped. */
export type ScholarFilterKind =
  | "title" | "author" | "journal" | "year" | "phrase" | "exclude";
export interface ScholarFilter {
  kind: ScholarFilterKind;
  value: string;
  /** Chip label, e.g. "title: atrial fibrillation", "−ablation". */
  label: string;
}
export interface ScholarParse {
  /** Remaining plain topic text (operators removed). */
  plain: string;
  filters: ScholarFilter[];
  /** Unrecognised/invalid operators, named for the Queries disclosure. */
  warnings: string[];
  /** Topic used for concepts/landmarks: plain, else title:/phrase. */
  effectiveTopic: string;
}

/** A synonym / MeSH / entry-term / abbreviation proposal for the
 *  condition, shown as a chip. `autoWiden` proposals join the query at
 *  widen step 2; abbreviations and broad MeSH never do. */
export interface EvidenceProposal {
  label: string;
  kind: "synonym" | "mesh" | "entry" | "abbrev";
  field: EvidenceTermField;
  source: "curated" | "mesh-lookup" | "atm";
  autoWiden: boolean;
  broad?: boolean;
  ambiguous?: boolean;
  /** Present in the query that produced this result. */
  included?: boolean;
}

/** One rung of the widen ladder that was actually run. */
export interface EvidenceAttempt {
  step: 1 | 2 | 3 | 4;
  label: string;
  shown: number;
  pubmedQueries: string[];
  pubmedTranslations: (string | null)[];
  europePmcQuery: string;
  europePmcQueries?: string[];
}

export interface EvidenceSearchResult {
  items: EvidenceItem[];
  /**
   * PubMed hit counts per fetched type query, parallel to
   * searchedTypes (one entry when no type filter). Dual-typed items
   * count under each of their types, so these are labelled by type in
   * the UI rather than summed.
   */
  pubmedTypeCounts: (number | null)[];
  europePmcCount: number | null;
  /** PubMed's Automatic Term Mapping translations, parallel to pubmedTypeCounts. */
  pubmedTranslations: (string | null)[];
  /** Fetched items dropped for having no concept match anywhere. */
  droppedCount: number;
  errors: string[];
  fetchedAt: number;
  fromCache: boolean;
  /** Widen-ladder step that produced these results (1 = exact phrase). */
  step: 1 | 2 | 3 | 4;
  attempts: EvidenceAttempt[];
  proposals: EvidenceProposal[];
  /** Proposal labels auto-added beyond the clinician's query. */
  expansionLabels: string[];
  /** The exact groups/types/window of the final step run. */
  searchedGroups: EvidenceGroups;
  searchedTypes: EvidenceTypeFilter[];
  searchedFromDate: string;
  typesDropped: boolean;
  dateWidened: boolean;
  /** Non-core source failures (OpenAlex/MAGICapp), named, results still shown. */
  enrichmentErrors?: string[];
  openAlexQuery?: string | null;
  magicCount?: number | null;
  /** Guideline lane searched back to here (landmark window). */
  guidelineFromDate?: string;
  /** True while Europe PMC/OpenAlex/MAGICapp are still merging in. */
  updating?: boolean;
  magicCachedAt?: number | null;
  /** Scholar operators this search ran with. */
  scholarFilters?: ScholarFilter[];
  /** Operator mapping/degradation notes for the Queries disclosure. */
  operatorNotes?: string[];
}

export interface EvidenceConcept {
  id: string;
  label: string;
  kind: "condition" | "alias" | "variant" | "link" | "synonym" | "mesh" | "abbrev";
  field: EvidenceTermField;
  defaultOn: boolean;
  source?: EvidenceProposal["source"];
  autoWiden?: boolean;
  broad?: boolean;
  ambiguous?: boolean;
}
