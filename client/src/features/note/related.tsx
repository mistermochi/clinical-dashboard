/* Moved verbatim from App.tsx (refactor Pass 2): lines 482-602.
 * Pure link/backlink/related logic now lives in client/src/lib/note-links.ts. */
import { type DisplayNote } from "../../app/types";
import { relatedNotes } from "../../lib/note-links";
import { IconArrow } from "../../ui/icons";
import { Button } from "../../ui/primitives";
import { useMemo } from "react";

export function RelatedNotes({
  note,
  allNotes,
  onOpen,
}: {
  note: DisplayNote;
  allNotes: DisplayNote[];
  onOpen: (target: DisplayNote) => void;
}) {
  const related = useMemo(
    () => relatedNotes(note, allNotes),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [note.slug, note.body, note.aliases.join("|"), allNotes],
  );
  if (!related.length) return null;
  return (
    <nav className="related" aria-label={`Related to ${note.title}`}>
      <h3>Related</h3>
      <div className="related-list">
        {related.map(({ note: target, via }) => (
          <Button variant="quiet"
            key={target.slug}
            type="button"
            className="related-btn"
            onClick={() => onOpen(target)}
            aria-label={`Open related note ${target.title}`}
          >
            <span>{target.title}</span>
            {via === "Linked" && <span className="related-via">linked</span>}
            {IconArrow}
          </Button>
        ))}
      </div>
    </nav>
  );
}
