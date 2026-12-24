/* Moved verbatim from App.tsx (refactor Pass 2): lines 3117-3368. */
import "./evidence.css";
import { storageGet, storageSet } from "../../storage";
import { type CaptureInput, type CaptureResult, type DisplayNote, type Notice } from "../../app/types";
import { parseScholarQuery, removeScholarFilter } from "../../evidence/query";

import type { GithubConnection } from "../../github/base";

import { landmarkTopics } from "../../evidence/data/landmarks";
import { IconSearch } from "../../ui/icons";
import { Button, Chip, SegmentedToggle, TextField } from "../../ui/primitives";
import { BasketBar } from "./basket";
import { RECENT_SEARCHES_KEY } from "./constants";
import { EvidenceView } from "./evidence-view";
import { type CitableNote } from "../capture/capture";
import { CitedSources } from "../capture/cited-sources";
import { EvidenceInbox } from "./evidence-inbox";
import { CorpusBrowser } from "../evidence-corpus/corpus";
import { DocumentsPanel } from "./documents-panel";
import { useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

export function EvidenceHome({
  notes,
  github,
  onCapture,
  onNotice,
  citable,
  onOpenNote,
  filterSlot,
}: {
  notes: DisplayNote[];
  github: GithubConnection | null;
  onCapture: (input: CaptureInput) => Promise<CaptureResult>;
  onNotice: (notice: Notice) => void;
  /** Loaded note bodies for the derived cited-sources scan. */
  citable: CitableNote[];
  onOpenNote: (slug: string) => void;
  /** Left-sidebar slot: query + filters live there on desktop/tablet. */
  filterSlot?: HTMLElement | null;
}) {
  const [draft, setDraft] = useState("");
  const [homeTab, setHomeTab] = useState<"topics" | "inbox" | "documents" | "cited">("topics");
  const [topic, setTopic] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const [recent, setRecent] = useState<string[]>(() => {
    try {
      const raw = storageGet(RECENT_SEARCHES_KEY);
      return raw ? (JSON.parse(raw) as string[]).slice(0, 10) : [];
    } catch {
      return [];
    }
  });
  const [showAllRecent, setShowAllRecent] = useState(false);
  const [showAllVault, setShowAllVault] = useState(false);
  const [acOpen, setAcOpen] = useState(false);
  const [acIndex, setAcIndex] = useState(-1);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const parsedDraft = useMemo(() => parseScholarQuery(draft), [draft]);

  // Autocomplete pool: vault titles + landmark registry topics +
  // recent searches. On-device only; nothing is sent per keystroke.
  // Pool rebuilt only when its sources change, not per keystroke.
  const autocompletePool = useMemo(
    () => [
      ...recent.map((text) => ({ text, source: "Recent" })),
      ...[...new Set(notes.map((n) => n.title))].map((text) => ({
        text,
        source: "Vault",
      })),
      ...landmarkTopics().map((text) => ({ text, source: "Topic" })),
    ],
    [notes, recent],
  );
  const autocomplete = useMemo(() => {
    const q = draft.trim().toLowerCase();
    if (q.length < 2) return [];
    const pool = autocompletePool;
    const seen = new Set<string>();
    const scored: { text: string; source: string; rank: number }[] = [];
    for (const entry of pool) {
      const key = entry.text.toLowerCase();
      if (seen.has(key) || key === q) continue;
      seen.add(key);
      const rank = key.startsWith(q) ? 0 : key.includes(q) ? 1 : -1;
      if (rank >= 0) scored.push({ ...entry, rank });
    }
    return scored
      .sort((a, b) => a.rank - b.rank || a.text.localeCompare(b.text))
      .slice(0, 8);
  }, [draft, autocompletePool]);

  const suggestions = useMemo(() => {
    const pool = notes
      .filter((n) => n.noteType === "condition" || n.noteType === "presentation")
      .map((n) => n.title);
    return [...new Set(pool)].slice(0, 12);
  }, [notes]);

  const submit = (value: string) => {
    const clean = value.trim();
    if (!clean) return;
    setAcOpen(false);
    setTopic(clean);
    setDraft(clean);
    setNonce((n) => n + 1);
    setRecent((prev) => {
      const next = [clean, ...prev.filter((r) => r.toLowerCase() !== clean.toLowerCase())].slice(0, 10);
      try {
        storageSet(RECENT_SEARCHES_KEY, JSON.stringify(next));
      } catch { /* device storage unavailable */ }
      return next;
    });
    requestAnimationFrame(() => window.scrollTo({ top: 0 }));
  };

  const pickAutocomplete = (text: string) => {
    // Tap fills the query; Search runs it.
    setDraft(text);
    setAcOpen(false);
    setAcIndex(-1);
    inputRef.current?.focus();
  };

  const searchPane = (
    <div className="evidence-search-pane">
      <form
        className="evidence-home-form"
        onSubmit={(e) => {
          e.preventDefault();
          const picked = acOpen ? autocomplete[acIndex] : undefined;
          if (picked) pickAutocomplete(picked.text);
          else submit(draft);
        }}
      >
        <label className="sr-only" htmlFor="evidence-home-query">
          Search guidelines and research
        </label>
        <div className="evidence-ac">
          <TextField
            id="evidence-home-query"
            ref={inputRef}
            type="search"
            role="combobox"
            aria-expanded={acOpen && autocomplete.length > 0}
            aria-controls="evidence-autocomplete"
            aria-activedescendant={
              acOpen && acIndex >= 0 ? `evidence-ac-${acIndex}` : undefined
            }
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              setAcOpen(true);
              setAcIndex(-1);
            }}
            onFocus={() => setAcOpen(true)}
            onBlur={() => window.setTimeout(() => setAcOpen(false), 150)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown" && autocomplete.length) {
                e.preventDefault();
                setAcOpen(true);
                setAcIndex((i) => Math.min(i + 1, autocomplete.length - 1));
              } else if (e.key === "ArrowUp" && autocomplete.length) {
                e.preventDefault();
                setAcIndex((i) => Math.max(i - 1, -1));
              } else if (e.key === "Escape") {
                setAcOpen(false);
                setAcIndex(-1);
              }
            }}
            placeholder="Search guidelines & research…"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="search"
          />
          {acOpen && autocomplete.length > 0 && (
            <ul
              className="evidence-ac-list"
              id="evidence-autocomplete"
              role="listbox"
              aria-label="Search suggestions"
            >
              {autocomplete.map((entry, index) => (
                <li
                  key={`${entry.source}:${entry.text}`}
                  id={`evidence-ac-${index}`}
                  role="option"
                  aria-selected={index === acIndex}
                  className={index === acIndex ? "evidence-ac-active" : undefined}
                >
                  <button
                    type="button"
                    aria-label={`Suggestion ${entry.text} (${entry.source})`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => pickAutocomplete(entry.text)}
                  >
                    <span>{entry.text}</span>
                    <span className="evidence-ac-source">{entry.source}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <Button variant="primary" type="submit" disabled={!draft.trim()}>
          {IconSearch} Search
        </Button>
      </form>
      {parsedDraft.filters.length > 0 && (
        <div className="chip-row" role="group" aria-label="Search operators">
          {parsedDraft.filters.map((filter, index) => (
            <Chip small
              key={`${filter.kind}:${filter.value}:${index}`}
              type="button"
              className="chip-operator"
              aria-label={`Remove operator ${filter.label}`}
              title="Remove this operator"
              onClick={() => setDraft(removeScholarFilter(draft, index))}
            >
              {filter.label} ×
            </Chip>
          ))}
        </div>
      )}
      {parsedDraft.warnings.length > 0 && (
        <p className="evidence-counts" role="status">
          {parsedDraft.warnings.join(" ")}
        </p>
      )}
      {!topic && recent.length > 0 && (
        <>
          <p className="evidence-proposal-label">Recent</p>
          <div
            className={`chip-row${showAllRecent ? " chip-row--wrap" : ""}`}
            role="group"
            aria-label="Recent searches"
          >
            {(showAllRecent ? recent : recent.slice(0, 4)).map((r) => (
              <Chip small key={r} type="button" onClick={() => submit(r)}>
                {r}
              </Chip>
            ))}
            {recent.length > 4 && (
              <Chip
                small
                type="button"
                aria-expanded={showAllRecent}
                onClick={() => setShowAllRecent(!showAllRecent)}
              >
                {showAllRecent ? "Show less" : `Show more (${recent.length - 4})`}
              </Chip>
            )}
          </div>
        </>
      )}
      {!topic && suggestions.length > 0 && (
        <>
          <p className="evidence-proposal-label">From your vault</p>
          <div
            className={`chip-row${showAllVault ? " chip-row--wrap" : ""}`}
            role="group"
            aria-label="Vault topic suggestions"
          >
            {(showAllVault ? suggestions : suggestions.slice(0, 5)).map((t) => (
              <Chip small key={t} type="button" onClick={() => submit(t)}>
                {t}
              </Chip>
            ))}
            {suggestions.length > 5 && (
              <Chip
                small
                type="button"
                aria-expanded={showAllVault}
                onClick={() => setShowAllVault(!showAllVault)}
              >
                {showAllVault ? "Show less" : `Show more (${suggestions.length - 5})`}
              </Chip>
            )}
          </div>
        </>
      )}
    </div>
  );
  return (
    <section className="evidence-home" aria-label="Evidence search">
      {(topic || homeTab !== "topics") && (filterSlot ? createPortal(searchPane, filterSlot) : searchPane)}
      {!topic && homeTab !== "topics" && (
        <BasketBar
          allNotes={notes}
          fixedNote={null}
          github={github}
          onNotice={onNotice}
          above="tab"
        />
      )}
      {!topic && homeTab !== "topics" && filterSlot && (
        <p className="evidence-main-hint">
          Search in the left panel — guidelines and research appear here,
          HK &gt; Global &gt; UK/US &gt; AUS &gt; EU.
        </p>
      )}
      {!topic && (
        <>
          <SegmentedToggle
            className="evidence-home-tabs"
            role="group"
            aria-label="Evidence sections"
          >
            <button
              type="button"
              aria-pressed={homeTab === "topics"}
              onClick={() => setHomeTab("topics")}
            >
              Topics
            </button>
            <button
              type="button"
              aria-pressed={homeTab === "inbox"}
              onClick={() => setHomeTab("inbox")}
            >
              New guidelines
            </button>
            <button
              type="button"
              aria-pressed={homeTab === "documents"}
              onClick={() => setHomeTab("documents")}
            >
              Documents
            </button>
            <button
              type="button"
              aria-pressed={homeTab === "cited"}
              onClick={() => setHomeTab("cited")}
            >
              Cited
            </button>
          </SegmentedToggle>
          {homeTab === "topics" && <CorpusBrowser />}
          {homeTab === "inbox" && <EvidenceInbox />}
          {homeTab === "documents" && <DocumentsPanel />}
          {homeTab === "cited" && (
            <CitedSources citable={citable} onOpenNote={onOpenNote} />
          )}
        </>
      )}
      {topic && (
        <EvidenceView
          key={`${topic}:${nonce}`}
          note={null}
          topic={topic}
          allNotes={notes}
          github={github}
          autoSearch
          onCapture={onCapture}
          onNotice={onNotice}
          filterSlot={filterSlot}
        />
      )}
    </section>
  );
}

/* ---------- full-page note ---------- */
