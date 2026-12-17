/* Files Phase 5: multi-select bulk compose, drag-drop validity,
 * keyboard tree navigation, Review grouping (pure).
 *
 * Bulk Move/Trash compose ordinary staged ops (one per item) against
 * a simulated overlay, so the existing one-PR Review, link rewriting
 * and atomic commit handle them unchanged. Items that cannot move —
 * name collision at the destination, already there, own descendant,
 * protected/blocked, gone — are skipped and reported per item, never
 * silently dropped and never blocking the rest of the batch.
 */
import {
  type LinkWarning,
  type StagedOp,
  type TreeEntry,
  applyStagedOps,
  nameKey,
  newOpId,
  opLabel,
  protectedLevel,
} from "./ops";
import { deleteProtection, isTrashPath, trashDestination } from "./trash";
import { type RepoFile } from "./tree";

export interface SelectionItem {
  path: string;
  folder: boolean;
}

export interface SkippedItem {
  path: string;
  folder: boolean;
  reason: string;
}

export interface BulkCompose {
  ops: StagedOp[];
  /** Items the ops cover (after dedupe). */
  moved: SelectionItem[];
  skipped: SkippedItem[];
  /** Destination/source touches a protected area — confirm first. */
  needsProtectedAck: boolean;
  /** Recursive real files covered by the ops (.gitkeep excluded). */
  fileCount: number;
}

const baseOf = (path: string) => path.split("/").pop() ?? path;
const dirOf = (path: string) =>
  path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);
const under = (path: string, folder: string) =>
  path === folder || path.startsWith(`${folder}/`);

function exists(files: RepoFile[], item: SelectionItem): boolean {
  return item.folder
    ? files.some((f) => f.path.startsWith(`${item.path}/`))
    : files.some((f) => f.path === item.path);
}

function realCount(files: RepoFile[], items: SelectionItem[]): number {
  const covered = new Set<string>();
  for (const item of items)
    for (const f of files)
      if (
        (item.folder ? f.path.startsWith(`${item.path}/`) : f.path === item.path) &&
        baseOf(f.path) !== ".gitkeep"
      )
        covered.add(f.path);
  return covered.size;
}

/**
 * Dedupe a selection: exact repeats drop, and anything inside a
 * selected folder drops (the folder op already covers it). Order is
 * preserved; folders claim their descendants regardless of order.
 */
export function normalizeSelection(items: SelectionItem[]): {
  items: SelectionItem[];
  dropped: SkippedItem[];
} {
  const folders = items.filter((i) => i.folder).map((i) => i.path);
  const seen = new Set<string>();
  const kept: SelectionItem[] = [];
  const dropped: SkippedItem[] = [];
  for (const item of items) {
    const key = `${item.folder ? "d" : "f"}:${item.path}`;
    if (seen.has(key)) {
      dropped.push({ ...item, reason: "selected twice" });
      continue;
    }
    seen.add(key);
    const parent = folders.find(
      (folder) =>
        folder !== item.path && item.path.startsWith(`${folder}/`),
    );
    if (parent) {
      dropped.push({
        ...item,
        reason: `already inside selected folder ${parent}/`,
      });
      continue;
    }
    kept.push(item);
  }
  return { items: kept, dropped };
}

/** Sibling names (files + folders) directly inside `dir`. */
function siblingNames(files: RepoFile[], dir: string): Map<string, string> {
  const names = new Map<string, string>();
  for (const f of files) {
    if (isTrashPath(f.path)) continue;
    const parent = dirOf(f.path);
    if (parent === dir) names.set(nameKey(baseOf(f.path)), baseOf(f.path));
    // Folder names one level below dir.
    if (dir === "" || f.path.startsWith(`${dir}/`)) {
      const rest = dir === "" ? f.path : f.path.slice(dir.length + 1);
      const parts = rest.split("/");
      if (parts.length > 1 && parts[0])
        names.set(nameKey(parts[0]), parts[0]);
    }
  }
  return names;
}

