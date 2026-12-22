// On-device cache for the whole-vault index.
//
// Note bodies fetched from GitHub are kept in IndexedDB on this device so
// full-text search covers the vault without refetching ~482 files on every
// open, and the tree (with its ETag) is cached so reconnecting is usually
// one conditional request. Nothing here leaves the device: bodies are
// never sent to the app server. Disconnecting GitHub clears this cache.
// Every operation fails soft — no IndexedDB just means no cache.

import type { LiveNote } from "./github/base";
import type { RepoFile, VaultEntry } from "./github/vault";

import type { VaultAsset } from "./image-resolve";

const DB_NAME = "clinical-notes-vault";
const DB_VERSION = 2;

export interface CachedTree {
  etag: string | null;
  branch: string;
  entries: VaultEntry[];
  /** Image index; absent in caches written before image rendering. */
  assets?: VaultAsset[];
  /** Whole-repo file list; absent in caches written before Files. */
  files?: RepoFile[];
  fetchedAt: number;
}

interface BodyRecord {
  path: string;
  sha: string;
  note: LiveNote;
  cachedAt: number;
}

/* One shared connection for the page's lifetime: opening and closing
 * IndexedDB per operation (every indexing batch, every image) paid
 * connection setup each time. A failed open is not cached, so a later
 * operation can retry; a version change from another tab closes and
 * forgets this connection instead of blocking the upgrade. */
let dbPromise: Promise<IDBDatabase | null> | null = null;
function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      if (typeof indexedDB === "undefined") {
        resolve(null);
        return;
      }
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains("bodies"))
          db.createObjectStore("bodies", { keyPath: "path" });
        if (!db.objectStoreNames.contains("meta"))
          db.createObjectStore("meta", { keyPath: "key" });
        if (!db.objectStoreNames.contains("images"))
          db.createObjectStore("images", { keyPath: "key" });
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  void dbPromise.then((db) => {
    if (!db) dbPromise = null;
  });
  return dbPromise;
}

