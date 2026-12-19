// Search orchestration: auto-widen ladder over all lanes (split from evidence.ts).

import { type CachedSearch, idb, loadCachedSearch, searchCacheKey } from "./cache";
import { curatedProposalsForGroups, normKey, significantWords, termKey } from "./concepts";
import { fetchEuropePmc } from "./europepmc";
import { fetchMagicMatches } from "./magic";
import { enrichOpenAlex } from "./openalex";
import { fetchAtmProposals, fetchMeshProposals } from "./proposals";
import { enrichPubmedDetails, fetchPubmed } from "./pubmed";
import { buildEuropePmcQuery, buildPubmedQuery, itemMatchesScholarFilters, primaryTerm, scholarClauses, windowFromDate } from "./query";
import { dedupeEvidence, rankEvidence } from "./ranking";
import { withDeadline } from "./transport";
import { type EvidenceAttempt, type EvidenceGroups, type EvidenceItem, type EvidenceProposal, type EvidenceSearchResult, type EvidenceTypeFilter, type ScholarFilter } from "./types";

interface StepRun {
  items: EvidenceItem[];
  droppedCount: number;
  pubmedTypeCounts: (number | null)[];
  pubmedTranslations: (string | null)[];
  europePmcCount: number | null;
  errors: string[];
  pubmedQueries: string[];
  europePmcQuery: string;
  europePmcQueries: string[];
}

/**
 * One ladder step against both sources. PubMed is fetched per evidence
 * type; Europe PMC once, combined, under a deadline. One source
 * failing still returns the other's results, with the failure named.
 * Widened steps efetch PubMed abstracts/MeSH so MeSH-only matches are
 * verified before ranking.
 */
async function runStep(args: {
  groups: EvidenceGroups;
  types: EvidenceTypeFilter[];
  fromDate: string;
  guidelineFromDate?: string;
  email: string;
  enrich: boolean;
  europePmcDeadlineMs: number;
  scholarFilters?: ScholarFilter[];
  /** Called with ranked PubMed-only items as soon as PubMed lands,
   *  before Europe PMC finishes — the UI renders these first. */
  onPubmed?: (items: EvidenceItem[]) => void;
}): Promise<StepRun> {
  const dateFor = (type: EvidenceTypeFilter | null) =>
    type === "guideline" && args.guidelineFromDate
      ? args.guidelineFromDate
      : args.fromDate;
  const europePmcQueries = (args.types.length ? args.types : [null]).map((type) =>
    buildEuropePmcQuery(args.groups, type ? [type] : [], dateFor(type), args.scholarFilters ?? []),
  );
  const europePmcQuery = europePmcQueries.join("\n");
  const pubmedQueries = (args.types.length ? args.types : [null]).map((type) =>
    buildPubmedQuery(args.groups, type ? [type] : [], dateFor(type), args.scholarFilters ?? []),
  );
  const pubmedPromise = fetchPubmed(
    args.groups, args.types, args.fromDate, args.email, args.guidelineFromDate,
    args.scholarFilters ?? [],
  );
  const epmcPromise = withDeadline(
      async (signal) => {
        const lanes = await Promise.allSettled(
          europePmcQueries.map((q) => fetchEuropePmc(q, signal)),
        );
        const ok = lanes.filter(
          (l): l is PromiseFulfilledResult<{ items: EvidenceItem[]; count: number }> =>
            l.status === "fulfilled",
        );
        if (!ok.length) {
          const first = lanes[0];
          throw first && first.status === "rejected" && first.reason instanceof Error
            ? first.reason
            : new Error("Europe PMC failed.");
        }
        return {
          items: ok.flatMap((l) => l.value.items),
          count: ok.reduce((sum, l) => sum + l.value.count, 0),
          laneErrors: lanes
            .filter((l) => l.status === "rejected")
            .map((l) => (l as PromiseRejectedResult).reason instanceof Error
              ? ((l as PromiseRejectedResult).reason as Error).message
              : "Europe PMC lane failed."),
        };
      },
    args.europePmcDeadlineMs,
    "Europe PMC slow — showing PubMed only.",
  );
  // Progressive: PubMed renders first; Europe PMC merges in after.
  const [pubmed] = await Promise.allSettled([pubmedPromise]);
  if (pubmed.status === "fulfilled" && args.onPubmed) {
    try {
      args.onPubmed(rankEvidence(dedupeEvidence(pubmed.value.items), args.groups).items);
    } catch { /* partial render is best-effort */ }
  }
  const [epmc] = await Promise.allSettled([epmcPromise]);
  const errors: string[] = [];
  const items: EvidenceItem[] = [];
  let pubmedTypeCounts: (number | null)[] = (args.types.length ? args.types : [null]).map(
    () => null,
  );
  let pubmedTranslations: (string | null)[] = pubmedTypeCounts.map(() => null);
  let europePmcCount: number | null = null;
  if (pubmed.status === "fulfilled") {
    items.push(...pubmed.value.items);
    pubmedTypeCounts = pubmed.value.typeCounts;
    pubmedTranslations = pubmed.value.translations;
    errors.push(...pubmed.value.errors);
  } else {
    errors.push(
      pubmed.reason instanceof Error ? pubmed.reason.message : "PubMed failed.",
    );
  }
  if (epmc.status === "fulfilled") {
    items.push(...epmc.value.items);
    europePmcCount = epmc.value.count;
    errors.push(...epmc.value.laneErrors);
  } else {
    errors.push(
      epmc.reason instanceof Error ? epmc.reason.message : "Europe PMC failed.",
    );
  }
  if (pubmed.status === "rejected" && epmc.status === "rejected") {
    throw new Error(errors.join(" "));
  }
  let deduped = dedupeEvidence(items);
  if (args.enrich) deduped = await enrichPubmedDetails(deduped, args.email);
  const ranked = rankEvidence(deduped, args.groups);
  return {
    items: ranked.items,
    droppedCount: ranked.droppedCount,
    pubmedTypeCounts,
    pubmedTranslations,
    europePmcCount,
    errors,
    pubmedQueries,
    europePmcQuery,
    europePmcQueries,
  };
}

