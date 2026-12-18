/* Files Phase 2/3/4: staged operations model (pure).
 *
 * Ops queue locally and overlay the base tree immediately; Review
 * turns the net effect into Git Data tree entries for ONE atomic
 * commit -> PR (panel/files-<date>, reused for follow-up batches).
 * Rename/move reuses the blob SHA at the new path + sha:null at the
 * old; folder ops expand per contained file; empty folders are kept
 * with .gitkeep (auto-removed when a real file lands in the folder).
 * Link rewriting (Phase 3, links.ts) updates inbound links in the
 * same commit; with the Review toggle off, link-affecting ops carry
 * the explicit warning + inbound-link count below, never silent.
 * Phase 4: delete is a staged move to .trash/<date>/<original path>
 * (hidden dot-folder), restore moves back (collision-checked),
 * permanent delete / empty trash are sha:null entries — all staged
 * in the same one-PR model, so create-then-trash nets out and
 * trash-then-recreate replaces in place.
 */
import { type RepoFile, displayName, fileKind } from "./tree";
import { detabNoteFrontmatter } from "../editor/properties";

export type StagedOp =
  | { id: string; kind: "create-note"; path: string; content: string }
  | { id: string; kind: "create-folder"; path: string }
  | {
      id: string;
      kind: "rename" | "move";
      from: string;
      to: string;
      folder: boolean;
      /** Keep the source folder (with .gitkeep) if it becomes empty. */
      keepEmptySource?: boolean;
    }
  | { id: string; kind: "duplicate"; from: string; to: string }
  | {
      id: string;
      kind: "trash";
      from: string;
      /** .trash/<yyyy-mm-dd>/<original path>, uniquified on collision. */
      to: string;
      folder: boolean;
      /** Inbound links: leave broken (default) or strip to display text. */
      linkMode: "leave" | "strip";
      /** Keep the source folder (with .gitkeep) if it becomes empty. */
      keepEmptySource?: boolean;
    }
  | { id: string; kind: "restore"; from: string; to: string; folder: boolean }
  | { id: string; kind: "permanent-delete"; path: string; folder: boolean }
  | { id: string; kind: "empty-trash"; count: number }
  | { id: string; kind: "edit"; path: string; content: string }
  /** Committed-only record of a link rewrite already in the PR, so
   * the overlay content matches the branch for the next batch. */
  | { id: string; kind: "link-rewrite"; path: string; content: string };

export interface OverlayFile extends RepoFile {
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
  /** Staged content for created/edited notes (not yet on GitHub). */
  content?: string;
}

