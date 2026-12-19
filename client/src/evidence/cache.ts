// IndexedDB: 24h search cache + per-note seen-set (split from evidence.ts).

import { type EvidenceGroups, type EvidenceSearchResult, type EvidenceTypeFilter, type ScholarFilter } from "./types";

/* ---------- IndexedDB: search cache (24h) + seen-set ---------- */

const DB_NAME = "clinical-notes-evidence";
export const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export interface SeenRecord {
  notePath: string;
  ids: string[];
  lastCheckedAt: number;
}

export interface CachedSearch {
  key: string;
  at: number;
  result: EvidenceSearchResult;
}

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === "undefined") return resolve(null);
      const request = indexedDB.open(DB_NAME, 2);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains("searches"))
          db.createObjectStore("searches", { keyPath: "key" });
        if (!db.objectStoreNames.contains("seen"))
          db.createObjectStore("seen", { keyPath: "notePath" });
        if (!db.objectStoreNames.contains("enrichment"))
          db.createObjectStore("enrichment", { keyPath: "doi" });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function idb<T>(
  store: string,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T> | void,
): Promise<T | null> {
  return openDb().then(
    (db) =>
      new Promise<T | null>((resolve) => {
        if (!db) return resolve(null);
        try {
          const tx = db.transaction(store, mode);
          const request = run(tx.objectStore(store));
          tx.oncomplete = () => {
            db.close();
            resolve(request ? (request.result as T) : null);
          };
          tx.onerror = () => {
            db.close();
            resolve(null);
          };
          tx.onabort = () => {
            db.close();
            resolve(null);
          };
        } catch {
          db.close();
          resolve(null);
        }
      }),
  );
}

export function searchCacheKey(
  groups: EvidenceGroups,
  types: EvidenceTypeFilter[],
  fromDate: string,
  opts?: { excludeTerms?: string[]; includeAbbreviations?: boolean; openAlexKey?: boolean; landmarkGuidelines?: boolean; scholarFilters?: ScholarFilter[] },
): string {
  // v8: Global standards moved above UK/US (HK > Global > UK/US >
  // AUS > EU) re-ranks guidelines; cached v7 rankings must not show.
  return `v8:${JSON.stringify({
    groups,
    types: [...types].sort(),
    fromDate,
    exclude: [...(opts?.excludeTerms ?? [])].sort(),
    abbrev: opts?.includeAbbreviations ?? false,
    oaKey: opts?.openAlexKey ?? false,
    landmark: opts?.landmarkGuidelines ?? true,
    scholar: (opts?.scholarFilters ?? []).map((f) => `${f.kind}:${f.value.toLowerCase()}`),
  })}`;
}

export async function loadCachedSearch(
  key: string,
): Promise<EvidenceSearchResult | null> {
  const cached = await idb<CachedSearch>("searches", "readonly", (s) =>
    s.get(key) as IDBRequest<CachedSearch>,
  );
  if (!cached || Date.now() - cached.at > CACHE_TTL_MS) return null;
  if (!cached.result || typeof cached.result.step !== "number") return null;
  return { ...cached.result, fromCache: true, fetchedAt: cached.at };
}

export async function loadSeen(notePath: string): Promise<SeenRecord | null> {
  return idb<SeenRecord>("seen", "readonly", (s) =>
    s.get(notePath) as IDBRequest<SeenRecord>,
  );
}

export async function markSeen(
  notePath: string,
  ids: string[],
): Promise<SeenRecord> {
  const existing = await loadSeen(notePath);
  const merged = [...new Set([...(existing?.ids ?? []), ...ids])].slice(-2000);
  const record: SeenRecord = {
    notePath,
    ids: merged,
    lastCheckedAt: Date.now(),
  };
  await idb("seen", "readwrite", (s) => {
    s.put(record);
  });
  return record;
}
