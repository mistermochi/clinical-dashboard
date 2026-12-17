/* Right sidebar: stacked, collapsible sections for the one open
 * note — Properties, Evidence, Outline, Links (backlinks +
 * outgoing) and Basket — wired to real vault data: frontmatter
 * when the raw body is loaded, the merged note fields otherwise;
 * outline from body headings; links from the existing wikilink
 * index. Evidence sits directly below Properties so the note in
 * the main pane and its evidence read side by side on desktop
 * (same sidebar, full-page drawer, on phone). Sections stack
 * instead of tabbing: several can stay open at once, and the
 * whole sidebar scrolls independently of the note. */
import { type DisplayNote, typeLabel } from "../../app/types";
import { IconChev } from "../../ui/icons";
import { parsePropertyFields, splitFrontmatter } from "../editor/properties";
import { backlinks, outgoingLinks } from "./related";
import { useMemo, type ReactNode } from "react";

export interface OutlineItem {
  level: number;
  text: string;
}

/** ATX headings outside code fences, in document order. */
export function outlineFromBody(body: string | undefined): OutlineItem[] {
  if (!body) return [];
  const items: OutlineItem[] = [];
  let inFence = false;
  for (const line of body.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const match = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (match) {
      const text = (match[2] ?? "")
        .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, a, b) => b ?? a)
        .replace(/[*_`]/g, "")
        .trim();
      if (text) items.push({ level: (match[1] ?? "#").length, text });
    }
  }
  return items;
}

export interface PropertyRow {
  key: string;
  value: string;
}

/** Display properties: every frontmatter field when raw is loaded
 *  (unknown fields included, order preserved), else merged fields. */
export function propertyRows(
  note: DisplayNote,
  raw: string | null,
): PropertyRow[] {
  if (raw) {
    const split = splitFrontmatter(raw);
    if (split.inner !== null && !split.malformed) {
      const rows = parsePropertyFields(split.inner)
        .map((field) => ({
          key: field.key,
          value: field.list ? field.list.join(", ") : field.scalar,
        }))
        .filter((row) => row.value !== "");
      if (rows.length) return rows;
    }
  }
  const rows: PropertyRow[] = [
    { key: "type", value: typeLabel(note.noteType) },
    { key: "specialty", value: note.folderSpecialty || note.specialty },
    { key: "status", value: note.status },
    { key: "depth", value: note.depth },
    { key: "volatility", value: note.volatility },
    { key: "review_due", value: note.reviewDue },
    { key: "evidence_last_checked", value: note.evidenceLastChecked ?? "" },
    { key: "aliases", value: note.aliases.join(", ") },
    {
      key: "evidence_sources",
      value: note.evidenceSources.length
        ? `${note.evidenceSources.length} cited`
        : "",
    },
  ];
  return rows.filter((row) => row.value);
}

export type DetailsSection =
  | "properties"
  | "evidence"
  | "copilot"
  | "outline"
  | "links"
  | "basket";

export const DETAILS_SECTIONS: DetailsSection[] = [
  "properties",
  "evidence",
  "copilot",
  "outline",
  "links",
  "basket",
];

export const DETAILS_SECTIONS_STORAGE =
  "clinical-notes.shell.detail-sections";

/** Persisted open-section set; Properties open by default, Evidence
 *  closed until first expanded (it lazy-loads then). Unknown or
 *  junk values fall back to the default. */
export function parseOpenSections(
  raw: string | null,
): ReadonlySet<DetailsSection> {
  if (raw !== null) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const open = parsed.filter((id): id is DetailsSection =>
          DETAILS_SECTIONS.includes(id as DetailsSection),
        );
        return new Set(open);
      }
    } catch {
      // Junk in storage: fall through to the default.
    }
  }
  return new Set<DetailsSection>(["properties"]);
}

function Section({
  id,
  label,
  count,
  open,
  onToggle,
  children,
}: {
  id: DetailsSection;
  label: string;
  count?: number;
  open: boolean;
  onToggle: (id: DetailsSection) => void;
  children: ReactNode;
}) {
  return (
    <section className="details-section" data-details-section={id}>
      <h3 className="details-section-head-wrap">
        <button
          type="button"
          className="details-section-head"
          aria-expanded={open}
          aria-label={
            count !== undefined && count > 0 ? `${label}, ${count}` : label
          }
          onClick={() => onToggle(id)}
        >
          <span
            className={`details-section-chev${open ? "" : " is-collapsed"}`}
            aria-hidden="true"
          >
            {IconChev}
          </span>
          {label}
          {count !== undefined && count > 0 && (
            <span className="chip-count">{count}</span>
          )}
        </button>
      </h3>
      {open && <div className="details-section-body">{children}</div>}
    </section>
  );
}

export function NoteDetails({
  note,
  allNotes,
  raw,
  openSections,
  onToggleSection,
  evidenceContent,
  copilotContent,
  basketCount,
  basketContent,
  pendingCount,
  onOpenNote,
  onOutline,
  onOpenPending,
}: {
  note: DisplayNote | null;
  allNotes: DisplayNote[];
  raw: string | null;
  openSections: ReadonlySet<DetailsSection>;
  onToggleSection: (id: DetailsSection) => void;
  /** Per-note Evidence, rendered only while its section is open;
   *  the caller lazy-mounts it on first expand. */
  evidenceContent: ReactNode;
  /** Copilot chat, rendered only while its section is open; chat
   *  state lives in the shell so collapsing keeps the thread. */
  copilotContent: ReactNode;
  basketCount: number;
  basketContent: ReactNode;
  pendingCount: number;
  onOpenNote: (slug: string) => void;
  onOutline: (heading: string) => void;
  onOpenPending: () => void;
}) {
  const properties = useMemo(
    () => (note ? propertyRows(note, raw) : []),
    [note, raw],
  );
  const outline = useMemo(
    () =>
      note
        ? outlineFromBody(
            note.body ??
              note.summary.map(([head]) => `## ${head}`).join("\n"),
          )
        : [],
    [note],
  );
  const incoming = useMemo(
    () => (note ? backlinks(note, allNotes) : []),
    [note, allNotes],
  );
  const outgoing = useMemo(
    () => (note ? outgoingLinks(note, allNotes) : []),
    [note, allNotes],
  );
  const linkRow = (target: DisplayNote, via: string) => (
    <button
      key={`${via}-${target.slug}`}
      type="button"
      className="side-row side-link-row"
      onClick={() => onOpenNote(target.slug)}
      aria-label={`Open ${target.title}`}
    >
      <span className="side-link-title">{target.title}</span>
      <span>{via}</span>
    </button>
  );
  const noNote = (
    <p className="side-empty">
      Open a note to see its properties, evidence, outline and backlinks.
    </p>
  );
  return (
    <div className="note-details">
      <Section
        id="properties"
        label="Properties"
        open={openSections.has("properties")}
        onToggle={onToggleSection}
      >
        {!note ? (
          noNote
        ) : (
          <>
            <p className="side-note-title">{note.title}</p>
            <p className="side-note-path mono">{note.repoPath}</p>
            {properties.length ? (
              <dl className="property-list">
                {properties.map((row) => (
                  <div className="property-row" key={row.key}>
                    <dt>{row.key}</dt>
                    <dd>{row.value}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className="side-empty">
                No properties yet — connect GitHub or open the note to load
                its frontmatter.
              </p>
            )}
          </>
        )}
      </Section>
      <Section
        id="evidence"
        label="Evidence"
        open={openSections.has("evidence")}
        onToggle={onToggleSection}
      >
        {note ? (
          evidenceContent
        ) : (
          <p className="side-empty">
            Open a note to check its evidence beside it.
          </p>
        )}
      </Section>
      <Section
        id="copilot"
        label="Copilot"
        open={openSections.has("copilot")}
        onToggle={onToggleSection}
      >
        {note ? (
          copilotContent
        ) : (
          <p className="side-empty">
            Open a note to chat about it with Copilot.
          </p>
        )}
      </Section>
      <Section
        id="outline"
        label="Outline"
        count={outline.length}
        open={openSections.has("outline")}
        onToggle={onToggleSection}
      >
        {!note ? (
          noNote
        ) : outline.length ? (
          <nav aria-label={`Outline of ${note.title}`}>
            {outline.map((item, index) => (
              <button
                key={`${index}-${item.text}`}
                type="button"
                className="side-row outline-row"
                style={{ paddingLeft: `${8 + (item.level - 1) * 12}px` }}
                onClick={() => onOutline(item.text)}
              >
                <span className="side-link-title">{item.text}</span>
              </button>
            ))}
          </nav>
        ) : (
          <p className="side-empty">No headings in this note yet.</p>
        )}
      </Section>
      <Section
        id="links"
        label="Links"
        count={incoming.length + outgoing.length}
        open={openSections.has("links")}
        onToggle={onToggleSection}
      >
        {!note ? (
          noNote
        ) : (
          <>
            <p className="side-label">Backlinks</p>
            {incoming.length ? (
              incoming.map((target) => linkRow(target, "links here"))
            ) : (
              <p className="side-empty">
                No loaded note links here yet.
              </p>
            )}
            <p className="side-label">Outgoing links</p>
            {outgoing.length ? (
              outgoing.map((target) => linkRow(target, "linked"))
            ) : (
              <p className="side-empty">No outgoing wikilinks.</p>
            )}
          </>
        )}
      </Section>
      <Section
        id="basket"
        label="Basket"
        count={basketCount}
        open={openSections.has("basket")}
        onToggle={onToggleSection}
      >
        {basketContent}
      </Section>
      <div className="details-foot">
        <button type="button" className="side-row" onClick={onOpenPending}>
          <span>Pending changes</span>
          <span>{pendingCount}</span>
        </button>
      </div>
    </div>
  );
}