export function newOpId(): string {
  return `op-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

const baseOf = (path: string) => path.split("/").pop() ?? path;
const dirOf = (path: string) =>
  path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";

/* ---------- name validation ---------- */

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const FORBIDDEN = /[<>:"/\\|?*]/;

export interface NameCheck {
  ok: boolean;
  /** NFC-normalised name to actually use. */
  normalized: string;
  errors: string[];
  warnings: string[];
}

/** Case/Unicode-insensitive comparison key (NFC + case fold). */
export function nameKey(name: string): string {
  return name.normalize("NFC").toLowerCase();
}

export function validateName(
  rawName: string,
  opts: {
    /** Sibling names already in the target folder (display or file names). */
    siblings?: string[];
    /** The name being renamed away from, excluded from collisions. */
    selfName?: string;
    /** Whole-vault file list for the basename-collision warning. */
    allFiles?: RepoFile[];
    /** Folder the file will live in ("" = root). */
    targetDir?: string;
    /** Extension appended to the checked name (".md" for new notes). */
    extension?: string;
  } = {},
): NameCheck {
  const errors: string[] = [];
  const warnings: string[] = [];
  const name = rawName.normalize("NFC");
  if (name !== rawName)
    warnings.push("Name was Unicode-normalised (NFC) for GitHub/Obsidian.");
  const full = name + (opts.extension ?? "");
  if (!name.trim()) errors.push("Name is empty.");
  if (name !== name.trim())
    errors.push("Name cannot start or end with a space.");
  if (name.startsWith(".")) errors.push("Name cannot start with a dot.");
  if (name.endsWith(".") || full.endsWith("."))
    errors.push("Name cannot end with a dot.");
  if (name === "." || name === "..") errors.push("That name is reserved.");
  const bad = name.match(FORBIDDEN);
  if (bad) errors.push(`Name cannot contain “${bad[0]}”.`);
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(name))
    errors.push("Name cannot contain control characters.");
  if (WINDOWS_RESERVED.test(full))
    errors.push(`“${full}” is a reserved Windows name.`);
  if (new TextEncoder().encode(full).length > 255)
    errors.push("Name is longer than 255 bytes.");
  const key = nameKey(full);
  const selfKey = opts.selfName ? nameKey(opts.selfName) : null;
  for (const sibling of opts.siblings ?? []) {
    if (nameKey(sibling) === key && key !== selfKey) {
      errors.push(
        sibling === full
          ? `“${full}” already exists in this folder.`
          : `“${full}” clashes with “${sibling}” in this folder (case/Unicode-insensitive).`,
      );
      break;
    }
  }
  if (!errors.length && opts.allFiles) {
    const elsewhere = opts.allFiles.filter(
      (f) =>
        nameKey(baseOf(f.path)) === key && dirOf(f.path) !== (opts.targetDir ?? ""),
    );
    if (elsewhere.length)
      warnings.push(
        `Another file named “${full}” exists at ${elsewhere[0]?.path}${
          elsewhere.length > 1 ? ` (+${elsewhere.length - 1} more)` : ""
        } — bare [[${displayName(full)}]] links would be ambiguous.`,
      );
  }
  return { ok: errors.length === 0, normalized: name, errors, warnings };
}

/** .git is blocked outright; these areas need an extra confirm. */
export function protectedLevel(path: string): "blocked" | "confirm" | null {
  const parts = path.split("/").filter(Boolean);
  if (parts.some((p) => p.toLowerCase() === ".git")) return "blocked";
  const first = (parts[0] ?? "").toLowerCase();
  if (first === ".github" || first === "system" || first === "template")
    return "confirm";
  if (first === "assets" && parts.length <= 2) return "confirm";
  if (parts.some((p) => p.toLowerCase() === "template")) return "confirm";
  return null;
}

/* ---------- overlay ---------- */

interface Tracked {
  path: string;
  sha: string;
  size: number;
  content?: string;
  /** Base-tree path this file came from; null when newly created. */
  origin: string | null;
  staged?: OverlayFile["staged"];
  stagedFrom?: string;
}

function track(files: RepoFile[]): Tracked[] {
  return files.map((f) => ({
    path: f.path,
    sha: f.sha,
    size: f.size,
    content: (f as OverlayFile).content,
    origin: f.path,
    staged: (f as OverlayFile).staged,
    stagedFrom: (f as OverlayFile).stagedFrom,
  }));
}

/** Ops that actually apply, in order (source must exist at that point). */
export function effectiveOps(files: RepoFile[], ops: StagedOp[]): StagedOp[] {
  const state = track(files);
  const out: StagedOp[] = [];
  for (const op of ops) {
    if (applyOp(state, op)) out.push(op);
  }
  return out;
}

function applyOp(state: Tracked[], op: StagedOp): boolean {
  switch (op.kind) {
    case "create-note": {
      if (state.some((f) => f.path === op.path)) return false;
      state.push({
        path: op.path,
        sha: "",
        size: new TextEncoder().encode(op.content).length,
        content: op.content,
        origin: null,
        staged: "new",
      });
      return true;
    }
    case "create-folder": {
      const keep = `${op.path}/.gitkeep`;
      if (state.some((f) => f.path === keep)) return false;
      if (state.some((f) => f.path.startsWith(`${op.path}/`))) return false;
      state.push({
        path: keep,
        sha: "",
        size: 0,
        content: "",
        origin: null,
        staged: "folder",
      });
      return true;
    }
    case "duplicate": {
      const src = state.find((f) => f.path === op.from);
      if (!src || state.some((f) => f.path === op.to)) return false;
      state.push({
        path: op.to,
        sha: src.sha,
        size: src.size,
        content: src.content,
        origin: null,
        staged: "copy",
        stagedFrom: op.from,
      });
      return true;
    }
    case "edit":
    case "link-rewrite": {
      const target = state.find((f) => f.path === op.path);
      if (!target) return false;
      target.content = op.content;
      target.size = new TextEncoder().encode(op.content).length;
      if (!target.staged) target.staged = "edited";
      return true;
    }
    case "trash": {
      if (op.from === ".trash" || op.from.startsWith(".trash/")) return false;
      if (!op.to.startsWith(".trash/")) return false;
      const targets = op.folder
        ? state.filter((f) => f.path.startsWith(`${op.from}/`))
        : state.filter((f) => f.path === op.from);
      if (!targets.length) return false;
      const targetSet = new Set(targets);
      if (
        state.some(
          (f) =>
            !targetSet.has(f) &&
            (f.path === op.to || f.path.startsWith(`${op.to}/`)),
        )
      )
        return false;
      for (const f of targets) {
        if (f.origin === null) {
          // Created/duplicated in this batch and never on GitHub:
          // trashing it nets out instead of adding a trash copy.
          state.splice(state.indexOf(f), 1);
        } else {
          f.stagedFrom = f.path;
          f.path = op.folder
            ? `${op.to}/${f.path.slice(op.from.length + 1)}`
            : op.to;
          f.staged = "trashed";
        }
      }
      if (op.keepEmptySource) {
        const sourceDir = dirOf(op.from);
        if (
          sourceDir &&
          !state.some((f) => f.path.startsWith(`${sourceDir}/`))
        )
          state.push({
            path: `${sourceDir}/.gitkeep`,
            sha: "",
            size: 0,
            content: "",
            origin: null,
            staged: "folder",
          });
      }
      return true;
    }
    case "restore": {
      if (!op.from.startsWith(".trash/")) return false;
      if (op.to === ".trash" || op.to.startsWith(".trash/")) return false;
      const targets = op.folder
        ? state.filter((f) => f.path.startsWith(`${op.from}/`))
        : state.filter((f) => f.path === op.from);
      if (!targets.length) return false;
      const targetSet = new Set(targets);
      // Collision: destination occupied (a lone .gitkeep keeping the
      // destination folder empty does not block; it is auto-removed
      // when the restored file lands beside it).
      if (
        state.some(
          (f) =>
            !targetSet.has(f) &&
            baseOf(f.path) !== ".gitkeep" &&
            (op.folder
              ? f.path === op.to || f.path.startsWith(`${op.to}/`)
              : f.path === op.to),
        )
      )
        return false;
      for (const f of targets) {
        const dest = op.folder
          ? `${op.to}/${f.path.slice(op.from.length + 1)}`
          : op.to;
        f.stagedFrom = f.path;
        f.path = dest;
        // Trash-then-restore in one batch lands back at the origin:
        // no badge, no net entry.
        f.staged =
          f.origin === dest && f.content === undefined
            ? undefined
            : "restored";
        if (!f.staged) f.stagedFrom = undefined;
      }
      return true;
    }
    case "permanent-delete": {
      if (!op.path.startsWith(".trash/")) return false;
      const targets = op.folder
        ? state.filter((f) => f.path.startsWith(`${op.path}/`))
        : state.filter((f) => f.path === op.path);
      if (!targets.length) return false;
      for (const f of targets) state.splice(state.indexOf(f), 1);
      return true;
    }
    case "empty-trash": {
      const targets = state.filter((f) => f.path.startsWith(".trash/"));
      if (!targets.length) return false;
      for (const f of targets) state.splice(state.indexOf(f), 1);
      return true;
    }
    case "rename":
    case "move": {
      const badge = op.kind === "move" ? "moved" : "renamed";
      if (op.folder) {
        const prefix = `${op.from}/`;
        const inside = state.filter((f) => f.path.startsWith(prefix));
        if (!inside.length) return false;
        if (
          state.some(
            (f) =>
              (f.path === op.to || f.path.startsWith(`${op.to}/`)) &&
              !f.path.startsWith(prefix),
          )
        )
          return false;
        for (const f of inside) {
          f.stagedFrom = f.path;
          f.path = `${op.to}/${f.path.slice(prefix.length)}`;
          if (!f.staged || f.staged === "folder") f.staged = badge;
        }
        return true;
      }
      const target = state.find((f) => f.path === op.from);
      if (!target) return false;
      if (op.to !== op.from && state.some((f) => f.path === op.to))
        return false;
      target.stagedFrom = op.from;
      target.path = op.to;
      if (!target.staged) target.staged = badge;
      return true;
    }
  }
}

/** Base files with staged ops applied — what the tree shows. */
export function applyStagedOps(
  files: RepoFile[],
  ops: StagedOp[],
): OverlayFile[] {
  const state = track(files);
  for (const op of ops) applyOp(state, op);
  return state.map((f) => ({
    path: f.path,
    sha: f.sha,
    size: f.size,
    staged: f.staged,
    stagedFrom: f.stagedFrom,
    content: f.content,
  }));
}

/* ---------- net tree entries for the atomic commit ---------- */

export interface TreeEntry {
  path: string;
  /** Blob SHA to reuse; null deletes the path. */
  sha: string | null;
  /** New content (blob created at commit time) instead of sha. */
  content?: string;
  /** Path the blob is being renamed from (sha resolved on the branch). */
  fromPath?: string;
  /** Expected blob SHA of the origin file; a mismatch on the target
   * tree means the vault moved since staging and stops the submit. */
  baseSha?: string;
  /** Content intentionally replaces an existing file (edit/link
   * rewrite), as opposed to a create that must not clash. */
  overwrite?: boolean;
}

/**
 * Net effect of `ops` on `baseFiles` as Git Data tree entries.
 * Renames reuse the blob SHA; .gitkeep is dropped when a real file
 * lands in its folder and added when keepEmptySource leaves a folder
 * empty. A file created and renamed in the same batch is one add.
 */
export function buildTreeEntries(
  baseFiles: RepoFile[],
  ops: StagedOp[],
): TreeEntry[] {
  const state = track(baseFiles);
  const applied: StagedOp[] = [];
  for (const op of ops) if (applyOp(state, op)) applied.push(op);

  // .gitkeep auto-remove: folder now holds a real file.
  const realDirs = new Set(
    state
      .filter((f) => baseOf(f.path) !== ".gitkeep")
      .map((f) => dirOf(f.path)),
  );
  const kept = state.filter(
    (f) => !(baseOf(f.path) === ".gitkeep" && realDirs.has(dirOf(f.path))),
  );

  const entries: TreeEntry[] = [];
  const finalPaths = new Set(kept.map((f) => f.path));
  const baseByPath = new Map(baseFiles.map((b) => [b.path, b]));
  /* An add landing on a base path whose file moved away in the same
   * batch (trash-then-recreate, rename onto a trashed path, restore
   * over a just-trashed file) intentionally replaces it: mark the
   * guarded overwrite so submit verifies the base SHA instead of
   * reporting a clash. */
  const replaceGuard = (f: Tracked): Partial<TreeEntry> => {
    const base = baseByPath.get(f.path);
    return base && f.origin !== f.path
      ? { overwrite: true, ...(base.sha ? { baseSha: base.sha } : {}) }
      : {};
  };
  for (const f of kept) {
    if (f.origin === f.path && f.content === undefined) continue;
    if (f.content !== undefined && f.origin !== f.path) {
      // Created (or created-then-renamed) with staged content.
      entries.push({
        path: f.path,
        sha: null,
        content: f.content,
        ...replaceGuard(f),
      });
    } else if (f.content !== undefined && f.origin === f.path) {
      // Edited in place (staged note content changed after commit).
      const base = baseFiles.find((b) => b.path === f.path) as
        | OverlayFile
        | undefined;
      if (base?.content !== f.content)
        entries.push({
          path: f.path,
          sha: null,
          content: f.content,
          overwrite: true,
          ...(f.sha ? { baseSha: f.sha } : {}),
        });
    } else if (f.origin && f.origin !== f.path) {
      entries.push({
        path: f.path,
        sha: f.sha || null,
        fromPath: f.origin,
        ...replaceGuard(f),
      });
    } else if (!f.origin) {
      // Duplicate of an existing blob.
      entries.push({
        path: f.path,
        sha: f.sha || null,
        fromPath: f.stagedFrom,
        ...replaceGuard(f),
      });
    }
  }
  // Deletes: base paths no longer present (and not replaced in place).
  const replaced = new Set(entries.map((e) => e.path));
  for (const base of baseFiles) {
    if (!finalPaths.has(base.path) && !replaced.has(base.path))
      entries.push({ path: base.path, sha: null });
  }
  // Keep-empty: source folder left with nothing gets a .gitkeep.
  for (const op of applied) {
    if (
      (op.kind !== "rename" && op.kind !== "move" && op.kind !== "trash") ||
      !op.keepEmptySource
    )
      continue;
    const sourceDir = dirOf(op.from);
    if (!sourceDir) continue;
    const stillThere = kept.some((f) => f.path.startsWith(`${sourceDir}/`));
    const keepPath = `${sourceDir}/.gitkeep`;
    if (!stillThere && !entries.some((e) => e.path === keepPath))
      entries.push({ path: keepPath, sha: null, content: "" });
  }
  return entries.sort((a, b) => a.path.localeCompare(b.path));
}

/* ---------- labels + link warnings (Phase 3 rewrites; warn now) ---------- */

export function opLabel(op: StagedOp): string {
  switch (op.kind) {
    case "create-note":
      return `New note ${op.path}`;
    case "create-folder":
      return `New folder ${op.path}/`;
    case "rename":
      return `Rename ${op.from}${op.folder ? "/" : ""} → ${op.to}${op.folder ? "/" : ""}`;
    case "move":
      return `Move ${op.from}${op.folder ? "/" : ""} → ${op.to}${op.folder ? "/" : ""}`;
    case "duplicate":
      return `Duplicate ${op.from} → ${op.to}`;
    case "trash":
      return `Move to trash ${op.from}${op.folder ? "/" : ""} → ${op.to}${op.folder ? "/" : ""}${
        op.linkMode === "strip" ? " (strip inbound links)" : ""
      }`;
    case "restore":
      return `Restore ${op.from}${op.folder ? "/" : ""} → ${op.to}${op.folder ? "/" : ""}`;
    case "permanent-delete":
      return `Delete permanently ${op.path}${op.folder ? "/" : ""}`;
    case "empty-trash":
      return `Empty trash (${op.count} file${op.count === 1 ? "" : "s"})`;
    case "edit":
      return `Edit staged note ${op.path}`;
    case "link-rewrite":
      return `Update links in ${op.path}`;
  }
}

export interface InboundLinks {
  /** Bare [[Title]] / ![[file.png]] links (break on title rename). */
  bare: number;
  /** Path-form [[folder/Title]] links (break on move/folder rename). */
  pathForm: number;
  files: string[];
}

function stripCode(text: string): string {
  return text
    .replace(/```[\s\S]*?(?:```|$)/g, " ")
    .replace(/~~~[\s\S]*?(?:~~~|$)/g, " ")
    .replace(/`[^`\n]*`/g, " ")
    .replace(/%%[\s\S]*?%%/g, " ");
}

/** Count inbound wikilinks to a file from cached note bodies.
 * `excludeSource` skips linking notes that are themselves inside the
 * deleted folder (their links travel to trash with them). */
export function countInboundLinks(
  bodies: { path: string; text: string }[],
  targetPath: string,
  excludeSource?: (path: string) => boolean,
): InboundLinks {
  const title = displayName(targetPath);
  const base = baseOf(targetPath);
  const noExt = targetPath.replace(/\.md$/i, "");
  let bare = 0;
  let pathForm = 0;
  const files: string[] = [];
  for (const body of bodies) {
    if (body.path === targetPath) continue;
    if (excludeSource?.(body.path)) continue;
    let hit = false;
    for (const m of stripCode(body.text).matchAll(
      /!?\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g,
    )) {
      const target = (m[1] ?? "").trim();
      if (!target) continue;
      if (target.includes("/")) {
        if (target === noExt || target === targetPath) {
          pathForm++;
          hit = true;
        }
      } else if (target === title || target === base) {
        bare++;
        hit = true;
      }
    }
    // Markdown links/images + reference definitions resolving to the
    // target (relative to the linking note, or vault-root form).
    const dests: string[] = [];
    for (const m of stripCode(body.text).matchAll(
      /!?\[(?:\\.|[^\]\\])*\]\(\s*(<[^>\n]*>|[^\s)]+)/g,
    ))
      dests.push(m[1] ?? "");
    for (const m of stripCode(body.text).matchAll(
      /^[ \t]{0,3}\[(?!\^)[^\]\n]+\]:[ \t]*(<[^>\n]*>|\S+)/gm,
    ))
      dests.push(m[1] ?? "");
    for (const rawDest of dests) {
      const dest = rawDest.replace(/^<|>$/g, "").split("#")[0] ?? "";
      if (!dest || /^[a-z][a-z0-9+.-]*:/i.test(dest)) continue;
      let decoded = dest;
      try {
        decoded = decodeURIComponent(dest);
      } catch {
        /* keep as written */
      }
      const joined = decoded.startsWith("/")
        ? decoded.slice(1)
        : (() => {
            const parts = dirOf(body.path)
              ? dirOf(body.path).split("/")
              : [];
            for (const seg of decoded.split("/")) {
              if (seg === "" || seg === ".") continue;
              if (seg === "..") parts.pop();
              else parts.push(seg);
            }
            return parts.join("/");
          })();
      if (
        joined === targetPath ||
        `${joined}.md` === targetPath ||
        decoded === targetPath ||
        `${decoded}.md` === targetPath
      ) {
        pathForm++;
        hit = true;
      }
    }
    if (hit) files.push(body.path);
  }
  return { bare, pathForm, files };
}

