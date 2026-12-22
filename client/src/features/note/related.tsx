import { useMemo } from "react";
import { ArrowRight } from "lucide-react";
import { type DisplayNote } from "../../app/types";
import { relatedNotes } from "../../lib/note-links";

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
    <nav
      aria-label={`Related to ${note.title}`}
      className="mt-8 border-t border-border pt-5"
    >
      <h3 className="mb-2 text-xs font-medium text-muted-foreground">
        Related notes
      </h3>
      <ul className="flex flex-col divide-y divide-border">
        {related.map(({ note: target, via }) => (
          <li key={target.slug}>
            <button
              type="button"
              onClick={() => onOpen(target)}
              aria-label={`Open related note ${target.title}`}
              className="flex w-full cursor-pointer items-center justify-between gap-3 py-2.5 text-left text-sm transition-colors hover:bg-accent/50 rounded-sm px-1.5 -mx-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="min-w-0 truncate font-medium text-foreground">
                {target.title}
              </span>
              <span className="inline-flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                {via === "Linked" && <span>linked</span>}
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </span>
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}
