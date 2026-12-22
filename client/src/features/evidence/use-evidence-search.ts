/* Extracted verbatim from EvidenceView (refactor Pass 2): state, generation guards and widen-state sync unchanged. */
import { storageGet } from "../../storage";
import { type CaptureInput, type CaptureResult, type DisplayNote, type Notice } from "../../app/types";
import type { EvidenceConcept, EvidenceItem, EvidenceSearchResult, EvidenceTypeFilter, ScholarFilter } from "../../evidence/types";
import { type EvidenceSort, groupGuidelineVersions, sortEvidence } from "../../evidence/ranking";
import { type GuidelineSitesResult, TAVILY_KEY_STORAGE, fetchGuidelineSites, guidelineSitesQuery } from "../../evidence/guideline-sites";
import { OPENALEX_KEY_STORAGE } from "../../evidence/openalex";
import { type SeenRecord, loadCachedSearch, loadSeen, markSeen, searchCacheKey } from "../../evidence/cache";
import { bibtexCitation, crossrefCheck, extractSeedCitations, fetchRelated, obsidianReference, vancouverCitation } from "../../evidence/citations";
import { deriveConcepts, termKey } from "../../evidence/concepts";
import { itemMatchesScholarFilters, parseQueryText, parseScholarQuery, queryTextFromConcepts, queryTextFromGroups, windowFromDate, windowMonthsFor } from "../../evidence/query";
import { regionForItem } from "../../evidence/region";
import { searchEvidence } from "../../evidence/search";

import type { GithubConnection } from "../../github/base";
import { createCitePullRequest } from "../../github/panel-prs";

import { landmarksFor } from "../../evidence/data/landmarks";
import { wikilinkTargets } from "../../lib/note-links";
import { copyText } from "../../app/helpers";
import { useBasket } from "./basket-store";
import { EVIDENCE_EMAIL_KEY, TYPE_FILTERS, evidenceDateLabel } from "./constants";
import { regionMatches, type RegionFilter } from "./region";
import { useEffect, useMemo, useRef, useState } from "react";

export interface EvidenceSearchProps {
  /** Per-note view; null in free-text Evidence tab search. */
  note: DisplayNote | null;
  topic?: string;
  allNotes: DisplayNote[];
  github: GithubConnection | null;
  autoSearch?: boolean;
  onCapture: (input: CaptureInput) => Promise<CaptureResult>;
  onNotice: (notice: Notice) => void;
}

