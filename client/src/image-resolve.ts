// Vault image resolution.
//
// Notes migrated from Logseq reference attachments by bare filename
// (![image.png](image_1673934727933_0.png)), while the file actually
// lives in assets/ at the vault root. Obsidian resolves a bare filename
// vault-wide; resolving it against the note's folder instead produced
// clinical/condition/cardi/image_1673934727933_0.png, which does not
// exist. So: bare filenames go through a basename index of every image
// in the repo (built from the same recursive Git Trees fetch as the
// note index), paths are normalised and verified against that index,
// and a reference that matches nothing renders a named placeholder —
// a guessed repo path is never constructed.

export interface VaultAsset {
  path: string;
  sha: string;
  size: number;
}

export const IMAGE_FILE_RE = /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i;

export interface AssetIndex {
  assets: VaultAsset[];
  byPath: Map<string, VaultAsset>;
  byPathLower: Map<string, VaultAsset>;
  byBasename: Map<string, VaultAsset[]>;
}

/**
 * Duplicate basenames: the vault's assets/ folder wins, then the
 * shortest path, then lexical order — deterministic, and matches where
 * Logseq/Obsidian attachments actually land in this vault (220 of 221
 * images are in assets/).
 */
export function compareAssetPreference(a: VaultAsset, b: VaultAsset): number {
  const rank = (asset: VaultAsset): number =>
    asset.path.startsWith("assets/") ? 0 : asset.path.includes("/assets/") ? 1 : 2;
  return (
    rank(a) - rank(b) ||
    a.path.length - b.path.length ||
    a.path.localeCompare(b.path)
  );
}

export function buildAssetIndex(assets: VaultAsset[]): AssetIndex {
  const byPath = new Map<string, VaultAsset>();
  const byPathLower = new Map<string, VaultAsset>();
  const byBasename = new Map<string, VaultAsset[]>();
  for (const asset of assets) {
    byPath.set(asset.path, asset);
    const lower = asset.path.toLowerCase();
    const existingLower = byPathLower.get(lower);
    if (!existingLower || compareAssetPreference(asset, existingLower) < 0)
      byPathLower.set(lower, asset);
    const base = (asset.path.split("/").pop() ?? asset.path).toLowerCase();
    const list = byBasename.get(base);
    if (list) list.push(asset);
    else byBasename.set(base, [asset]);
  }
  for (const list of byBasename.values()) list.sort(compareAssetPreference);
  return { assets, byPath, byPathLower, byBasename };
}

export type ImageResolution =
  | { kind: "external"; url: string }
  | {
      kind: "repo";
      asset: VaultAsset;
      via: "relative-path" | "vault-path" | "suffix-path" | "basename";
    }
  /** Index loaded, nothing matched: named placeholder, no guessed link. */
  | { kind: "missing"; filename: string }
  /** Index not loaded yet: placeholder now, swap in when it arrives. */
  | { kind: "pending"; filename: string };

function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** Clean a raw image source: strip <> wrapping, decode %20-style escapes. */
export function cleanImageSrc(src: string): string {
  let u = src.trim();
  if (u.startsWith("<") && u.endsWith(">")) u = u.slice(1, -1).trim();
  return u;
}

/** Filename for placeholders/captions, from any reference shape. */
export function imageFilename(src: string): string {
  const u = cleanImageSrc(src).replace(/\\/g, "/");
  const path = u.split(/[?#]/)[0] ?? u;
  return safeDecode(path.split("/").pop() ?? path) || path;
}

/**
 * Normalise `segments` onto `base` (vault-root-relative). Returns null
 * when `..` climbs above the vault root.
 */
function normalise(base: string[], segments: string[]): string | null {
  const out = [...base];
  for (const segment of segments) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      if (!out.length) return null;
      out.pop();
    } else out.push(segment);
  }
  return out.join("/");
}

