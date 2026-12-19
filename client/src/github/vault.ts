// Whole-vault index (tree), note/image fetch, GraphQL batched bodies (split from github.ts).

import { IMAGE_FILE_RE, type VaultAsset } from "../image-resolve";
import { GH_API, GH_CLINICAL_DIR, GH_REPO, GH_TIMEOUT_MS, slugify, type GithubConnection, type LiveNote } from "./base";
import { GithubError, fetchFailure, plainError, type GithubErrorKind } from "./errors";
import { nullableDate, parseFrontmatter } from "./frontmatter";
import { normalizeToken } from "./token";
import { decodeBase64Utf8, encodePath, gh, ghBlob, ghRaw, noteRateLimit } from "./transport";

export interface ContentsFile {
  content: string;
  encoding: string;
  sha: string;
  path: string;
}

/* ---------- whole-vault index ---------- */

/**
 * One clinical note as the tree knows it, before its body is loaded.
 * Title/path search works from this alone; the body lazy-loads on expand
 * and progressively in the background for full-text search.
 */
export interface VaultEntry {
  path: string;
  /** Filename without .md — the Obsidian note title. */
  title: string;
  /** condition, presentation, investigation, treatment, or another folder. */
  noteType: string;
  /** clinical/<type>/<specialty>/… folder, "" for notes at the type root. */
  folderSpecialty: string;
  sha: string;
  size: number;
}

export function parseVaultPath(path: string): {
  title: string;
  noteType: string;
  folderSpecialty: string;
} {
  const parts = path.split("/");
  const file = parts[parts.length - 1] ?? path;
  const title = file.replace(/\.md$/i, "");
  // clinical/<type>/[<specialty>/…]<title>.md — a loose file directly
  // under clinical/ has no type folder; its filename is not a type.
  if (parts.length <= 2) return { title, noteType: "other", folderSpecialty: "" };
  const noteType = parts[1] ?? "other";
  const folderSpecialty = parts.length > 3 ? (parts[2] ?? "") : "";
  return { title, noteType, folderSpecialty };
}

interface TreeItem {
  path: string;
  type: string;
  sha: string;
  size?: number;
}
export interface TreeResponse {
  sha: string;
  tree: TreeItem[];
  truncated: boolean;
}

export interface VaultTreeResult {
  entries: VaultEntry[];
  /** Every image file in the repo, for vault-wide image resolution. */
  assets: VaultAsset[];
  /** Every file in the repo, for the Files folder tree. */
  files: RepoFile[];
  etag: string | null;
  /** True when GitHub answered 304: the cached tree is still current. */
  notModified: boolean;
}

/** One file anywhere in the repo, as the tree knows it. */
export interface RepoFile {
  path: string;
  sha: string;
  size: number;
}

function repoFiles(items: TreeItem[], prefix: string): RepoFile[] {
  const files: RepoFile[] = [];
  for (const item of items) {
    if (item.type !== "blob") continue;
    files.push({
      path: prefix ? `${prefix}/${item.path}` : item.path,
      sha: item.sha,
      size: item.size ?? 0,
    });
  }
  return files;
}

function clinicalEntries(items: TreeItem[], prefix: string): VaultEntry[] {
  const entries: VaultEntry[] = [];
  for (const item of items) {
    if (item.type !== "blob") continue;
    const path = prefix ? `${prefix}/${item.path}` : item.path;
    if (!path.startsWith(`${GH_CLINICAL_DIR}/`)) continue;
    if (!/\.md$/i.test(path)) continue;
    const { title, noteType, folderSpecialty } = parseVaultPath(path);
    if (!title) continue;
    entries.push({
      path,
      title,
      noteType,
      folderSpecialty,
      sha: item.sha,
      size: item.size ?? 0,
    });
  }
  return entries;
}

