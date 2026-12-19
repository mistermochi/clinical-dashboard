/* Navigation state: mode + exactly ONE open note.
 *
 * Redesign decision (Kwan): no tab interface and never more than one
 * note open at a time, to avoid confusion. Following a wikilink
 * replaces the open note; the previous note is kept only as Back
 * history (like Obsidian's single pane), never as a second open note.
 * `noteStack` is retained as a 0-or-1 array for call-site shape, but
 * the invariant is enforced here: it can never hold two entries. */
import { type Mode, type NoteStackEntry } from "./vault-merge";
import { initialNavFromPath } from "./routing";
import { useCallback, useRef, useState } from "react";

export interface SingleNoteState {
  current: NoteStackEntry | null;
  /** Wikilink Back history, oldest first. */
  history: NoteStackEntry[];
  /** Browser-Forward stack after a Back, next target last. */
  forward: NoteStackEntry[];
}

/** Open `next`, replacing whatever is open; previous becomes history. */
export function openSingleNote(
  state: SingleNoteState,
  next: NoteStackEntry,
): SingleNoteState {
  if (state.current?.slug === next.slug && !next.heading && !next.query)
    return { ...state, current: { ...state.current, ...next } };
  return {
    current: next,
    history: state.current ? [...state.history, state.current] : state.history,
    forward: [],
  };
}

/** List selection / review advance: replace the open note and reset
 *  Back history, so Back returns to the list — never to a note that
 *  was open before the selection (audit P0-7). Null closes all. */
export function replaceSingleNote(
  _state: SingleNoteState,
  next: NoteStackEntry | null,
): SingleNoteState {
  return { current: next, history: [], forward: [] };
}

/** Back: previous note from history, else close the one open note. */
export function backSingleNote(state: SingleNoteState): SingleNoteState {
  const previous = state.history[state.history.length - 1];
  if (previous)
    return {
      current: previous,
      history: state.history.slice(0, -1),
      forward: state.current
        ? [...state.forward, state.current]
        : state.forward,
    };
  return { current: null, history: [], forward: [] };
}

/**
 * Reconcile internal history with a route change that came from the
 * browser (popstate Back/Forward, audit P0-7). The old code replaced
 * the current note but kept stale history, so wikilink → browser
 * Back → app Back stayed on the same note. Now: a slug found in
 * history pops to it (skipped notes become the Forward stack), a
 * slug found in Forward pushes back through, and an unknown slug
 * (deep link, list selection reached via Back) starts clean.
 */
export function reconcileRouteNote(
  state: SingleNoteState,
  next: NoteStackEntry,
): SingleNoteState {
  if (state.current?.slug === next.slug)
    return {
      ...state,
      current: { ...state.current, study: next.study },
    };
  const histIdx = state.history.map((h) => h.slug).lastIndexOf(next.slug);
  if (histIdx !== -1) {
    const target = state.history[histIdx]!;
    const skipped = state.history.slice(histIdx + 1);
    return {
      current: { ...target, study: next.study ?? target.study },
      history: state.history.slice(0, histIdx),
      forward: [
        ...(state.current ? [state.current] : []),
        ...skipped.reverse(),
      ],
    };
  }
  const fwdIdx = state.forward.map((f) => f.slug).lastIndexOf(next.slug);
  if (fwdIdx !== -1) {
    const target = state.forward[fwdIdx]!;
    const skipped = state.forward.slice(fwdIdx + 1);
    return {
      current: { ...target, study: next.study ?? target.study },
      history: [
        ...state.history,
        ...(state.current ? [state.current] : []),
        ...skipped.reverse(),
      ],
      forward: state.forward.slice(0, fwdIdx),
    };
  }
  return { current: next, history: [], forward: [] };
}

