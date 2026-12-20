/* Completion popup positioning (editor Phase 5).
 *
 * Positions the completion popup against the caret, clamped/flipped into
 * the (visual) viewport so it never runs off-screen under the on-screen
 * keyboard. Measurement is coalesced with requestAnimationFrame so rapid
 * scrolling / resizing doesn't thrash layout (audit P0-5).
 */
import {
  completionPopupPosition,
  type PopupPosition,
} from "./completion";
import { useCallback, useLayoutEffect, useRef, useState } from "react";

export interface CompletionPopupState {
  /** Set while the popup is open. */
  open: boolean;
  /** Number of items — used to estimate natural height before measuring. */
  itemCount: number;
}

export interface UseCompletionPopupReturn {
  popupPos: PopupPosition | null;
  /** Ref to attach to the popup element so we can read scrollHeight. */
  popupRef: React.RefObject<HTMLDivElement | null>;
}

export function useCompletionPopup(
  state: CompletionPopupState,
): UseCompletionPopupReturn {
  const [popupPos, setPopupPos] = useState<PopupPosition | null>(null);
  const popupRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);

  const measure = useCallback(() => {
    if (!state.open) return;
    const selection = window.getSelection();
    const range =
      selection && selection.rangeCount > 0
        ? selection.getRangeAt(0)
        : null;
    let caret = range?.getBoundingClientRect();
    if (!caret || (caret.top === 0 && caret.bottom === 0)) {
      const anchorEl =
        selection?.anchorNode instanceof Element
          ? selection.anchorNode
          : selection?.anchorNode?.parentElement;
      caret = anchorEl?.getBoundingClientRect();
    }
    if (!caret) return;
    const popup = popupRef.current;
    const naturalHeight = popup
      ? Math.min(360, popup.scrollHeight)
      : Math.min(360, state.itemCount * 44 + 8);
    const vv = window.visualViewport;
    setPopupPos(
      completionPopupPosition(
        { left: caret.left, top: caret.top, bottom: caret.bottom },
        { width: 520, height: naturalHeight },
        vv
          ? {
              width: vv.width,
              height: vv.height,
              offsetLeft: vv.offsetLeft,
              offsetTop: vv.offsetTop,
            }
          : { width: window.innerWidth, height: window.innerHeight },
      ),
    );
  }, [state.open, state.itemCount]);

  useLayoutEffect(() => {
    if (!state.open) {
      setPopupPos(null);
      return;
    }
    // Coalesce rapid scroll/resize through a single rAF frame.
    let pending = false;
    const scheduled = () => {
      if (pending) return;
      pending = true;
      rafRef.current = requestAnimationFrame(() => {
        pending = false;
        measure();
      });
    };
    measure();
    scheduled();
    window.addEventListener("scroll", scheduled, true);
    window.addEventListener("resize", scheduled);
    window.visualViewport?.addEventListener("resize", scheduled);
    window.visualViewport?.addEventListener("scroll", scheduled);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      window.removeEventListener("scroll", scheduled, true);
      window.removeEventListener("resize", scheduled);
      window.visualViewport?.removeEventListener("resize", scheduled);
      window.visualViewport?.removeEventListener("scroll", scheduled);
    };
  }, [state.open, state.itemCount, measure]);

  return { popupPos, popupRef };
}
