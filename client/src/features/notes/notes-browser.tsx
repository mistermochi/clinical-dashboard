/* Unified Notes browser: one search bar above the folder tree.
 * Empty search shows the tree; typing or setting a filter switches
 * seamlessly to ranked full-text notes plus matching non-note files. */
import "./notes-browser.css";
import { Highlighted, dueLabel, normText } from "../../app/helpers";
import { type CaptureResult, type DisplayNote, FIELDS, typeLabel, typeRank } from "../../app/types";
import { Ic, IconCheck, IconChev, IconFile, IconFlag, IconFolder, IconImage, IconPause, IconPlay, IconX } from "../../ui/icons";
import { Button, Chip, IconButton, ListRow, ProgressBar, Select, TextField } from "../../ui/primitives";
import { type RepoFile, displayName, fileKind, searchFiles } from "../files/tree";
import { isTrashPath } from "../files/trash";
import { type NoteSearchResult, searchNote, searchSnippets } from "../lookup/search";
import { type VaultScope } from "../lookup/lookup";
import { type ReactNode, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";

const PAGE_SIZE = 60;

export function NotesBrowser({
  notes,
  vaultFiles,
  vault,
  activeSlug,
  revealPath,
  onOpenNote,
  onRevealFile,
  onSearchMiss,
  treeContent,
}: {
  notes: DisplayNote[];
  vaultFiles: RepoFile[] | null;
  vault: VaultScope;
  activeSlug?: string | null;
  revealPath?: string | null;
  onOpenNote: (slug: string, query?: string) => void;
  onRevealFile: (path: string) => void;
  onSearchMiss: (query: string) => Promise<CaptureResult>;
  treeContent: ReactNode;
}) {
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [filterOpen, setFilterOpen] = useState(false);
  const [typeFilter, setTypeFilter] = useState("all");
  const [specialtyFilter, setSpecialtyFilter] = useState("all");
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [loggedMiss, setLoggedMiss] = useState<string | null>(null);
  const [missError, setMissError] = useState<string | null>(null);
  const [missBusy, setMissBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);

  const trimmed = deferredQuery.trim();
  const filterActive = typeFilter !== "all" || specialtyFilter !== "all";
  const showResults = trimmed.length > 0 || filterActive;

  // Reveal-in-Notes clears search/filters so the target row is visible in the tree.
  useEffect(() => {
    if (!revealPath) return;
    setQuery("");
    setTypeFilter("all");
    setSpecialtyFilter("all");
    setFilterOpen(false);
  }, [revealPath]);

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

  const filteredNotes = useMemo(
    () =>
      notes.filter(
        (note) =>
          (typeFilter === "all" || note.noteType === typeFilter) &&
          (specialtyFilter === "all" || note.folderSpecialty === specialtyFilter),
      ),
    [notes, typeFilter, specialtyFilter],
  );

  const noteResults = useMemo<NoteSearchResult[]>(() => {
    if (!showResults) return [];
    if (!trimmed) {
      return filteredNotes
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
          matchedOriginal: false,
        }));
    }
    return filteredNotes
      .map((n) => searchNote(n, trimmed, { snippets: false }))
      .filter((r): r is NoteSearchResult => r !== null)
      .sort((a, b) => b.score - a.score || a.note.title.localeCompare(b.note.title));
  }, [filteredNotes, trimmed, showResults]);

  const matchedNotePaths = useMemo(
    () => new Set(noteResults.map((r) => r.note.repoPath.toLowerCase())),
    [noteResults],
  );

  const aliasesByPath = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const n of notes) if (n.aliases.length) map.set(n.repoPath, n.aliases);
    return map;
  }, [notes]);

  const fileResults = useMemo<RepoFile[]>(() => {
    if (!trimmed || !vaultFiles || filterActive) return [];
    return searchFiles(
      vaultFiles.filter((f) => !isTrashPath(f.path)),
      trimmed,
      aliasesByPath,
    )
      .filter((f) => !matchedNotePaths.has(f.path.toLowerCase()))
      .slice(0, 30);
  }, [trimmed, vaultFiles, filterActive, aliasesByPath, matchedNotePaths]);

  const visibleNotes = useMemo(
    () =>
      noteResults
        .slice(0, visibleCount)
        .map((r) => (trimmed ? { ...r, snippets: searchSnippets(r.note, trimmed) } : r)),
    [noteResults, visibleCount, trimmed],
  );

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [trimmed, typeFilter, specialtyFilter]);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || visibleCount >= noteResults.length) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting))
          setVisibleCount((count) => count + PAGE_SIZE);
      },
      { rootMargin: "600px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [visibleCount, noteResults.length]);

  const clearFilters = () => {
    setTypeFilter("all");
    setSpecialtyFilter("all");
  };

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
  const totalCount = noteResults.length + fileResults.length;

  return (
    <section className="notes-browser" aria-label="Notes">
      <div className="notes-search-bar">
        <div className="search-row">
          <Ic size={20}>
            <circle cx="11" cy="11" r="7" />
            <path d="m21 21-4.3-4.3" />
          </Ic>
          <TextField
            ref={inputRef}
            type="search"
            value={query}
            {...FIELDS.logSearchMiss.query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search notes & files…"
            aria-label="Search notes and files"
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
        {(typeCounts.length > 1 || specialtyCounts.length > 1) && (
          <Chip
            small
            type="button"
            className="notes-filter-toggle"
            aria-pressed={filterActive}
            aria-expanded={filterOpen}
            onClick={() => setFilterOpen((v) => !v)}
          >
            Filter{filterActive ? " · on" : ""}
          </Chip>
        )}
      </div>

      {!filterOpen && filterActive && (
        <div className="notes-active-filters" role="group" aria-label="Active filters">
          {typeFilter !== "all" && (
            <Chip small type="button" onClick={() => setTypeFilter("all")}>
              {typeLabel(typeFilter)} ×
            </Chip>
          )}
          {specialtyFilter !== "all" && (
            <Chip small type="button" onClick={() => setSpecialtyFilter("all")}>
              {specialtyFilter} ×
            </Chip>
          )}
        </div>
      )}

      {filterOpen && (
        <div className="notes-filter-panel" role="group" aria-label="Filter notes">
          {typeCounts.length > 1 && (
            <div className="chip-row" role="group" aria-label="Filter by note type">
              <Chip
                small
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
                  small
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
            <div className="notes-filter-row">
              <Select
                aria-label="Filter by specialty"
                value={specialtyFilter}
                onChange={(e) => setSpecialtyFilter(e.target.value)}
              >
                <option value="all">All specialties</option>
                {specialtyCounts.map(([specialty, count]) => (
                  <option key={specialty} value={specialty}>
                    {specialty} ({count})
                  </option>
                ))}
              </Select>
            </div>
          )}
          {filterActive && (
            <div className="notes-filter-foot">
              <Button variant="text" quiet type="button" onClick={clearFilters}>
                Clear filters
              </Button>
            </div>
          )}
        </div>
      )}

      {(indexingIncomplete ||
        vault.loadFailed ||
        !vault.connected ||
        (vault.connected && vault.total === 0) ||
        vault.pauseReason) && (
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

      {showResults && (
        <div className="notes-results" aria-label="Search results">
          {totalCount > 0 && (
            <p className="search-count">
              {totalCount} {totalCount === 1 ? "match" : "matches"}
            </p>
          )}
          {totalCount === 0 ? (
            <div className="no-result">
              <p>{trimmed ? `No matches for “${trimmed}”.` : "No notes match these filters."}</p>
              {filterActive && (
                <p>
                  <Button variant="text" type="button" onClick={clearFilters}>
                    Clear filters
                  </Button>
                </p>
              )}
              {trimmed &&
                (missLogged ? (
                  <p className="miss-logged">{IconCheck} Logged to Inbox.</p>
                ) : (
                  <>
                    <Button
                      variant="text"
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
              {noteResults.length > 0 && (
                <div className="notes-results-group">
                  {fileResults.length > 0 && (
                    <h2 className="group-head">
                      Notes · {noteResults.length}
                    </h2>
                  )}
                  <ul className="notes-list">
                    {visibleNotes.map(({ note, snippets }) => (
                      <li className="note-row" key={note.slug}>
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
                    ))}
                  </ul>
                  {visibleNotes.length < noteResults.length && (
                    <div className="list-more" ref={sentinelRef}>
                      <Button
                        variant="text"
                        type="button"
                        onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}
                      >
                        Show more ({visibleNotes.length}/{noteResults.length})
                      </Button>
                    </div>
                  )}
                </div>
              )}

              {fileResults.length > 0 && (
                <div className="notes-results-group">
                  <h2 className="group-head">
                    Other files · {fileResults.length}
                  </h2>
                  <ul className="notes-list">
                    {fileResults.map((file) => {
                      const kind = fileKind(file.path);
                      const icon =
                        kind === "image"
                          ? IconImage
                          : kind === "note"
                            ? IconFile
                            : IconFolder;
                      return (
                        <li className="note-row" key={file.path}>
                          <ListRow
                            type="button"
                            onClick={() => {
                              setQuery("");
                              onRevealFile(file.path);
                            }}
                            aria-label={`Reveal ${displayName(file.path)} in folder tree`}
                          >
                            <span className="row-state" aria-hidden="true">
                              {icon}
                            </span>
                            <span className="row-main notes-file-match">
                              <span className="row-title">
                                <Highlighted text={displayName(file.path)} query={trimmed} />
                              </span>
                              <span className="notes-file-path mono">{file.path}</span>
                            </span>
                            <span className="row-chev row-chev-right" aria-hidden="true">
                              {IconChev}
                            </span>
                          </ListRow>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </>
          )}
        </div>
      )}

      <div hidden={showResults}>{treeContent}</div>
    </section>
  );
}
