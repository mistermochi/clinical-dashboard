import {
  useEffect,
  useRef,
  useState,
  type ComponentPropsWithRef,
  type HTMLAttributes,
  type ReactNode,
  type RefObject,
} from "react";

/**
 * Shared UI primitives (Pass 1). Each primitive owns its appearance via the
 * `ui-*` classes in theme.css, a 44px minimum touch target, and its aria
 * pattern; screens pass behaviour and layout classes only.
 *
 * Legacy class names (`act`, `chip`, `text-btn`, …) are still accepted in
 * `className` and mapped to the matching variant, so existing screens could
 * adopt the primitives mechanically without behaviour changes. New code
 * should pass `variant` / `small` explicitly.
 */

function cx(...parts: (string | undefined | false)[]): string {
  return parts.filter(Boolean).join(" ");
}

function extraClasses(className: string | undefined, legacy: string[]): string {
  return (className ?? "")
    .split(/\s+/)
    .filter((c) => c && !legacy.includes(c))
    .join(" ");
}

function hasClass(className: string | undefined, name: string): boolean {
  return (className ?? "").split(/\s+/).includes(name);
}

export type ButtonVariant = "primary" | "quiet" | "text";

export function Button({
  variant,
  quiet,
  skip,
  className,
  type = "button",
  ...props
}: ComponentPropsWithRef<"button"> & {
  variant?: ButtonVariant;
  quiet?: boolean;
  skip?: boolean;
}) {
  const resolved: ButtonVariant =
    variant ??
    (hasClass(className, "act-done")
      ? "primary"
      : hasClass(className, "text-btn") || hasClass(className, "act-skip")
        ? "text"
        : "quiet");
  return (
    <button
      type={type}
      className={cx(
        "ui-btn",
        `ui-btn--${resolved}`,
        (quiet ?? hasClass(className, "quiet")) && "ui-btn--text-quiet",
        (skip ?? hasClass(className, "act-skip")) && "ui-btn--skip",
        extraClasses(className, ["act", "act-done", "act-skip", "text-btn", "quiet"]),
      )}
      {...props}
    />
  );
}

/**
 * Two-tap confirm (UX audit P1-10), extracted from the Pending
 * tray's pattern so every destructive / hard-to-undo one-tap
 * action shares it: first tap arms (label swaps to the
 * consequence + "Tap again"), second tap runs. Arming expires
 * after 4s, on blur, when disabled, and when `resetKey` changes
 * (e.g. a different note), so a stale armed button can never fire
 * on the wrong target.
 */
export function useTwoTapConfirm(resetKey?: unknown) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    setArmed(false);
  }, [resetKey]);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(t);
  }, [armed]);
  const tap = (run: () => void) => {
    if (armed) {
      setArmed(false);
      run();
    } else {
      setArmed(true);
    }
  };
  return { armed, tap, disarm: () => setArmed(false) };
}

export function ConfirmButton({
  confirmLabel,
  confirmAriaLabel,
  onConfirm,
  danger = false,
  resetKey,
  variant,
  quiet,
  skip,
  className,
  children,
  disabled,
  onBlur,
  ...props
}: Omit<ComponentPropsWithRef<"button">, "onClick"> & {
  /** Armed label: name the consequence, e.g. "Discard draft? Tap again". */
  confirmLabel: string;
  confirmAriaLabel?: string;
  onConfirm: () => void;
  /** Danger styling from the first render, so Discard never looks
   *  identical to the safe action beside it (Restore, Keep). */
  danger?: boolean;
  resetKey?: unknown;
  variant?: ButtonVariant;
  quiet?: boolean;
  skip?: boolean;
}) {
  const { armed, tap, disarm } = useTwoTapConfirm(resetKey);
  useEffect(() => {
    if (disabled) disarm();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disabled]);
  return (
    <Button
      variant={variant}
      quiet={quiet}
      skip={skip}
      className={cx(
        danger && "ui-btn--danger",
        armed && "ui-btn--confirming",
        className,
      )}
      disabled={disabled}
      data-confirming={armed || undefined}
      {...props}
      aria-label={
        armed
          ? (confirmAriaLabel ?? props["aria-label"])
          : props["aria-label"]
      }
      onBlur={(e) => {
        disarm();
        onBlur?.(e);
      }}
      onClick={() => tap(onConfirm)}
    >
      {armed ? confirmLabel : children}
    </Button>
  );
}

