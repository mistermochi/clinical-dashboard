import { useEffect, useRef, useState, type RefObject } from "react";

/* ---------- Modal trap (used by non-portal mobile sidebar drawers) ---------- */

const modalStack: object[] = [];
let scrollLocks = 0;
let savedScroll: { html: string; body: string; pad: string } | null = null;

function lockScroll() {
  if (scrollLocks++ > 0) return;
  const html = document.documentElement;
  const body = document.body;
  savedScroll = { html: html.style.overflow, body: body.style.overflow, pad: body.style.paddingRight };
  const bar = window.innerWidth - html.clientWidth;
  html.style.overflow = "hidden";
  body.style.overflow = "hidden";
  if (bar > 0) body.style.paddingRight = `${bar}px`;
}

function unlockScroll() {
  if (--scrollLocks > 0 || !savedScroll) return;
  document.documentElement.style.overflow = savedScroll.html;
  document.body.style.overflow = savedScroll.body;
  document.body.style.paddingRight = savedScroll.pad;
  savedScroll = null;
}

function inertBackground(container: HTMLElement): () => void {
  const touched: { el: HTMLElement; was: boolean }[] = [];
  let node: HTMLElement | null = container;
  while (node && node !== document.body) {
    const parent: HTMLElement | null = node.parentElement;
    if (parent) {
      for (const sib of Array.from(parent.children)) {
        if (sib === node || !(sib instanceof HTMLElement)) continue;
        touched.push({ el: sib, was: sib.inert });
        sib.inert = true;
      }
    }
    node = parent;
  }
  return () => {
    for (const { el, was } of touched) el.inert = was;
  };
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), ' +
  'textarea:not([disabled]), [contenteditable="true"], [tabindex]:not([tabindex="-1"])';

function focusablesIn(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => el.getClientRects().length > 0 && !el.closest("[inert]"),
  );
}

export function useModalTrap({
  active = true,
  containerRef,
  onClose,
  dirty = false,
  inert = true,
  initialFocus = true,
  restoreFocus = true,
}: {
  active?: boolean;
  containerRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  dirty?: boolean;
  inert?: boolean;
  initialFocus?: boolean;
  restoreFocus?: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const confirmingRef = useRef(false);
  const beforeConfirmRef = useRef<HTMLElement | null>(null);

  const requestClose = () => {
    if (dirtyRef.current && !confirmingRef.current) {
      beforeConfirmRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      confirmingRef.current = true;
      setConfirming(true);
      return;
    }
    closeRef.current();
  };
  const requestRef = useRef(requestClose);
  requestRef.current = requestClose;

  const keepEditing = () => {
    confirmingRef.current = false;
    setConfirming(false);
    const back = beforeConfirmRef.current;
    if (back?.isConnected && back !== document.body) {
      back.focus();
      return;
    }
    const container = containerRef.current;
    if (!container) return;
    const field = container.querySelector<HTMLElement>(
      'input:not([disabled]), textarea:not([disabled]), [contenteditable="true"]',
    );
    (field ?? focusablesIn(container)[0] ?? container).focus();
  };
  const keepRef = useRef(keepEditing);
  keepRef.current = keepEditing;

  useEffect(() => {
    if (!active) return;
    const container = containerRef.current;
    if (!container) return;
    const entry = {};
    modalStack.push(entry);
    const opener =
      document.activeElement instanceof HTMLElement &&
      document.activeElement !== document.body
        ? document.activeElement
        : null;
    lockScroll();
    const unInert = inert ? inertBackground(container) : null;
    if (initialFocus && !container.contains(document.activeElement)) {
      const first = focusablesIn(container)[0];
      (first ?? container).focus();
    }
    const onKey = (e: KeyboardEvent) => {
      if (modalStack[modalStack.length - 1] !== entry) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (confirmingRef.current) {
          keepRef.current();
        } else {
          requestRef.current();
        }
        return;
      }
      if (e.key !== "Tab") return;
      const scope = confirmingRef.current
        ? (container.querySelector<HTMLElement>(".ui-sheet-discard") ?? container)
        : container;
      const items = focusablesIn(scope);
      if (!items.length) {
        e.preventDefault();
        container.focus();
        return;
      }
      const idx = items.indexOf(document.activeElement as HTMLElement);
      if (e.shiftKey && idx <= 0) {
        e.preventDefault();
        items[items.length - 1]?.focus();
      } else if (!e.shiftKey && (idx === -1 || idx === items.length - 1)) {
        e.preventDefault();
        items[0]?.focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      const at = modalStack.indexOf(entry);
      if (at >= 0) modalStack.splice(at, 1);
      confirmingRef.current = false;
      unInert?.();
      unlockScroll();
      const now = document.activeElement;
      const focusLeftSheet = !now || now === document.body || container.contains(now);
      if (restoreFocus && opener?.isConnected && focusLeftSheet) opener.focus();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  return { confirming, requestClose, keepEditing };
}
