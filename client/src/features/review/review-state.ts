/* On-device review-loop state: this week's pinned set, snoozes, and
 * per-note review sessions. localStorage only — the vault and GitHub
 * stay the source of truth for note content; this is working state.
 * Key: clinical-notes.review.v1 (new with the review loop; no existing
 * key is renamed or repurposed). */
import { storageGet, storageSet } from "../../storage";
import { type DisplayNote } from "../../app/types";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type QueueEntry } from "./queue";

export const REVIEW_STORAGE_KEY = "clinical-notes.review.v1";
const REVIEW_EVENT = "clinical-notes:review-changed";

export type WeekStatus = "pending" | "done" | "skipped" | "needs-work" | "uncertain";
export type ReviewOutcome = "updated" | "no-change" | "needs-work" | "uncertain" | "skipped";

export interface WeekItem {
  path: string;
  slug: string;
  title: string;
  status: WeekStatus;
  outcome?: ReviewOutcome;
  prUrl?: string;
  completedAt?: string;
}

export interface ReviewSession {
  evidenceOpenedAt?: string;
  basketKeys: string[];
  outcome?: ReviewOutcome;
  prUrl?: string;
  updatedAt: string;
}

export interface ReviewState {
  weeklyTarget: number;
  /** Monday of the current week, YYYY-MM-DD local. */
  weekKey: string;
  weekSet: WeekItem[];
  /** Week set was pinned before indexing finished; re-pin when it does. */
  weekProvisional: boolean;
  /** A pin was attempted for weekKey (set may legitimately be empty). */
  weekPinned: boolean;
  snoozes: Record<string, { until: string; title: string; slug: string }>;
  sessions: Record<string, ReviewSession>;
  /** Basket keys already used in an update PR, by note path. */
  basketUsed: Record<string, string>;
  /** Notes with a PR opened recently, awaiting merge. */
  reviewed: Record<string, { at: string; outcome: ReviewOutcome; prUrl?: string }>;
}

