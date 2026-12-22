// Obsidian-flavoured markdown rendering for note summaries and originals.
//
// Implementation split into ./markdown/* modules (prepare, shared, inline,
// blocks). Raw HTML from a note is never injected: parser emits React nodes only.
import { memo, useId } from "react";
import { parseBlocks } from "./markdown/blocks";
import { parseInline } from "./markdown/inline";
import { prepare } from "./markdown/prepare";
import {
  type Ctx,
  type MarkdownProps,
  type MdNoteRef,
  UUID_RE,
  expandTabs,
  headingSlug,
} from "./markdown/shared";

export type { MdNoteRef, MarkdownProps };
export { headingSlug };

/* ---------- public components ---------- */

function MarkdownView({
  source,
  query,
  notes = [],
  onOpenNote,
  repoPath,
  className,
}: MarkdownProps) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const { lines, footnotes, linkRefs } = prepare(source);
  const ctx: Ctx = {
    query,
    notes,
    onOpenNote,
    repoPath,
    footnotes,
    footnoteOrder: [],
    linkRefs,
    uid,
  };
  const blocks = parseBlocks(lines, ctx, "md");
  const usedFootnotes = ctx.footnoteOrder.filter((id) => footnotes.has(id));
  return (
    <div className={`md${className ? ` ${className}` : ""}`}>
      {blocks}
      {usedFootnotes.length > 0 && (
        <div className="md-footnotes">
          <ol>
            {usedFootnotes.map((id) => (
              <li key={id} id={`${uid}-fn-${id}`}>
                {parseInline(footnotes.get(id) ?? "", ctx, `fn-${id}`)}{" "}
                <a href={`#${uid}-fn-${id}`} className="md-fn-back" aria-label="Back to text">
                  ↩
                </a>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

/** Inline-only markdown for headings, excerpt lines and the like. */
function InlineMarkdownView({
  text,
  query,
  notes = [],
  onOpenNote,
  repoPath,
}: Omit<MarkdownProps, "source" | "className"> & { text: string }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const ctx: Ctx = {
    query,
    notes,
    onOpenNote,
    repoPath,
    footnotes: new Map(),
    footnoteOrder: [],
    linkRefs: new Map(),
    uid,
  };
  const cleaned = expandTabs(text)
    .replace(new RegExp(`\\s*\\bid::\\s*${UUID_RE}\\b`, "gi"), "")
    .trim();
  return <>{parseInline(cleaned, ctx, "inl")}</>;
}

/* Memoised: re-parsing a whole note body on every unrelated App
 * render (menus, notices, basket) was pure waste; props are the
 * source text, query, note index and a stable open-note callback.
 * VaultImage inside still updates via context. */
export const Markdown = memo(MarkdownView);
export const InlineMarkdown = memo(InlineMarkdownView);

