/* Slim evidence card (declutter pass): title, one meta line, at most
 * two priority badges, snippet, and visible actions — Pick, Cite
 * (audit P1-18: not hidden behind overflow), a Why/Abstract
 * disclosure, and a ••• overflow sheet holding copy formats, save,
 * related and source links. */
import { type EvidenceItem, type SeenRecord, regionBadgeLabel, regionForItem } from "../../evidence";
import { type DisplayNote } from "../../app/types";
import { IconCheck, IconDots, IconExt } from "../../ui/icons";
import { Badge, Button, Chip, IconButton, Select, Sheet } from "../../ui/primitives";
import { evidenceDateLabel, evidenceTypeLabel, useBasket } from "./basket";
import { useState } from "react";


export interface EvidenceItemProps {
  item: EvidenceItem;
  nested?: boolean;
  seen: SeenRecord | null;
  seenIds: ReadonlySet<string>;
  expandedKey: string | null;
  setExpandedKey: (key: string | null) => void;
  basket: ReturnType<typeof useBasket>;
  copiedKey: string | null;
  copyCitation: (item: EvidenceItem, format: "vancouver" | "obsidian" | "bibtex") => Promise<void>;
  citingKey: string | null;
  gatedAction: (item: EvidenceItem, action: "save" | "cite") => Promise<void>;
  savedKeys: ReadonlySet<string>;
  savingKey: string | null;
  loadRelated: (item: EvidenceItem, kind: "cited-by" | "similar") => Promise<void>;
  related: Record<string, EvidenceItem[] | "loading" | string>;
  /** Free-text search only: shared cite-target picker state. Null
   *  per-note, where cite defaults to the open note. */
  citePicker?: {
    allNotes: DisplayNote[];
    slug: string;
    onSlug: (slug: string) => void;
  } | null;
}

interface CardBadge {
  label: string;
  className?: string;
}

/** Priority order: retraction/correction first, then New/region;
 *  everything else waits behind the Why disclosure. */
export function cardBadges(item: EvidenceItem, isNew: boolean): CardBadge[] {
  const badges: CardBadge[] = [];
  if (item.retracted)
    badges.push({ label: "Retracted", className: "ev-badge-retracted" });
  else if (item.correctionFlag)
    badges.push({ label: item.correctionFlag, className: "ev-badge-retracted" });
  if (isNew) badges.push({ label: "New", className: "ev-badge-new" });
  if (item.tier === 1 && regionBadgeLabel(item))
    badges.push({ label: regionBadgeLabel(item) ?? "", className: "ev-badge-region" });
  if (item.landmark) badges.push({ label: "Landmark" });
  if (
    item.tier === 1 &&
    item.year &&
    new Date().getFullYear() - Number(item.year) > 5 &&
    (item.region ?? regionForItem(item)) !== "HK"
  )
    badges.push({ label: "Check for update" });
  for (const badge of item.why ?? [])
    if (badge !== "AU source") badges.push({ label: badge });
  const type = evidenceTypeLabel(item);
  if (type) badges.push({ label: type });
  return badges;
}