export function Chip({
  small,
  className,
  type = "button",
  ...props
}: ComponentPropsWithRef<"button"> & { small?: boolean }) {
  return (
    <button
      type={type}
      className={cx(
        "ui-chip",
        (small ?? hasClass(className, "chip-small")) && "ui-chip--small",
        extraClasses(className, ["chip", "chip-small"]),
      )}
      {...props}
    />
  );
}

export function IconButton({
  className,
  type = "button",
  ...props
}: ComponentPropsWithRef<"button"> & { "aria-label": string }) {
  return (
    <button
      type={type}
      className={cx("ui-icon-btn", extraClasses(className, ["icon-btn"]))}
      {...props}
    />
  );
}

export function Badge({
  className,
  ...props
}: HTMLAttributes<HTMLSpanElement>) {
  const count = hasClass(className, "tab-badge") || hasClass(className, "icon-badge");
  const tag = hasClass(className, "kind-tag");
  return (
    <span
      className={cx(
        "ui-badge",
        count && "ui-badge--count",
        tag && "ui-badge--tag",
        extraClasses(className, ["ev-badge", "kind-tag"]),
      )}
      {...props}
    />
  );
}

export function TextField({
  className,
  ...props
}: ComponentPropsWithRef<"input">) {
  return <input className={cx("ui-field", className)} {...props} />;
}

export function TextArea({
  className,
  ...props
}: ComponentPropsWithRef<"textarea">) {
  return <textarea className={cx("ui-field", className)} {...props} />;
}

export function Select({
  className,
  ...props
}: ComponentPropsWithRef<"select">) {
  return <select className={cx("ui-field", className)} {...props} />;
}

export function Notice({
  tone,
  className,
  ...props
}: HTMLAttributes<HTMLDivElement> & { tone?: "error" }) {
  return (
    <div
      className={cx(
        "ui-notice",
        (tone === "error" || hasClass(className, "notice-error")) &&
          "ui-notice--error",
        extraClasses(className, ["notice", "notice-error"]),
      )}
      {...props}
    />
  );
}

/** A full-width tappable list row (note rows, inbox rows). */
export function ListRow({
  className,
  type = "button",
  ...props
}: ComponentPropsWithRef<"button">) {
  return (
    <button
      type={type}
      className={cx("ui-list-row", extraClasses(className, ["row-btn"]))}
      {...props}
    />
  );
}

/** Segmented control container; children are toggle buttons with aria-pressed. */
export function SegmentedToggle({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cx("ui-segmented", extraClasses(className, ["view-toggle"]))}
      {...props}
    />
  );
}

export function ProgressBar({
  value,
  max,
  label,
  className,
}: {
  value: number;
  max: number;
  label: string;
  className?: string;
}) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  return (
    <div
      className={cx("ui-progress", className)}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
    >
      <span style={{ width: `${pct}%` }} />
    </div>
  );
}

/**
 * Modal behaviour shared by every sheet/dialog (UX audit P0-3): the
 * primitive, not each consumer, owns focus trap, initial focus, focus
 * restore to the opener, body scroll-lock, background `inert`, Escape,
 * and the dirty-discard confirm. Sheets nest (Trash → Restore), so
 * open modals form a stack and only the topmost answers Escape/Tab —
 * closing a nested sheet never closes the one under it, and Escape in
 * a sheet never also closes the drawer behind it.
 */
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

