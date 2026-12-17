/* Files Phase 4: trash model (pure).
 *
 * Delete moves a file/folder to .trash/<yyyy-mm-dd>/<original path>
 * in the same staged atomic PR; the dot-folder hides it from the
 * tree, Files search and the clinical index (Lookup). The Trash
 * view lists what is under .trash/ grouped by date and original
 * path; restore is a staged move back (collision-checked, rename
 * offered), permanent delete / empty trash are staged sha:null
 * entries. No auto-purge.
 */
import { type StagedOp, protectedLevel } from "./ops";
import { type RepoFile, displayName } from "./tree";

const baseOf = (path: string) => path.split("/").pop() ?? path;
const dirOf = (path: string) =>
  path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isTrashPath(path: string): boolean {
  return path.startsWith(".trash/") && path.length > ".trash/".length;
}

/**
 * .trash/<date>/<original path> -> parts. A flat .trash/<file>
 * (Obsidian's own trash layout, if the vault ever gains one) parses
 * with date "" and restores to the vault root.
 */
export function parseTrashPath(
  path: string,
): { date: string; originalPath: string } | null {
  if (!isTrashPath(path)) return null;
  const rest = path.slice(".trash/".length);
  const first = rest.split("/")[0] ?? "";
  if (DATE_RE.test(first) && rest.length > first.length + 1)
    return { date: first, originalPath: rest.slice(first.length + 1) };
  return { date: "", originalPath: rest };
}

function uniquify(
  files: RepoFile[],
  candidate: string,
  folder: boolean,
): string {
  const taken = (path: string) =>
    files.some(
      (f) =>
        f.path === path || (folder && f.path.startsWith(`${path}/`)),
    );
  if (!taken(candidate)) return candidate;
  const dir = dirOf(candidate);
  const base = baseOf(candidate);
  const dot = folder ? -1 : base.lastIndexOf(".");
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const ext = dot > 0 ? base.slice(dot) : "";
  for (let i = 2; ; i++) {
    const next = join(dir, `${stem} (${i})${ext}`);
    if (!taken(next)) return next;
  }
}

/**
 * Where a delete lands: .trash/<date>/<original path>, uniquified
 * with " (2)" etc. when the same path was already trashed that day
 * (so a second delete never overwrites the first trash copy).
 */
export function trashDestination(
  files: RepoFile[],
  from: string,
  folder: boolean,
  date: string,
): string {
  return uniquify(files, `.trash/${date}/${from}`, folder);
}

/** Files a delete/restore/permanent op would touch, recursive. */
export function targetsUnder(
  files: RepoFile[],
  path: string,
  folder: boolean,
): RepoFile[] {
  return folder
    ? files.filter((f) => f.path.startsWith(`${path}/`))
    : files.filter((f) => f.path === path);
}

/** Recursive real-file count (.gitkeep placeholders excluded). */
export function realFileCount(files: RepoFile[]): number {
  return files.filter((f) => baseOf(f.path) !== ".gitkeep").length;
}

/**
 * Restore destination occupied? A lone .gitkeep keeping the
 * destination folder empty does not block (auto-removed on landing).
 */
export function restoreCollision(
  files: RepoFile[],
  to: string,
  folder: boolean,
): boolean {
  return files.some(
    (f) =>
      !isTrashPath(f.path) &&
      baseOf(f.path) !== ".gitkeep" &&
      (folder ? f.path === to || f.path.startsWith(`${to}/`) : f.path === to),
  );
}

/**
 * Original path when free, else "Name (restored).md" / "Folder
 * (restored)" / "Name (restored 2).md" — the rename offered when
 * restore collides with a file recreated since the delete.
 */
export function suggestedRestorePath(
  files: RepoFile[],
  originalPath: string,
  folder: boolean,
): string {
  if (!restoreCollision(files, originalPath, folder)) return originalPath;
  const dir = dirOf(originalPath);
  const base = baseOf(originalPath);
  const dot = folder ? -1 : base.lastIndexOf(".");
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const ext = dot > 0 ? base.slice(dot) : "";
  for (let i = 1; ; i++) {
    const candidate = join(
      dir,
      i === 1 ? `${stem} (restored)${ext}` : `${stem} (restored ${i})${ext}`,
    );
    if (!restoreCollision(files, candidate, folder)) return candidate;
  }
}

/**
 * Delete protection: .git blocked; system/Template/assets areas and
 * any folder inside assets need the extra confirm. (.github is a
 * dot-folder and never reaches the tree; protectedLevel covers it.)
 */
