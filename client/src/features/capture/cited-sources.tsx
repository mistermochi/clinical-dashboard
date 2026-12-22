/* "Cited in your notes" — the derived traceability view. Scans the
 * loaded note bodies for DOIs/PMIDs/URLs and groups them with
 * citing-note backlinks. Nothing is stored: the notes are the only
 * record, so the list cannot go stale. Retraction flags are checked
 * on demand against Crossref (one request per DOI, capped). */
import "./capture.css";
import { crossrefCheck } from "../../evidence/citations";

import { IconChev, IconExt } from "../../ui/icons";
import { Badge, Button, Chip, TextField } from "../../ui/primitives";
import { scanCitedSources, type CitableNote } from "./capture";
import { useMemo, useState } from "react";

const CHECK_CAP = 60;

export function CitedSources({
  citable,
  onOpenNote,
}: {
  citable: CitableNote[];
  onOpenNote: (slug: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [flags, setFlags] = useState<Map<string, string>>(new Map());
  const [checking, setChecking] = useState(false);
  const [checkedCount, setCheckedCount] = useState<number | null>(null);

  const sources = useMemo(() => scanCitedSources(citable), [citable]);
  const loadedCount = citable.filter((n) => n.text).length;

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q
      ? sources.filter(
          (s) =>
            s.label.toLowerCase().includes(q) ||
            (s.doi ?? "").includes(q) ||
            s.citing.some((c) => c.title.toLowerCase().includes(q)),
        )
      : sources;
    return filtered.slice(0, 50);
  }, [sources, query]);

  const checkRetractions = async () => {
    const dois = sources.filter((s) => s.doi).slice(0, CHECK_CAP);
    setChecking(true);
    const found = new Map<string, string>();
    let cursor = 0;
    const worker = async () => {
      while (cursor < dois.length) {
        const source = dois[cursor++];
        if (!source?.doi) continue;
        try {
          const check = await crossrefCheck(source.doi);
          if (check.flagged)
            found.set(source.key, check.label ?? "Flagged");
        } catch {
          found.set(source.key, "Check failed");
        }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    setFlags(found);
    setCheckedCount(dois.length);
    setChecking(false);
  };

  if (!sources.length) return null;

  return (
    <section className="cited-sources" aria-label="Cited in your notes">
      <button
        type="button"
        className="cited-sources-head"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span>
          Cited in your notes{" "}
          <span className="cited-sources-count">
            {sources.length} source{sources.length === 1 ? "" : "s"} ·{" "}
            {loadedCount} notes scanned
          </span>
        </span>
        <span className={`cited-sources-chev${open ? " is-open" : ""}`}>
          {IconChev}
        </span>
      </button>
      {open && (
        <div className="cited-sources-body">
          <div className="cited-sources-tools">
            <TextField
              type="search"
              aria-label="Filter cited sources"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter sources or notes…"
              autoComplete="off"
            />
            <Button
              variant="text"
              type="button"
              disabled={checking}
              onClick={() => void checkRetractions()}
            >
              {checking ? "Checking…" : "Check retractions"}
            </Button>
          </div>
          {checkedCount !== null && !checking && (
            <p className="evidence-counts" role="status">
              {flags.size
                ? `${flags.size} flagged of ${checkedCount} DOIs checked.`
                : `No retractions or corrections among ${checkedCount} DOIs checked.`}
            </p>
          )}
          <div className="ev-list">
            {visible.map((source) => (
              <article key={source.key} className="ev-item ev-item-nested">
                <div className="ev-item-main">
                  {source.url ? (
                    <a
                      className="ev-title"
                      href={source.url}
                      target="_blank"
                      rel="noopener"
                    >
                      {source.label} {IconExt}
                    </a>
                  ) : (
                    <span className="ev-title">{source.label}</span>
                  )}
                  <p className="ev-meta">
                    {source.doi
                      ? `doi:${source.doi}`
                      : source.pmid
                        ? `PMID ${source.pmid}`
                        : source.url}
                  </p>
                  {flags.has(source.key) && (
                    <p className="ev-badges">
                      <Badge className="ev-badge-retracted">
                        {flags.get(source.key)}
                      </Badge>
                    </p>
                  )}
                  <div className="cited-sources-backlinks">
                    {source.citing.map((note) => (
                      <Chip
                        small
                        key={note.repoPath}
                        type="button"
                        aria-label={`Open citing note ${note.title}`}
                        onClick={() => onOpenNote(note.slug)}
                      >
                        {note.title}
                      </Chip>
                    ))}
                  </div>
                </div>
              </article>
            ))}
          </div>
          {visible.length === 0 && (
            <p className="evidence-counts">No cited source matches.</p>
          )}
        </div>
      )}
    </section>
  );
}
