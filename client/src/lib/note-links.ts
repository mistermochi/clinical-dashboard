/* Pure wikilink, backlink, and related-note helpers extracted from
 * features/note/related.tsx so copilot and evidence hooks don't import
 * from a feature UI component. */
import { normNoteText as normText } from "./text";

export interface NoteLinkRef {
  slug: string;
  title: string;
  aliases: string[];
  repoPath: string;
  sha?: string;
  body?: string;
  bodyLoaded?: boolean;
}

export const CURATED_RELATED: Record<string, string[]> = {
  // Graves' <-> hyperthyroidism <-> Subclinical Hyperthyroidism
  "graves-disease": ["hyperthyroidism"],
  hyperthyroidism: [
    "graves-disease",
    "subclinical-hyperthyroidism",
    "subclinical-hypothyroidism",
  ],
  "subclinical-hyperthyroidism": ["hyperthyroidism"],
  // Hypothyroidism <-> Subclinical Hypothyroidism <-> hyperthyroidism
  hypothyroidism: ["subclinical-hypothyroidism"],
  "subclinical-hypothyroidism": ["hypothyroidism", "hyperthyroidism"],
  // T1DM <-> Euglycemic ketoacidosis <-> Gestational diabetes
  t1dm: ["euglycemic-ketoacidosis"],
  "euglycemic-ketoacidosis": ["t1dm", "gestational-diabetes"],
  "gestational-diabetes": ["euglycemic-ketoacidosis", "metabolic-syndrome"],
  // Obesity <-> Metabolic Syndrome <-> Gestational diabetes
  obesity: ["metabolic-syndrome"],
  "metabolic-syndrome": ["obesity", "gestational-diabetes"],
  // Osteoporosis <-> Adrenal insufficiency
  osteoporosis: ["adrenal-insufficiency"],
  "adrenal-insufficiency": ["osteoporosis"],
};

/* Wikilink targets per note version, cached so backlink scans over the
   whole vault stay cheap while bodies stream in. */
export const wikilinkCache = new Map<string, string[]>();

export function wikilinkTargets(note: NoteLinkRef): string[] {
  if (!note.body) return [];
  const key = `${note.repoPath}|${note.sha ?? note.body.length}`;
  const cached = wikilinkCache.get(key);
  if (cached) return cached;
  const targets: string[] = [];
  for (const m of note.body.matchAll(/\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|[^\]]+)?\]\]/g)) {
    const target = (m[1] ?? "").split("/").pop()?.replace(/\.md$/i, "").trim();
    if (target) targets.push(target);
  }
  while (wikilinkCache.size >= 900) {
    const oldest = wikilinkCache.keys().next().value;
    if (oldest === undefined) break;
    wikilinkCache.delete(oldest);
  }
  wikilinkCache.set(key, targets);
  return targets;
}

export function noteNames(note: NoteLinkRef): string[] {
  return [note.title, note.slug, ...note.aliases].map((n) =>
    normText(n).replace(/[-_]+/g, " "),
  );
}

export interface RelatedNote<T extends NoteLinkRef = NoteLinkRef> {
  note: T;
  via: "Linked" | "Related";
}

/** Related = wikilinks in/out of the live body, plus curated pilot relations. */
export function relatedNotes<T extends NoteLinkRef>(
  note: T,
  all: T[],
): RelatedNote<T>[] {
  const bySlug = new Map<string, RelatedNote<T>>();
  const add = (target: T | undefined, via: RelatedNote<T>["via"]) => {
    if (!target || target.slug === note.slug) return;
    const existing = bySlug.get(target.slug);
    if (!existing || (existing.via === "Related" && via === "Linked"))
      bySlug.set(target.slug, { note: target, via });
  };
  const byName = new Map<string, T>();
  for (const n of all)
    for (const name of noteNames(n)) if (!byName.has(name)) byName.set(name, n);
  const resolve = (name: string) =>
    byName.get(normText(name).replace(/[-_]+/g, " "));
  for (const target of wikilinkTargets(note)) add(resolve(target), "Linked");
  const myNames = new Set(noteNames(note));
  for (const other of all) {
    if (other.slug === note.slug || !other.bodyLoaded) continue;
    if (
      wikilinkTargets(other).some((t) =>
        myNames.has(normText(t).replace(/[-_]+/g, " ")),
      )
    )
      add(other, "Linked");
  }
  for (const slug of CURATED_RELATED[note.slug] ?? [])
    add(all.find((n) => n.slug === slug), "Related");
  return [...bySlug.values()]
    .sort(
      (a, b) =>
        (a.via === b.via ? 0 : a.via === "Linked" ? -1 : 1) ||
        a.note.title.localeCompare(b.note.title),
    )
    .slice(0, 6);
}

/** Notes that wikilink TO this note (Obsidian backlinks), from the
 *  loaded-body wikilink index. Unloaded bodies cannot be scanned, so
 *  this grows as indexing completes — same basis as Related. */
export function backlinks<T extends NoteLinkRef>(note: T, all: T[]): T[] {
  const myNames = new Set(noteNames(note));
  return all
    .filter(
      (other) =>
        other.slug !== note.slug &&
        other.bodyLoaded &&
        wikilinkTargets(other).some((t) =>
          myNames.has(normText(t).replace(/[-_]+/g, " ")),
        ),
    )
    .sort((a, b) => a.title.localeCompare(b.title));
}

/** Notes this note wikilinks to (outgoing), resolved by title/alias. */
export function outgoingLinks<T extends NoteLinkRef>(note: T, all: T[]): T[] {
  const byName = new Map<string, T>();
  for (const n of all)
    for (const name of noteNames(n)) if (!byName.has(name)) byName.set(name, n);
  const seen = new Set<string>();
  const out: T[] = [];
  for (const target of wikilinkTargets(note)) {
    const hit = byName.get(normText(target).replace(/[-_]+/g, " "));
    if (hit && hit.slug !== note.slug && !seen.has(hit.slug)) {
      seen.add(hit.slug);
      out.push(hit);
    }
  }
  return out.sort((a, b) => a.title.localeCompare(b.title));
}