function imageAssets(items: TreeItem[], prefix: string): VaultAsset[] {
  const assets: VaultAsset[] = [];
  for (const item of items) {
    if (item.type !== "blob") continue;
    const path = prefix ? `${prefix}/${item.path}` : item.path;
    if (!IMAGE_FILE_RE.test(path)) continue;
    // Dot-folders (.trash, .github, .obsidian) never resolve in notes:
    // a trashed image must not keep rendering as if it were live.
    if (path.split("/").slice(0, -1).some((part) => part.startsWith(".")))
      continue;
    assets.push({ path, sha: item.sha, size: item.size ?? 0 });
  }
  return assets;
}

/**
 * Index every markdown note under clinical/, every image file in the
 * repo (so bare-filename image references resolve vault-wide the way
 * Obsidian resolves them) and every repo file (the Files folder tree),
 * with one recursive Git Trees request.
 * Pass the cached ETag to make it a conditional request (304 = unchanged,
 * free against the rate limit). If GitHub truncates the recursive tree
 * (very large repos), fall back to walking folder subtrees, recursing
 * further wherever a subtree is itself truncated.
 */
export async function fetchVaultTree(
  conn: GithubConnection,
  etag: string | null,
): Promise<VaultTreeResult> {
  const result = await ghRaw<TreeResponse>(
    conn.token,
    `/repos/${GH_REPO}/git/trees/${encodeURIComponent(conn.baseBranch)}?recursive=1`,
    { etag },
  );
  if (result.status === 304 || !result.data) {
    return { entries: [], assets: [], files: [], etag: result.etag ?? etag, notModified: true };
  }
  if (!result.data.truncated) {
    const entries = clinicalEntries(result.data.tree, "");
    const assets = imageAssets(result.data.tree, "");
    const files = repoFiles(result.data.tree, "");
    entries.sort((a, b) => a.path.localeCompare(b.path));
    assets.sort((a, b) => a.path.localeCompare(b.path));
    files.sort((a, b) => a.path.localeCompare(b.path));
    return { entries, assets, files, etag: result.etag, notModified: false };
  }
  // Truncated: walk the repo folder by folder. Each queued subtree is
  // fetched recursively; one that is still truncated is opened a level
  // at a time instead, so notes and images both stay complete.
  const entries: VaultEntry[] = [];
  const assets: VaultAsset[] = [];
  const files: RepoFile[] = [];
  const collect = (items: TreeItem[], prefix: string) => {
    entries.push(...clinicalEntries(items, prefix));
    assets.push(...imageAssets(items, prefix));
    files.push(...repoFiles(items, prefix));
  };
  const top = await gh<TreeResponse>(
    conn.token,
    `/repos/${GH_REPO}/git/trees/${encodeURIComponent(conn.baseBranch)}`,
  );
  collect(top.tree.filter((item) => item.type === "blob"), "");
  const queue = top.tree
    .filter((item) => item.type === "tree")
    .map((item) => ({ sha: item.sha, prefix: item.path }));
  while (queue.length) {
    const folder = queue.shift();
    if (!folder) break;
    const sub = await gh<TreeResponse>(
      conn.token,
      `/repos/${GH_REPO}/git/trees/${folder.sha}?recursive=1`,
    );
    if (!sub.truncated) {
      collect(sub.tree, folder.prefix);
      continue;
    }
    const level = await gh<TreeResponse>(
      conn.token,
      `/repos/${GH_REPO}/git/trees/${folder.sha}`,
    );
    collect(level.tree.filter((item) => item.type === "blob"), folder.prefix);
    for (const child of level.tree.filter((item) => item.type === "tree"))
      queue.push({ sha: child.sha, prefix: `${folder.prefix}/${child.path}` });
  }
  entries.sort((a, b) => a.path.localeCompare(b.path));
  assets.sort((a, b) => a.path.localeCompare(b.path));
  files.sort((a, b) => a.path.localeCompare(b.path));
  return { entries, assets, files, etag: result.etag, notModified: false };
}