export interface LinkWarning {
  /** Links that will break (not auto-updated until Phase 3). */
  breaking: number;
  bare: number;
  pathForm: number;
  files: string[];
  message: string;
  /** Review requires the explicit ack checkbox for this warning
   * (rename/move with Update links off). Trash-leave and permanent
   * delete were already confirmed when staged, so they only inform. */
  requiresAck: boolean;
}

/**
 * Explicit warning for a link-affecting op: rename/move when link
 * rewriting is turned off in Review, trash with links left broken,
 * permanent delete / empty trash. Null when the op cannot break
 * links (create/duplicate/edit/restore, trash with strip, or a move
 * with no path-form inbound links in the loaded bodies).
 * `baseFiles` is the tree the staged batch applies to (committed
 * overlay), so folder targets still exist there.
 */
export function linkWarningForOp(
  op: StagedOp,
  baseFiles: RepoFile[],
  bodies: { path: string; text: string }[],
): LinkWarning | null {
  if (op.kind === "permanent-delete" || op.kind === "empty-trash")
    return {
      breaking: 0,
      bare: 0,
      pathForm: 0,
      files: [],
      requiresAck: false,
      message:
        op.kind === "empty-trash"
          ? "Emptying the trash is permanent once this PR merges — trashed files cannot be restored after that."
          : "Permanent delete cannot be undone once this PR merges.",
    };
  if (op.kind === "trash" && op.linkMode === "strip") return null;
  if (op.kind !== "rename" && op.kind !== "move" && op.kind !== "trash")
    return null;
  const targets = op.folder
    ? baseFiles
        .filter((f) => f.path.startsWith(`${op.from}/`))
        .map((f) => f.path)
    : [op.from];
  const excludeSource =
    op.kind === "trash"
      ? (path: string) =>
          op.folder ? path.startsWith(`${op.from}/`) : path === op.from
      : undefined;
  let bare = 0;
  let pathForm = 0;
  const files = new Set<string>();
  for (const target of targets) {
    const links = countInboundLinks(bodies, target, excludeSource);
    bare += links.bare;
    pathForm += links.pathForm;
    for (const f of links.files) files.add(f);
  }
  if (op.kind === "trash") {
    const breaking = bare + pathForm;
    return {
      breaking,
      bare,
      pathForm,
      files: [...files],
      requiresAck: false,
      message:
        breaking > 0
          ? `Inbound links are left as written: ${breaking} link${breaking === 1 ? "" : "s"} in loaded notes will break while this is in the trash, and work again if restored.`
          : "No inbound links found in loaded notes; links are left as written, so any in unloaded notes break while this is in the trash and work again if restored.",
    };
  }
  const titleChanged =
    !op.folder && baseOf(op.from) !== baseOf(op.to);
  // Bare links break only when a basename changes; path-form links
  // break on any rename/move/folder rename.
  const breaking = (titleChanged ? bare : 0) + pathForm;
  if (!titleChanged && !op.folder && pathForm === 0) return null;
  const what = op.folder
    ? "Renaming this folder"
    : titleChanged
      ? fileKind(op.from) === "note"
        ? "Renaming this note"
        : "Renaming this file"
      : "Moving this file";
  return {
    breaking,
    bare,
    pathForm,
    files: [...files],
    requiresAck: true,
    message:
      `${what} will not update links (Update links is off in Review). ` +
      (breaking > 0
        ? `${breaking} inbound link${breaking === 1 ? "" : "s"} in loaded notes ` +
          `(${bare} bare, ${pathForm} path-form) would break until fixed.`
        : `No inbound links found in loaded notes, but unloaded notes may still link here.`),
  };
}

