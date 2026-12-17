/* Moved verbatim from App.tsx (refactor Pass 2): lines 970-1084. */
import { githubUrl } from "../../app/helpers";
import { type DisplayNote } from "../../app/types";
import { InlineMarkdown, Markdown } from "../../markdown";
import { IconExt } from "../../ui/icons";
import { Button } from "../../ui/primitives";

export function summarySource(lines: string[]): string {
  let out = "";
  for (const line of lines) {
    const isBullet = /^\s*[-*+]\s+/.test(line) && !line.includes("\n");
    out += line + (isBullet ? "\n" : "\n\n");
  }
  return out.trim();
}

export interface MdWiring {
  allNotes: DisplayNote[];
  onOpenNote: (slug: string, heading?: string) => void;
}

export function Summary({
  note,
  query,
  allNotes,
  onOpenNote,
}: { note: DisplayNote; query?: string } & MdWiring) {
  return (
    <>
      {note.summary.map(([heading, lines]) => (
        <div className="sum-sec" key={heading}>
          <h3>
            <InlineMarkdown
              text={heading}
              query={query}
              notes={allNotes}
              onOpenNote={onOpenNote}
              repoPath={note.repoPath}
            />
          </h3>
          <Markdown
            source={summarySource(lines)}
            query={query}
            notes={allNotes}
            onOpenNote={onOpenNote}
            repoPath={note.repoPath}
          />
        </div>
      ))}
    </>
  );
}

export function OriginalBody({
  note,
  query,
  allNotes,
  onOpenNote,
  bodyLoading,
  bodyError,
  onRetryBody,
}: {
  note: DisplayNote;
  query?: string;
  bodyLoading?: boolean;
  bodyError?: string | null;
  onRetryBody?: () => void;
} & MdWiring) {
  if (note.body) {
    return (
      <Markdown
        source={note.body}
        query={query}
        notes={allNotes}
        onOpenNote={onOpenNote}
        repoPath={note.repoPath}
      />
    );
  }
  if (note.vault && !note.bodyLoaded && !note.excerpt.length) {
    return (
      <div className="body-state" aria-live="polite">
        {bodyError ? (
          <>
            <p className="form-error">{bodyError}</p>
            <p>
              {onRetryBody && (
                <Button variant="text" type="button" onClick={onRetryBody}>
                  Retry
                </Button>
              )}{" "}
              <a className="text-btn" href={githubUrl(note)} target="_blank" rel="noopener">
                GitHub {IconExt}
              </a>
            </p>
          </>
        ) : (
          <p className="body-loading">{bodyLoading ? "Loading…" : "Loading…"}</p>
        )}
      </div>
    );
  }
  return (
    <div className="excerpt">
      <ul>
        {note.excerpt.map((e, i) => (
          <li key={i}>
            <InlineMarkdown
              text={e}
              query={query}
              notes={allNotes}
              onOpenNote={onOpenNote}
              repoPath={note.repoPath}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ---------- study queue ---------- */