export function useNoteStack() {
  /* First render already matches the cold-load URL (deep link /
   * refresh / PWA relaunch), so route sync has nothing to correct
   * and cannot oscillate. See initialNavFromPath. */
  const [initial] = useState(() =>
    initialNavFromPath(
      typeof window !== "undefined" ? window.location.pathname : "/notes",
    ),
  );
  const [mode, setMode] = useState<Mode>(initial.mode);
  const [lastMainMode, setLastMainMode] = useState<Mode>(
    initial.lastMainMode,
  );
  const [batchIdx, setBatchIdx] = useState(0);
  const [single, setSingle] = useState<SingleNoteState>({
    current: initial.slug
      ? {
          id: 1,
          slug: initial.slug,
          study: initial.mode === "study" ? true : undefined,
          scrollY: 0,
        }
      : null,
    history: [],
    forward: [],
  });
  const [quickAdd, setQuickAdd] = useState(false);
  const stackIdRef = useRef(initial.slug ? 1 : 0);

  const noteStack = single.current ? [single.current] : [];
  const canGoBack = single.history.length > 0;

  /** Compatibility setter: only the last entry can ever be open. */
  const setNoteStack = useCallback(
    (
      next:
        | NoteStackEntry[]
        | ((prev: NoteStackEntry[]) => NoteStackEntry[]),
    ) => {
      setSingle((prev) => {
        const prevArr = prev.current ? [prev.current] : [];
        const resolved = typeof next === "function" ? next(prevArr) : next;
        return replaceSingleNote(prev, resolved[resolved.length - 1] ?? null);
      });
    },
    [],
  );

  const goMode = useCallback((next: Mode) => {
    setSingle({ current: null, history: [], forward: [] });
    setMode(next);
    if (
      next === "study" ||
      next === "notes" ||
      next === "evidence" ||
      next === "inbox"
    )
      setLastMainMode(next);
    window.scrollTo({ top: 0 });
  }, []);

  /** Open a note, replacing the one currently open (wikilinks, related). */
  const openNote = useCallback(
    (
      slug: string,
      opts?: {
        heading?: string;
        query?: string;
        study?: boolean;
        evidence?: boolean;
      },
    ) => {
      setSingle((prev) =>
        openSingleNote(
          prev.current
            ? {
                ...prev,
                current: { ...prev.current, scrollY: window.scrollY },
              }
            : prev,
          {
            id: ++stackIdRef.current,
            slug,
            heading: opts?.heading,
            query: opts?.query,
            study: opts?.study,
            evidence: opts?.evidence,
            scrollY: 0,
          },
        ),
      );
      requestAnimationFrame(() => window.scrollTo({ top: 0 }));
    },
    [],
  );

  /** List selection: replace + reset history (phone and desktop
   *  alike), so Back returns to the list. */
  const openListNote = useCallback(
    (
      slug: string,
      opts?: {
        heading?: string;
        query?: string;
        study?: boolean;
        evidence?: boolean;
      },
    ) => {
      setSingle((prev) =>
        replaceSingleNote(prev, {
          id: ++stackIdRef.current,
          slug,
          heading: opts?.heading,
          query: opts?.query,
          study: opts?.study,
          evidence: opts?.evidence,
          scrollY: 0,
        }),
      );
      requestAnimationFrame(() => window.scrollTo({ top: 0 }));
    },
    [],
  );

  /** Browser Back/Forward landed on `slug`: reconcile history. */
  const reconcileNote = useCallback(
    (slug: string, opts?: { study?: boolean }) => {
      setSingle((prev) =>
        reconcileRouteNote(prev, {
          id: ++stackIdRef.current,
          slug,
          study: opts?.study,
          scrollY: 0,
        }),
      );
    },
    [],
  );

  const backNote = useCallback(() => {
    setSingle((prev) => {
      const next = backSingleNote(prev);
      requestAnimationFrame(() =>
        window.scrollTo({ top: next.current?.scrollY ?? 0 }),
      );
      return next;
    });
  }, []);

  const closeNote = useCallback(() => {
    setSingle({ current: null, history: [], forward: [] });
  }, []);

  return {
    mode,
    setMode,
    lastMainMode,
    setLastMainMode,
    batchIdx,
    setBatchIdx,
    noteStack,
    setNoteStack,
    canGoBack,
    quickAdd,
    setQuickAdd,
    stackIdRef,
    goMode,
    openNote,
    openListNote,
    reconcileNote,
    backNote,
    closeNote,
  };
}
