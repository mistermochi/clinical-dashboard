// Client-side evidence finding: PubMed E-utilities + Europe PMC.
// Deterministic, no AI, no backend. The note itself supplies the search
// concepts (title, aliases, spelling variants, wikilinks); the clinician
// edits the query before anything is sent, and only those search terms
// leave the device, browser-direct to NCBI / EBI. Results are deduped,
// tier-ranked (guidelines > systematic reviews > trials > other), cached
// 24h in IndexedDB, and diffed against a per-note seen-set so re-checks
// surface only what is new.
// Relevance (2026-12-16 fix): one combined date-sorted query let
// high-volume reviews crowd landmark guidelines out of the newest 50
// entirely (atrial fibrillation: 1,284 hits, the 2024 ESC and 2023
// ACC/AHA guidelines never fetched), and date-only within-tier sorting
// put the newest tangential guidelines — topic mentioned in the
// abstract only — on top. So PubMed is fetched per evidence type
// (guidelines get their own slots), unioning best-match and newest
// results, and every item is scored by where the concept matches:
// title > abstract > MeSH only. Items with no concept match in
// title/abstract/MeSH are dropped and counted, not shown.
// Too-narrow (2026-12-16 fix): the opposite failure — a note title the
// literature does not use ("Familial hyperlipidemia" vs the published
// "familial hypercholesterolaemia") returned zero guidelines/reviews.
// Synonym/MeSH proposals come from a small curated GP map plus the NLM
// MeSH lookup (descriptor + entry terms; PubMed ATM as fallback) and
// are shown as chips. When fewer than 5 items show, search widens in
// transparent steps: (1) exact phrase, (2) + synonym phrases and
// specific MeSH[mh], (3) + title words ANDed in tiab, (4) drop the
// type filter and widen the date window to 10 years. Abbreviations
// (FH = family history as often as familial hypercholesterolaemia)
// and broad MeSH descriptors are proposed as chips but never
// auto-added. Widened steps fetch PubMed abstracts/MeSH via efetch so
// MeSH-only matches are verified and badged, not assumed.

// Implementation split into ./evidence/* modules (audit 2026-12-19 item 6,
// pure move, behaviour unchanged); this file re-exports the original
// surface so no consumer import changes.

export { type EvidenceAttempt, type EvidenceConcept, type EvidenceGroups, type EvidenceItem,
  type EvidenceMatch, type EvidenceProposal, type EvidenceRegion, type EvidenceSearchResult,
  type EvidenceTerm, type EvidenceTermField, type EvidenceTier, type EvidenceTypeFilter,
  REGION_BADGE, REGION_RANK, type ScholarFilter, type ScholarFilterKind, type ScholarParse } from "./evidence/types";
export { curatedProposalsForGroups, curatedProposalsForTerm, deriveConcepts, significantWords,
  spellingVariant, termKey, usSpelling } from "./evidence/concepts";
export { buildEuropePmcQuery, buildPubmedQuery, formatTermText, humanLaneLinks,
  itemMatchesScholarFilters, parseQueryText, parseScholarQuery, plainTerms, queryTextFromConcepts,
  queryTextFromGroups, removeScholarFilter, scholarClauses, windowFromDate, windowMonthsFor } from "./evidence/query";
export { domainInfoFor, GUIDELINE_DOMAINS, isAuRelevant, issuerFor, type IssuerInfo,
  regionBadgeLabel, regionForItem, TIER_LABEL, tierFor } from "./evidence/region";
export { centralityFor, dedupeEvidence, type EvidenceSort, groupGuidelineVersions, languageLabel,
  rankEvidence, scoreEvidenceItem, sortEvidence } from "./evidence/ranking";
export { parsePubmedRecords, parsePubmedXml, type PubmedRecordDetail } from "./evidence/pubmed";
export { atmMeshLabels, fetchMeshProposals, type MeshLookupHit, meshProposalsFromLookup } from "./evidence/proposals";
export { enrichOpenAlex, OPENALEX_KEY_STORAGE } from "./evidence/openalex";
export { fetchMagicMatches } from "./evidence/magic";
export { fetchGuidelineSites, guidelineSitesQuery, type GuidelineSitesResult, TAVILY_KEY_STORAGE } from "./evidence/guideline-sites";
export { bibtexCitation, type CrossrefCheck, crossrefCheck, extractSeedCitations, fetchRelated,
  numberedVancouverList, obsidianReference, obsidianReferenceList, vancouverCitation } from "./evidence/citations";
export { loadCachedSearch, loadSeen, markSeen, searchCacheKey, type SeenRecord } from "./evidence/cache";
export { searchEvidence, WIDEN_THRESHOLD } from "./evidence/search";
