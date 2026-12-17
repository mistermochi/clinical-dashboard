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

/* Optional evidence API keys (device-local only). The constants live
 * here, not in evidence.ts, so the settings fields can read them
 * without pulling the whole evidence engine into the initial bundle
 * execution graph; evidence.ts re-exports them for its callers. */
export const OPENALEX_KEY_STORAGE = "clinical-notes.openalex-key";
export const TAVILY_KEY_STORAGE = "clinical-notes.tavily-key";
/* Copilot BYOK (device-local only, sent only to openrouter.ai). */
export const OPENROUTER_KEY_STORAGE = "clinical-notes.openrouter-key";
export const OPENROUTER_MODEL_STORAGE = "clinical-notes.openrouter-model";