export function EvidenceItem(props: EvidenceItemProps) {
  const { item, nested = false, seen, seenIds, expandedKey, setExpandedKey, basket, copiedKey, copyCitation, citingKey, gatedAction, savedKeys, savingKey, loadRelated, related, citePicker } = props;
  const [menuOpen, setMenuOpen] = useState(false);
  const [copyOpen, setCopyOpen] = useState(false);
  const isNew = Boolean(seen) && !item.registry && !seenIds.has(item.key);
  const expanded = expandedKey === item.key;
  const picked = basket.has(item.key);
  const badges = cardBadges(item, isNew);
  const visibleBadges = badges.slice(0, 2);
  const hiddenBadges = badges.slice(2);
  const hasDisclosure = hiddenBadges.length > 0 || Boolean(item.abstract);
  const disclosureLabel =
    hiddenBadges.length > 0 && item.abstract
      ? "Why · Abstract"
      : item.abstract
        ? "Abstract"
        : "Why";
  const newerEdition =
    !nested &&
    item.pmid &&
    item.tier === 1 &&
    item.year &&
    new Date().getFullYear() - Number(item.year) > 5;
  const closeMenu = () => {
    setMenuOpen(false);
    setCopyOpen(false);
  };
  return (
    <article key={item.key} className={`ev-item${nested ? " ev-item-nested" : ""}`}>
      <div className="ev-item-main">
        <a className="ev-title" href={item.url} target="_blank" rel="noopener">
          {item.title} {IconExt}
        </a>
        <p className="ev-meta">
          {[item.journal, evidenceDateLabel(item), item.authors]
            .filter(Boolean)
            .join(" · ")}
        </p>
        {visibleBadges.length > 0 && (
          <p className="ev-badges">
            {visibleBadges.map((badge) => (
              <Badge key={badge.label} className={badge.className}>
                {badge.label}
              </Badge>
            ))}
          </p>
        )}
        {item.snippet && <p className="ev-abstract ev-snippet">{item.snippet}</p>}
        {expanded && (
          <>
            {(hiddenBadges.length > 0 || item.sources.length > 0) && (
              <p className="ev-badges ev-why">
                {hiddenBadges.map((badge) => (
                  <Badge key={badge.label} className={badge.className}>
                    {badge.label}
                  </Badge>
                ))}
                <span className="ev-source">{item.sources.join(" + ")}</span>
              </p>
            )}
            {item.abstract && <p className="ev-abstract">{item.abstract}</p>}
          </>
        )}
        <div className="ev-actions">
          <Chip
            type="button"
            className="ev-pick"
            aria-pressed={picked}
            aria-label={`${picked ? "Picked, tap to remove" : "Pick"}: ${item.title}`}
            onClick={() => basket.toggle(item)}
          >
            {picked ? <>{IconCheck} Picked</> : "Pick"}
          </Chip>
          {/* Cite visible, not only in overflow. With no target note
              picked yet it opens the menu, where the picker lives,
              instead of erroring after the fact. */}
          <Chip
            type="button"
            className="ev-cite"
            disabled={citingKey === item.key}
            aria-label={
              citePicker && !citePicker.slug
                ? `Cite in note, pick a note first: ${item.title}`
                : `Cite in note: ${item.title}`
            }
            onClick={() => {
              if (citePicker && !citePicker.slug) setMenuOpen(true);
              else void gatedAction(item, "cite");
            }}
          >
            {citingKey === item.key
              ? "Opening PR…"
              : citePicker && !citePicker.slug
                ? "Cite…"
                : "Cite"}
          </Chip>
          {hasDisclosure && (
            <Button
              variant="text"
              quiet
              type="button"
              className="ev-abstract-toggle"
              aria-expanded={expanded}
              aria-label={`${expanded ? "Hide" : "Show"} ${disclosureLabel.toLowerCase()}: ${item.title}`}
              onClick={() => setExpandedKey(expanded ? null : item.key)}
            >
              {expanded ? "Hide" : disclosureLabel}
            </Button>
          )}
          <IconButton
            type="button"
            className="ev-overflow-btn"
            aria-label={`More actions: ${item.title}`}
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(true)}
          >
            {IconDots}
          </IconButton>
        </div>
        {!nested && (item.versions?.length ?? 0) > 0 && (
          <details className="ev-related">
            <summary>
              Earlier versions ({item.versions?.length}) — same guideline
            </summary>
            {(item.versions ?? []).map((sub) => (
              <EvidenceItem key={sub.key} {...props} item={sub} nested />
            ))}
          </details>
        )}
        {!nested &&
          (["cited-by", "similar"] as const).map((kind) => {
            const entry = related[`${item.key}:${kind}`];
            if (!entry) return null;
            return (
              <div key={kind} className="ev-related">
                <p className="evidence-proposal-label">
                  {kind === "cited-by" ? "Cited by" : "Similar"}
                </p>
                {entry === "loading" ? (
                  <p className="evidence-progress">Loading…</p>
                ) : typeof entry === "string" ? (
                  <p className="evidence-error" role="alert">{entry}</p>
                ) : entry.length === 0 ? (
                  <p className="evidence-progress">Nothing found.</p>
                ) : (
                  entry.map((sub) => (
                    <EvidenceItem key={sub.key} {...props} item={sub} nested />
                  ))
                )}
              </div>
            );
          })}
      </div>
      {menuOpen && (
        <Sheet variant="menu" label={`Actions — ${item.title}`} title={item.title} onClose={closeMenu}>
          <div className="ev-menu">
            <button
              type="button"
              className="ev-menu-row"
              aria-expanded={copyOpen}
              onClick={() => setCopyOpen(!copyOpen)}
            >
              Copy citation
              <span className="ev-menu-hint">{copyOpen ? "▾" : "›"}</span>
            </button>
            {copyOpen && (
              <div className="ev-menu-sub" role="group" aria-label="Copy format">
                {(
                  [
                    ["vancouver", "Vancouver"],
                    ["obsidian", "Obsidian ref"],
                    ["bibtex", "BibTeX"],
                  ] as const
                ).map(([format, label]) => (
                  <button
                    key={format}
                    type="button"
                    className="ev-menu-row"
                    aria-label={`Copy ${label} citation: ${item.title}`}
                    onClick={() => void copyCitation(item, format)}
                  >
                    {label}
                    {copiedKey === `${item.key}:${format}` && (
                      <span className="ev-menu-hint">Copied ✓</span>
                    )}
                  </button>
                ))}
              </div>
            )}
            {citePicker && (
              <label className="evidence-cite-picker ev-menu-picker">
                Cite into
                <Select
                  aria-label="Note to cite into"
                  value={citePicker.slug}
                  onChange={(e) => citePicker.onSlug(e.target.value)}
                >
                  <option value="">Pick a vault note…</option>
                  {citePicker.allNotes
                    .slice()
                    .sort((a, b) => a.title.localeCompare(b.title))
                    .map((n) => (
                      <option key={n.slug} value={n.slug}>
                        {n.title}
                      </option>
                    ))}
                </Select>
              </label>
            )}
            <button
              type="button"
              className="ev-menu-row"
              disabled={citingKey === item.key}
              aria-label={`Cite in note: ${item.title}`}
              onClick={() => {
                closeMenu();
                void gatedAction(item, "cite");
              }}
            >
              {citingKey === item.key ? "Opening PR…" : "Cite in note"}
            </button>
            <button
              type="button"
              className="ev-menu-row"
              disabled={savedKeys.has(item.key) || savingKey === item.key}
              aria-label={`Save to Inbox: ${item.title}`}
              onClick={() => {
                closeMenu();
                void gatedAction(item, "save");
              }}
            >
              {savedKeys.has(item.key)
                ? "Saved to Inbox ✓"
                : savingKey === item.key
                  ? "Saving…"
                  : "Save to Inbox"}
            </button>
            {!nested && item.pmid && (
              <>
                <button
                  type="button"
                  className="ev-menu-row"
                  aria-label={`Cited by: ${item.title}`}
                  onClick={() => {
                    closeMenu();
                    void loadRelated(item, "cited-by");
                  }}
                >
                  Cited by
                </button>
                <button
                  type="button"
                  className="ev-menu-row"
                  aria-label={`Similar to: ${item.title}`}
                  onClick={() => {
                    closeMenu();
                    void loadRelated(item, "similar");
                  }}
                >
                  Similar
                </button>
                {newerEdition && (
                  <button
                    type="button"
                    className="ev-menu-row"
                    aria-label={`Check for newer edition: ${item.title}`}
                    onClick={() => {
                      closeMenu();
                      void loadRelated(item, "cited-by");
                    }}
                  >
                    Newer edition?
                  </button>
                )}
              </>
            )}
            {(item.pmid || item.doi || item.oaUrl) && (
              <div className="ev-menu-links" role="group" aria-label="Source links">
                {item.pmid && (
                  <a href={`https://pubmed.ncbi.nlm.nih.gov/${item.pmid}/`} target="_blank" rel="noopener">
                    PubMed {IconExt}
                  </a>
                )}
                {item.doi && (
                  <a href={`https://doi.org/${item.doi}`} target="_blank" rel="noopener">
                    DOI {IconExt}
                  </a>
                )}
                {item.pmid && (
                  <a href={`https://europepmc.org/article/MED/${item.pmid}`} target="_blank" rel="noopener">
                    Europe PMC {IconExt}
                  </a>
                )}
                {item.oaUrl && (
                  <a href={item.oaUrl} target="_blank" rel="noopener">
                    {item.oaVersion ?? "Open access copy"} {IconExt}
                  </a>
                )}
              </div>
            )}
          </div>
        </Sheet>
      )}
    </article>
  );
}
