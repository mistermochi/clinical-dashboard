/* The live GitHub note body, rendered directly — no hardcoded
 * summary layer. While the body loads (or if it fails) show that
 * state plainly with a retry and a GitHub link. */
import { githubUrl } from "../../app/helpers";
import { type DisplayNote } from "../../app/types";
import { Markdown } from "../../markdown";
import { IconExt } from "../../ui/icons";
import { Button } from "../../ui/primitives";

export interface MdWiring {
  allNotes: DisplayNote[];
  onOpenNote: (slug: string, heading?: string) => void;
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
            <a className="ui-btn ui-btn--text" href={githubUrl(note)} target="_blank" rel="noopener">
              GitHub {IconExt}
            </a>
          </p>
        </>
      ) : bodyLoading || !note.bodyLoaded ? (
        <p className="body-loading">Loading…</p>
      ) : (
        <p className="body-loading">This note is empty.</p>
      )}
    </div>
  );
}
