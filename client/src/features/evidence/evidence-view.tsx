/* EvidenceView (declutter pass): calm header — one Refine button with
 * an active-filter summary — and results immediately below. All
 * refinement (terms, query, type/window, sort/region, seeds,
 * also-check, tangential, queries/settings) lives in a bottom sheet
 * on phone and the left rail on desktop Evidence tab. Presentation
 * only: search state and engine are use-evidence-search, unchanged. */
import "./evidence.css";
import { storageSet } from "../../storage";
import { dueLabel } from "../../app/helpers";
import { ageLabel } from "../../app/types";
import { type EvidenceSort, type EvidenceTypeFilter, TIER_LABEL, buildEuropePmcQuery, buildPubmedQuery, guidelineSitesQuery, humanLaneLinks, windowMonthsFor } from "../../evidence";
import { slugify } from "../../github";
import { IconChev, IconExt, IconLink, IconSearch } from "../../ui/icons";
import { Button, Chip, Sheet, TextArea, TextField } from "../../ui/primitives";
import { SettingsFields } from "../../ui/settings-fields";
import { BasketBar, EVIDENCE_EMAIL_KEY, TYPE_FILTERS, WINDOWS } from "./basket";
import { type EvidenceSearchProps, useEvidenceSearch } from "./use-evidence-search";
import { REGION_FILTERS, type RegionFilter } from "./region";
import { EvidenceItem } from "./evidence-item";
import { useState } from "react";
import { createPortal } from "react-dom";

const TYPE_SHORT: Record<EvidenceTypeFilter, string> = {
  guideline: "Guidelines",
  review: "Reviews",
  trial: "Trials",
};

/** One-line active-filter summary for the Refine button, plus whether
 *  anything differs from the defaults (the indicator dot). */
export function refineSummary(args: {
  types: ReadonlySet<EvidenceTypeFilter>;
  months: number;
  defaultMonths: number;
  sort: EvidenceSort;
  regionFilter: RegionFilter;
  oaOnly: boolean;
  showTangential: boolean;
  operatorCount: number;
  termsChanged: boolean;
  queryEdited: boolean;
}): { label: string; nonDefault: boolean } {
  const parts: string[] = [
    args.types.size === 0
      ? "All types"
      : TYPE_FILTERS.filter((f) => args.types.has(f.id))
          .map((f) => TYPE_SHORT[f.id])
          .join(" + "),
    WINDOWS.find((w) => w.months === args.months)?.label ?? `${args.months}mo`,
  ];
  if (args.sort !== "relevance")
    parts.push(args.sort === "newest" ? "Newest" : "Most cited");
  if (args.regionFilter !== "ALL")
    parts.push(
      REGION_FILTERS.find((f) => f.id === args.regionFilter)?.label ??
        args.regionFilter,
    );
  if (args.oaOnly) parts.push("Open access");
  if (args.showTangential) parts.push("Tangential shown");
  if (args.operatorCount > 0)
    parts.push(
      `${args.operatorCount} operator${args.operatorCount === 1 ? "" : "s"}`,
    );
  if (args.queryEdited) parts.push("Query edited");
  else if (args.termsChanged) parts.push("Terms edited");
  const defaultTypes =
    args.types.size === 2 && args.types.has("guideline") && args.types.has("review");
  const nonDefault =
    !defaultTypes ||
    args.months !== args.defaultMonths ||
    args.sort !== "relevance" ||
    args.regionFilter !== "ALL" ||
    args.oaOnly ||
    args.showTangential ||
    args.operatorCount > 0 ||
    args.termsChanged ||
    args.queryEdited;
  return { label: parts.join(" · "), nonDefault };
}

