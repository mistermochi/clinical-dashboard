/* Pane scroll reset/restore + list keyboard (moved verbatim from
 * App.tsx, tranche B). */
import { useCallback, useEffect, useLayoutEffect, useRef, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { nextRowIndex } from "./desktop-panel";
import type { Mode, NoteStackEntry } from "./vault-merge";

export function useScrollSync({
  mode, topEntry, isDesktop, revealPath, notesSegment, inboxDetailNumber = null,
}: {
  mode: Mode;
  topEntry: NoteStackEntry | undefined;
  isDesktop: boolean;
  revealPath: string | null;
  notesSegment: "search" | "folders";
  inboxDetailNumber?: number | null;
}) {
  const listPaneRef = useRef<HTMLDivElement>(null);
  const detailPaneRef = useRef<HTMLDivElement>(null);
  const mainPaneRef = useRef<HTMLElement>(null);
  const rightSidebarBodyRef = useRef<HTMLDivElement>(null);
/* Each desktop pane scrolls on its own. The detail pane restores the
 * scroll position of the note being returned to (back chain) and
 * starts at the top for a fresh selection; heading/search-match
 * entries leave scrolling to the note page's own scrollIntoView. */
const detailScrollRef = useRef(new Map<number, number>());
/* The scroller is .main-pane (detail-pane is plain content inside
 * it) on every viewport — resetting detailPane.scrollTop was a
 * no-op, so notes opened at the previous note's scroll offset. */
useLayoutEffect(() => {
  const pane = mainPaneRef.current;
  if (!pane) return;
  if (mode === "github" || inboxDetailNumber !== null || !topEntry) { pane.scrollTop = 0; return; }
  if (topEntry.heading || topEntry.query) return;
  pane.scrollTop = detailScrollRef.current.get(topEntry.id) ?? 0;
}, [mode, topEntry, inboxDetailNumber]);
/* Right sidebar starts at top for each note (Actions first). */
useLayoutEffect(() => {
  if (rightSidebarBodyRef.current) rightSidebarBodyRef.current.scrollTop = 0;
}, [topEntry?.slug]);
/* Keep the selected row visible in the left list (wikilink/back
 * navigation can land on a row scrolled out of view). */
useEffect(() => {
  if (!isDesktop || !topEntry) return;
  const row = listPaneRef.current?.querySelector<HTMLElement>(
    `[data-note-row="${CSS.escape(topEntry.slug)}"]`,
  );
  row?.scrollIntoView({ block: "nearest" });
}, [isDesktop, topEntry?.slug]);

/* Left-panel scroll is remembered per tab/segment, so switching
 * Review <-> Notes <-> Folders returns each list where it was left. */
const leftScrollRef = useRef(new Map<string, number>());
const leftKey = mode === "notes" ? `notes:${notesSegment}` : mode;
const prevLeftKeyRef = useRef(leftKey);
useEffect(() => {
  if (prevLeftKeyRef.current === leftKey) return;
  prevLeftKeyRef.current = leftKey;
  if (!isDesktop || revealPath) return;
  const pane = listPaneRef.current;
  if (pane) pane.scrollTop = leftScrollRef.current.get(leftKey) ?? 0;
}, [isDesktop, leftKey, revealPath]);

/** ArrowUp/ArrowDown in the left panel moves the selection (and the
 *  note in the right pane) through the visible note rows. From the
 *  search field, ArrowDown drops into the first result. */
const handleListKeyDown = useCallback(
  (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!isDesktop || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
    const target = e.target as HTMLElement;
    const inField = target.closest("input, textarea, select");
    if (inField && !(e.key === "ArrowDown" && target.tagName === "INPUT"))
      return;
    const pane = listPaneRef.current;
    if (!pane) return;
    const seen = new Set<string>();
    const rows = Array.from(
      pane.querySelectorAll<HTMLElement>("[data-note-row]"),
    ).filter((row) => {
      const key = row.dataset.noteRow ?? "";
      if (!key || seen.has(key) || row.getClientRects().length === 0)
        return false;
      seen.add(key);
      return true;
    });
    if (rows.length === 0) return;
    const focusedRow = target.closest<HTMLElement>("[data-note-row]");
    let current = focusedRow ? rows.indexOf(focusedRow) : -1;
    if (current < 0)
      current = rows.findIndex(
        (row) => row.getAttribute("aria-current") === "page",
      );
    const next = nextRowIndex(current, e.key === "ArrowDown" ? 1 : -1, rows.length);
    const row = rows[next];
    if (!row) return;
    e.preventDefault();
    row.focus();
    row.scrollIntoView({ block: "nearest" });
    if (next !== current) row.click();
  },
  [isDesktop],
);
  return {
    listPaneRef, detailPaneRef, mainPaneRef, rightSidebarBodyRef,
    detailScrollRef, leftScrollRef, leftKey, handleListKeyDown,
  };
}
export type ScrollSync = ReturnType<typeof useScrollSync>;