export function mondayKey(date: Date = new Date()): string {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const offset = (d.getDay() + 6) % 7; // Monday = 0
  d.setDate(d.getDate() - offset);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

export function addWeeks(date: Date, weeks: number): string {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  d.setDate(d.getDate() + weeks * 7);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

function emptyState(): ReviewState {
  return {
    weeklyTarget: 3,
    weekKey: mondayKey(),
    weekSet: [],
    weekProvisional: false,
    weekPinned: false,
    snoozes: {},
    sessions: {},
    basketUsed: {},
    reviewed: {},
  };
}

let cache: ReviewState | null = null;

export function loadReviewState(): ReviewState {
  if (cache) return cache;
  try {
    const raw = storageGet(REVIEW_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<ReviewState>) : null;
    cache = parsed
      ? {
          ...emptyState(),
          ...parsed,
          weeklyTarget: Math.min(10, Math.max(1, parsed.weeklyTarget ?? 3)),
          weekSet: Array.isArray(parsed.weekSet) ? parsed.weekSet : [],
          snoozes: parsed.snoozes ?? {},
          sessions: parsed.sessions ?? {},
          basketUsed: parsed.basketUsed ?? {},
          reviewed: parsed.reviewed ?? {},
        }
      : emptyState();
  } catch {
    cache = emptyState();
  }
  return cache;
}

export function saveReviewState(state: ReviewState): void {
  cache = state;
  storageSet(REVIEW_STORAGE_KEY, JSON.stringify(state));
  window.dispatchEvent(new Event(REVIEW_EVENT));
}

/** Top queue entries for a fresh week set, skipping snoozed/reviewed. */
export function pickWeekSet(
  entries: QueueEntry[],
  target: number,
  state: ReviewState,
  today: string,
): WeekItem[] {
  const picked: WeekItem[] = [];
  for (const entry of entries) {
    if (picked.length >= target) break;
    const path = entry.note.repoPath;
    if (!entry.known) continue;
    if (state.snoozes[path] && state.snoozes[path].until > today) continue;
    const reviewed = state.reviewed[path];
    if (
      reviewed &&
      reviewed.at.slice(0, 10) > addWeeks(new Date(), -4) &&
      (!entry.note.evidenceLastChecked ||
        entry.note.evidenceLastChecked < reviewed.at.slice(0, 10))
    )
      continue;
    picked.push({
      path,
      slug: entry.note.slug,
      title: entry.note.title,
      status: "pending",
    });
  }
  return picked;
}

export function useReviewState() {
  const [state, setState] = useState<ReviewState>(() => loadReviewState());
  useEffect(() => {
    const sync = () => {
      cache = null;
      setState(loadReviewState());
    };
    window.addEventListener(REVIEW_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(REVIEW_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const update = useCallback((fn: (prev: ReviewState) => ReviewState) => {
    const prev = loadReviewState();
    const next = fn(prev);
    if (next === prev) return;
    saveReviewState(next);
    setState(next);
  }, []);

  /**
   * Pin this week's set when the week rolls over or none exists. When
   * indexing is still running the set is provisional and re-pins once
   * the index completes, unless a note has already been started.
   */
  const ensureWeek = useCallback(
    (entries: QueueEntry[], indexingComplete: boolean) => {
      const today = new Date().toISOString().slice(0, 10);
      update((prev) => {
        const weekKey = mondayKey();
        const rolled = prev.weekKey !== weekKey;
        const started = prev.weekSet.some(
          (item) =>
            item.status !== "pending" ||
            prev.sessions[item.path]?.evidenceOpenedAt,
        );
        if (!rolled && prev.weekPinned) {
          if (prev.weekProvisional && indexingComplete && !started) {
            return {
              ...prev,
              weekSet: pickWeekSet(entries, prev.weeklyTarget, prev, today),
              weekProvisional: false,
            };
          }
          return prev;
        }
        if (!entries.length)
          return rolled ? { ...prev, weekKey, weekPinned: false } : prev;
        return {
          ...prev,
          weekKey,
          weekSet: pickWeekSet(entries, prev.weeklyTarget, prev, today),
          weekProvisional: !indexingComplete,
          weekPinned: true,
        };
      });
    },
    [update],
  );

  const setWeeklyTarget = useCallback(
    (target: number, entries: QueueEntry[]) => {
      const clamped = Math.min(10, Math.max(1, target));
      const today = new Date().toISOString().slice(0, 10);
      update((prev) => {
        let weekSet = prev.weekSet;
        if (weekSet.length < clamped) {
          const have = new Set(weekSet.map((i) => i.path));
          const extra = pickWeekSet(
            entries.filter((e) => !have.has(e.note.repoPath)),
            clamped - weekSet.length,
            prev,
            today,
          );
          weekSet = [...weekSet, ...extra];
        } else if (weekSet.length > clamped) {
          const kept = weekSet.filter((i) => i.status !== "pending");
          const pending = weekSet.filter((i) => i.status === "pending");
          weekSet = [...kept, ...pending].slice(
            0,
            Math.max(clamped, kept.length),
          );
          // Restore original order.
          const order = new Map(prev.weekSet.map((i, idx) => [i.path, idx]));
          weekSet.sort(
            (a, b) => (order.get(a.path) ?? 0) - (order.get(b.path) ?? 0),
          );
        }
        return { ...prev, weeklyTarget: clamped, weekSet };
      });
    },
    [update],
  );

  const refreshWeekSet = useCallback(
    (entries: QueueEntry[]) => {
      const today = new Date().toISOString().slice(0, 10);
      update((prev) => {
        const done = prev.weekSet.filter((i) => i.status === "done");
        const fresh = pickWeekSet(
          entries.filter(
            (e) => !done.some((d) => d.path === e.note.repoPath),
          ),
          Math.max(0, prev.weeklyTarget - done.length),
          prev,
          today,
        );
        return { ...prev, weekSet: [...done, ...fresh], weekProvisional: false };
      });
    },
    [update],
  );

  const pinToWeek = useCallback(
    (note: DisplayNote) => {
      update((prev) => {
        if (prev.weekSet.some((i) => i.path === note.repoPath)) return prev;
        return {
          ...prev,
          weekSet: [
            ...prev.weekSet,
            {
              path: note.repoPath,
              slug: note.slug,
              title: note.title,
              status: "pending" as WeekStatus,
            },
          ],
        };
      });
    },
    [update],
  );

  const removeFromWeek = useCallback(
    (path: string) => {
      update((prev) => ({
        ...prev,
        weekSet: prev.weekSet.filter((i) => i.path !== path),
      }));
    },
    [update],
  );

  const snooze = useCallback(
    (note: DisplayNote, weeks: number) => {
      update((prev) => ({
        ...prev,
        snoozes: {
          ...prev.snoozes,
          [note.repoPath]: {
            until: addWeeks(new Date(), weeks),
            title: note.title,
            slug: note.slug,
          },
        },
        weekSet: prev.weekSet.filter((i) => i.path !== note.repoPath),
      }));
    },
    [update],
  );

  const unsnooze = useCallback(
    (path: string) => {
      update((prev) => {
        const snoozes = { ...prev.snoozes };
        delete snoozes[path];
        return { ...prev, snoozes };
      });
    },
    [update],
  );

  const markEvidenceOpened = useCallback(
    (path: string) => {
      update((prev) => {
        const session = prev.sessions[path];
        if (session?.evidenceOpenedAt) return prev;
        return {
          ...prev,
          sessions: {
            ...prev.sessions,
            [path]: {
              basketKeys: session?.basketKeys ?? [],
              ...session,
              evidenceOpenedAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            },
          },
        };
      });
    },
    [update],
  );

  const recordBasketKeys = useCallback(
    (path: string, keys: string[]) => {
      if (!keys.length) return;
      update((prev) => {
        const session = prev.sessions[path];
        const merged = [...new Set([...(session?.basketKeys ?? []), ...keys])];
        if (merged.length === (session?.basketKeys.length ?? 0)) return prev;
        return {
          ...prev,
          sessions: {
            ...prev.sessions,
            [path]: {
              ...session,
              basketKeys: merged,
              updatedAt: new Date().toISOString(),
            },
          },
        };
      });
    },
    [update],
  );

  /** Outcome chosen for a note: week set, session, reviewed map, basket use. */
  const recordOutcome = useCallback(
    (
      note: { repoPath: string; slug: string; title: string },
      outcome: ReviewOutcome,
      opts?: { prUrl?: string; basketKeysUsed?: string[] },
    ) => {
      const now = new Date().toISOString();
      update((prev) => {
        const status: WeekStatus =
          outcome === "updated" || outcome === "no-change"
            ? "done"
            : outcome === "needs-work"
              ? "needs-work"
              : outcome === "uncertain"
                ? "uncertain"
                : "skipped";
        const inWeek = prev.weekSet.some((i) => i.path === note.repoPath);
        const weekSet = inWeek
          ? prev.weekSet.map((i) =>
              i.path === note.repoPath
                ? {
                    ...i,
                    status,
                    outcome,
                    prUrl: opts?.prUrl ?? i.prUrl,
                    completedAt: status === "done" ? now : i.completedAt,
                  }
                : i,
            )
          : prev.weekSet;
        const basketUsed = { ...prev.basketUsed };
        for (const key of opts?.basketKeysUsed ?? [])
          basketUsed[key] = note.repoPath;
        return {
          ...prev,
          weekSet,
          basketUsed,
          sessions: {
            ...prev.sessions,
            [note.repoPath]: {
              ...prev.sessions[note.repoPath],
              basketKeys: prev.sessions[note.repoPath]?.basketKeys ?? [],
              outcome,
              prUrl: opts?.prUrl ?? prev.sessions[note.repoPath]?.prUrl,
              updatedAt: now,
            },
          },
          reviewed:
            status === "done"
              ? {
                  ...prev.reviewed,
                  [note.repoPath]: { at: now, outcome, prUrl: opts?.prUrl },
                }
              : prev.reviewed,
        };
      });
    },
    [update],
  );

  const snoozedPaths = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    return new Set(
      Object.entries(state.snoozes)
        .filter(([, s]) => s.until > today)
        .map(([path]) => path),
    );
  }, [state.snoozes]);

  const weekDone = state.weekSet.filter((i) => i.status === "done").length;
  /* Week items whose note was moved to trash (path remapped under
   * .trash/) are flagged out of the count until restored. */
  const weekRemaining = state.weekSet.filter(
    (i) => i.status === "pending" && !i.path.startsWith(".trash/"),
  ).length;

  const remapPaths = useCallback(
    (map: (path: string) => string) =>
      update((prev) => remapReviewStatePaths(prev, map)),
    [update],
  );

  return {
    state,
    remapPaths,
    ensureWeek,
    setWeeklyTarget,
    refreshWeekSet,
    pinToWeek,
    removeFromWeek,
    snooze,
    unsnooze,
    markEvidenceOpened,
    recordBasketKeys,
    recordOutcome,
    snoozedPaths,
    weekDone,
    weekRemaining,
  };
}

export type ReviewStateApi = ReturnType<typeof useReviewState>;

/** Track basket additions while a note's sidebar Evidence section
 *  is showing. */
export function useBasketSessionTracking(
  path: string | null,
  basketKeys: string[],
  record: (path: string, keys: string[]) => void,
) {
  const baseline = useRef<Set<string> | null>(null);
  const joined = basketKeys.join("\n");
  useEffect(() => {
    if (!path) {
      baseline.current = null;
      return;
    }
    const keys = joined ? joined.split("\n") : [];
    if (baseline.current === null) {
      baseline.current = new Set(keys);
      return;
    }
    const added = keys.filter((k) => !baseline.current?.has(k));
    if (added.length) {
      for (const k of added) baseline.current.add(k);
      record(path, added);
    }
  }, [path, joined, record]);
}

/** Remap note paths in review state after a Files rename/move. */
export function remapReviewStatePaths(
  state: ReviewState,
  map: (path: string) => string,
): ReviewState {
  const remapRecord = <T,>(record: Record<string, T>): Record<string, T> => {
    const out: Record<string, T> = {};
    for (const [path, value] of Object.entries(record)) out[map(path)] = value;
    return out;
  };
  return {
    ...state,
    weekSet: state.weekSet.map((item) => ({ ...item, path: map(item.path) })),
    snoozes: remapRecord(state.snoozes),
    sessions: remapRecord(state.sessions),
    basketUsed: Object.fromEntries(
      Object.entries(state.basketUsed).map(([k, v]) => [k, map(v)]),
    ),
    reviewed: remapRecord(state.reviewed),
  };
}

/** "1 of 3" for the note open in a Review session, or null when the
 *  note is not in this week's set (queue/batch opens). */
export function weekProgress(
  weekSet: WeekItem[],
  path: string,
): { current: number; total: number } | null {
  const idx = weekSet.findIndex((i) => i.path === path);
  return idx === -1 ? null : { current: idx + 1, total: weekSet.length };
}

export type AdvanceDecision =
  | { kind: "next-week"; path: string }
  | { kind: "week-complete" }
  | { kind: "next-batch"; slug: string }
  | { kind: "done" };

/**
 * Where a Review outcome advances to (audit P0-6). A week-set note
 * advances within the week and then ENDS the session — it must not
 * silently fall through to the Endo pilot batches. Batch advance
 * only happens for a note that is in the current pilot batch and
 * not in the week set (a batch session the user actually started).
 * Anything else (queue open) returns to Review home.
 */
export function advanceDecision({
  weekSet,
  batchItems,
  notePath,
  noteSlug,
}: {
  weekSet: WeekItem[];
  /** Current pilot batch items, with the just-recorded outcome
   *  already applied to the current note by the caller. */
  batchItems: { slug: string; outcome?: string | null }[];
  notePath: string;
  noteSlug: string;
}): AdvanceDecision {
  const weekIdx = weekSet.findIndex((i) => i.path === notePath);
  if (weekIdx !== -1) {
    for (let step = 1; step <= weekSet.length; step++) {
      const item = weekSet[(weekIdx + step) % weekSet.length];
      if (item && item.status === "pending" && item.path !== notePath)
        return { kind: "next-week", path: item.path };
    }
    return { kind: "week-complete" };
  }
  const batchIdx = batchItems.findIndex((n) => n.slug === noteSlug);
  if (batchIdx !== -1) {
    for (let step = 1; step <= batchItems.length; step++) {
      const cand = batchItems[(batchIdx + step) % batchItems.length];
      if (cand && !cand.outcome && cand.slug !== noteSlug)
        return { kind: "next-batch", slug: cand.slug };
    }
  }
  return { kind: "done" };
}