export function EvidenceView(
  props: EvidenceSearchProps & {
    /** Left-sidebar slot (desktop/tablet Evidence mode): search filters
     *  live there, Obsidian search-pane style; results stay in main. */
    filterSlot?: HTMLElement | null;
  },
) {
  const { filterSlot, ...searchProps } = props;
  const s = useEvidenceSearch(searchProps);
  const { note, allNotes, github, onNotice } = props;
  const [refineOpen, setRefineOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const desktopRail = Boolean(filterSlot);

  const itemProps = {
    seen: s.seen,
    seenIds: s.seenIds,
    expandedKey: s.expandedKey,
    setExpandedKey: s.setExpandedKey,
    basket: s.basket,
    copiedKey: s.copiedKey,
    copyCitation: s.copyCitation,
    citingKey: s.citingKey,
    gatedAction: s.gatedAction,
    savedKeys: s.savedKeys,
    savingKey: s.savingKey,
    loadRelated: s.loadRelated,
    related: s.related,
    citePicker: note
      ? null
      : { allNotes, slug: s.citeNoteSlug, onSlug: s.setCiteNoteSlug },
  };

  const defaultOn = new Set(
    [...s.conditionConcepts, ...s.linkConcepts, ...s.proposalConcepts]
      .filter((c) => c.defaultOn)
      .map((c) => c.id),
  );
  const termsChanged =
    defaultOn.size !== s.effectiveOn.size ||
    [...defaultOn].some((id) => !s.effectiveOn.has(id));
  const summary = refineSummary({
    types: s.types,
    months: s.months,
    defaultMonths: note ? windowMonthsFor(note.volatility) : 36,
    sort: s.sort,
    regionFilter: s.regionFilter,
    oaOnly: s.oaOnly,
    showTangential: s.showTangential,
    operatorCount: s.scholarFilters.length,
    termsChanged,
    queryEdited: s.queryOverride !== null,
  });

  const toggleSection = (id: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const jumpTo = (id: string) => {
    setCollapsed((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    requestAnimationFrame(() =>
      document
        .getElementById(`ev-sec-${id}`)
        ?.scrollIntoView({ behavior: "smooth", block: "start" }),
    );
  };
  const sectionHead = (id: string, label: string, count: number) => (
    <h3 className="group-head ev-section-head-wrap">
      <button
        type="button"
        className="ev-section-head"
        aria-expanded={!collapsed.has(id)}
        aria-label={`${label}, ${count}`}
        onClick={() => toggleSection(id)}
      >
        {label} <span className="chip-count">{count}</span>
        <span className={`ev-section-chev${collapsed.has(id) ? " is-collapsed" : ""}`}>
          {IconChev}
        </span>
      </button>
    </h3>
  );

  const tierSections = s.tiers
    .map((tier) => ({
      tier,
      items: s.filteredItems.filter((item) => item.tier === tier),
    }))
    .filter((t) => t.items.length > 0);
  const jumpSections: { id: string; label: string; count: number }[] = [
    ...(s.landmarkItems.length > 0
      ? [{ id: "landmark", label: "Landmarks", count: s.landmarkItems.length }]
      : []),
    ...(s.sites.loading || s.sites.result
      ? [{ id: "sites", label: "Guideline sites", count: s.siteItems.length }]
      : []),
    ...tierSections.map((t) => ({
      id: `tier-${t.tier}`,
      label: TIER_LABEL[t.tier],
      count: t.items.length,
    })),
  ];

  const lastChecked = s.seen
    ? `Last checked ${dueLabel(new Date(s.seen.lastCheckedAt).toISOString().slice(0, 10))}`
    : note?.evidenceLastChecked
      ? `Evidence checked ${dueLabel(note.evidenceLastChecked)}`
      : "Not checked yet";
  const sourceFailed = Boolean(
    (s.result && s.result.errors.length > 0) ||
      (s.result?.enrichmentErrors && s.result.enrichmentErrors.length > 0),
  );

  const refineContent = (
    <div className="refine">
      <p className="evidence-proposal-label">Terms</p>
      <div className="chip-row" role="group" aria-label="Search terms">
        {s.conditionConcepts.map((concept) => (
          <Chip small
            key={concept.id}
            type="button"
            aria-pressed={s.effectiveOn.has(concept.id)}
            aria-label={`Term ${concept.label}`}
            onClick={() => s.toggleConcept(concept.id)}
          >
            {concept.label}
          </Chip>
        ))}
      </div>
      {s.linkConcepts.length > 0 && (
        <div className="chip-row" role="group" aria-label="Linked terms">
          {s.linkConcepts.map((concept) => (
            <Chip small
              key={concept.id}
              type="button"
              className="chip-link"
              aria-pressed={s.effectiveOn.has(concept.id)}
              aria-label={`Linked term ${concept.label}`}
              onClick={() => s.toggleConcept(concept.id)}
            >
              {IconLink}
              {concept.label}
            </Chip>
          ))}
        </div>
      )}
      {s.proposalConcepts.length > 0 && (
        <>
          <p className="evidence-proposal-label">Synonyms &amp; MeSH</p>
          <div className="chip-row" role="group" aria-label="Synonym and MeSH terms">
            {s.proposalConcepts.map((concept) => (
              <Chip small
                key={concept.id}
                type="button"
                className="chip-proposal"
                aria-pressed={s.effectiveOn.has(concept.id)}
                aria-label={`${
                  concept.kind === "mesh"
                    ? "MeSH term"
                    : concept.kind === "abbrev"
                      ? "Abbreviation"
                      : "Synonym"
                } ${concept.label}`}
                title={
                  concept.kind === "mesh"
                    ? concept.broad
                      ? "Broad MeSH descriptor — not added automatically"
                      : "MeSH descriptor"
                    : concept.kind === "abbrev"
                      ? "Abbreviation — ambiguous, not added automatically"
                      : "Synonym phrase"
                }
                onClick={() => s.toggleConcept(concept.id)}
              >
                {concept.label}
                {concept.kind === "mesh" &&
                  (concept.broad ? " [MeSH · broad]" : " [MeSH]")}
                {concept.kind === "abbrev" && " · abbrev"}
              </Chip>
            ))}
          </div>
        </>
      )}
      {s.scholarFilters.length > 0 && (
        <div className="chip-row" role="group" aria-label="Search operators">
          {s.scholarFilters.map((filter, index) => (
            <Chip small
              key={`${filter.kind}:${filter.value}:${index}`}
              type="button"
              className="chip-operator"
              aria-label={`Remove operator ${filter.label}`}
              title="Remove this operator"
              onClick={() =>
                s.setScholarFilters((prev) => prev.filter((_, i) => i !== index))
              }
            >
              {filter.label} ×
            </Chip>
          ))}
        </div>
      )}
      <label className="sr-only" htmlFor={`evidence-query-${slugify(s.title) || "topic"}`}>
        Search query
      </label>
      <TextArea
        id={`evidence-query-${slugify(s.title) || "topic"}`}
        ref={s.queryRef}
        className="evidence-query mono"
        rows={2}
        value={s.queryText}
        onChange={(e) => {
          s.setQueryOverride(e.target.value);
          s.setError(null);
        }}
        placeholder={'("condition" OR "synonym" OR "Descriptor"[MeSH]) AND ("treatment")'}
      />

      <p className="evidence-proposal-label">Type &amp; window</p>
      <div className="chip-row" role="group" aria-label="Evidence types">
        {TYPE_FILTERS.map((filter) => (
          <Chip small
            key={filter.id}
            type="button"
            aria-pressed={s.types.has(filter.id)}
            onClick={() => s.toggleType(filter.id)}
          >
            {filter.label}
          </Chip>
        ))}
        <Chip small
          type="button"
          aria-pressed={s.types.size === 0}
          onClick={() => s.setTypes(new Set())}
        >
          All types
        </Chip>
      </div>
      <div className="chip-row" role="group" aria-label="Time window">
        {WINDOWS.map((window) => (
          <Chip small
            key={window.months}
            type="button"
            aria-pressed={s.months === window.months}
            aria-label={`Last ${window.label}`}
            onClick={() => {
              s.setMonths(window.months);
              s.setWindowTouched(true);
            }}
          >
            {window.label}
          </Chip>
        ))}
      </div>

      <p className="evidence-proposal-label">Sort &amp; sources</p>
      <div className="chip-row" role="group" aria-label="Sort">
        {(
          [
            ["relevance", "Relevance"],
            ["newest", "Newest"],
            ["cited", "Most cited"],
          ] as [EvidenceSort, string][]
        ).map(([id, label]) => (
          <Chip small
            key={id}
            type="button"
            aria-pressed={s.sort === id}
            aria-label={`Sort by ${label}`}
            onClick={() => s.setSort(id)}
          >
            {label}
          </Chip>
        ))}
      </div>
      <div className="chip-row" role="group" aria-label="Region and access filters">
        {REGION_FILTERS.map((filter) => (
          <Chip small
            key={filter.id}
            type="button"
            aria-pressed={s.regionFilter === filter.id}
            aria-label={`Region filter ${filter.label}`}
            title={filter.id === "GLOBAL" ? "Global standards (GINA, GOLD, KDIGO, WHO)" : undefined}
            onClick={() => s.setRegionFilter(filter.id)}
          >
            {filter.label}
          </Chip>
        ))}
        <Chip small type="button" aria-pressed={s.oaOnly} onClick={() => s.setOaOnly(!s.oaOnly)}>
          Open access only
        </Chip>
        {s.result && s.tangentialCount > 0 && (
          <Chip small
            type="button"
            aria-pressed={s.showTangential}
            onClick={() => s.setShowTangential(!s.showTangential)}
          >
            {s.showTangential
              ? `Hide tangential (${s.tangentialCount})`
              : `Show tangential (${s.tangentialCount} hidden)`}
          </Chip>
        )}
      </div>

      {s.seeds.pmids.length > 0 && (
        <>
          <p className="evidence-proposal-label">From this note&apos;s citations</p>
          <div className="chip-row" role="group" aria-label="Seed citations from this note">
            <Chip small type="button" onClick={() => void s.loadSeedRelated("cited-by")}>
              Cited-by from note citations ({s.seeds.pmids.length})
            </Chip>
            <Chip small type="button" onClick={() => void s.loadSeedRelated("similar")}>
              Similar to note citations
            </Chip>
          </div>
        </>
      )}
      {(["cited-by", "similar"] as const).map((kind) => {
        const entry = s.related[`seeds:${kind}`];
        if (!entry) return null;
        return (
          <div key={kind} className="ev-related">
            <p className="evidence-proposal-label">
              {kind === "cited-by" ? "Cited-by" : "Similar"} — from note citations
            </p>
            {entry === "loading" ? (
              <p className="evidence-progress">Loading…</p>
            ) : typeof entry === "string" ? (
              <p className="evidence-error" role="alert">{entry}</p>
            ) : entry.length === 0 ? (
              <p className="evidence-progress">Nothing found.</p>
            ) : (
              entry.map((item) => (
                <EvidenceItem key={item.key} {...itemProps} item={item} nested />
              ))
            )}
          </div>
        );
      })}

      {s.groups.length > 0 && (
        <>
          <p className="evidence-proposal-label">Also check</p>
          <p className="evidence-lane">
            {humanLaneLinks(s.groups).map((link) => (
              <a key={link.label} href={link.url} target="_blank" rel="noopener">
                {link.label} {IconExt}
              </a>
            ))}
          </p>
        </>
      )}

      <details className="evidence-queries">
        <summary>Queries</summary>
        {(s.result?.operatorNotes ?? s.scholarParse.warnings).map((noteText) => (
          <p key={noteText}>{noteText}</p>
        ))}
        {s.result
          ? s.result.attempts.map((attempt) => (
              <div key={attempt.step}>
                <p>
                  <strong>
                    Step {attempt.step} — {attempt.label} ({attempt.shown} shown)
                  </strong>
                </p>
                {attempt.pubmedQueries.map((query, index) => (
                  <p className="mono" key={index}>
                    PubMed: {query}
                    {attempt.pubmedTranslations[index] && (
                      <>
                        <br />
                        PubMed read it as: {attempt.pubmedTranslations[index]}
                      </>
                    )}
                  </p>
                ))}
                {(attempt.europePmcQueries ?? [attempt.europePmcQuery]).map((q, i) => (
                  <p className="mono" key={i}>Europe PMC: {q}</p>
                ))}
              </div>
            ))
          : (s.typeList.length ? s.typeList : [null]).map((type) => (
              <p className="mono" key={type ?? "all"}>
                PubMed
                {type
                  ? ` · ${TYPE_FILTERS.find((filter) => filter.id === type)?.label}`
                  : ""}
                : {buildPubmedQuery(s.groups, type ? [type] : [], s.fromDate, s.scholarFilters)}
              </p>
            ))}
        {!s.result &&
          (s.typeList.length ? s.typeList : [null]).map((type) => (
            <p className="mono" key={`epmc-${type ?? "all"}`}>
              Europe PMC: {buildEuropePmcQuery(s.groups, type ? [type] : [], s.fromDate, s.scholarFilters)}
            </p>
          ))}
        {s.result?.openAlexQuery && (
          <p className="mono">OpenAlex: {s.result.openAlexQuery}</p>
        )}
        <p className="mono">
          MAGICapp: https://api.magicapp.org/api/v2/guidelines (public list, filtered on-device)
        </p>
        <p className="mono">
          Guideline sites (Tavily): POST https://api.tavily.com/search
          {s.sites.result
            ? ` · query: ${s.sites.result.query} · domains: ${s.sites.result.domains.join(", ")}`
            : ` · query: ${guidelineSitesQuery(s.groups) || "(none)"} · domain-restricted to HK/Global/UK/US/AUS/EU guideline sites`}
          {" "}· search terms go to Tavily; no AI answer requested.
        </p>
        <SettingsFields
          tavilyKey={s.tavilyKey}
          onTavilyKey={s.setTavilyKey}
          openAlexKey={s.openAlexKey}
          onOpenAlexKey={s.setOpenAlexKey}
        />
        <label className="evidence-email">
          Email for PubMed (optional)
          <TextField
            type="email"
            value={s.email}
            autoComplete="email"
            placeholder="you@example.com"
            onChange={(e) => {
              s.setEmail(e.target.value);
              try {
                storageSet(EVIDENCE_EMAIL_KEY, e.target.value);
              } catch {
                // Device storage unavailable; email stays for this session.
              }
            }}
          />
        </label>
      </details>

      <div className="refine-foot">
        <Button
          variant="primary"
          type="button"
          className="evidence-search"
          disabled={(!s.groups.length && !s.scholarFilters.length) || s.searching}
          onClick={() => {
            setRefineOpen(false);
            void s.runSearch(true);
          }}
        >
          {IconSearch}
          {s.searching ? "Searching…" : s.result ? "Search again" : "Search"}
        </Button>
      </div>
    </div>
  );

  return (
    <div className="evidence">
      <div className="evidence-head">
        <p className="evidence-head-summary">
          {note && <span className="evidence-context">{note.title} · </span>}
          {summary.label}
        </p>
        {!desktopRail && (
          <Button
            type="button"
            className="refine-btn"
            aria-haspopup="dialog"
            aria-expanded={refineOpen}
            aria-label={`Refine search: ${summary.label}${summary.nonDefault ? " (filters changed)" : ""}`}
            onClick={() => setRefineOpen(true)}
          >
            Refine
            {summary.nonDefault && <span className="refine-dot" aria-hidden="true" />}
          </Button>
        )}
      </div>
      {desktopRail && filterSlot
        ? createPortal(
            <div className="evidence-rail" aria-label="Evidence filters">
              {refineContent}
            </div>,
            filterSlot,
          )
        : null}
      <div className="evidence-layout">
        <div className="evidence-results">
          {s.pendingConfirm && (
            <div className="evidence-error ev-confirm" role="alert">
              <span>
                <strong>{s.pendingConfirm.label}.</strong> {s.pendingConfirm.item.title} —{" "}
                {s.pendingConfirm.action === "cite" ? "cite" : "save"} anyway?
              </span>
              <Chip small
                type="button"
                onClick={() => {
                  const pending = s.pendingConfirm;
                  if (!pending) return;
                  s.setPendingConfirm(null);
                  if (pending.action === "save") void s.doSaveItem(pending.item);
                  else void s.doCiteItem(pending.item);
                }}
              >
                Confirm
              </Chip>
              <Chip small type="button" onClick={() => s.setPendingConfirm(null)}>
                Cancel
              </Chip>
            </div>
          )}
          {s.searching && s.searchingLabel && (
            <p className="evidence-progress" role="status" aria-live="polite">
              {s.searchingLabel}
            </p>
          )}
          {s.result && s.resultStale && !s.searching && (
            <p className="evidence-stale" role="status">
              Query or filters changed since this search —{" "}
              {desktopRail ? (
                "tap Search again in the left panel to update the results below."
              ) : (
                <>
                  open{" "}
                  <Button variant="text" type="button" onClick={() => setRefineOpen(true)}>
                    Refine
                  </Button>{" "}
                  and tap Search again to update the results below.
                </>
              )}
            </p>
          )}
          {s.error && (
            <div className="evidence-error" role="alert">
              <span>{s.error}</span>
              <Button variant="text"
                type="button"
                disabled={s.searching}
                onClick={() => void s.runSearch(true)}
              >
                Retry
              </Button>
            </div>
          )}

          <details className="evidence-summary">
            <summary>
              {s.result
                ? `${s.filteredItems.length} shown${s.newCount > 0 ? ` · ${s.newCount} new` : ""} · ${lastChecked}`
                : lastChecked}
              {s.result?.fromCache &&
                ` · cached ${ageLabel(new Date(s.result.fetchedAt).toISOString())}`}
              {sourceFailed && " · some sources failed"}
              {s.result?.updating && " · updating…"}
            </summary>
            {s.result && s.result.errors.length > 0 && (
              <p className="evidence-error" role="alert">
                {s.result.errors.join(" ")}
              </p>
            )}
            {s.result?.enrichmentErrors && s.result.enrichmentErrors.length > 0 && (
              <p className="evidence-error" role="alert">
                {s.result.enrichmentErrors.join(" ")}
              </p>
            )}
            {s.result && s.result.step > 1 && (
              <div className="evidence-widen" role="status">
                <p>
                  <strong>Widened search (step {s.result.step} of 4).</strong>{" "}
                  {s.result.attempts
                    .map((attempt) => `${attempt.label}: ${attempt.shown} shown`)
                    .join(" · ")}
                  .
                </p>
                {s.result.expansionLabels.length > 0 && (
                  <p>
                    Added terms: {s.result.expansionLabels.join(", ")}. They are in
                    Refine — switch any chip off and search again to undo.
                  </p>
                )}
                {s.result.step >= 3 && (
                  <p>
                    Title words were also matched separately in title/abstract
                    (shown as [all words] in the query).
                  </p>
                )}
                {s.result.step >= 4 && (
                  <p>
                    {s.result.typesDropped && "Type filter dropped. "}
                    {s.result.dateWidened && "Window widened to 10 years."}
                  </p>
                )}
              </div>
            )}
            {s.result && (
              <p className="evidence-counts">
                {s.filteredItems.length} shown
                {` · ${s.result.items.filter((i) => i.centralityBand === "on-topic").length} on-topic`}
                {s.tangentialCount > 0 && !s.showTangential &&
                  ` · ${s.tangentialCount} tangential hidden`}
                {s.result.pubmedTypeCounts.some((count) => count !== null) &&
                  ` · PubMed ${s.result.pubmedTypeCounts
                    .map((count, index) => {
                      if (count === null) return null;
                      const type = s.result?.searchedTypes[index];
                      const label = type
                        ? TYPE_FILTERS.find((filter) => filter.id === type)?.label.toLowerCase()
                        : null;
                      return label
                        ? `${count.toLocaleString()} ${label}`
                        : count.toLocaleString();
                    })
                    .filter(Boolean)
                    .join(" + ")}`}
                {s.result.europePmcCount !== null &&
                  ` · Europe PMC ${s.result.europePmcCount.toLocaleString()}`}
                {s.result.droppedCount > 0 &&
                  ` · ${s.result.droppedCount} no-match dropped`}
                {s.result.magicCount !== null && s.result.magicCount !== undefined &&
                  ` · MAGICapp list ${s.result.magicCount}${s.result.magicCachedAt ? ` (refreshed ${dueLabel(new Date(s.result.magicCachedAt).toISOString().slice(0, 10))})` : ""}`}
                {s.result.guidelineFromDate && s.result.guidelineFromDate < s.result.searchedFromDate &&
                  ` · guidelines since ${s.result.guidelineFromDate.slice(0, 4)} (landmarks)`}
              </p>
            )}
            {s.result && s.result.items.length > 0 && (
              <Button variant="text" type="button" className="evidence-mark" onClick={() => void s.markAllSeen()}>
                Mark seen
              </Button>
            )}
          </details>

          {jumpSections.length > 0 && (s.result || s.landmarkItems.length > 0) && (
            <div className="chip-row ev-jump" role="group" aria-label="Jump to section">
              {jumpSections.map((section) => (
                <Chip small
                  key={section.id}
                  type="button"
                  aria-label={`Jump to ${section.label}, ${section.count}`}
                  onClick={() => jumpTo(section.id)}
                >
                  {section.label} <span className="chip-count">{section.count}</span>
                </Chip>
              ))}
            </div>
          )}

          {s.result && s.result.items.length < 5 && !s.searching && (
            <div className="evidence-zero">
              <p>
                {s.result.items.length === 0
                  ? "Nothing found. "
                  : `Only ${s.result.items.length} found. `}
                {s.result.attempts.length > 1
                  ? `Tried ${s.result.attempts
                      .map((attempt) => attempt.label.toLowerCase())
                      .join(", then ")} — the literature may use a different name for this topic, or there may be no recent guideline or review.`
                  : "The literature may use a different name for this topic — try a synonym or MeSH chip in Refine, or edit the query."}
              </p>
              <div className="evidence-zero-actions">
                {s.abbrevProposals.length > 0 && (
                  <Chip small
                    type="button"
                    onClick={() =>
                      void s.runSearch(true, { includeAbbreviations: true })
                    }
                  >
                    Include abbreviation
                    {s.abbrevProposals.length > 1 ? "s" : ""} (
                    {s.abbrevProposals.map((p) => p.label).join(", ")}) &amp; search
                  </Chip>
                )}
                {s.canWidenFurther && (
                  <Chip small
                    type="button"
                    onClick={() =>
                      void s.runSearch(true, { types: [], months: 120 })
                    }
                  >
                    All types, last 10 years
                  </Chip>
                )}
                <Chip small
                  type="button"
                  onClick={() => {
                    if (!desktopRail) setRefineOpen(true);
                    window.setTimeout(() => {
                      s.queryRef.current?.scrollIntoView({
                        behavior: "smooth",
                        block: "center",
                      });
                      s.queryRef.current?.focus();
                    }, 60);
                  }}
                >
                  Edit query
                </Chip>
              </div>
            </div>
          )}

          {s.landmarkItems.length > 0 && (
            <section id="ev-sec-landmark" className="ev-section" aria-label="Landmark guidelines">
              {sectionHead("landmark", "Landmark guidelines", s.landmarkItems.length)}
              {!collapsed.has("landmark") && (
                <>
                  <p className="evidence-counts ev-section-note">
                    Curated for this topic · HK &gt; Global &gt; UK/US &gt; AUS &gt; EU ·
                    links verified {dueLabel(s.landmarkItems[0]?.verifiedOn ?? "")}
                    {!s.landmarkHasHk &&
                      " · No HK guideline for this topic — HK has no comprehensive guideline library."}
                  </p>
                  <div className="ev-list">
                    {s.landmarkItems.map((item) => (
                      <EvidenceItem key={item.key} {...itemProps} item={item} />
                    ))}
                  </div>
                </>
              )}
            </section>
          )}

          {(s.sites.loading || s.sites.result) && (
            <section id="ev-sec-sites" className="ev-section" aria-label="Guideline sites">
              {sectionHead("sites", "Guideline sites", s.siteItems.length)}
              {!collapsed.has("sites") && (
                <>
                  <p className="evidence-counts ev-section-note">
                    Domain-restricted web search (Tavily) across HK, Global,
                    UK/US, AUS and EU guideline sites · HK &gt; Global &gt;
                    UK/US &gt; AUS &gt; EU · search terms only, no AI answer
                    {s.sites.result?.fromCache ? " · cached" : ""}
                  </p>
                  {s.sites.loading && (
                    <p className="evidence-progress" role="status">
                      Checking guideline sites…
                    </p>
                  )}
                  {s.sites.result?.error && (
                    <p className="evidence-error" role="alert">{s.sites.result.error}</p>
                  )}
                  {s.sites.result && !s.sites.result.error && s.siteItems.length === 0 && (
                    <p className="evidence-progress">
                      No guideline-site results for this query — try Also check in Refine.
                    </p>
                  )}
                  <div className="ev-list">
                    {(s.showAllSites ? s.siteItems : s.siteItems.slice(0, 8)).map((item) => (
                      <EvidenceItem key={item.key} {...itemProps} item={item} />
                    ))}
                  </div>
                  {s.siteItems.length > 8 && !s.showAllSites && (
                    <Button variant="text"
                      type="button"
                      onClick={() => s.setShowAllSites(true)}
                    >
                      Show all {s.siteItems.length} guideline sites
                    </Button>
                  )}
                </>
              )}
            </section>
          )}

          {tierSections.map(({ tier, items: tierItems }) => {
            const visibleItems = s.showAllTiers.has(tier)
              ? tierItems
              : tierItems.slice(0, 10);
            const id = `tier-${tier}`;
            return (
              <section key={tier} id={`ev-sec-${id}`} className="ev-section" aria-label={TIER_LABEL[tier]}>
                {sectionHead(id, TIER_LABEL[tier], tierItems.length)}
                {!collapsed.has(id) && (
                  <>
                    <div className="ev-list">
                      {visibleItems.map((item) => (
                        <EvidenceItem key={item.key} {...itemProps} item={item} />
                      ))}
                    </div>
                    {tierItems.length > 10 && !s.showAllTiers.has(tier) && (
                      <Button variant="text"
                        type="button"
                        onClick={() =>
                          s.setShowAllTiers((prev) => new Set(prev).add(tier))
                        }
                      >
                        Show all {tierItems.length} {TIER_LABEL[tier].toLowerCase()}
                      </Button>
                    )}
                  </>
                )}
              </section>
            );
          })}
        </div>
      </div>

      {refineOpen && !desktopRail && (
        <Sheet label="Refine search" onClose={() => setRefineOpen(false)}>
          <div className="refine-sheet-head">
            <h2 className="refine-sheet-title">Refine</h2>
            <Button variant="text" type="button" onClick={() => setRefineOpen(false)}>
              Close
            </Button>
          </div>
          {refineContent}
        </Sheet>
      )}
      {/* Per-note Evidence (sidebar section): the basket is the
          sidebar section below, so no strip over/under the note.
          The global Evidence tab keeps its inline strip. */}
      {!note && (
        <BasketBar
          allNotes={allNotes}
          fixedNote={null}
          targetSlug={s.citeNoteSlug}
          onTargetSlug={s.setCiteNoteSlug}
          github={github}
          onNotice={onNotice}
          above="tab"
        />
      )}
    </div>
  );
}