export function deleteProtection(
  path: string,
  folder: boolean,
): "blocked" | "confirm" | null {
  const level = protectedLevel(path);
  if (level) return level;
  const first = (path.split("/")[0] ?? "").toLowerCase();
  if (first === "assets" && folder) return "confirm";
  if (first === ".trash") return "blocked";
  return null;
}

/* ---------- Trash view grouping ---------- */

export interface TrashItem {
  /** Trash path of the item (folder path or file path). */
  trashPath: string;
  /** yyyy-mm-dd the item was trashed, "" for flat/legacy trash. */
  date: string;
  originalPath: string;
  folder: boolean;
  files: RepoFile[];
  /** Real files inside (.gitkeep excluded); 0 = empty folder. */
  fileCount: number;
  size: number;
  /** Staged/committed trash not yet merged. */
  staged: boolean;
}

function makeItem(
  trashPath: string,
  date: string,
  originalPath: string,
  folder: boolean,
  files: RepoFile[],
): TrashItem {
  return {
    trashPath,
    date,
    originalPath,
    folder,
    files,
    fileCount: realFileCount(files),
    size: files.reduce((sum, f) => sum + f.size, 0),
    staged: files.some((f) => f.staged === "trashed"),
  };
}

/**
 * Group .trash/ contents into restorable items. Staged/committed
 * trash ops claim their exact files first (a folder delete stays one
 * item); the rest (merged earlier) is inferred: a folder whose
 * original location no longer exists in the live tree and which
 * holds 2+ trashed files from the same date groups as that folder,
 * everything else lists per file. An empty folder trashed via its
 * .gitkeep lists as a folder item.
 */
export function groupTrashItems(
  files: RepoFile[],
  ops: StagedOp[],
): TrashItem[] {
  const trashFiles = files.filter((f) => isTrashPath(f.path));
  if (!trashFiles.length) return [];
  const live = files.filter((f) => !isTrashPath(f.path));
  const claimed = new Set<string>();
  const items: TrashItem[] = [];

  for (const op of ops) {
    if (op.kind !== "trash") continue;
    const mine = targetsUnder(trashFiles, op.to, op.folder).filter(
      (f) => !claimed.has(f.path),
    );
    if (!mine.length) continue;
    for (const f of mine) claimed.add(f.path);
    const date = parseTrashPath(op.to)?.date ?? "";
    items.push(makeItem(op.to, date, op.from, op.folder, mine));
  }

  const rest = trashFiles.filter((f) => !claimed.has(f.path));
  const byDate = new Map<string, RepoFile[]>();
  for (const f of rest) {
    const date = parseTrashPath(f.path)?.date ?? "";
    const list = byDate.get(date) ?? [];
    list.push(f);
    byDate.set(date, list);
  }

  for (const [date, dateFiles] of byDate) {
    const originalOf = (f: RepoFile) =>
      parseTrashPath(f.path)?.originalPath ?? f.path;
    const remaining = new Set(dateFiles);
    // Infer trashed folders: shallowest original folder that is gone
    // from the live tree and still holds 2+ ungrouped trash files.
    for (;;) {
      const counts = new Map<string, RepoFile[]>();
      for (const f of remaining) {
        const parts = originalOf(f).split("/").slice(0, -1);
        for (let i = 1; i <= parts.length; i++) {
          const folder = parts.slice(0, i).join("/");
          const list = counts.get(folder) ?? [];
          list.push(f);
          counts.set(folder, list);
        }
      }
      const candidates = [...counts.entries()]
        .filter(
          ([folder, list]) =>
            list.length >= 2 &&
            !live.some((f) => f.path.startsWith(`${folder}/`)),
        )
        .sort(
          (a, b) =>
            a[0].split("/").length - b[0].split("/").length ||
            a[0].localeCompare(b[0]),
        );
      const pick = candidates[0];
      if (!pick) break;
      const [folder, list] = pick;
      for (const f of list) remaining.delete(f);
      items.push(
        makeItem(
          date ? `.trash/${date}/${folder}` : `.trash/${folder}`,
          date,
          folder,
          true,
          list,
        ),
      );
    }
    for (const f of remaining) {
      const original = originalOf(f);
      if (baseOf(f.path) === ".gitkeep") {
        // Empty folder kept by .gitkeep, trashed as a folder.
        const folder = dirOf(original);
        items.push(makeItem(dirOf(f.path), date, folder, true, [f]));
      } else {
        items.push(makeItem(f.path, date, original, false, [f]));
      }
    }
  }

  return items.sort(
    (a, b) =>
      b.date.localeCompare(a.date) ||
      a.originalPath.localeCompare(b.originalPath),
  );
}

/** Display name for a trash item (folder name or note title). */
export function trashItemName(item: TrashItem): string {
  return item.folder
    ? baseOf(item.originalPath)
    : displayName(item.originalPath);
}