/**
 * Compose bulk Move ops into `destDir` ("" = vault root). Each item
 * is judged against the overlay after the ops composed so far, so
 * two same-named files from different folders collide with each
 * other and the second is reported, not overwritten.
 */
export function composeBulkMove(
  files: RepoFile[],
  selection: SelectionItem[],
  destDir: string,
  opts: { keepEmptySource?: boolean } = {},
): BulkCompose {
  const { items, dropped } = normalizeSelection(selection);
  const skipped: SkippedItem[] = [...dropped];
  const ops: StagedOp[] = [];
  const moved: SelectionItem[] = [];
  let needsProtectedAck = false;

  for (const item of items) {
    const simulated = applyStagedOps(files, ops);
    const skip = (reason: string) => skipped.push({ ...item, reason });
    if (!exists(simulated, item)) {
      skip("no longer in the tree");
      continue;
    }
    if (isTrashPath(item.path) || item.path.startsWith(".")) {
      skip("inside a hidden folder");
      continue;
    }
    if (item.folder && under(destDir, item.path)) {
      skip(
        destDir === item.path
          ? "that is the folder itself"
          : "cannot move a folder into its own subfolder",
      );
      continue;
    }
    const dest = join(destDir, baseOf(item.path));
    if (dest === item.path) {
      skip("already in that folder");
      continue;
    }
    if (
      protectedLevel(item.path) === "blocked" ||
      protectedLevel(dest) === "blocked"
    ) {
      skip("paths inside .git are blocked");
      continue;
    }
    const clash = siblingNames(simulated, destDir).get(
      nameKey(baseOf(item.path)),
    );
    if (clash !== undefined) {
      skip(
        clash === baseOf(item.path)
          ? `“${clash}” already exists in ${destDir ? `${destDir}/` : "the vault root"}`
          : `clashes with “${clash}” in ${destDir ? `${destDir}/` : "the vault root"} (case/Unicode-insensitive)`,
      );
      continue;
    }
    if (
      protectedLevel(item.path) === "confirm" ||
      protectedLevel(dest) === "confirm"
    )
      needsProtectedAck = true;
    ops.push({
      id: newOpId(),
      kind: "move",
      from: item.path,
      to: dest,
      folder: item.folder,
      keepEmptySource: opts.keepEmptySource ?? true,
    });
    moved.push(item);
  }
  return {
    ops,
    moved,
    skipped,
    needsProtectedAck,
    fileCount: realCount(files, moved),
  };
}

/**
 * Compose bulk Move-to-trash ops. Destinations uniquify against the
 * simulated overlay, so trashing the same path twice in one batch
 * (or a path already in today's trash) never overwrites a copy.
 */
export function composeBulkTrash(
  files: RepoFile[],
  selection: SelectionItem[],
  date: string,
  linkMode: "leave" | "strip" = "leave",
  opts: { keepEmptySource?: boolean } = {},
): BulkCompose {
  const { items, dropped } = normalizeSelection(selection);
  const skipped: SkippedItem[] = [...dropped];
  const ops: StagedOp[] = [];
  const moved: SelectionItem[] = [];
  let needsProtectedAck = false;

  for (const item of items) {
    const simulated = applyStagedOps(files, ops);
    const protection = deleteProtection(item.path, item.folder);
    if (protection === "blocked") {
      skipped.push({ ...item, reason: "cannot be deleted from the panel" });
      continue;
    }
    if (!exists(simulated, item)) {
      skipped.push({ ...item, reason: "no longer in the tree" });
      continue;
    }
    if (protection === "confirm") needsProtectedAck = true;
    ops.push({
      id: newOpId(),
      kind: "trash",
      from: item.path,
      to: trashDestination(simulated, item.path, item.folder, date),
      folder: item.folder,
      linkMode,
      keepEmptySource: opts.keepEmptySource ?? true,
    });
    moved.push(item);
  }
  return {
    ops,
    moved,
    skipped,
    needsProtectedAck,
    fileCount: realCount(files, moved),
  };
}