/** Merge proposal lists, first source wins per term. */
function mergeProposals(lists: EvidenceProposal[][]): EvidenceProposal[] {
  const seen = new Set<string>();
  const out: EvidenceProposal[] = [];
  for (const list of lists) {
    for (const proposal of list) {
      const key = termKey(proposal.label, proposal.field);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(proposal);
    }
  }
  return out;
}

export const WIDEN_THRESHOLD = 5;

/**
 * Search with the auto-widen ladder (cache first unless forced).
 *
 * Step 1 is exactly the clinician's query. MeSH/entry proposals are
 * fetched in parallel (curated map + NLM lookup, ATM fallback) so
 * chips can be shown either way. Below WIDEN_THRESHOLD shown items,
 * steps 2–4 widen cumulatively — synonym phrases + specific MeSH,
 * then title words ANDed, then no type filter + 10-year window —
 * stopping as soon as enough shows. Every step run is recorded in
 * `attempts`; widening is never silent. Partial results (any source
 * error) are never cached.
 */
export async function searchEvidence(args: {
  groups: EvidenceGroups;
  types: EvidenceTypeFilter[];
  fromDate: string;
  email: string;
  force?: boolean;
  /** Proposal termKeys the clinician explicitly switched off. */
  excludeTerms?: string[];
  /** Manual widen: also auto-add abbreviation proposals. */
  includeAbbreviations?: boolean;
  /** Bring-your-own OpenAlex key (localStorage only, never embedded). */
  openAlexKey?: string;
  onProgress?: (label: string) => void;
  /** Landmark lane: guidelines searched over 10y regardless of the
   *  reviews/trials window (default on; off when she explicitly sets
   *  a date window). */
  landmarkGuidelines?: boolean;
  /** Progressive results: PubMed first, then merged/enriched final. */
  onPartial?: (result: EvidenceSearchResult) => void;
  /** Scholar operators from the free-text box (title:/author:/…). */
  scholarFilters?: ScholarFilter[];
  /** Parse warnings for unrecognised operators, named in Queries. */
  operatorWarnings?: string[];
}): Promise<EvidenceSearchResult> {
  const scholarFilters = args.scholarFilters ?? [];
  const operatorNotes = [
    ...(args.operatorWarnings ?? []),
    ...scholarClauses(scholarFilters).notes,
  ];
  const landmark = args.landmarkGuidelines ?? true;
  const guidelineFromDate = landmark
    ? [args.fromDate, windowFromDate(120)].sort()[0] ?? args.fromDate
    : args.fromDate;
  const key = searchCacheKey(args.groups, args.types, args.fromDate, {
    excludeTerms: args.excludeTerms,
    includeAbbreviations: args.includeAbbreviations,
    openAlexKey: Boolean(args.openAlexKey),
    landmarkGuidelines: landmark,
    scholarFilters,
  });
  if (!args.force) {
    const cached = await loadCachedSearch(key);
    if (cached) return cached;
  }
  const excluded = new Set(args.excludeTerms ?? []);
  const progress = args.onProgress ?? (() => {});
  const term = primaryTerm(args.groups);
  const emitPartial = (items: EvidenceItem[], label: string) => {
    if (!args.onPartial) return;
    progress(label);
    args.onPartial({
      items: items.map((i) => ({
        ...i,
        landmark: i.tier === 1 && Boolean(i.date || i.year) &&
          (i.date || `${i.year}-01-01`) < args.fromDate,
      })),
      pubmedTypeCounts: [],
      europePmcCount: null,
      pubmedTranslations: [],
      droppedCount: 0,
      errors: [],
      fetchedAt: Date.now(),
      fromCache: false,
      step: 1,
      attempts: [],
      proposals: [],
      expansionLabels: [],
      searchedGroups: args.groups,
      searchedTypes: args.types,
      searchedFromDate: args.fromDate,
      typesDropped: false,
      dateWidened: false,
      enrichmentErrors: [],
      openAlexQuery: null,
      magicCount: null,
      guidelineFromDate,
      scholarFilters,
      operatorNotes,
      updating: true,
    });
  };

  progress("Searching…");
  const proposalsPromise = (async (): Promise<{
    proposals: EvidenceProposal[];
    error: string | null;
  }> => {
    const curated = curatedProposalsForGroups(args.groups);
    let lookup: EvidenceProposal[] = [];
    let error: string | null = null;
    if (term) {
      try {
        lookup = await fetchMeshProposals(term);
      } catch {
        error = "MeSH lookup unreachable — curated synonyms only.";
      }
      const hasSpecific = [...curated, ...lookup].some((p) => p.autoWiden);
      if (!hasSpecific) {
        try {
          lookup = mergeProposals([lookup, await fetchAtmProposals(term, args.email)]);
        } catch {
          // ATM is a fallback; its failure adds nothing to report.
        }
      }
    }
    return { proposals: mergeProposals([curated, lookup]), error };
  })();

  const attempts: EvidenceAttempt[] = [];
  const runs: StepRun[] = [];
  const record = (
    step: 1 | 2 | 3 | 4,
    label: string,
    run: StepRun,
  ): StepRun => {
    attempts.push({
      step,
      label,
      shown: run.items.length,
      pubmedQueries: run.pubmedQueries,
      pubmedTranslations: run.pubmedTranslations,
      europePmcQuery: run.europePmcQuery,
      europePmcQueries: run.europePmcQueries,
    });
    runs.push(run);
    return run;
  };

  let groups = args.groups;
  let types = args.types;
  let fromDate = args.fromDate;
  let step: 1 | 2 | 3 | 4 = 1;
  let typesDropped = false;
  let dateWidened = false;
  const expansionLabels: string[] = [];

  const first = record(
    1,
    "Exact phrase",
    await runStep({
      groups, types, fromDate, guidelineFromDate, email: args.email,
      enrich: false, europePmcDeadlineMs: 14_000, scholarFilters,
      onPubmed: (items) =>
        emitPartial(items, "PubMed results — still checking Europe PMC…"),
    }),
  );
  const { proposals, error: proposalError } = await proposalsPromise;

  if (first.items.filter((i) => (i.centrality ?? 0) >= 4).length < WIDEN_THRESHOLD) {
    // Step 2: synonym phrases + specific MeSH (never abbreviations or
    // broad descriptors, unless the clinician asked for abbreviations).
    const baseKeys = new Set(
      (groups[0] ?? []).map((t) => termKey(t.text, t.field)),
    );
    const expansion = proposals.filter((p) => {
      const key2 = termKey(p.label, p.field);
      if (baseKeys.has(key2) || excluded.has(key2)) return false;
      return p.autoWiden || (args.includeAbbreviations && p.kind === "abbrev");
    });
    if (expansion.length) {
      progress("Few results — widening to synonyms & MeSH…");
      const [head, ...rest] = groups;
      groups = [
        [
          ...(head ?? []),
          ...expansion.map((p) => ({ text: p.label, field: p.field })),
        ],
        ...rest,
      ];
      expansionLabels.push(
        ...expansion.map((p) =>
          p.field === "mesh" ? `${p.label} [MeSH]` : p.label,
        ),
      );
      step = 2;
      record(
        2,
        "Synonyms & MeSH",
        await runStep({
          groups, types, fromDate, guidelineFromDate, email: args.email,
          enrich: true, europePmcDeadlineMs: 10_000, scholarFilters,
        }),
      );
    }

    const shownSoFar = () =>
      rankEvidence(dedupeEvidence(runs.flatMap((run) => run.items)), groups)
        .items.filter((i) => (i.centrality ?? 0) >= 4).length;

    // Step 3: title words ANDed in title/abstract.
    if (shownSoFar() < WIDEN_THRESHOLD) {
      const words = significantWords(term);
      const alreadyWords = (groups[0] ?? []).some(
        (t) => t.field === "words" && normKey(t.text) === normKey(term),
      );
      if (words.length > 1 && !alreadyWords && !excluded.has(termKey(term, "words"))) {
        progress("Still few — matching title words separately…");
        const [head, ...rest] = groups;
        groups = [[...(head ?? []), { text: term, field: "words" }], ...rest];
        step = 3;
        record(
          3,
          `Title words separately (${words.join(" + ")})`,
          await runStep({
            groups, types, fromDate, email: args.email,
            enrich: true, europePmcDeadlineMs: 10_000, scholarFilters,
          }),
        );
      }
    }

    // Step 4: drop the type filter, widen the window to 10 years.
    if (shownSoFar() < WIDEN_THRESHOLD) {
      const tenYearsAgo = windowFromDate(120);
      const widenedFrom = fromDate < tenYearsAgo ? fromDate : tenYearsAgo;
      if (types.length > 0 || widenedFrom !== fromDate) {
        progress("Still few — all types, last 10 years…");
        typesDropped = types.length > 0;
        dateWidened = widenedFrom !== fromDate;
        types = [];
        fromDate = widenedFrom;
        step = 4;
        record(
          4,
          "All types, 10-year window",
          await runStep({
            groups, types, fromDate, email: args.email,
            enrich: true, europePmcDeadlineMs: 10_000, scholarFilters,
          }),
        );
      }
    }
  }

  const finalRun = runs[runs.length - 1] ?? first;
  // Union across steps so an exact-phrase hit fetched at step 1 is
  // never crowded out of a later step's fetch slots; re-rank once
  // against the final (superset) query.
  let union = dedupeEvidence(runs.flatMap((run) => run.items));
  // MAGICapp public guidelines (guideline lane / all types) and
  // OpenAlex citation enrichment; both degrade with named messages.
  const enrichmentErrors: string[] = [];
  let magicCount: number | null = null;
  let magicCachedAt: number | null = null;
  // Render merged PubMed+Europe PMC now; MAGICapp/OpenAlex merge in
  // after and must never block or blank the results.
  emitPartial(
    rankEvidence(union, groups).items,
    "Still checking MAGICapp & citations…",
  );
  const [magic, enriched] = await Promise.all([
    types.length === 0 || types.includes("guideline")
      ? fetchMagicMatches(groups)
      : Promise.resolve({ items: [] as EvidenceItem[], error: null, count: null, cachedAt: null }),
    enrichOpenAlex(union, args.openAlexKey ?? ""),
  ]);
  magicCount = magic.count;
  magicCachedAt = magic.cachedAt;
  if (magic.error) enrichmentErrors.push(magic.error);
  union = enriched.items;
  const magicItems = magic.items.filter((i) =>
    itemMatchesScholarFilters(i, scholarFilters),
  );
  if (magicItems.length) union = dedupeEvidence([...union, ...magicItems]);
  if (enriched.error) enrichmentErrors.push(enriched.error);
  const rankedRaw = rankEvidence(union, groups);
  const ranked = {
    ...rankedRaw,
    items: rankedRaw.items.map((i) => ({
      ...i,
      landmark: i.tier === 1 && Boolean(i.date || i.year) &&
        (i.date || `${i.year}-01-01`) < args.fromDate,
    })),
  };
  const errors = [
    ...new Set([
      ...runs.flatMap((run) => run.errors),
      ...(proposalError && step > 1 ? [proposalError] : []),
    ]),
  ];
  const finalKeys = new Set(
    (groups[0] ?? []).map((t) => termKey(t.text, t.field)),
  );
  const result: EvidenceSearchResult = {
    items: ranked.items,
    pubmedTypeCounts: finalRun.pubmedTypeCounts,
    europePmcCount: finalRun.europePmcCount,
    pubmedTranslations: finalRun.pubmedTranslations,
    droppedCount: finalRun.droppedCount + ranked.droppedCount,
    errors,
    fetchedAt: Date.now(),
    fromCache: false,
    step,
    attempts,
    proposals: proposals.map((p) => ({
      ...p,
      included: finalKeys.has(termKey(p.label, p.field)),
    })),
    expansionLabels,
    searchedGroups: groups,
    searchedTypes: types,
    searchedFromDate: fromDate,
    typesDropped,
    dateWidened,
    enrichmentErrors,
    openAlexQuery: enriched.query,
    magicCount,
    guidelineFromDate,
    scholarFilters,
    operatorNotes,
    updating: false,
    magicCachedAt,
  };
  if (errors.length === 0) {
    await idb("searches", "readwrite", (s) => {
      const record2: CachedSearch = { key, at: result.fetchedAt, result };
      s.put(record2);
    });
  }
  return result;
}
