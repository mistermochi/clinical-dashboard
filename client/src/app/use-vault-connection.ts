/* Extracted verbatim from App root (refactor Pass 2); disconnect inbox/notice clearing moved to the App wrapper. */
import { storageGet, storageSet, storageRemove } from "../storage";
import { type VaultScope } from "../features/lookup/lookup";
import type { GhStatus } from "../github/base";

import { GH_NOTES_DIR, type GithubConnection, type LiveNote, TOKEN_STORAGE_KEY } from "../github/base";
import { GithubError } from "../github/errors";
import { type RepoFile, type VaultEntry, fetchVaultNote, fetchVaultNotesBatch, fetchVaultTree, planIndexBatches } from "../github/vault";
import type { VaultAsset } from "../image-resolve";
import { getRateLimit } from "../github/transport";
import { normalizeToken } from "../github/token";
import { verifyToken } from "../github/diagnostics";

import { clearVaultCache, loadCachedVault, pruneCachedBodies, pruneCachedImages, saveCachedBodies, saveCachedTree } from "../vault-cache";
import { instantLabel } from "./helpers";
import { type DisplayNote, type State, typeRank } from "./types";
import { type Mode, mergeNotes, readStoredToken } from "./vault-merge";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export function useVaultConnection({ state, goMode }: { state: State | undefined; goMode: (next: Mode) => void }) {
const [ghStatus, setGhStatus] = useState<GhStatus>("disconnected");
const [connection, setConnection] = useState<GithubConnection | null>(null);
const [vaultEntries, setVaultEntries] = useState<VaultEntry[] | null>(null);
const [vaultAssets, setVaultAssets] = useState<VaultAsset[] | null>(null);
const [vaultFiles, setVaultFiles] = useState<RepoFile[] | null>(null);
const [bodies, setBodies] = useState<ReadonlyMap<string, LiveNote>>(new Map());
const [liveLoadedAt, setLiveLoadedAt] = useState<Date | null>(null);
const [indexing, setIndexing] = useState(false);
const [indexPaused, setIndexPaused] = useState(false);
const [indexNote, setIndexNote] = useState<string | null>(null);
const [treeFailed, setTreeFailed] = useState(false);
const [bodyLoadingPaths, setBodyLoadingPaths] = useState<ReadonlySet<string>>(
  new Set(),
);
const [bodyErrors, setBodyErrors] = useState<ReadonlyMap<string, string>>(
  new Map(),
);
const [ghError, setGhError] = useState<string | null>(null);
const autoConnectTried = useRef(false);
const connectionRef = useRef<GithubConnection | null>(null);
const entriesRef = useRef<VaultEntry[] | null>(null);
const bodiesRef = useRef<Map<string, LiveNote>>(new Map());
const generationRef = useRef(0);
const pausedRef = useRef(false);
const inFlightRef = useRef(new Map<string, Promise<LiveNote | null>>());
const failedPathsRef = useRef(new Set<string>());
const applyBodies = useCallback((loaded: LiveNote[]) => {
  if (!loaded.length) return;
  for (const note of loaded) bodiesRef.current.set(note.repoPath, note);
  setBodies(new Map(bodiesRef.current));
  void saveCachedBodies(loaded);
}, []);

/**
 * Fetch one body (deduped). Lazy expands apply immediately and surface
 * errors in the note; background indexing batches its applies.
 */
const fetchEntry = useCallback(
  (
    conn: GithubConnection,
    entry: VaultEntry,
    surfaceError: boolean,
  ): Promise<LiveNote | null> => {
    const existing = bodiesRef.current.get(entry.path);
    if (existing && existing.sha === entry.sha) return Promise.resolve(existing);
    const inFlight = inFlightRef.current.get(entry.path);
    if (inFlight) return inFlight;
    if (surfaceError) {
      setBodyLoadingPaths((prev) => new Set(prev).add(entry.path));
      setBodyErrors((prev) => {
        if (!prev.has(entry.path)) return prev;
        const next = new Map(prev);
        next.delete(entry.path);
        return next;
      });
    }
    const promise = (async (): Promise<LiveNote | null> => {
      try {
        const note = await fetchVaultNote(conn, entry);
        failedPathsRef.current.delete(entry.path);
        if (surfaceError) applyBodies([note]);
        return note;
      } catch (e) {
        if (surfaceError) {
          setBodyErrors((prev) =>
            new Map(prev).set(
              entry.path,
              e instanceof Error
                ? e.message
                : "Could not load this note from GitHub. Try again.",
            ),
          );
        }
        throw e;
      } finally {
        inFlightRef.current.delete(entry.path);
        if (surfaceError)
          setBodyLoadingPaths((prev) => {
            const next = new Set(prev);
            next.delete(entry.path);
            return next;
          });
      }
    })();
    inFlightRef.current.set(entry.path, promise);
    // Callers that only care about success should not see unhandled
    // rejections from the deduped promise.
    promise.catch(() => {});
    return promise;
  },
  [applyBodies],
);

const ensureBody = useCallback(
  (note: DisplayNote, force?: boolean) => {
    const conn = connectionRef.current;
    if (!conn) return;
    // Clinical notes resolve through the index; a note opened from
    // Files outside clinical/ carries its blob SHA on the note itself.
    const entry =
      entriesRef.current?.find((e) => e.path === note.repoPath) ??
      (note.sha
        ? {
            path: note.repoPath,
            title: note.title,
            noteType: note.noteType,
            folderSpecialty: note.folderSpecialty,
            sha: note.sha,
            size: 0,
          }
        : undefined);
    if (!entry) return;
    // A body that already failed this session retries only on demand.
    if (!force && failedPathsRef.current.has(entry.path)) return;
    if (force) failedPathsRef.current.delete(entry.path);
    void fetchEntry(conn, entry, true).catch(() => {
      failedPathsRef.current.add(entry.path);
    });
  },
  [fetchEntry],
);

/**
 * Progressive full-text indexing: fetch every body not already cached,
 * endo first (Study), then the rest of the vault. Bodies travel in
 * GraphQL batches (≤50 notes / ~512KB per request, two batches at a
 * time), so a cold index is ~10 requests and a small post-merge change
 * is one; anything GraphQL cannot return faithfully, oversize notes,
 * and the whole queue after a GraphQL failure fall back to the
 * per-note REST blob path (3 workers). Pauses when the user pauses,
 * the tab is hidden, or the GitHub rate budget runs low. Cached
 * bodies (SHA still matching the tree) are never refetched, so later
 * opens usually index nothing.
 */
const runIndexing = useCallback(
  async (conn: GithubConnection, entries: VaultEntry[], generation: number) => {
    const priority = (entry: VaultEntry): number =>
      entry.path.startsWith(`${GH_NOTES_DIR}/`)
        ? 0
        : 1 + typeRank(entry.noteType);
    const queue = entries
      .filter((entry) => bodiesRef.current.get(entry.path)?.sha !== entry.sha)
      .sort(
        (a, b) => priority(a) - priority(b) || a.path.localeCompare(b.path),
      );
    if (!queue.length) {
      if (generationRef.current === generation) {
        setIndexing(false);
        setIndexNote(null);
      }
      return;
    }
    setIndexing(true);
    let failures = 0;
    let pendingFlush: LiveNote[] = [];
    let lastFlush = Date.now();
    const flush = () => {
      if (!pendingFlush.length) return;
      if (generationRef.current === generation) applyBodies(pendingFlush);
      pendingFlush = [];
      lastFlush = Date.now();
    };
    const waitWhilePaused = async (): Promise<boolean> => {
      for (;;) {
        if (generationRef.current !== generation) return false;
        const rate = getRateLimit();
        const rateLow =
          rate.remaining !== null &&
          rate.remaining < 120 &&
          rate.resetAt !== null &&
          rate.resetAt > Date.now();
        if (rateLow) {
          setIndexNote(
            `Paused — GitHub rate limit, resets ${instantLabel(new Date(rate.resetAt ?? Date.now()).toISOString())}.`,
          );
        } else if (!pausedRef.current) {
          setIndexNote((prev) =>
            prev?.startsWith("Paused — GitHub rate limit") ? null : prev,
          );
        }
        if (!pausedRef.current && !document.hidden && !rateLow) return true;
        await new Promise((resolve) => setTimeout(resolve, 700));
      }
    };
    /** Per-note REST path: fallback, oversize, and GraphQL-missing. */
    const runRestQueue = async (items: VaultEntry[]): Promise<void> => {
      const restQueue = [...items];
      let pointer = 0;
      const worker = async (): Promise<void> => {
        for (;;) {
          if (generationRef.current !== generation) return;
          if (!(await waitWhilePaused())) return;
          const entry = restQueue[pointer++];
          if (!entry) return;
          if (bodiesRef.current.get(entry.path)?.sha === entry.sha) continue;
          if (failedPathsRef.current.has(entry.path)) continue;
          try {
            const note = await fetchEntry(conn, entry, false);
            if (note) {
              pendingFlush.push(note);
              if (pendingFlush.length >= 10 || Date.now() - lastFlush > 900)
                flush();
            }
          } catch (e) {
            if (e instanceof GithubError && e.kind === "rate_limit") {
              restQueue.push(entry);
              await new Promise((resolve) => setTimeout(resolve, 3000));
            } else if (e instanceof GithubError && e.kind === "auth") {
              generationRef.current++;
              setGhError(
                `${e.message} Showing the vault index and bodies already loaded; reconnect GitHub to continue indexing.`,
              );
              return;
            } else {
              failures++;
              failedPathsRef.current.add(entry.path);
            }
          }
          await new Promise((resolve) => setTimeout(resolve, 30));
        }
      };
      await Promise.all([worker(), worker(), worker()]);
      flush();
    };

    if (queue.length <= 3) {
      await runRestQueue(queue);
    } else {
      const { batches, oversize } = planIndexBatches(queue);
      const missing: VaultEntry[] = [];
      const failedBatchEntries: VaultEntry[] = [];
      let batchPointer = 0;
      let graphqlFailed = false;
      const batchWorker = async (): Promise<void> => {
        for (;;) {
          if (graphqlFailed || generationRef.current !== generation) return;
          if (!(await waitWhilePaused())) return;
          if (graphqlFailed) return;
          const entries = batches[batchPointer++];
          if (!entries) return;
          // A note opened while indexing may already be loaded.
          const wanted = entries.filter(
            (entry) =>
              bodiesRef.current.get(entry.path)?.sha !== entry.sha &&
              !failedPathsRef.current.has(entry.path),
          );
          if (!wanted.length) continue;
          try {
            const result = await fetchVaultNotesBatch(conn, wanted);
            if (generationRef.current !== generation) return;
            if (result.notes.length) applyBodies(result.notes);
            missing.push(...result.missing);
          } catch {
            // Token already verified over REST, so a GraphQL failure
            // (refused token type, its own rate pool, network) must
            // not stop indexing: REST takes over for everything left.
            // A genuinely dead token surfaces as an auth error there.
            graphqlFailed = true;
            failedBatchEntries.push(...wanted);
            return;
          }
        }
      };
      await Promise.all([batchWorker(), batchWorker()]);
      if (generationRef.current === generation) {
        const unstarted = graphqlFailed
          ? batches.slice(batchPointer).flat()
          : [];
        const rest = [...failedBatchEntries, ...unstarted, ...missing, ...oversize];
        if (rest.length) await runRestQueue(rest);
      }
    }
    if (generationRef.current === generation) {
      setIndexing(false);
      setIndexNote(
        failures > 0
          ? `${failures} ${failures === 1 ? "note" : "notes"} failed to index.`
          : null,
      );
    }
  },
  [applyBodies, fetchEntry],
);

const toggleIndexPause = useCallback(() => {
  setIndexPaused((prev) => {
    pausedRef.current = !prev;
    return !prev;
  });
}, []);

/**
 * Verify the token, then load the vault index as separate steps: a
 * tree-loading failure must not be reported as "connection failed" when
 * GitHub has already accepted the token. The cached tree/bodies show
 * immediately; the tree refresh is a conditional (ETag) request, and
 * body indexing continues in the background. Returns true when the
 * token verified.
 */
const connect = useCallback(
  async (rawToken: string): Promise<boolean> => {
    const token = normalizeToken(rawToken);
    const generation = ++generationRef.current;
    setGhStatus("connecting");
    setGhError(null);
    // The IndexedDB cache load overlaps the verify round trip instead
    // of starting after it; both are needed before the tree refresh.
    const cachedPromise = loadCachedVault().catch(() => ({
      tree: null,
      bodies: [] as LiveNote[],
    }));
    let conn: GithubConnection;
    try {
      conn = await verifyToken(token);
    } catch (e) {
      if (generationRef.current !== generation) return false;
      const message =
        e instanceof Error ? e.message : "Could not connect to GitHub. Try again.";
      setGhError(
        `${message} Showing saved notes and Pending in the meantime.`,
      );
      if (e instanceof GithubError && e.kind === "auth") {
        try {
          storageRemove(TOKEN_STORAGE_KEY);
        } catch {
          // ignore
        }
        connectionRef.current = null;
        entriesRef.current = null;
        bodiesRef.current = new Map();
        setConnection(null);
        setVaultEntries(null);
        setVaultAssets(null);
        setVaultFiles(null);
        setBodies(new Map());
        setIndexing(false);
        setGhStatus("error");
      } else {
        setGhStatus((prev) => (prev === "connected" ? "connected" : "error"));
        // Offline with a stored token: the cached index still drives
        // Lookup and the review queue, with its saved date shown.
        const cached = await cachedPromise;
        if (generationRef.current === generation && cached.tree) {
          entriesRef.current = cached.tree.entries;
          setVaultEntries(cached.tree.entries);
          setVaultAssets(cached.tree.assets ?? null);
          setVaultFiles(cached.tree.files ?? null);
          bodiesRef.current = new Map(
            cached.bodies.map((n) => [n.repoPath, n]),
          );
          setBodies(new Map(bodiesRef.current));
          setLiveLoadedAt(new Date(cached.tree.fetchedAt));
          setGhError(
            `${message} Showing the cached vault index from this device; reconnect to refresh.`,
          );
        }
      }
      return false;
    }
    if (generationRef.current !== generation) return false;
    storageSet(TOKEN_STORAGE_KEY, conn.token);
    if (storageGet(TOKEN_STORAGE_KEY) !== conn.token) {
      // Storage blocked/partitioned in this frame: connected for the
      // session, but the token will not survive a reload — say so
      // instead of silently forgetting it.
      setGhError(
        "Connected, but the token could not be stored in this browser/frame (storage read-back failed), so you will need to paste it again next visit. Test connection in GitHub settings shows the environment checks.",
      );
    }
    connectionRef.current = conn;
    setConnection(conn);
    setGhStatus("connected");
    setTreeFailed(false);
    pausedRef.current = false;
    setIndexPaused(false);
    setIndexNote(null);
    failedPathsRef.current = new Set();

    const cached = await cachedPromise;
    if (generationRef.current !== generation) return true;
    bodiesRef.current = new Map(cached.bodies.map((n) => [n.repoPath, n]));
    setBodies(new Map(bodiesRef.current));
    const cachedTree =
      cached.tree && cached.tree.branch === conn.baseBranch ? cached.tree : null;
    if (cachedTree) {
      entriesRef.current = cachedTree.entries;
      setVaultEntries(cachedTree.entries);
      setVaultAssets(cachedTree.assets ?? null);
      setVaultFiles(cachedTree.files ?? null);
      setLiveLoadedAt(new Date(cachedTree.fetchedAt));
    }

    let entries: VaultEntry[] | null = cachedTree?.entries ?? null;
    let assets: VaultAsset[] | null = cachedTree?.assets ?? null;
    let files: RepoFile[] | null = cachedTree?.files ?? null;
    try {
      // A cached tree written before image rendering / Files has no
      // asset or file index; a 304 would keep it that way, so fetch
      // it fresh once.
      const tree = await fetchVaultTree(
        conn,
        cachedTree?.assets && cachedTree?.files
          ? (cachedTree.etag ?? null)
          : null,
      );
      if (generationRef.current !== generation) return true;
      if (!tree.notModified) {
        entries = tree.entries;
        assets = tree.assets;
        files = tree.files;
        void saveCachedTree({
          etag: tree.etag,
          branch: conn.baseBranch,
          entries: tree.entries,
          assets: tree.assets,
          files: tree.files,
          fetchedAt: Date.now(),
        });
      }
      setLiveLoadedAt(new Date());
      setTreeFailed(false);
    } catch (e) {
      if (generationRef.current !== generation) return true;
      const message =
        e instanceof Error ? e.message : "Unknown error while loading the vault.";
      if (entries) {
        setGhError(
          `Connected to ${conn.repoFullName}, but refreshing the vault index failed: ${message} Showing the cached vault index from this device; tap Reload vault index to retry.`,
        );
      } else {
        setTreeFailed(true);
        setGhError(
          `Token verified — connected to ${conn.repoFullName} — but loading the vault index failed: ${message} Showing saved endo pilot notes; tap Reload vault index to retry.`,
        );
      }
    }
    if (!entries) return true;
    entriesRef.current = entries;
    setVaultEntries(entries);
    setVaultAssets(assets);
    setVaultFiles(files);
    if (assets)
      void pruneCachedImages(new Map(assets.map((a) => [a.path, a.sha])));
    // Drop bodies whose note left the tree or changed since caching.
    const keep = new Map(entries.map((e) => [e.path, e.sha]));
    bodiesRef.current = new Map(
      [...bodiesRef.current].filter(([path, note]) => keep.get(path) === note.sha),
    );
    setBodies(new Map(bodiesRef.current));
    void pruneCachedBodies(keep, cached.bodies);
    void runIndexing(conn, entries, generation);
    return true;
  },
  [runIndexing],
);

useEffect(() => {
  if (autoConnectTried.current) return;
  autoConnectTried.current = true;
  const stored = readStoredToken();
  if (stored) void connect(stored);
}, [connect]);

const disconnect = useCallback(() => {
  generationRef.current++;
  try {
    storageRemove(TOKEN_STORAGE_KEY);
  } catch {
    // ignore
  }
  connectionRef.current = null;
  entriesRef.current = null;
  bodiesRef.current = new Map();
  pausedRef.current = false;
  setConnection(null);
  setVaultEntries(null);
  setVaultAssets(null);
  setVaultFiles(null);
  setBodies(new Map());
  setLiveLoadedAt(null);
  setIndexing(false);
  setIndexPaused(false);
  setIndexNote(null);
  setTreeFailed(false);
  setBodyLoadingPaths(new Set());
  setBodyErrors(new Map());
  setGhError(null);
  setGhStatus("disconnected");
  void clearVaultCache();
}, []);

const refreshLive = useCallback(() => {
  if (connection) void connect(connection.token);
}, [connect, connection]);

const notes = useMemo(
  () => (state ? mergeNotes(state.notes, vaultEntries, bodies) : []),
  [state, vaultEntries, bodies],
);
const indexedCount = useMemo(
  () =>
    vaultEntries
      ? vaultEntries.filter((e) => bodies.get(e.path)?.sha === e.sha).length
      : 0,
  [vaultEntries, bodies],
);
const connected = ghStatus === "connected" && connection !== null;
const goGithub = useCallback(() => goMode("github"), [goMode]);
const vaultScope = useMemo<VaultScope>(
  () => ({
    connected,
    total: vaultEntries?.length ?? 0,
    indexed: indexedCount,
    indexing,
    paused: indexPaused,
    pauseReason: indexNote,
    onTogglePause: toggleIndexPause,
    goGithub,
    loadFailed: treeFailed,
  }),
  [
    connected,
    vaultEntries,
    indexedCount,
    indexing,
    indexPaused,
    indexNote,
    toggleIndexPause,
    goGithub,
    treeFailed,
  ],
);

/* ----- uncertainty inbox ----- */
  return { ghStatus, connection, connectionRef, vaultEntries, vaultAssets, vaultFiles, bodies, liveLoadedAt, indexing, indexPaused, indexNote, treeFailed, bodyLoadingPaths, bodyErrors, ghError, setGhError, ensureBody, connect, disconnect, refreshLive, notes, indexedCount, connected, vaultScope };
}
