/* Seamless inline editor for staged notes: uses the exact same
 * .note-editor--inline shell, PropertiesEditor, and full-page
 * MarkdownEditor as ordinary note editing. Saving writes straight back
 * to the staged change so the note view updates immediately. */
import { type DisplayNote } from "../../app/types";
import { slugify } from "../../github";
import { Button } from "../../ui/primitives";
import { MarkdownEditor } from "../editor/markdown-editor";
import {
  composeNote,
  splitFrontmatter,
  validateFrontmatterInner,
} from "../editor/properties";
import { PropertiesEditor } from "../editor/properties-editor";
import { useMemo, useState } from "react";

export function InlineStagedEditor({
  note,
  initialContent,
  allNotes,
  onSave,
  onClose,
  onOpenNote,
}: {
  note: DisplayNote;
  initialContent: string;
  allNotes: DisplayNote[];
  onSave: (content: string) => void;
  onClose: () => void;
  onOpenNote?: (slug: string, heading?: string) => void;
}) {
  const initial = useMemo(() => splitFrontmatter(initialContent), [initialContent]);
  const [frontmatterText, setFrontmatterTextState] = useState<string | null>(
    initial.inner,
  );
  const [bodyText, setBodyText] = useState(initial.body);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const frontmatterError = useMemo(
    () =>
      frontmatterText !== null
        ? validateFrontmatterInner(frontmatterText)
        : null,
    [frontmatterText],
  );
  const frontmatterChanged = frontmatterText !== initial.inner;
  const dirty = bodyText !== initial.body || frontmatterChanged;
  const canSave = dirty && !frontmatterError;

  const setFrontmatterText = (next: string | null) => {
    setConfirmDiscard(false);
    setFrontmatterTextState(next);
  };

  const handleBodyChange = (next: string) => {
    if (confirmDiscard) setConfirmDiscard(false);
    setBodyText(next);
  };

  const handleSave = () => {
    if (!canSave) return;
    onSave(composeNote(frontmatterText, bodyText));
    onClose();
  };

  const handleCancel = () => {
    if (dirty && !confirmDiscard) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  };

  const specialties = useMemo(
    () =>
      [
        ...new Set(
          allNotes
            .map((n) => n.folderSpecialty || n.specialty)
            .filter(Boolean),
        ),
      ].sort(),
    [allNotes],
  );

  return (
    <div
      className="note-editor note-editor--inline"
      aria-label={`Edit ${note.title}`}
    >
      <div className="note-editor-head">
        <Button variant="text" type="button" onClick={handleCancel}>
          Cancel
        </Button>
        <h2>{note.title}</h2>
        <span className="note-editor-status" role="status">
          {dirty ? "Staged · unsaved changes" : "Staged"}
        </span>
        <Button
          variant="primary"
          type="button"
          disabled={!canSave}
          onClick={handleSave}
        >
          Save
        </Button>
      </div>

      {confirmDiscard && (
        <div className="md-banner" role="alert">
          <span>Discard your unsaved edits to this staged note?</span>
          <Button
            variant="text"
            quiet
            type="button"
            onClick={() => setConfirmDiscard(false)}
          >
            Keep editing
          </Button>
          <Button variant="text" type="button" onClick={onClose}>
            Discard
          </Button>
        </div>
      )}

      <PropertiesEditor
        session={{
          frontmatterText,
          frontmatterMalformed: initial.malformed,
          frontmatterKnown: true,
          frontmatterChanged,
          frontmatterError,
          setFrontmatterText,
        }}
        pilotDefaults={{
          id: slugify(note.title) || note.slug,
          type: note.noteType,
          specialty: note.folderSpecialty || note.specialty,
          depth: note.depth || undefined,
          volatility: note.volatility || undefined,
          status: note.status || undefined,
        }}
        specialties={specialties}
      />

      {frontmatterError && (
        <p className="evidence-error note-editor-error" role="alert">
          {frontmatterError} Fix the properties YAML to save.
        </p>
      )}

      <MarkdownEditor
        value={bodyText}
        onChange={handleBodyChange}
        ariaLabel={`Note body (markdown): ${note.title}`}
        variant="page"
        notes={allNotes}
        repoPath={note.repoPath}
        noteSlug={note.slug}
        onOpenNote={onOpenNote}
      />
    </div>
  );
}
