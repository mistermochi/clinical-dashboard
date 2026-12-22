/**
 * Device-local storage helper (refactor Pass 3). One place for the
 * try/catch boilerplate: storage can be unavailable (private mode,
 * quota), and every caller already treats that as "session only".
 * Keys and formats are unchanged — this only wraps access.
 */
export function storageGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function storageSet(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* session only */
  }
}

export function storageRemove(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

/* Single registry of device-local localStorage keys. Existing named
 * exports below stay for compatibility; prefer STORAGE_KEYS for new code. */
export const STORAGE_KEYS = {
  githubToken: "clinical-notes.github-token",
  openalexKey: "clinical-notes.openalex-key",
  tavilyKey: "clinical-notes.tavily-key",
  openrouterKey: "clinical-notes.openrouter-key",
  openrouterModel: "clinical-notes.openrouter-model",
  evidenceEmail: "clinical-notes.evidence-email",
  evidenceRecent: "clinical-notes.evidence-recent",
  meshProposalsCache: "clinical-notes.mesh-proposals.v1",
  guidelineSitesCache: "clinical-notes.guideline-sites.v1",
  magicGuidelinesCache: "clinical-notes.magic-guidelines.v2",
  llmByDoc: "clinical-notes.llm-by-doc",
  filesExpanded: "clinical-notes.files.expanded",
  filesPins: "clinical-notes.files.pins",
  filesRecent: "clinical-notes.files.recent",
  filesSort: "clinical-notes.files.sort",
  filesFoldersFirst: "clinical-notes.files.folders-first",
  filesSections: "clinical-notes.files.sections",
  filesStaged: "clinical-notes.files.staged.v1",
  notesSegment: "clinical-notes.notes.segment",
} as const;

export function storageGetJson<T>(key: string, fallback: T): T {
  try {
    const raw = storageGet(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function storageSetJson(key: string, value: unknown): void {
  try {
    storageSet(key, JSON.stringify(value));
  } catch {
    /* session only */
  }
}

/* Optional evidence API keys (device-local only). The constants live
 * here, not in evidence.ts, so the settings fields can read them
 * without pulling the whole evidence engine into the initial bundle
 * execution graph; evidence.ts re-exports them for its callers. */
export const OPENALEX_KEY_STORAGE = STORAGE_KEYS.openalexKey;
export const TAVILY_KEY_STORAGE = STORAGE_KEYS.tavilyKey;
/* Copilot BYOK (device-local only, sent only to openrouter.ai). */
export const OPENROUTER_KEY_STORAGE = STORAGE_KEYS.openrouterKey;
export const OPENROUTER_MODEL_STORAGE = STORAGE_KEYS.openrouterModel;
