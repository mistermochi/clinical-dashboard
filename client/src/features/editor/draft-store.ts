/* On-device editor drafts (editor Phase 1).
 *
 * One draft per note path in IndexedDB, separate from the vault cache
 * database so disconnecting GitHub (which clears cached bodies) never
 * destroys unsaved writing. A draft records the snapshot it started
 * from — base commit + blob SHA + original body text — so later phases
 * can three-way merge against exactly that base. Nothing here leaves
 * the device. Failures reject with a readable message: the caller
 * names the failure in the UI and typing is never blocked. */

/** An image added in the editor, not yet committed (Phase 5). The
 *  Blob lives in IndexedDB with the draft and uploads in the same
 *  atomic commit as the note referencing it. */
export interface PendingImage {
  /** Repo path it will land at, e.g. assets/<slug>-<ts>-<hash>.jpg */
  path: string;
  filename: string;
  mime: string;
  blob: Blob;
  width: number;
  height: number;
  addedAt: number;
}

export interface EditorDraft {
  /** Repo path; the store key. */
  path: string;
  /** Head commit of the base branch when editing opened (null offline). */
  baseCommitSha: string | null;
  /** Blob SHA of the note file at open (null when unknown offline). */
  blobSha: string | null;
  /** Blob SHA of the note on the base branch at open (Phase 3). */
  mainBlobSha?: string | null;
  /** Open update PR branch the snapshot came from, when editing it. */
  branch?: string | null;
  prNumber?: number | null;
  prUrl?: string | null;
  /** Body text the edit started from (frontmatter excluded). */
  originalText: string | null;
  /** Full snapshot text editing started from (Phase 4 merge base). */
  originalRaw?: string | null;
  /** Base-branch text when editing opened (Phase 4 merge ancestor). */
  ancestorRaw?: string | null;
  draftText: string;
  /** Edited frontmatter inner YAML (Phase 6); null = no frontmatter. */
  draftFrontmatter?: string | null;
  /** Frontmatter inner YAML editing started from (Phase 6). */
  originalFrontmatter?: string | null;
  /** Images inserted but not yet committed (Phase 5). */
  pendingImages?: PendingImage[];
  updatedAt: number;
}

const DB_NAME = "clinical-notes-editor";
const DB_VERSION = 1;
const STORE = "drafts";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    try {
      if (typeof indexedDB === "undefined") {
        reject(new Error("IndexedDB is not available in this browser"));
        return;
      }
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE))
          db.createObjectStore(STORE, { keyPath: "path" });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () =>
        reject(request.error ?? new Error("Could not open the draft store"));
      request.onblocked = () =>
        reject(new Error("The draft store is blocked by another tab"));
    } catch (e) {
      reject(e instanceof Error ? e : new Error("Could not open the draft store"));
    }
  });
}

async function run<T>(
  mode: IDBTransactionMode,
  op: (store: IDBObjectStore) => IDBRequest<T> | void,
): Promise<T | null> {
  const db = await openDb();
  try {
    return await new Promise<T | null>((resolve, reject) => {
      let request: IDBRequest<T> | void;
      try {
        const transaction = db.transaction(STORE, mode);
        request = op(transaction.objectStore(STORE));
        transaction.oncomplete = () =>
          resolve(request ? (request.result as T) : null);
        transaction.onerror = () =>
          reject(transaction.error ?? new Error("Draft store transaction failed"));
        transaction.onabort = () =>
          reject(transaction.error ?? new Error("Draft store transaction aborted"));
      } catch (e) {
        reject(e instanceof Error ? e : new Error("Draft store transaction failed"));
      }
    });
  } finally {
    db.close();
  }
}

export async function loadDraft(path: string): Promise<EditorDraft | null> {
  const draft = await run<EditorDraft>("readonly", (store) =>
    store.get(path) as IDBRequest<EditorDraft>,
  );
  if (!draft || typeof draft.draftText !== "string") return null;
  return draft;
}

export async function saveDraft(draft: EditorDraft): Promise<void> {
  await run("readwrite", (store) => {
    store.put(draft);
  });
}

export async function deleteDraft(path: string): Promise<void> {
  await run("readwrite", (store) => {
    store.delete(path);
  });
}

/** Ask the browser to keep this origin's storage (drafts included). */
export function requestPersistentStorage(): void {
  try {
    void navigator.storage?.persist?.().catch(() => false);
  } catch {
    /* best effort only */
  }
}

/** All drafts (for Files rename/move remapping). */
export async function listDrafts(): Promise<EditorDraft[]> {
  const drafts = await run<EditorDraft[]>("readonly", (store) =>
    store.getAll() as IDBRequest<EditorDraft[]>,
  );
  return drafts ?? [];
}

/**
 * Move drafts to renamed paths. A draft already at the target path
 * wins (never clobbered); the moved draft is dropped in that case.
 */
export async function remapDraftPaths(
  map: (path: string) => string,
): Promise<void> {
  const drafts = await listDrafts();
  const byPath = new Map(drafts.map((d) => [d.path, d]));
  for (const draft of drafts) {
    const next = map(draft.path);
    if (next === draft.path) continue;
    await deleteDraft(draft.path);
    if (!byPath.has(next)) await saveDraft({ ...draft, path: next });
  }
}
