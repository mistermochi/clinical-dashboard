/* Editor completion (Phase 5): [[ wikilinks from the vault index
 * (titles + aliases), ![[ asset picker from the image index, # tags
 * from loaded note bodies. Pure context detection + ranking; the
 * popup itself is React in mdx-editor.tsx, positioned above the
 * editor bottom so it stays clear of the on-screen keyboard. */

export type CompletionKind = "wikilink" | "asset" | "tag";

export interface CompletionContext {
  kind: CompletionKind;
  query: string;
  /** Offset within the line where the trigger ([[, ![[, #) starts. */
  fromInLine: number;
}

export interface CompletionItem {
  label: string;
  detail?: string;
  /** Full text replacing [trigger, cursor). */
  insert: string;
}

export interface CompletionSources {
  notes: readonly { title: string; aliases: readonly string[] }[];
  assets: readonly { path: string }[];
  tags: readonly { tag: string; count: number }[];
}

const MAX_ITEMS = 8;

/** What is being completed at the cursor, from the line text before it. */
export function detectCompletion(
  lineBeforeCursor: string,
): CompletionContext | null {
  const embedAt = lineBeforeCursor.lastIndexOf("![[");
  const wikiAt = lineBeforeCursor.lastIndexOf("[[");
  const isEmbed = embedAt !== -1 && wikiAt === embedAt + 1;
  const opener = isEmbed ? embedAt : wikiAt;
  if (opener !== -1) {
    const query = lineBeforeCursor.slice(opener + (isEmbed ? 3 : 2));
    // Closed, aliased, or heading part started: completion is done.
    if (!/[\]|#]/.test(query) && !query.includes("["))
      return {
        kind: isEmbed ? "asset" : "wikilink",
        query,
        fromInLine: opener,
      };
    return null;
  }
  const tag = lineBeforeCursor.match(/(?:^|[\s(])(#[\p{L}0-9/_-]*)$/u);
  if (tag) {
    const token = tag[1] ?? "#";
    return {
      kind: "tag",
      query: token.slice(1),
      fromInLine: lineBeforeCursor.length - token.length,
    };
  }
  return null;
}

/** 0 prefix, 1 word-prefix, 2 substring, -1 no match (case-insensitive). */
function matchRank(candidate: string, query: string): number {
  if (!query) return 0;
  const c = candidate.toLowerCase();
  const q = query.toLowerCase();
  if (c.startsWith(q)) return 0;
  if (c.split(/[\s/_-]+/).some((word) => word.startsWith(q))) return 1;
  if (c.includes(q)) return 2;
  return -1;
}

export function completionItems(
  context: CompletionContext,
  sources: CompletionSources,
): CompletionItem[] {
  const { kind, query } = context;
  if (kind === "wikilink") {
    const scored: { item: CompletionItem; rank: number; alias: boolean }[] =
      [];
    for (const note of sources.notes) {
      const titleRank = matchRank(note.title, query);
      if (titleRank !== -1) {
        scored.push({
          item: { label: note.title, insert: `[[${note.title}]]` },
          rank: titleRank,
          alias: false,
        });
        continue;
      }
      for (const alias of note.aliases) {
        const aliasRank = matchRank(alias, query);
        if (aliasRank !== -1) {
          scored.push({
            item: {
              label: alias,
              detail: note.title,
              insert: `[[${note.title}|${alias}]]`,
            },
            rank: aliasRank,
            alias: true,
          });
          break;
        }
      }
    }
    return scored
      .sort(
        (a, b) =>
          a.rank - b.rank ||
          Number(a.alias) - Number(b.alias) ||
          a.item.label.length - b.item.label.length ||
          a.item.label.localeCompare(b.item.label),
      )
      .slice(0, MAX_ITEMS)
      .map((s) => s.item);
  }
  if (kind === "asset") {
    const basenameCounts = new Map<string, number>();
    for (const asset of sources.assets) {
      const base = (asset.path.split("/").pop() ?? asset.path).toLowerCase();
      basenameCounts.set(base, (basenameCounts.get(base) ?? 0) + 1);
    }
    const scored: { item: CompletionItem; rank: number; inAssets: boolean }[] =
      [];
    for (const asset of sources.assets) {
      const base = asset.path.split("/").pop() ?? asset.path;
      const rank = Math.min(
        ...[matchRank(base, query), matchRank(asset.path, query)].filter(
          (r) => r !== -1,
        ),
        99,
      );
      if (rank === 99) continue;
      // Bare filename when unique (vault convention); full path when
      // the basename is ambiguous, so the embed resolves exactly.
      const target =
        (basenameCounts.get(base.toLowerCase()) ?? 0) > 1 ? asset.path : base;
      scored.push({
        item: {
          label: base,
          detail: asset.path === base ? undefined : asset.path,
          insert: `![[${target}]]`,
        },
        rank,
        inAssets: asset.path.startsWith("assets/"),
      });
    }
    return scored
      .sort(
        (a, b) =>
          a.rank - b.rank ||
          Number(b.inAssets) - Number(a.inAssets) ||
          a.item.label.localeCompare(b.item.label),
      )
      .slice(0, MAX_ITEMS)
      .map((s) => s.item);
  }
  return sources.tags
    .map((t) => ({ t, rank: matchRank(t.tag, query) }))
    .filter((s) => s.rank !== -1)
    .sort((a, b) => a.rank - b.rank || b.t.count - a.t.count)
    .slice(0, MAX_ITEMS)
    .map((s) => ({ label: `#${s.t.tag}`, insert: `#${s.t.tag} ` }));
}

/** Tags used across loaded note bodies, most frequent first. */
export function collectTags(
  bodies: readonly (string | undefined)[],
): { tag: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const body of bodies) {
    if (!body) continue;
    for (const match of body.matchAll(
      /(?:^|[\s(])#([\p{L}][\p{L}0-9/_-]*)/gmu,
    )) {
      const tag = (match[1] ?? "").replace(/\/+$/, "");
      if (tag) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

/** Apply a chosen completion: replace [from, cursor) with its insert. */
export function applyCompletion(
  text: string,
  from: number,
  cursor: number,
  item: CompletionItem,
): { text: string; cursor: number } {
  return {
    text: text.slice(0, from) + item.insert + text.slice(cursor),
    cursor: from + item.insert.length,
  };
}

export interface PopupRect {
  left: number;
  top: number;
  bottom: number;
}
export interface PopupViewport {
  width: number;
  height: number;
  /** visualViewport offset (on-screen keyboard / pinch zoom). */
  offsetLeft?: number;
  offsetTop?: number;
}
export interface PopupPosition {
  left: number;
  top: number;
  width: number;
  maxHeight: number;
  placement: "below" | "above";
}

/**
 * Place the completion popup against the caret, always inside the
 * (visual) viewport: below the caret when it fits, flipped above
 * when below is too tight, clamped horizontally, and capped to the
 * space on the chosen side so it scrolls internally instead of
 * running off-screen (audit P0-5 — the old absolute-at-container-
 * bottom popup landed at y=877–931 on a 915px phone, and at
 * y=−471 in the sheet variant).
 */
export function completionPopupPosition(
  caret: PopupRect,
  popup: { width: number; height: number },
  viewport: PopupViewport,
  margin = 8,
  gap = 6,
): PopupPosition {
  const viewLeft = viewport.offsetLeft ?? 0;
  const viewTop = viewport.offsetTop ?? 0;
  const viewRight = viewLeft + viewport.width;
  const viewBottom = viewTop + viewport.height;
  const width = Math.max(
    0,
    Math.min(popup.width, viewport.width - margin * 2),
  );
  const left = Math.min(
    Math.max(caret.left, viewLeft + margin),
    Math.max(viewLeft + margin, viewRight - margin - width),
  );
  const spaceBelow = viewBottom - margin - (caret.bottom + gap);
  const spaceAbove = caret.top - gap - (viewTop + margin);
  const placement =
    popup.height <= spaceBelow || spaceBelow >= spaceAbove
      ? "below"
      : "above";
  const available = placement === "below" ? spaceBelow : spaceAbove;
  const maxHeight = Math.max(0, Math.min(popup.height, available));
  const top =
    placement === "below"
      ? caret.bottom + gap
      : caret.top - gap - maxHeight;
  return { left, top, width, maxHeight, placement };
}
