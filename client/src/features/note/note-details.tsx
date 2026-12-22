import { useMemo, useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { type DisplayNote, typeLabel } from "../../app/types";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "../../components/ui/collapsible";
import { Separator } from "../../components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../components/ui/tabs";
import { backlinks, outgoingLinks } from "../../lib/note-links";
import { cn } from "../../lib/utils";
import { parsePropertyFields, splitFrontmatter } from "../editor/properties";

export interface OutlineItem {
  level: number;
  text: string;
}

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

export type DetailsTab = "info" | "evidence" | "copilot";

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

export function tabForSection(section: DetailsSection): DetailsTab {
  if (section === "evidence" || section === "basket") return "evidence";
  if (section === "copilot") return "copilot";
  return "info";
}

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

function CollapsibleSection({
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
    <Collapsible
      open={open}
      onOpenChange={() => onToggle(id)}
      data-details-section={id}
      className="py-2"
    >
      <CollapsibleTrigger
        aria-label={count !== undefined && count > 0 ? `${label}, ${count}` : label}
        className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-1.5 py-1.5 text-xs font-semibold text-foreground transition-colors hover:bg-accent/60 outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="inline-flex items-center gap-1.5">
          {open ? (
            <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden="true" />
          ) : (
            <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
          )}
          {label}
        </span>
        {count !== undefined && count > 0 && (
          <span className="text-xs font-normal text-muted-foreground tabular-nums">
            {count}
          </span>
        )}
      </CollapsibleTrigger>
      <CollapsibleContent className="px-1.5 pt-2">
        {children}
      </CollapsibleContent>
    </Collapsible>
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
  onOpenNote,
  onOutline,
  activeTab: controlledTab,
  onTabChange,
}: {
  note: DisplayNote | null;
  allNotes: DisplayNote[];
  raw: string | null;
  openSections: ReadonlySet<DetailsSection>;
  onToggleSection: (id: DetailsSection) => void;
  evidenceContent: ReactNode;
  copilotContent: ReactNode;
  basketCount: number;
  basketContent: ReactNode;
  onOpenNote: (slug: string) => void;
  onOutline: (heading: string) => void;
  activeTab?: DetailsTab;
  onTabChange?: (tab: DetailsTab) => void;
}) {
  const [localTab, setLocalTab] = useState<DetailsTab>("info");
  const tab = controlledTab ?? localTab;

  const handleTabChange = (next: string) => {
    const resolved = next as DetailsTab;
    setLocalTab(resolved);
    onTabChange?.(resolved);
    if (resolved === "evidence" && !openSections.has("evidence")) {
      onToggleSection("evidence");
    } else if (resolved === "copilot" && !openSections.has("copilot")) {
      onToggleSection("copilot");
    }
  };

  const properties = useMemo(
    () => (note ? propertyRows(note, raw) : []),
    [note, raw],
  );
  const outline = useMemo(
    () => (note ? outlineFromBody(note.body ?? "") : []),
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
      onClick={() => onOpenNote(target.slug)}
      aria-label={`Open ${target.title}`}
      className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-sm px-1.5 py-1.5 text-left text-xs transition-colors hover:bg-accent/70 outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="min-w-0 truncate font-medium text-foreground">
        {target.title}
      </span>
      <span className="shrink-0 text-[11px] text-muted-foreground">{via}</span>
    </button>
  );

  const noNote = (
    <p className="text-xs leading-relaxed text-muted-foreground">
      Open a note to see its properties, outline, and backlinks.
    </p>
  );

  return (
    <div className="px-3 py-3">
      <Tabs value={tab} onValueChange={handleTabChange}>
        <TabsList aria-label="Note details sections">
          <TabsTrigger value="info">Info</TabsTrigger>
          <TabsTrigger value="evidence" className="tabular-nums">
            {basketCount > 0 ? `Evidence (${basketCount})` : "Evidence"}
          </TabsTrigger>
          <TabsTrigger value="copilot">Copilot</TabsTrigger>
        </TabsList>

        <TabsContent value="info" className="flex flex-col">
          <CollapsibleSection
            id="properties"
            label="Properties"
            open={openSections.has("properties")}
            onToggle={onToggleSection}
          >
            {!note ? (
              noNote
            ) : (
              <div className="flex flex-col gap-2">
                <div>
                  <p className="text-xs font-semibold text-foreground">{note.title}</p>
                  <p className="break-all font-mono text-[11px] text-muted-foreground">
                    {note.repoPath}
                  </p>
                </div>
                {properties.length ? (
                  <dl className="flex flex-col divide-y divide-border text-xs">
                    {properties.map((row) => (
                      <div
                        className="flex items-start justify-between gap-3 py-1.5"
                        key={row.key}
                      >
                        <dt className="shrink-0 text-muted-foreground">{row.key}</dt>
                        <dd className="min-w-0 break-words text-right text-foreground tabular-nums">
                          {row.value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    No properties yet — connect GitHub or open the note to load
                    its frontmatter.
                  </p>
                )}
              </div>
            )}
          </CollapsibleSection>

          <Separator />

          <CollapsibleSection
            id="outline"
            label="Outline"
            count={outline.length}
            open={openSections.has("outline")}
            onToggle={onToggleSection}
          >
            {!note ? (
              noNote
            ) : outline.length ? (
              <nav aria-label={`Outline of ${note.title}`} className="flex flex-col gap-0.5">
                {outline.map((item, index) => (
                  <button
                    key={`${index}-${item.text}`}
                    type="button"
                    onClick={() => onOutline(item.text)}
                    className={cn(
                      "w-full cursor-pointer truncate rounded-sm py-1 pr-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-accent/70 hover:text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      item.level <= 1
                        ? "pl-1.5 font-medium text-foreground"
                        : item.level === 2
                          ? "pl-3"
                          : item.level === 3
                            ? "pl-5"
                            : "pl-7",
                    )}
                  >
                    {item.text}
                  </button>
                ))}
              </nav>
            ) : (
              <p className="text-xs text-muted-foreground">
                No headings in this note yet.
              </p>
            )}
          </CollapsibleSection>

          <Separator />

          <CollapsibleSection
            id="links"
            label="Links"
            count={incoming.length + outgoing.length}
            open={openSections.has("links")}
            onToggle={onToggleSection}
          >
            {!note ? (
              noNote
            ) : (
              <div className="flex flex-col gap-2">
                <div>
                  <p className="mb-1 px-1.5 text-[11px] font-medium text-muted-foreground">
                    Backlinks
                  </p>
                  {incoming.length ? (
                    incoming.map((target) => linkRow(target, "links here"))
                  ) : (
                    <p className="px-1.5 text-xs text-muted-foreground">
                      No loaded note links here yet.
                    </p>
                  )}
                </div>
                <Separator />
                <div>
                  <p className="mb-1 px-1.5 text-[11px] font-medium text-muted-foreground">
                    Outgoing links
                  </p>
                  {outgoing.length ? (
                    outgoing.map((target) => linkRow(target, "linked"))
                  ) : (
                    <p className="px-1.5 text-xs text-muted-foreground">
                      No outgoing wikilinks.
                    </p>
                  )}
                </div>
              </div>
            )}
          </CollapsibleSection>
        </TabsContent>

        <TabsContent value="evidence" className="flex flex-col gap-3">
          {note ? (
            <div data-details-section="evidence">{evidenceContent}</div>
          ) : (
            <p className="text-xs text-muted-foreground">
              Open a note to check its evidence beside it.
            </p>
          )}
          <Separator />
          <CollapsibleSection
            id="basket"
            label="Basket"
            count={basketCount}
            open={openSections.has("basket")}
            onToggle={onToggleSection}
          >
            {basketContent}
          </CollapsibleSection>
        </TabsContent>

        <TabsContent value="copilot">
          {note ? (
            <div data-details-section="copilot">{copilotContent}</div>
          ) : (
            <p className="text-xs text-muted-foreground">
              Open a note to chat about it with Copilot.
            </p>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