export function useEvidenceSearch({ note, topic, allNotes, github, autoSearch, onCapture, onNotice }: EvidenceSearchProps) {
const rawTitle = note?.title ?? topic ?? "";
// Scholar operators only in the free-text tab; a note title is a title.
const scholarParse = useMemo(
  () =>
    note
      ? { plain: rawTitle, filters: [] as ScholarFilter[], warnings: [] as string[], effectiveTopic: rawTitle }
      : parseScholarQuery(rawTitle),
  [note, rawTitle],
);
const title = scholarParse.effectiveTopic;
const seenPath = note?.repoPath ?? `search:${rawTitle.toLowerCase()}`;
const [scholarFilters, setScholarFilters] = useState<ScholarFilter[]>(
  () => scholarParse.filters,
);
const basket = useBasket();
const derivedConcepts = useMemo(
  () =>
    deriveConcepts(
      title,
      note?.aliases ?? [],
      note ? wikilinkTargets(note) : [],
    ),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [title, note?.aliases.join("|"), note?.body],
);
// MeSH/entry proposals learned from the last search (NLM lookup),
// merged with the curated chips derived locally.
const [lookupConcepts, setLookupConcepts] = useState<EvidenceConcept[]>([]);
const concepts = useMemo(() => {
  const seenIds = new Set(derivedConcepts.map((c) => c.id));
  const seenTerms = new Set(
    derivedConcepts.map((c) => termKey(c.label, c.field)),
  );
  return [
    ...derivedConcepts,
    ...lookupConcepts.filter(
      (c) => !seenIds.has(c.id) && !seenTerms.has(termKey(c.label, c.field)),
    ),
  ];
}, [derivedConcepts, lookupConcepts]);
const [onIds, setOnIds] = useState<ReadonlySet<string> | null>(null);
const effectiveOn = useMemo(
  () =>
    onIds ??
    new Set(concepts.filter((c) => c.defaultOn).map((c) => c.id)),
  [onIds, concepts],
);
const [queryOverride, setQueryOverride] = useState<string | null>(null);
const queryText = queryOverride ?? queryTextFromConcepts(concepts, effectiveOn);
const groups = useMemo(() => parseQueryText(queryText), [queryText]);
const [types, setTypes] = useState<ReadonlySet<EvidenceTypeFilter>>(
  () => new Set<EvidenceTypeFilter>(["guideline", "review"]),
);
const [months, setMonths] = useState(() =>
  note ? windowMonthsFor(note.volatility) : 36,
);
// Until she explicitly picks a window, guidelines use the 10-year
// landmark lane; an explicit window applies to guidelines too.
const [windowTouched, setWindowTouched] = useState(false);
const fromDate = months === 0 ? "1900-01-01" : windowFromDate(months);
const [email, setEmail] = useState(() => {
  try {
    return storageGet(EVIDENCE_EMAIL_KEY) ?? "";
  } catch {
    return "";
  }
});
const [result, setResult] = useState<EvidenceSearchResult | null>(null);
const [searching, setSearching] = useState(false);
const [searchingLabel, setSearchingLabel] = useState<string | null>(null);
const [error, setError] = useState<string | null>(null);
const [seen, setSeen] = useState<SeenRecord | null>(null);
const [savedKeys, setSavedKeys] = useState<ReadonlySet<string>>(new Set());
const [savingKey, setSavingKey] = useState<string | null>(null);
const [expandedKey, setExpandedKey] = useState<string | null>(null);
const [showAllTiers, setShowAllTiers] = useState<ReadonlySet<number>>(new Set());
const [sort, setSort] = useState<EvidenceSort>("relevance");
const [regionFilter, setRegionFilter] = useState<RegionFilter>("ALL");
const [tavilyKey, setTavilyKey] = useState(() => {
  try { return storageGet(TAVILY_KEY_STORAGE) ?? ""; } catch { return ""; }
});
// Domain-restricted guideline-site results (Tavily), fetched in
// parallel with the PubMed search so they never block it.
const [sites, setSites] = useState<{
  query: string;
  loading: boolean;
  result: GuidelineSitesResult | null;
}>({ query: "", loading: false, result: null });
const [showAllSites, setShowAllSites] = useState(false);
const sitesRequestRef = useRef(0);
const [oaOnly, setOaOnly] = useState(false);
const [showTangential, setShowTangential] = useState(false);
const [copiedKey, setCopiedKey] = useState<string | null>(null);
const [citeNoteSlug, setCiteNoteSlug] = useState("");
const [citingKey, setCitingKey] = useState<string | null>(null);
const [related, setRelated] = useState<Record<string, EvidenceItem[] | "loading" | string>>({});
const [pendingConfirm, setPendingConfirm] = useState<{
  item: EvidenceItem;
  action: "save" | "cite";
  label: string;
} | null>(null);
const [openAlexKey, setOpenAlexKey] = useState(() => {
  try { return storageGet(OPENALEX_KEY_STORAGE) ?? ""; } catch { return ""; }
});
// Proposal terms the clinician explicitly switched off: auto-widen
// must not re-add them.
const [excludedTerms, setExcludedTerms] = useState<ReadonlySet<string>>(
  new Set(),
);
const requestRef = useRef(0);
const queryRef = useRef<HTMLTextAreaElement | null>(null);
// Cache key of the query the displayed result was synced to, so the
// cache-load effect does not fight the post-search sync.
const syncedKeyRef = useRef<string | null>(null);

const typeList = useMemo(
  () => TYPE_FILTERS.map((t) => t.id).filter((id) => types.has(id)),
  [types],
);

// Seen-set for this note, once.
useEffect(() => {
  let live = true;
  void loadSeen(seenPath).then((record) => {
    if (live) setSeen(record);
  });
  return () => {
    live = false;
  };
}, [seenPath]);

/**
 * Show a result and sync the controls to what was actually searched:
 * lookup proposals become chips, and after a widened search the
 * query box, type chips and window show the expanded search, so
 * nothing about the widening is hidden in state the clinician
 * cannot see or undo.
 */
const syncResult = (found: EvidenceSearchResult) => {
  setResult(found);
  const learned: EvidenceConcept[] = found.proposals
    .filter((p) => p.source !== "curated")
    .map((p) => ({
      id: `${p.kind === "entry" ? "synonym" : p.kind}:${termKey(p.label, p.field)}`,
      label: p.label,
      kind: p.kind === "entry" ? "synonym" : p.kind,
      field: p.field,
      defaultOn: false,
      source: p.source,
      autoWiden: p.autoWiden,
      broad: p.broad,
      ambiguous: p.ambiguous,
    }));
  if (learned.length) {
    setLookupConcepts((prev) => {
      const known = new Set(prev.map((c) => c.id));
      return [...prev, ...learned.filter((c) => !known.has(c.id))];
    });
  }
  if (found.step > 1) {
    const includedKeys = new Set(
      found.proposals
        .filter((p) => p.included)
        .map((p) => termKey(p.label, p.field)),
    );
    setOnIds((prev) => {
      const next = new Set(
        prev ??
          derivedConcepts.filter((c) => c.defaultOn).map((c) => c.id),
      );
      for (const concept of [...derivedConcepts, ...learned]) {
        if (includedKeys.has(termKey(concept.label, concept.field)))
          next.add(concept.id);
      }
      return next;
    });
    setQueryOverride(queryTextFromGroups(found.searchedGroups));
    setTypes(new Set(found.searchedTypes));
    if (found.dateWidened) setMonths(120);
  }
  syncedKeyRef.current = searchCacheKey(
    found.searchedGroups,
    found.searchedTypes,
    found.searchedFromDate,
    { excludeTerms: [...excludedTerms], openAlexKey: Boolean(openAlexKey), landmarkGuidelines: !windowTouched, scholarFilters: found.scholarFilters ?? scholarFilters },
  );
};

// A cached search for exactly this query shows without sending
// anything; a fresh search only runs when the clinician taps Search.
// Editing the query keeps the last result visible, marked stale,
// rather than blanking it.
useEffect(() => {
  if (!groups.length && !scholarFilters.length) return;
  const key = searchCacheKey(groups, typeList, fromDate, {
    excludeTerms: [...excludedTerms],
    openAlexKey: Boolean(openAlexKey),
    landmarkGuidelines: !windowTouched,
    scholarFilters,
  });
  if (key === syncedKeyRef.current) return;
  const request = ++requestRef.current;
  void loadCachedSearch(key).then((cached) => {
    if (requestRef.current === request && cached) syncResult(cached);
  });
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, [queryText, typeList.join(","), fromDate, excludedTerms, scholarFilters]);

const toggleConcept = (id: string) => {
  const concept = concepts.find((c) => c.id === id);
  const next = new Set(effectiveOn);
  if (next.has(id)) {
    next.delete(id);
    if (
      concept &&
      (concept.kind === "synonym" ||
        concept.kind === "mesh" ||
        concept.kind === "abbrev")
    ) {
      setExcludedTerms((prev) =>
        new Set(prev).add(termKey(concept.label, concept.field)),
      );
    }
  } else {
    next.add(id);
    if (concept) {
      setExcludedTerms((prev) => {
        const copy = new Set(prev);
        copy.delete(termKey(concept.label, concept.field));
        return copy;
      });
    }
  }
  setOnIds(next);
  setQueryOverride(null);
  setError(null);
};
const toggleType = (id: EvidenceTypeFilter) => {
  const next = new Set(types);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  setTypes(next);
};

const loadGuidelineSites = (
  sitesGroups: typeof groups,
  force: boolean,
) => {
  const query = guidelineSitesQuery(sitesGroups);
  if (!query) return;
  const request = ++sitesRequestRef.current;
  setSites({ query, loading: true, result: null });
  setShowAllSites(false);
  const activeTavilyKey = (storageGet(TAVILY_KEY_STORAGE) ?? tavilyKey).trim();
  void fetchGuidelineSites(sitesGroups, activeTavilyKey || undefined, force)
    .then((found) => {
      if (sitesRequestRef.current === request)
        setSites({ query, loading: false, result: found });
    })
    .catch(() => {
      if (sitesRequestRef.current === request)
        setSites({
          query, loading: false,
          result: {
            items: [], query, domains: [], fromCache: false,
            error: "Guideline sites failed — links below still work.",
          },
        });
    });
};

const runSearch = async (
  force: boolean,
  overrides?: {
    types?: EvidenceTypeFilter[];
    months?: number;
    includeAbbreviations?: boolean;
  },
) => {
  if ((!groups.length && !scholarFilters.length) || searching) return;
  const searchTypes = overrides?.types ?? typeList;
  const searchFromDate =
    overrides?.months !== undefined
      ? overrides.months === 0
        ? "1900-01-01"
        : windowFromDate(overrides.months)
      : fromDate;
  if (overrides?.types) setTypes(new Set(overrides.types));
  if (overrides?.months !== undefined) {
    setMonths(overrides.months);
    setWindowTouched(true);
  }
  const request = ++requestRef.current;
  setSearching(true);
  setSearchingLabel("Searching…");
  setError(null);
  // Guideline sites in parallel — never blocks PubMed/registry.
  loadGuidelineSites(groups, force);
  try {
    const found = await searchEvidence({
      groups,
      types: searchTypes,
      fromDate: searchFromDate,
      email: (storageGet(EVIDENCE_EMAIL_KEY) ?? email).trim(),
      force,
      excludeTerms: [...excludedTerms],
      includeAbbreviations: overrides?.includeAbbreviations,
      openAlexKey: (storageGet(OPENALEX_KEY_STORAGE) ?? openAlexKey).trim() || undefined,
      landmarkGuidelines: overrides?.months !== undefined ? false : !windowTouched,
      scholarFilters,
      operatorWarnings: scholarParse.warnings,
      onProgress: (label) => {
        if (requestRef.current === request) setSearchingLabel(label);
      },
      onPartial: (partial) => {
        // PubMed first, then merged — never blank while slow
        // sources (Europe PMC/OpenAlex/MAGICapp) finish.
        if (requestRef.current === request) setResult(partial);
      },
    });
    if (requestRef.current === request) syncResult(found);
  } catch (e) {
    if (requestRef.current === request)
      setError(e instanceof Error ? e.message : "Search failed. Try again.");
  } finally {
    if (requestRef.current === request) {
      setSearching(false);
      setSearchingLabel(null);
    }
  }
};

useEffect(() => {
  if (!result?.fromCache || searching) return;
  const query = guidelineSitesQuery(result.searchedGroups);
  if (query && sites.query !== query)
    loadGuidelineSites(result.searchedGroups, false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, [result?.fromCache, result?.searchedGroups, searching]);

const resultStale =
  result !== null &&
  (queryText !== queryTextFromGroups(result.searchedGroups) ||
    typeList.join(",") !== result.searchedTypes.join(",") ||
    fromDate !== result.searchedFromDate ||
    JSON.stringify(scholarFilters) !==
      JSON.stringify(result.scholarFilters ?? []));

const seenIds = useMemo(() => new Set(seen?.ids ?? []), [seen]);
const newCount =
  seen && result
    ? result.items.filter((item) => !seenIds.has(item.key)).length
    : 0;

const markAllSeen = async () => {
  if (!result) return;
  const record = await markSeen(
    seenPath,
    result.items.map((item) => item.key),
  );
  setSeen(record);
};

const doSaveItem = async (item: EvidenceItem) => {
  if (savingKey) return;
  setSavingKey(item.key);
  try {
    const citation = [
      item.authors,
      item.journal,
      evidenceDateLabel(item),
      item.doi ? `doi:${item.doi}` : item.pmid ? `PMID ${item.pmid}` : "",
    ]
      .filter(Boolean)
      .join(" · ");
    await onCapture({
      kind: "uncertainty",
      question: `Evidence: ${item.title}`.slice(0, 450),
      context: [
        citation,
        item.url,
        item.abstract ? `\n${item.abstract.slice(0, 1200)}` : "",
      ]
        .join("\n")
        .slice(0, 1900),
      priorityHigh: false,
      note: note ?? allNotes.find((n) => n.slug === citeNoteSlug) ?? null,
    });
    setSavedKeys((prev) => new Set(prev).add(item.key));
    const record = await markSeen(seenPath, [item.key]);
    setSeen(record);
  } catch (e) {
    setError(e instanceof Error ? e.message : "Could not save to Inbox.");
  } finally {
    setSavingKey(null);
  }
};

const doCiteItem = async (item: EvidenceItem) => {
  const target =
    note ?? allNotes.find((n) => n.slug === citeNoteSlug) ?? null;
  if (!target) {
    setError("Pick a note to cite into first — in the item menu or the basket.");
    return;
  }
  if (!github) {
    setError("Connect GitHub in Settings to cite into a note — or copy the Obsidian reference instead.");
    return;
  }
  if (citingKey) return;
  setCitingKey(item.key);
  setError(null);
  try {
    const pr = await createCitePullRequest(
      github,
      target,
      obsidianReference(item),
      item.title,
    );
    if (pr.alreadyPresent) {
      onNotice({ text: `Already cited in ${target.title}.` });
    } else {
      onNotice({
        text: `Citation PR opened for ${target.title}.`,
        url: pr.url,
        urlLabel: `PR #${pr.number}`,
      });
    }
    const record = await markSeen(seenPath, [item.key]);
    setSeen(record);
  } catch (e) {
    setError(e instanceof Error ? e.message : "Could not open citation PR.");
  } finally {
    setCitingKey(null);
  }
};

/**
 * Retraction/correction gate before cite/save completes: OpenAlex
 * is_retracted / PubMed retraction types are already on the item;
 * Crossref updated-by is checked live when a DOI exists. Flagged
 * items need an explicit confirm.
 */
const gatedAction = async (item: EvidenceItem, action: "save" | "cite") => {
  const known = item.retracted
    ? "Retracted"
    : item.correctionFlag;
  if (known) {
    setPendingConfirm({ item, action, label: known });
    return;
  }
  if (item.doi) {
    try {
      const check = await crossrefCheck(item.doi);
      if (check.flagged) {
        setPendingConfirm({
          item,
          action,
          label: `Crossref: ${check.detail ?? check.label ?? "updated"}`,
        });
        return;
      }
    } catch {
      setPendingConfirm({
        item,
        action,
        label: "Crossref retraction check could not be completed",
      });
      return;
    }
  }
  if (action === "save") await doSaveItem(item);
  else await doCiteItem(item);
};

const copyCitation = async (
  item: EvidenceItem,
  kind: "vancouver" | "obsidian" | "bibtex",
) => {
  const text =
    kind === "vancouver"
      ? vancouverCitation(item)
      : kind === "obsidian"
        ? obsidianReference(item)
        : await bibtexCitation(item);
  const ok = await copyText(text);
  setCopiedKey(ok ? `${item.key}:${kind}` : null);
  if (!ok) setError("Copy failed — long-press the title link instead.");
  window.setTimeout(() => setCopiedKey(null), 2500);
};

const loadRelated = async (
  item: EvidenceItem,
  kind: "cited-by" | "similar",
) => {
  const key = `${item.key}:${kind}`;
  if (related[key] && related[key] !== "loading") {
    setRelated((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    return;
  }
  setRelated((prev) => ({ ...prev, [key]: "loading" }));
  try {
    const items = await fetchRelated(item, kind, groups, email.trim());
    setRelated((prev) => ({ ...prev, [key]: items }));
  } catch (e) {
    setRelated((prev) => ({
      ...prev,
      [key]: e instanceof Error ? e.message : "Related lookup failed.",
    }));
  }
};

const seeds = useMemo(
  () => (note?.body ? extractSeedCitations(note.body) : { pmids: [], dois: [] }),
  [note?.body],
);
const loadSeedRelated = async (kind: "cited-by" | "similar") => {
  const key = `seeds:${kind}`;
  setRelated((prev) => ({ ...prev, [key]: "loading" }));
  try {
    const lists = await Promise.all(
      seeds.pmids.slice(0, 3).map((pmid) =>
        fetchRelated(
          {
            key: `pmid:${pmid}`, pmid, doi: null, title: "", journal: "",
            date: "", year: "", authors: "", types: [], tier: 4,
            abstract: "", url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
            sources: [], citedBy: null, openAccess: false, au: false,
            meshMajor: [], meshMinor: [], relevance: 0, match: "none",
          },
          kind, groups, email.trim(),
        ).catch(() => [] as EvidenceItem[]),
      ),
    );
    const merged = new Map<string, EvidenceItem>();
    for (const list of lists) for (const item of list) merged.set(item.key, item);
    setRelated((prev) => ({
      ...prev,
      [key]: sortEvidence([...merged.values()]).slice(0, 15),
    }));
  } catch (e) {
    setRelated((prev) => ({
      ...prev,
      [key]: e instanceof Error ? e.message : "Seed lookup failed.",
    }));
  }
};

// Free-text tab: search runs on submit (query/chips still shown and
// editable above the results). Per-note view waits for the tap.
const autoRanRef = useRef(false);
useEffect(() => {
  if (autoSearch && !autoRanRef.current && (groups.length || scholarFilters.length)) {
    autoRanRef.current = true;
    void runSearch(false);
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, [autoSearch]);

const conditionConcepts = concepts.filter(
  (c) => c.kind === "condition" || c.kind === "alias" || c.kind === "variant",
);
const proposalConcepts = concepts.filter(
  (c) => c.kind === "synonym" || c.kind === "mesh" || c.kind === "abbrev",
);
const linkConcepts = concepts.filter((c) => c.kind === "link");
const abbrevProposals = (result?.proposals ?? []).filter(
  (p) => p.kind === "abbrev" && !p.included,
);
const canWidenFurther =
  result !== null &&
  (result.searchedTypes.length > 0 || months < 120);
const filteredItems = result
  ? groupGuidelineVersions(sortEvidence(
      result.items.filter(
        (item) =>
          regionMatches(item, regionFilter) &&
          (!oaOnly || item.openAccess) &&
          (showTangential || item.centralityBand !== "tangential"),
      ),
      sort,
    ), sort)
  : [];
const tangentialCount = result
  ? result.items.filter((i) => i.centralityBand === "tangential").length
  : 0;
const tiers = ([1, 2, 3, 4] as const).filter((tier) =>
  filteredItems.some((item) => item.tier === tier),
);
// Curated landmark guidelines for this topic (web-only guidelines
// PubMed search cannot surface), shown above search results.
const landmarkItems = landmarksFor(groups, title).filter(
  (item) =>
    regionMatches(item, regionFilter) &&
    (!oaOnly || item.openAccess) &&
    itemMatchesScholarFilters(item, scholarFilters),
);
// Based on unfiltered topic matches, so a region filter hiding
// the HK entry never produces a false "no HK guideline" note.
const landmarkHasHk = landmarksFor(groups, title).some(
  (item) => (item.region ?? regionForItem(item)) === "HK",
);
// Guideline-site results, deduped against registry + PubMed URLs.
const siteItems = (sites.result?.items ?? []).filter((item) => {
  const norm = (u: string) => u.replace(/\/$/, "").toLowerCase();
  const taken = new Set([
    ...landmarkItems.map((i) => norm(i.url)),
    ...(result?.items ?? []).map((i) => norm(i.url)),
  ]);
  return (
    !taken.has(norm(item.url)) &&
    regionMatches(item, regionFilter) &&
    (!oaOnly || item.openAccess) &&
    itemMatchesScholarFilters(item, scholarFilters)
  );
});
  return { scholarParse, title, seenPath, scholarFilters, setScholarFilters, basket, derivedConcepts, lookupConcepts, setLookupConcepts, concepts, onIds, setOnIds, effectiveOn, queryOverride, setQueryOverride, queryText, groups, types, setTypes, months, setMonths, windowTouched, setWindowTouched, fromDate, email, setEmail, result, setResult, searching, setSearching, searchingLabel, setSearchingLabel, error, setError, seen, setSeen, savedKeys, setSavedKeys, savingKey, setSavingKey, expandedKey, setExpandedKey, showAllTiers, setShowAllTiers, sort, setSort, regionFilter, setRegionFilter, tavilyKey, setTavilyKey, sites, setSites, showAllSites, setShowAllSites, sitesRequestRef, oaOnly, setOaOnly, showTangential, setShowTangential, copiedKey, setCopiedKey, citeNoteSlug, setCiteNoteSlug, citingKey, setCitingKey, related, setRelated, pendingConfirm, setPendingConfirm, openAlexKey, setOpenAlexKey, excludedTerms, setExcludedTerms, requestRef, queryRef, syncedKeyRef, typeList, syncResult, toggleConcept, toggleType, loadGuidelineSites, runSearch, resultStale, seenIds, newCount, markAllSeen, doSaveItem, doCiteItem, gatedAction, copyCitation, loadRelated, seeds, loadSeedRelated, autoRanRef, conditionConcepts, proposalConcepts, linkConcepts, abbrevProposals, canWidenFurther, filteredItems, tangentialCount, tiers, landmarkItems, landmarkHasHk, siteItems };
}