export function resolveImageRef(
  src: string,
  repoPath: string | undefined,
  index: AssetIndex | null,
): ImageResolution {
  const raw = cleanImageSrc(src);
  if (/^https?:\/\//i.test(raw) || /^data:image\//i.test(raw) || /^blob:/i.test(raw))
    return { kind: "external", url: raw };
  if (raw.startsWith("//")) return { kind: "external", url: `https:${raw}` };

  const decoded = safeDecode(raw.replace(/\\/g, "/")).split(/[?#]/)[0] ?? "";
  const filename = imageFilename(raw);
  if (!index) return { kind: "pending", filename };
  if (!decoded) return { kind: "missing", filename };

  const lookupPath = (path: string | null): VaultAsset | undefined =>
    path
      ? (index.byPath.get(path) ?? index.byPathLower.get(path.toLowerCase()))
      : undefined;

  if (decoded.includes("/")) {
    // 1. Relative to the note's folder: ../../assets/x from a note in
    //    clinical/condition/cardi/ normalises to clinical/assets/x,
    //    which is verified against the index (and misses here).
    const noteDir = repoPath?.includes("/")
      ? repoPath.slice(0, repoPath.lastIndexOf("/")).split("/")
      : [];
    const relative = decoded.startsWith("/")
      ? normalise([], decoded.split("/"))
      : normalise(noteDir, decoded.split("/"));
    const relativeHit = lookupPath(relative);
    if (relativeHit) return { kind: "repo", asset: relativeHit, via: "relative-path" };

    // 2. Vault-root interpretation: assets/x written from a deep note,
    //    or ../assets/x written Logseq-style from a shallow one.
    const rootSegments = decoded.split("/");
    while (rootSegments[0] === ".." || rootSegments[0] === "." || rootSegments[0] === "")
      rootSegments.shift();
    const rootHit = lookupPath(normalise([], rootSegments));
    if (rootHit) return { kind: "repo", asset: rootHit, via: "vault-path" };

    // 3. Obsidian shortest-path links: cardi/diagram.png matching the
    //    tail of a longer asset path.
    const suffix = `/${rootSegments.join("/").toLowerCase()}`;
    const suffixHits = index.assets
      .filter((asset) => asset.path.toLowerCase().endsWith(suffix))
      .sort(compareAssetPreference);
    const suffixHit = suffixHits[0];
    if (suffixHit) return { kind: "repo", asset: suffixHit, via: "suffix-path" };
  }

  // 4. Bare filename (the Logseq majority), or basename fallback for a
  //    path that matched nothing above: vault-wide, as Obsidian does.
  const candidates = index.byBasename.get(filename.toLowerCase());
  const hit = candidates?.[0];
  if (hit) return { kind: "repo", asset: hit, via: "basename" };
  return { kind: "missing", filename };
}

export interface ImageDimensions {
  width?: number;
  height?: number;
}

function positiveInt(text: string | undefined): number | undefined {
  if (!text) return undefined;
  const value = Number.parseInt(text, 10);
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

/**
 * Logseq attribute block after an image: {:height 409, :width 385}.
 * Returns the dimensions and how many characters to consume (0 when the
 * text does not start with an attribute block).
 */
export function parseLogseqImageAttrs(text: string): {
  dimensions: ImageDimensions;
  consumed: number;
} {
  const match = text.match(/^\s*\{([^}]*)\}/);
  if (!match) return { dimensions: {}, consumed: 0 };
  const body = match[1] ?? "";
  // Logseq attribute blocks start with a :keyword; a plain {…} is text.
  if (!/^\s*:[\w-]+/.test(body)) return { dimensions: {}, consumed: 0 };
  const width = positiveInt(body.match(/:width\s+(\d+)/)?.[1]);
  const height = positiveInt(body.match(/:height\s+(\d+)/)?.[1]);
  if (width === undefined && height === undefined)
    return { dimensions: {}, consumed: 0 };
  return { dimensions: { width, height }, consumed: match[0].length };
}

/** Obsidian embed size alias: ![[image.png|385]] or ![[image.png|385x409]]. */
export function parseEmbedSize(alias: string): ImageDimensions | null {
  const match = alias.trim().match(/^(\d+)(?:x(\d+))?$/);
  if (!match) return null;
  return { width: positiveInt(match[1]), height: positiveInt(match[2]) };
}