function tx<T>(
  db: IDBDatabase,
  store: string,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T> | void,
): Promise<T | null> {
  return new Promise((resolve) => {
    try {
      const transaction = db.transaction(store, mode);
      const request = run(transaction.objectStore(store));
      transaction.oncomplete = () =>
        resolve(request ? (request.result as T) : null);
      transaction.onerror = () => resolve(null);
      transaction.onabort = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** Cached tree + every cached body, or nulls when there is no cache. */
export async function loadCachedVault(): Promise<{
  tree: CachedTree | null;
  bodies: LiveNote[];
}> {
  const db = await openDb();
  if (!db) return { tree: null, bodies: [] };
  const [meta, records] = await Promise.all([
    tx<{ key: string; value: CachedTree }>(
      db,
      "meta",
      "readonly",
      (store) => store.get("tree") as IDBRequest<{ key: string; value: CachedTree }>,
    ),
    tx<BodyRecord[]>(db, "bodies", "readonly", (store) =>
      store.getAll() as IDBRequest<BodyRecord[]>,
    ),
  ]);
  return {
    tree: meta?.value ?? null,
    bodies: (records ?? []).map((record) => record.note),
  };
}

export async function saveCachedTree(tree: CachedTree): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await tx(db, "meta", "readwrite", (store) => {
    store.put({ key: "tree", value: tree });
  });
}

export async function saveCachedBodies(notes: LiveNote[]): Promise<void> {
  if (!notes.length) return;
  const db = await openDb();
  if (!db) return;
  const now = Date.now();
  await tx(db, "bodies", "readwrite", (store) => {
    for (const note of notes) {
      const record: BodyRecord = {
        path: note.repoPath,
        sha: note.sha,
        // Body + frontmatter fields are what search/reading need; the
        // duplicate raw source would double the cache size.
        note: { ...note, raw: "" },
        cachedAt: now,
      };
      store.put(record);
    }
  });
}

/**
 * Drop cached bodies for notes that left the tree or changed SHA.
 * `known` is the body list already loaded by loadCachedVault, so the
 * common connect path does not re-read (and re-deserialise) every
 * cached body from IndexedDB just to find the stale ones.
 */
export async function pruneCachedBodies(
  keep: Map<string, string>,
  known?: { repoPath: string; sha: string }[],
): Promise<void> {
  const db = await openDb();
  if (!db) return;
  let stale: string[];
  if (known) {
    stale = known
      .filter((note) => keep.get(note.repoPath) !== note.sha)
      .map((note) => note.repoPath);
  } else {
    const records = await tx<BodyRecord[]>(db, "bodies", "readonly", (store) =>
      store.getAll() as IDBRequest<BodyRecord[]>,
    );
    stale = (records ?? [])
      .filter((record) => keep.get(record.path) !== record.sha)
      .map((record) => record.path);
  }
  if (!stale.length) return;
  await tx(db, "bodies", "readwrite", (store) => {
    for (const path of stale) store.delete(path);
  });
}

/* ---------- image blob cache ---------- */

/**
 * Repo images fetched from GitHub, kept as blobs keyed by path+SHA so
 * re-opening a note does not refetch them and cached images still show
 * while disconnected. Capped: least-recently-viewed evicted first.
 */
interface ImageRecord {
  key: string;
  path: string;
  sha: string;
  blob: Blob;
  size: number;
  cachedAt: number;
  lastUsedAt: number;
}

const IMAGE_CACHE_CAP_BYTES = 60 * 1024 * 1024;
const IMAGE_CACHE_MAX_SINGLE_BYTES = 20 * 1024 * 1024;

export async function getCachedImage(
  path: string,
  sha: string,
): Promise<Blob | null> {
  const db = await openDb();
  if (!db) return null;
  const record = await tx<ImageRecord>(db, "images", "readonly", (store) =>
    store.get(`${path}@${sha}`) as IDBRequest<ImageRecord>,
  );
  if (!record || !(record.blob instanceof Blob)) return null;
  // Refresh recency at most hourly, so viewing is not a write per image.
  if (Date.now() - record.lastUsedAt > 60 * 60 * 1000) {
    void tx(db, "images", "readwrite", (store) => {
      store.put({ ...record, lastUsedAt: Date.now() });
    });
  }
  return record.blob;
}

export async function saveCachedImage(
  path: string,
  sha: string,
  blob: Blob,
): Promise<void> {
  if (blob.size > IMAGE_CACHE_MAX_SINGLE_BYTES) return;
  const db = await openDb();
  if (!db) return;
  const now = Date.now();
  const record: ImageRecord = {
    key: `${path}@${sha}`,
    path,
    sha,
    blob,
    size: blob.size,
    cachedAt: now,
    lastUsedAt: now,
  };
  await tx(db, "images", "readwrite", (store) => {
    store.put(record);
  });
  const records = await tx<ImageRecord[]>(db, "images", "readonly", (store) =>
    store.getAll() as IDBRequest<ImageRecord[]>,
  );
  let total = (records ?? []).reduce((sum, r) => sum + (r.size ?? 0), 0);
  if (total <= IMAGE_CACHE_CAP_BYTES) return;
  const evictable = (records ?? [])
    .filter((r) => r.key !== record.key)
    .sort((a, b) => a.lastUsedAt - b.lastUsedAt);
  const evict: string[] = [];
  for (const candidate of evictable) {
    if (total <= IMAGE_CACHE_CAP_BYTES) break;
    evict.push(candidate.key);
    total -= candidate.size ?? 0;
  }
  if (!evict.length) return;
  await tx(db, "images", "readwrite", (store) => {
    for (const key of evict) store.delete(key);
  });
}

/** Drop cached images whose file left the tree or changed SHA.
 * Keys alone (`path@sha`) decide staleness, so no blob records are
 * read back just to prune. */
export async function pruneCachedImages(
  keep: Map<string, string>,
): Promise<void> {
  const db = await openDb();
  if (!db) return;
  const keys = await tx<IDBValidKey[]>(db, "images", "readonly", (store) =>
    store.getAllKeys() as IDBRequest<IDBValidKey[]>,
  );
  const stale = (keys ?? [])
    .map((key) => String(key))
    .filter((key) => {
      const at = key.lastIndexOf("@");
      if (at < 0) return true;
      return keep.get(key.slice(0, at)) !== key.slice(at + 1);
    });
  if (!stale.length) return;
  await tx(db, "images", "readwrite", (store) => {
    for (const key of stale) store.delete(key);
  });
}

export async function clearVaultCache(): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await tx(db, "bodies", "readwrite", (store) => {
    store.clear();
  });
  await tx(db, "meta", "readwrite", (store) => {
    store.clear();
  });
  await tx(db, "images", "readwrite", (store) => {
    store.clear();
  });
}