/* ---------- new-note content ---------- */

function slugOf(title: string): string {
  return title
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Blank new note: pilot frontmatter defaults by folder under
 * clinical/<type>/<specialty>/, plain heading elsewhere.
 */
export function blankNoteContent(title: string, folder: string): string {
  const parts = folder.split("/").filter(Boolean);
  if (parts[0] === "clinical" && parts.length >= 2) {
    const type = parts[1] ?? "other";
    const specialty = parts.length >= 3 ? (parts[2] ?? "") : "";
    const lines = [
      "---",
      `id: ${slugOf(title) || "note"}`,
      `type: ${type}`,
      ...(specialty ? [`specialty: ${specialty}`] : []),
      "depth: stub",
      "volatility: medium",
      "status: to-review",
      "evidence_sources: []",
      "---",
      "",
      `# ${title}`,
      "",
    ];
    return lines.join("\n");
  }
  return `# ${title}\n\n`;
}

/** Condition template file under a Template/ folder, if one exists. */
export function findTemplateFile(files: RepoFile[]): RepoFile | null {
  const candidates = files.filter(
    (f) =>
      /\.md$/i.test(f.path) &&
      f.path
        .split("/")
        .slice(0, -1)
        .some((p) => p.toLowerCase() === "template"),
  );
  return (
    candidates.find((f) => /condition/i.test(baseOf(f.path))) ??
    candidates[0] ??
    null
  );
}

export function applyTemplate(raw: string, title: string): string {
  // Vault templates may carry tab-indented frontmatter lists (invalid
  // YAML); detab the frontmatter so the new note passes validation.
  return detabNoteFrontmatter(
    raw
      .replace(/\{\{\s*title\s*\}\}/gi, title)
      .replace(/\{\{\s*date\s*\}\}/gi, new Date().toISOString().slice(0, 10)),
  );
}

/** Unique "X copy" / "X copy 2" sibling name for Duplicate. */
export function duplicateName(path: string, siblings: string[]): string {
  const base = baseOf(path);
  const dot = base.lastIndexOf(".");
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const ext = dot > 0 ? base.slice(dot) : "";
  const taken = new Set(siblings.map(nameKey));
  let candidate = `${stem} copy${ext}`;
  let i = 2;
  while (taken.has(nameKey(candidate))) candidate = `${stem} copy ${i++}${ext}`;
  return candidate;
}

/** All folder paths in a file list (for the Move picker), sorted. */
export function folderPaths(files: RepoFile[]): string[] {
  const folders = new Set<string>();
  for (const f of files) {
    const parts = f.path.split("/").slice(0, -1);
    for (let i = 1; i <= parts.length; i++)
      folders.add(parts.slice(0, i).join("/"));
  }
  return [...folders]
    .filter((p) => !p.split("/").some((seg) => seg.startsWith(".")))
    .sort((a, b) => a.localeCompare(b));
}

/** Path remap for local state (pins/recent/review/drafts/outbox). */
export function remapPath(
  path: string,
  from: string,
  to: string,
  folder: boolean,
): string {
  if (folder)
    return path === from || path.startsWith(`${from}/`)
      ? to + path.slice(from.length)
      : path;
  return path === from ? to : path;
}

/* ---------- offline queue payload (outbox files_pr rows) ---------- */

export interface QueuedFilesPr {
  pendingId: number;
  summary: string;
  summaryLines: string[];
  entries: TreeEntry[];
  ops: StagedOp[];
}

export function queuedFilesPr(row: {
  id: number;
  kind: string;
  detail: Record<string, unknown>;
}): QueuedFilesPr | null {
  if (row.kind !== "files_pr") return null;
  const payload = row.detail.filesPr;
  if (!payload || typeof payload !== "object") return null;
  const p = payload as Record<string, unknown>;
  const entries = (Array.isArray(p.entries) ? p.entries : []).filter(
    (e): e is TreeEntry =>
      Boolean(e) &&
      typeof e === "object" &&
      typeof (e as TreeEntry).path === "string" &&
      ((e as TreeEntry).sha === null ||
        typeof (e as TreeEntry).sha === "string" ||
        typeof (e as TreeEntry).content === "string"),
  );
  if (!entries.length) return null;
  return {
    pendingId: row.id,
    summary: typeof p.summary === "string" ? p.summary : "Files changes",
    summaryLines: Array.isArray(p.summaryLines)
      ? p.summaryLines.filter((l): l is string => typeof l === "string")
      : [],
    entries,
    ops: Array.isArray(p.ops) ? (p.ops as StagedOp[]) : [],
  };
}