const IMAGE_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  avif: "image/avif",
  bmp: "image/bmp",
};

/**
 * Fetch one repo image's bytes via the Contents API (raw media type,
 * token-authenticated — the repo is private, so there is no public URL
 * to hot-load). Rendered from an object URL by the caller.
 */
export async function fetchVaultImage(
  conn: GithubConnection,
  asset: VaultAsset,
): Promise<Blob> {
  const blob = await ghBlob(
    conn.token,
    `/repos/${GH_REPO}/contents/${encodePath(asset.path)}?ref=${encodeURIComponent(conn.baseBranch)}`,
  );
  if (blob.type.startsWith("image/")) return blob;
  const ext = asset.path.split(".").pop()?.toLowerCase() ?? "";
  const mime = IMAGE_MIME[ext];
  return mime ? new Blob([blob], { type: mime }) : blob;
}

export function liveNoteFromRaw(
  path: string,
  sha: string,
  raw: string,
): LiveNote {
  const { fields, lists, body } = parseFrontmatter(raw);
  const parsed = parseVaultPath(path);
  const title = fields.title || parsed.title;
  return {
    title,
    slug: fields.id || slugify(parsed.title),
    repoPath: path,
    noteType: parsed.noteType,
    folderSpecialty: parsed.folderSpecialty,
    specialty: fields.specialty || parsed.folderSpecialty,
    volatility: fields.volatility || "",
    depth: fields.depth || "",
    status: fields.status || "",
    reviewDue: nullableDate(fields.review_due) ?? "",
    evidenceLastChecked: nullableDate(fields.evidence_last_checked),
    evidenceSources: lists.evidence_sources ?? [],
    aliases:
      lists.aliases ??
      lists.alias ??
      (fields.aliases
        ? fields.aliases.split(",").map((a) => a.trim()).filter(Boolean)
        : []),
    body: body.trim(),
    raw,
    sha,
  };
}

/**
 * Load one note body by blob SHA from the tree. Blobs are immutable, so a
 * cached body whose SHA still matches the tree never needs refetching.
 */
export async function fetchVaultNote(
  conn: GithubConnection,
  entry: VaultEntry,
): Promise<LiveNote> {
  const blob = await gh<{ content: string; encoding: string; sha: string }>(
    conn.token,
    `/repos/${GH_REPO}/git/blobs/${entry.sha}`,
  );
  const raw =
    blob.encoding === "base64" ? decodeBase64Utf8(blob.content) : blob.content;
  return liveNoteFromRaw(entry.path, entry.sha, raw);
}

/* ---------- batched body fetch (GraphQL) ---------- */

/**
 * Indexing batch shape: at most 50 blobs and ~512KB of note text per
 * GraphQL request, so a cold 482-note index is ~10 requests instead of
 * 482 blob requests, and a 12-file change is one. A single note over
 * 256KB goes through the REST blob path instead: GraphQL `Blob.text`
 * can come back truncated for large blobs, and one huge note should
 * not hold a whole batch hostage. Priority order is preserved.
 */
export const INDEX_BATCH_MAX_ENTRIES = 50;
export const INDEX_BATCH_MAX_BYTES = 512 * 1024;
export const INDEX_BATCH_MAX_NOTE_BYTES = 256 * 1024;

export function planIndexBatches(entries: VaultEntry[]): {
  batches: VaultEntry[][];
  oversize: VaultEntry[];
} {
  const batches: VaultEntry[][] = [];
  const oversize: VaultEntry[] = [];
  let current: VaultEntry[] = [];
  let currentBytes = 0;
  for (const entry of entries) {
    if (entry.size > INDEX_BATCH_MAX_NOTE_BYTES) {
      oversize.push(entry);
      continue;
    }
    if (
      current.length >= INDEX_BATCH_MAX_ENTRIES ||
      (current.length > 0 && currentBytes + entry.size > INDEX_BATCH_MAX_BYTES)
    ) {
      batches.push(current);
      current = [];
      currentBytes = 0;
    }
    current.push(entry);
    currentBytes += entry.size;
  }
  if (current.length) batches.push(current);
  return { batches, oversize };
}

