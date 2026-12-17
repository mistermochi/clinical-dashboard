/* Moved verbatim from App.tsx (refactor Pass 2): lines 3803-4194. */
import { Highlighted, dueLabel, normText } from "../../app/helpers";
import { type CaptureResult, type DisplayNote, FIELDS, typeLabel, typeRank } from "../../app/types";
import { Ic, IconCheck, IconChev, IconFlag, IconPause, IconPlay, IconX } from "../../ui/icons";
import { Button, Chip, IconButton, ListRow, ProgressBar, TextField } from "../../ui/primitives";
import { type NoteSearchResult, searchNote, searchSnippets } from "./search";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";

export interface VaultScope {
  connected: boolean;
  /** Notes in the vault index; 0 while the tree is still loading. */
  total: number;
  /** Notes whose bodies are cached and full-text searchable. */
  indexed: number;
  indexing: boolean;
  paused: boolean;
  pauseReason: string | null;
  onTogglePause: () => void;
  goGithub: () => void;
  /** Connected, but the vault tree could not be loaded and none is cached. */
  loadFailed: boolean;
}

export const LOOKUP_PAGE = 60;

export function Lookup({
  notes,
  vault,
  activeSlug,
  onOpenNote,
  onSearchMiss,
}: {
  notes: DisplayNote[];
  vault: VaultScope;
  /** Slug open in the desktop right panel, highlighted in the list. */
  activeSlug?: string | null;
  onOpenNote: (slug: string, query?: string) => void;
  onSearchMiss: (query: string) => Promise<CaptureResult>;
}) {
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [specialtyFilter, setSpecialtyFilter] = useState<string>("all");
  const [showAllSpecialties, setShowAllSpecialties] = useState(false);
  const [visibleCount, setVisibleCount] = useState(LOOKUP_PAGE);
  const [loggedMiss, setLoggedMiss] = useState<string | null>(null);
  const [missError, setMissError] = useState<string | null>(null);
  const [missBusy, setMissBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);

  const trimmed = deferredQuery.trim();
  const indexingIncomplete =
    vault.connected && vault.total > 0 && vault.indexed < vault.total;

  const typeCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const note of notes) counts.set(note.noteType, (counts.get(note.noteType) ?? 0) + 1);
    return [...counts.entries()].sort(
      (a, b) => typeRank(a[0]) - typeRank(b[0]) || a[0].localeCompare(b[0]),
    );
  }, [notes]);

  const specialtyCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const note of notes) {
      if (typeFilter !== "all" && note.noteType !== typeFilter) continue;
      if (!note.folderSpecialty) continue;
      counts.set(note.folderSpecialty, (counts.get(note.folderSpecialty) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [notes, typeFilter]);

  const filtered = useMemo(
    () =>
      notes.filter(
        (note) =>
          (typeFilter === "all" || note.noteType === typeFilter) &&
          (specialtyFilter === "all" || note.folderSpecialty === specialtyFilter),
      ),
    [notes, typeFilter, specialtyFilter],
  );

  const results = useMemo<NoteSearchResult[]>(() => {
    if (!trimmed)
      return filtered
        .slice()
        .sort(
          (a, b) =>
            typeRank(a.noteType) - typeRank(b.noteType) ||
            a.folderSpecialty.localeCompare(b.folderSpecialty) ||
            a.title.localeCompare(b.title),
        )
        .map((note) => ({
          note,
          score: 0,
          snippets: [],
          matchedSummary: false,
          matchedOriginal: false,
        }));
    return filtered
      .map((n) => searchNote(n, trimmed, { snippets: false }))
      .filter((r): r is NoteSearchResult => r !== null)
      .sort((a, b) => b.score - a.score || a.note.title.localeCompare(b.note.title));
  }, [filtered, trimmed]);

  // Snippets only for the displayed page, not every matched note.
  const visible = useMemo(
    () =>
      results
        .slice(0, visibleCount)
        .map((r) =>
          trimmed
            ? { ...r, snippets: searchSnippets(r.note, trimmed) }
            : r,
        ),
    [results, visibleCount, trimmed],
  );

  useEffect(() => {
    setVisibleCount(LOOKUP_PAGE);
  }, [trimmed, typeFilter, specialtyFilter]);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || visibleCount >= results.length) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting))
          setVisibleCount((count) => count + LOOKUP_PAGE);
      },
      { rootMargin: "600px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [visibleCount, results.length]);

  const logMiss = async (q: string) => {
    setMissBusy(true);
    setMissError(null);
    try {
      await onSearchMiss(q);
      setLoggedMiss(q);
    } catch (e) {
      setMissError(e instanceof Error ? e.message : "Could not log that. Try again.");
    } finally {
      setMissBusy(false);
    }
  };

  const missLogged = loggedMiss !== null && normText(loggedMiss) === normText(trimmed);
  const filterActive = typeFilter !== "all" || specialtyFilter !== "all";
  let lastGroup = "";

  return (
    <section aria-label="Search">
      <div className="search-row">
        <Ic size={24}>
          <circle cx="11" cy="11" r="7" />
          <path d="m21 21-4.3-4.3" />
        </Ic>
        <TextField
          ref={inputRef}
          type="search"
          value={query}
          {...FIELDS.logSearchMiss.query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search"
          aria-label="Search notes"
          autoComplete="off"
        />
        {query && (
          <IconButton
            type="button"
            className="search-clear"
            aria-label="Clear search"
            onClick={() => {
              setQuery("");
              inputRef.current?.focus();
            }}
          >
            {IconX}
          </IconButton>
        )}
      </div>

      {(indexingIncomplete || vault.loadFailed || !vault.connected ||
        (vault.connected && vault.total === 0) || vault.pauseReason) && (
        <div className="vault-scope" aria-live="polite">
          {indexingIncomplete ? (
            <>
              <ProgressBar
                className="index-progress"
                label="Indexing progress"
                value={vault.indexed}
                max={vault.total}
              />
              <span>
                {vault.indexed}/{vault.total}
                {vault.paused ? " · paused" : ""}
              </span>
              <IconButton
                type="button"
               
                aria-label={vault.paused ? "Resume indexing" : "Pause indexing"}
                onClick={vault.onTogglePause}
              >
                {vault.paused ? IconPlay : IconPause}
              </IconButton>
            </>
          ) : vault.loadFailed ? (
            <>
              <span>Vault index failed · {notes.length} saved</span>
              <Button variant="text" quiet type="button" onClick={vault.goGithub}>
                GitHub
              </Button>
            </>
          ) : vault.connected && vault.total === 0 ? (
            <span>Loading vault…</span>
          ) : !vault.connected ? (
            <>
              <span>Endo pilot · {notes.length}</span>
              <Button variant="text" quiet type="button" onClick={vault.goGithub}>
                Connect GitHub
              </Button>
            </>
          ) : null}
          {vault.pauseReason && <span className="vault-scope-note">{vault.pauseReason}</span>}
        </div>
      )}

      {typeCounts.length > 1 && (
        <div className="chip-row" role="group" aria-label="Filter by note type">
          <Chip
            type="button"
           
            aria-pressed={typeFilter === "all"}
            onClick={() => {
              setTypeFilter("all");
              setSpecialtyFilter("all");
            }}
          >
            All <span className="chip-count">{notes.length}</span>
          </Chip>
          {typeCounts.map(([noteType, count]) => (
            <Chip
              key={noteType}
              type="button"
             
              aria-pressed={typeFilter === noteType}
              onClick={() => {
                setTypeFilter(noteType);
                setSpecialtyFilter("all");
              }}
            >
              {typeLabel(noteType)}s <span className="chip-count">{count}</span>
            </Chip>
          ))}
        </div>
      )}
      {specialtyCounts.length > 1 && (
        <div className="chip-row chip-row-specialty" role="group" aria-label="Filter by specialty">
          <Chip small
            type="button"
           
            aria-pressed={specialtyFilter === "all"}
            onClick={() => setSpecialtyFilter("all")}
          >
            All
          </Chip>
          {(showAllSpecialties
            ? specialtyCounts
            : specialtyCounts.filter(
                ([specialty], i) => i < 10 || specialty === specialtyFilter,
              )
          ).map(([specialty, count]) => (
            <Chip small
              key={specialty}
              type="button"
             
              aria-pressed={specialtyFilter === specialty}
              onClick={() =>
                setSpecialtyFilter(specialtyFilter === specialty ? "all" : specialty)
              }
            >
              {specialty} <span className="chip-count">{count}</span>
            </Chip>
          ))}
          {specialtyCounts.length > 10 && (
            <Chip small
              type="button"
             
              aria-expanded={showAllSpecialties}
              onClick={() => setShowAllSpecialties((v) => !v)}
            >
              {showAllSpecialties ? "Less" : `More (${specialtyCounts.length - 10})`}
            </Chip>
          )}
        </div>
      )}

      {trimmed && results.length > 0 && (
        <p className="search-count">
          {results.length} {results.length === 1 ? "note" : "notes"}
        </p>
      )}
      {results.length === 0 ? (
        <div className="no-result">
          <p>{trimmed ? `No matches for “${trimmed}”.` : "No notes."}</p>
          {filterActive && (
            <p>
              <Button variant="text"
                type="button"
               
                onClick={() => {
                  setTypeFilter("all");
                  setSpecialtyFilter("all");
                }}
              >
                Clear filters
              </Button>
            </p>
          )}
          {trimmed &&
            (missLogged ? (
              <p className="miss-logged">{IconCheck} Logged to Inbox.</p>
            ) : (
              <>
                <Button variant="text"
                  type="button"
                 
                  disabled={missBusy}
                  onClick={() => void logMiss(trimmed)}
                >
                  {IconFlag}
                  {missBusy ? "Logging…" : `Log search miss — “${trimmed}”`}
                </Button>
                {missError && <p className="form-error">{missError}</p>}
              </>
            ))}
        </div>
      ) : (
        <>
          <ul className="notes-list">
            {visible.map(({ note, snippets }) => {
              const group = `${note.noteType}|${note.folderSpecialty}`;
              const showGroup = !trimmed && group !== lastGroup;
              lastGroup = group;
              return (
                <li className="note-row" key={note.slug}>
                  {showGroup && (
                    <h2 className="group-head">
                      {typeLabel(note.noteType)}s
                      {note.folderSpecialty ? ` · ${note.folderSpecialty}` : ""}
                    </h2>
                  )}
                  <ListRow
                    type="button"
                    className={note.slug === activeSlug ? "is-active" : undefined}
                    data-note-row={note.slug}
                    aria-current={note.slug === activeSlug ? "page" : undefined}
                    onClick={() => onOpenNote(note.slug, trimmed || undefined)}
                    aria-label={`Open ${note.title}`}
                  >
                    <span className="row-main">
                      <span className="row-title">
                        <Highlighted text={note.title} query={trimmed} />
                      </span>
                      <span className="row-meta">
                        {typeLabel(note.noteType)}
                        {note.folderSpecialty ? ` · ${note.folderSpecialty}` : ""}
                        {note.status ? ` · ${note.status}` : ""}
                        {note.reviewDue ? ` · Due ${dueLabel(note.reviewDue)}` : ""}
                        {note.outcome ? ` · ${note.outcome.replace("_", " ")}` : ""}
                      </span>
                      {trimmed &&
                        snippets.map((snip, i) => (
                          <span className="row-snippet" key={i}>
                            <span className="snippet-source">{snip.source}</span>
                            <Highlighted text={snip.text} query={trimmed} />
                          </span>
                        ))}
                    </span>
                    {note.flag && (
                      <span className="row-flag" aria-hidden="true">
                        {IconFlag}
                      </span>
                    )}
                    <span className="row-chev row-chev-right" aria-hidden="true">
                      {IconChev}
                    </span>
                  </ListRow>
                </li>
              );
            })}
          </ul>
          {visible.length < results.length && (
            <div className="list-more" ref={sentinelRef}>
              <Button variant="text"
                type="button"
               
                onClick={() => setVisibleCount((count) => count + LOOKUP_PAGE)}
              >
                Show more ({visible.length}/{results.length})
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

/* ---------- uncertainty inbox ---------- */

/** A queued capture waiting to become a GitHub issue, from the outbox. */