/** Bulk pin: paths to add; already-pinned are reported, not toggled. */
export function composeBulkPin(
  pins: string[],
  selection: SelectionItem[],
): { add: string[]; skipped: SkippedItem[] } {
  const { items, dropped } = normalizeSelection(selection);
  const add: string[] = [];
  const skipped: SkippedItem[] = [...dropped];
  for (const item of items) {
    if (pins.includes(item.path))
      skipped.push({ ...item, reason: "already pinned" });
    else add.push(item.path);
  }
  return { add, skipped };
}

/* ---------- drag-drop validity ---------- */

export interface DropVerdict {
  /** At least one item can land here. */
  ok: boolean;
  /** Named reason when nothing can land (shown on the indicator). */
  reason: string | null;
  compose: BulkCompose;
}

/**
 * Whether dragging `selection` onto folder `destDir` does anything.
 * Partial drops are ok (the movable items land, the rest are named
 * in the preview); a drop where every item is a no-op or invalid is
 * refused with the first named reason.
 */
export function validateDrop(
  files: RepoFile[],
  selection: SelectionItem[],
  destDir: string,
): DropVerdict {
  const compose = composeBulkMove(files, selection, destDir);
  if (compose.ops.length > 0) return { ok: true, reason: null, compose };
  const first = compose.skipped[0];
  return {
    ok: false,
    reason: first
      ? `${baseOf(first.path)}: ${first.reason}`
      : "Nothing to move here",
    compose,
  };
}

/* ---------- range selection (desktop shift-click) ---------- */

/**
 * Shift-click: union the visible rows between anchor and target
 * (inclusive) into the current selection. Rows are the ordered
 * visible paths; anchor/target outside the list select just target.
 */
export function selectRange(
  orderedPaths: string[],
  anchor: string | null,
  target: string,
  current: ReadonlySet<string>,
): Set<string> {
  const next = new Set(current);
  const a = anchor === null ? -1 : orderedPaths.indexOf(anchor);
  const b = orderedPaths.indexOf(target);
  if (a === -1 || b === -1) {
    next.add(target);
    return next;
  }
  const [lo, hi] = a <= b ? [a, b] : [b, a];
  for (let i = lo; i <= hi; i++) {
    const path = orderedPaths[i];
    if (path) next.add(path);
  }
  return next;
}

/* ---------- keyboard tree navigation (desktop) ---------- */

export interface KeyRow {
  path: string;
  folder: boolean;
  depth: number;
  expanded: boolean;
}

export interface KeyMove {
  /** Row to focus next (same row when only expand/collapse). */
  focus: string | null;
  expand?: string;
  collapse?: string;
}

/**
 * Arrow-key movement over the visible rows, Obsidian-style:
 * Down/Up step, Right expands a collapsed folder then steps into
 * it, Left collapses an expanded folder then steps to the parent.
 */
export function keyboardMove(
  rows: KeyRow[],
  current: string | null,
  key: string,
): KeyMove {
  if (!rows.length) return { focus: null };
  const idx = current === null ? -1 : rows.findIndex((r) => r.path === current);
  const row = idx >= 0 ? rows[idx] : undefined;
  switch (key) {
    case "ArrowDown":
      return { focus: rows[Math.min(idx + 1, rows.length - 1)]?.path ?? null };
    case "ArrowUp":
      return {
        focus:
          idx <= 0 ? (rows[0]?.path ?? null) : (rows[idx - 1]?.path ?? null),
      };
    case "Home":
      return { focus: rows[0]?.path ?? null };
    case "End":
      return { focus: rows[rows.length - 1]?.path ?? null };
    case "ArrowRight": {
      if (!row) return { focus: rows[0]?.path ?? null };
      if (row.folder && !row.expanded)
        return { focus: row.path, expand: row.path };
      const next = rows[idx + 1];
      if (row.folder && next && next.depth > row.depth)
        return { focus: next.path };
      return { focus: row.path };
    }
    case "ArrowLeft": {
      if (!row) return { focus: rows[0]?.path ?? null };
      if (row.folder && row.expanded)
        return { focus: row.path, collapse: row.path };
      const parent = dirOf(row.path);
      return { focus: parent || row.path };
    }
    default:
      return { focus: current };
  }
}

