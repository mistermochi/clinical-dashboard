/* Pure tree model for the Files tab (vault navigation Phase 1).
 *
 * Input is the whole-repo file list from the same recursive Git Trees
 * fetch that indexes clinical notes and images. Dot-folders (.github,
 * .obsidian, .trash later) and dot-files (.gitkeep) are hidden, but a
 * folder kept alive only by a .gitkeep still shows — empty folders are
 * kept, per Kwan's decision. No writes anywhere in this phase.
 */
import { IMAGE_FILE_RE } from "../../image-resolve";

export interface RepoFile {
  path: string;
  sha: string;
  size: number;
  /** Phase 2 staged overlay badge, when this file is not on GitHub yet. */
  staged?:
    | "new"
    | "renamed"
    | "moved"
    | "copy"
    | "folder"
    | "edited"
    | "trashed"
    | "restored";
  stagedFrom?: string;
  content?: string;
}

export type FileKind = "note" | "image" | "other";

export interface TreeNode {
  name: string;
  /** Repo path; for folders, the folder path without trailing slash. */
  path: string;
  kind: "folder" | FileKind;
  children: TreeNode[];
  /** Visible files anywhere under this folder (0 for files). */
  fileCount: number;
  sha?: string;
  size?: number;
  staged?: RepoFile["staged"];
}

export interface SortOptions {
  ascending: boolean;
  foldersFirst: boolean;
}

export function fileKind(path: string): FileKind {
  if (/\.md$/i.test(path)) return "note";
  if (IMAGE_FILE_RE.test(path)) return "image";
  return "other";
}

/** Display name: notes lose the .md, everything else keeps its name. */
export function displayName(path: string): string {
  const base = path.split("/").pop() ?? path;
  return fileKind(path) === "note" ? base.replace(/\.md$/i, "") : base;
}

/**
 * Hidden from the tree: anything inside a dot-folder, and dot-files
 * themselves. A dot-file's parent folder is NOT hidden (that is how an
 * empty folder kept by .gitkeep stays visible).
 */
export function isHiddenFile(path: string): boolean {
  const parts = path.split("/");
  return parts.some((part) => part.startsWith("."));
}

function compareNames(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

export function sortNodes(nodes: TreeNode[], opts: SortOptions): TreeNode[] {
  const dir = opts.ascending ? 1 : -1;
  const sorted = [...nodes].sort((a, b) => {
    if (opts.foldersFirst) {
      const af = a.kind === "folder" ? 0 : 1;
      const bf = b.kind === "folder" ? 0 : 1;
      if (af !== bf) return af - bf;
    }
    return dir * compareNames(a.name, b.name);
  });
  for (const node of sorted)
    if (node.children.length) node.children = sortNodes(node.children, opts);
  return sorted;
}

/** Build the folder tree from a flat whole-repo file list. */
export function buildTree(files: RepoFile[], opts: SortOptions): TreeNode[] {
  const root: TreeNode = {
    name: "",
    path: "",
    kind: "folder",
    children: [],
    fileCount: 0,
  };
  const folders = new Map<string, TreeNode>([["", root]]);
  const ensureFolder = (path: string): TreeNode => {
    const existing = folders.get(path);
    if (existing) return existing;
    const parentPath = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    const parent = ensureFolder(parentPath);
    const node: TreeNode = {
      name: path.split("/").pop() ?? path,
      path,
      kind: "folder",
      children: [],
      fileCount: 0,
    };
    folders.set(path, node);
    parent.children.push(node);
    return node;
  };

  for (const file of files) {
    const parts = file.path.split("/");
    // Inside a dot-folder: hidden entirely, folder chain included.
    if (parts.slice(0, -1).some((part) => part.startsWith("."))) continue;
    const parentPath = parts.slice(0, -1).join("/");
    const parent = ensureFolder(parentPath);
    // Dot-file (.gitkeep): folder stays, file hidden. A staged
    // .gitkeep badges its (empty) folder as staged.
    if ((parts[parts.length - 1] ?? "").startsWith(".")) {
      if (file.staged && parentPath) parent.staged = file.staged;
      continue;
    }
    parent.children.push({
      name: displayName(file.path),
      path: file.path,
      kind: fileKind(file.path),
      children: [],
      fileCount: 0,
      sha: file.sha,
      size: file.size,
      staged: file.staged,
    });
  }

  const count = (node: TreeNode): number => {
    let total = 0;
    for (const child of node.children)
      total += child.kind === "folder" ? count(child) : 1;
    node.fileCount = total;
    return total;
  };
  count(root);
  return sortNodes(root.children, opts);
}

export interface FlatRow {
  node: TreeNode;
  depth: number;
}

/**
 * Rows to render: children of collapsed folders are never materialised,
 * so a 942-entry repo renders only what is open.
 */
export function flattenVisible(
  nodes: TreeNode[],
  expanded: ReadonlySet<string>,
): FlatRow[] {
  const rows: FlatRow[] = [];
  const walk = (list: TreeNode[], depth: number) => {
    for (const node of list) {
      rows.push({ node, depth });
      if (node.kind === "folder" && expanded.has(node.path))
        walk(node.children, depth + 1);
    }
  };
  walk(nodes, 0);
  return rows;
}

/** Folder paths containing `path`, outermost first. */
export function ancestorPaths(path: string): string[] {
  const parts = path.split("/").slice(0, -1);
  return parts.map((_, i) => parts.slice(0, i + 1).join("/"));
}

/**
 * Flat search over name, full path and note aliases. Every term must
 * match somewhere; name matches rank above path-only matches.
 */
export function searchFiles(
  files: RepoFile[],
  query: string,
  aliasesByPath: ReadonlyMap<string, string[]>,
): RepoFile[] {
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const scored: { file: RepoFile; score: number }[] = [];
  for (const file of files) {
    if (isHiddenFile(file.path)) continue;
    const name = displayName(file.path).toLowerCase();
    const path = file.path.toLowerCase();
    const aliases = (aliasesByPath.get(file.path) ?? []).map((a) =>
      a.toLowerCase(),
    );
    let score = 0;
    let matched = true;
    for (const term of terms) {
      if (name === term) score += 4;
      else if (name.startsWith(term)) score += 3;
      else if (name.includes(term)) score += 2;
      else if (aliases.some((a) => a.includes(term))) score += 2;
      else if (path.includes(term)) score += 1;
      else {
        matched = false;
        break;
      }
    }
    if (matched) scored.push({ file, score });
  }
  return scored
    .sort(
      (a, b) =>
        b.score - a.score || compareNames(a.file.path, b.file.path),
    )
    .map((s) => s.file);
}

export function togglePin(pins: string[], path: string): string[] {
  return pins.includes(path)
    ? pins.filter((p) => p !== path)
    : [path, ...pins];
}

export const RECENT_CAP = 12;

export function pushRecent(recent: string[], path: string): string[] {
  return [path, ...recent.filter((p) => p !== path)].slice(0, RECENT_CAP);
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
