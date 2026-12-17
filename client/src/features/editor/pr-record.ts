/* On-device record of the last panel update PR per note (Phase 3).
 *
 * The save path discovers an open PR from GitHub itself, so reuse
 * works across devices; this record exists for the one thing
 * discovery cannot tell apart — "your PR was closed without merging"
 * versus "there never was a PR" — so the editor can offer to restore
 * that version as a draft. Device-local only, like the draft store. */
import { storageGet, storageRemove, storageSet } from "../../storage";

export interface PanelPrRecord {
  path: string;
  branch: string;
  number: number;
  url: string;
  recordedAt: number;
  /** The closed-without-merging restore offer was declined. */
  dismissed?: boolean;
}

export interface PrRecordStorage {
  get: (key: string) => string | null;
  set: (key: string, value: string) => void;
  remove: (key: string) => void;
}

const KEY = "clinical-notes.panel-pr.v1";

const defaultStorage: PrRecordStorage = {
  get: storageGet,
  set: storageSet,
  remove: storageRemove,
};

function loadAll(
  storage: PrRecordStorage,
): Record<string, PanelPrRecord> {
  try {
    const raw = storage.get(KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, PanelPrRecord>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function loadPanelPr(
  path: string,
  storage: PrRecordStorage = defaultStorage,
): PanelPrRecord | null {
  const record = loadAll(storage)[path];
  if (
    !record ||
    typeof record.branch !== "string" ||
    typeof record.number !== "number" ||
    typeof record.url !== "string"
  )
    return null;
  return record;
}

export function savePanelPr(
  record: PanelPrRecord,
  storage: PrRecordStorage = defaultStorage,
): void {
  const all = loadAll(storage);
  all[record.path] = record;
  storage.set(KEY, JSON.stringify(all));
}

export function clearPanelPr(
  path: string,
  storage: PrRecordStorage = defaultStorage,
): void {
  const all = loadAll(storage);
  if (!(path in all)) return;
  delete all[path];
  if (Object.keys(all).length === 0) storage.remove(KEY);
  else storage.set(KEY, JSON.stringify(all));
}

/** Keep the record (so the offer does not repeat) but mark it declined. */
export function dismissPanelPr(
  path: string,
  storage: PrRecordStorage = defaultStorage,
): void {
  const record = loadPanelPr(path, storage);
  if (record) savePanelPr({ ...record, dismissed: true }, storage);
}