interface GraphqlBlob {
  oid?: string;
  text?: string | null;
  isBinary?: boolean | null;
  isTruncated?: boolean | null;
  byteSize?: number | null;
}
interface GraphqlBatchResponse {
  data?: {
    repository?: Record<string, GraphqlBlob | null> | null;
  } | null;
  errors?: { message?: string; type?: string }[];
}

/**
 * Fetch many note bodies in one GraphQL request (one aliased
 * `object(oid:)` per blob). Entries GraphQL cannot return faithfully —
 * null, binary, truncated, or a byteSize that disagrees with the tree —
 * come back in `missing` for the caller to fetch over REST, so a batch
 * never silently caches a partial body. A whole-batch failure (HTTP
 * error, repository inaccessible, errors with nothing usable) throws
 * GithubError; the caller falls back to per-note REST for the rest of
 * the queue, which also covers tokens GraphQL refuses.
 */
export async function fetchVaultNotesBatch(
  conn: GithubConnection,
  entries: VaultEntry[],
): Promise<{ notes: LiveNote[]; missing: VaultEntry[] }> {
  if (!entries.length) return { notes: [], missing: [] };
  const [owner = "", name = ""] = GH_REPO.split("/");
  const variables: Record<string, string> = { owner, name };
  const aliases = entries.map((entry, i) => {
    variables[`o${i}`] = entry.sha;
    return `b${i}: object(oid: $o${i}) { ... on Blob { oid text isBinary isTruncated byteSize } }`;
  });
  const declarations = entries.map((_, i) => `$o${i}: GitObjectID!`).join(", ");
  const query = `query($owner: String!, $name: String!, ${declarations}) { repository(owner: $owner, name: $name) { ${aliases.join(" ")} } }`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GH_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(`${GH_API}/graphql`, {
      method: "POST",
      mode: "cors",
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${normalizeToken(conn.token)}`,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      body: JSON.stringify({ query, variables }),
    });
  } catch (e) {
    throw fetchFailure(e, "");
  } finally {
    clearTimeout(timer);
  }
  noteRateLimit(res.headers);
  if (!res.ok) {
    let message = res.statusText;
    try {
      const data = (await res.json()) as { message?: string };
      if (data.message) message = data.message;
    } catch {
      // keep status text
    }
    throw plainError(res.status, message, res.headers);
  }
  const payload = (await res.json()) as GraphqlBatchResponse;
  const repository = payload.data?.repository;
  const notes: LiveNote[] = [];
  const missing: VaultEntry[] = [];
  entries.forEach((entry, i) => {
    const blob = repository?.[`b${i}`];
    if (
      !blob ||
      typeof blob.text !== "string" ||
      blob.isBinary ||
      blob.isTruncated ||
      (blob.oid !== undefined && blob.oid !== entry.sha) ||
      (typeof blob.byteSize === "number" && blob.byteSize !== entry.size)
    ) {
      missing.push(entry);
      return;
    }
    notes.push(liveNoteFromRaw(entry.path, entry.sha, blob.text));
  });
  if (!notes.length && payload.errors?.length) {
    const first = payload.errors[0];
    const kind: GithubErrorKind =
      first?.type === "RATE_LIMITED"
        ? "rate_limit"
        : first?.type === "FORBIDDEN"
          ? "forbidden"
          : first?.type === "NOT_FOUND"
            ? "not_found"
            : "http";
    throw new GithubError(
      `GitHub GraphQL batch failed${first?.message ? `: ${first.message}` : ""}.`,
      kind,
    );
  }
  if (!repository && !notes.length)
    throw new GithubError(
      "GitHub GraphQL batch returned no repository data.",
      "http",
    );
  return { notes, missing };
}