/** Inert every sibling subtree along the container's ancestor chain,
 * so AT/keyboard/pointer cannot reach behind the modal. Returns the
 * undo (restoring each element's prior inert state, which matters
 * when a nested sheet sits inside an already-inerted outer sheet). */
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
  /** Unsaved edits inside: backdrop/Escape/Close ask before discarding. */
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
    /* A backdrop tap blurs the field before the click lands, so the
     * pre-confirm focus is often body: fall back to the first field. */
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
      /* Restore focus to the opener — unless the consumer already
       * refocused somewhere deliberate in onClose (files rows do),
       * or the opener unmounted with a menu that spawned this sheet. */
      const now = document.activeElement;
      const focusLeftSheet = !now || now === document.body || container.contains(now);
      if (restoreFocus && opener?.isConnected && focusLeftSheet) opener.focus();
    };
    // Registration is mount/active only; onClose/dirty ride refs so a
    // sheet turning dirty never reorders the stack.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  return { confirming, requestClose, keepEditing };
}

/**
 * Overlay surface (redesign Phase 4 — no floating UI):
 * - panel (default): flat side panel on desktop/tablet, bottom panel
 *   on phone. Capture, pending, basket, refine, forms.
 * - menu: anchored flat menu for short option lists (+, status,
 *   note/evidence/files overflow).
 * - dialog: centred only for diff/conflict review.
 * All hairline-bordered, radius <=6px. Modal behaviour (trap,
 * restore, scroll-lock, inert, Escape, dirty guard) comes from
 * useModalTrap; pass `title` for the standard visible head row
 * (title + Close) instead of hand-rolling one per consumer.
 */
export function Sheet({
  label,
  title,
  onClose,
  dirty = false,
  discardMessage = "Discard unsaved changes?",
  children,
  className,
  variant = "panel",
}: {
  label: string;
  /** Visible head-row title; omit only where children carry their own. */
  title?: string;
  onClose: () => void;
  /** Unsaved edits: backdrop tap / Escape / Close confirm first. */
  dirty?: boolean;
  discardMessage?: string;
  children: ReactNode;
  className?: string;
  variant?: "panel" | "menu" | "dialog";
}) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  const downOnBackdrop = useRef(false);
  const { confirming, requestClose, keepEditing } = useModalTrap({
    containerRef: sheetRef,
    onClose,
    dirty,
  });
  useEffect(() => {
    if (confirming) keepRef.current?.focus();
  }, [confirming]);
  return (
    <div
      className={`ui-sheet-backdrop ui-sheet-backdrop--${variant}`}
      role="presentation"
      onPointerDown={(e) => {
        downOnBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        /* Only a tap that started on the backdrop closes — a text
         * selection drag ending outside the sheet must not. */
        if (e.target === e.currentTarget && downOnBackdrop.current) requestClose();
        downOnBackdrop.current = false;
      }}
    >
      <div
        ref={sheetRef}
        tabIndex={-1}
        className={cx("ui-sheet pb-safe", `ui-sheet--${variant}`, className)}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        onClick={(e) => e.stopPropagation()}
      >
        {title && (
          <div className="ui-sheet-head">
            <h2 className="ui-sheet-title">{title}</h2>
            <Button variant="text" type="button" onClick={requestClose}>
              Close
            </Button>
          </div>
        )}
        {confirming && (
          <div className="ui-sheet-discard" role="alertdialog" aria-label={discardMessage}>
            <p>{discardMessage}</p>
            <div className="ui-sheet-discard-actions">
              <Button ref={keepRef} variant="text" type="button" onClick={keepEditing}>
                Keep editing
              </Button>
              <Button
                variant="text"
                type="button"
                className="ui-sheet-discard-btn"
                onClick={onClose}
              >
                Discard
              </Button>
            </div>
          </div>
        )}
        {children}
      </div>
    </div>
  );
}