/* ---------- Review grouping + net effect ---------- */

export interface OpGroup {
  id: string;
  label: string;
  items: { op: StagedOp; index: number }[];
}

const GROUP_ORDER: { id: string; label: string; kinds: StagedOp["kind"][] }[] =
  [
    { id: "create", label: "New", kinds: ["create-note", "create-folder"] },
    { id: "rename", label: "Renamed", kinds: ["rename"] },
    { id: "move", label: "Moved", kinds: ["move"] },
    { id: "duplicate", label: "Duplicated", kinds: ["duplicate"] },
    { id: "edit", label: "Edited", kinds: ["edit"] },
    { id: "trash", label: "Moved to trash", kinds: ["trash"] },
    { id: "restore", label: "Restored", kinds: ["restore"] },
    {
      id: "delete",
      label: "Deleted permanently",
      kinds: ["permanent-delete", "empty-trash"],
    },
  ];

/** Staged ops grouped by type for Review; original order kept inside. */
export function groupOpsByType(ops: StagedOp[]): OpGroup[] {
  const groups: OpGroup[] = [];
  for (const spec of GROUP_ORDER) {
    const items = ops
      .map((op, index) => ({ op, index }))
      .filter(({ op }) => spec.kinds.includes(op.kind));
    if (items.length)
      groups.push({ id: spec.id, label: spec.label, items });
  }
  return groups;
}

export interface NetEffect {
  added: number;
  modified: number;
  moved: number;
  removed: number;
  /** One-line summary, e.g. "+2 added · →3 moved · −1 removed". */
  summary: string;
}

/** Net file effect of the commit entries (link rewrites = modified). */
export function netEffect(entries: TreeEntry[]): NetEffect {
  let added = 0;
  let modified = 0;
  let moved = 0;
  let removed = 0;
  for (const e of entries) {
    if (e.content !== undefined) {
      if (e.overwrite) modified++;
      else added++;
    } else if (e.fromPath) moved++;
    else if (e.sha === null) removed++;
    else moved++;
  }
  const parts: string[] = [];
  if (added) parts.push(`+${added} added`);
  if (moved) parts.push(`→${moved} moved`);
  if (modified) parts.push(`~${modified} modified`);
  if (removed) parts.push(`−${removed} removed`);
  return {
    added,
    modified,
    moved,
    removed,
    summary: parts.length ? parts.join(" · ") : "No net file change",
  };
}

/**
 * Conflict/collision lines for the top of Review: staged ops that no
 * longer apply against the current tree, warnings needing the ack,
 * ambiguous links left unchanged, unscanned-note coverage. Empty =
 * nothing to flag.
 */
export function reviewConflicts(input: {
  ineffective: StagedOp[];
  warnings: (LinkWarning | null)[];
  ambiguousCount: number;
  unscannedFiles: number;
  updateLinks: boolean;
}): string[] {
  const lines: string[] = [];
  for (const op of input.ineffective)
    lines.push(
      `No longer applies (source gone or destination taken): ${opLabel(op)} — undo it or discard the batch.`,
    );
  const ackCount = input.warnings.filter((w) => w?.requiresAck).length;
  if (!input.updateLinks && ackCount > 0)
    lines.push(
      `${ackCount} rename/move${ackCount === 1 ? "" : "s"} will break inbound links (Update links is off) — acknowledgement required below.`,
    );
  if (input.ambiguousCount > 0)
    lines.push(
      `${input.ambiguousCount} ambiguous link${input.ambiguousCount === 1 ? "" : "s"} (duplicate names) left unchanged — listed under Affected links.`,
    );
  if (input.unscannedFiles > 0)
    lines.push(
      `${input.unscannedFiles} note${input.unscannedFiles === 1 ? " is" : "s are"} not loaded yet — links in ${input.unscannedFiles === 1 ? "it" : "them"} will not be updated.`,
    );
  return lines;
}
