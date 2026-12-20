import {
  Children,
  Fragment,
  isValidElement,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ComponentPropsWithRef,
  type HTMLAttributes,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { ShadcnButton } from "@/components/ui/button";
import { ShadcnBadge } from "@/components/ui/badge";
import {
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectRoot,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  ShadcnSheet,
  ShadcnSheetContent,
  ShadcnSheetDescription,
  ShadcnSheetTitle,
} from "@/components/ui/sheet";

/**
 * Shared UI primitives backed by shadcn/ui (Radix UI + Tailwind v4).
 * Screens keep using the concise primitive API (`Button`, `Select`,
 * `Sheet`, `Badge`, `TextField`, `TextArea`, `IconButton`, …) while
 * every dropdown, drawer, dialog, focus trap, and menu shares one
 * cohesive, accessible shadcn foundation.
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
  const shadcnVariant = resolved === "primary" ? "default" : "ghost";
  return (
    <ShadcnButton
      type={type}
      variant={shadcnVariant}
      className={cn(
        cx(
          "ui-btn",
          `ui-btn--${resolved}`,
          (quiet ?? hasClass(className, "quiet")) && "ui-btn--text-quiet",
          (skip ?? hasClass(className, "act-skip")) && "ui-btn--skip",
          extraClasses(className, ["act", "act-done", "act-skip", "text-btn", "quiet"]),
        ),
      )}
      {...props}
    />
  );
}

/**
 * Two-tap confirm (UX audit P1-10): first tap arms (label swaps to
 * consequence + "Tap again"), second tap runs. Arming expires after 4s,
 * on blur, when disabled, or when `resetKey` changes.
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
  confirmLabel: string;
  confirmAriaLabel?: string;
  onConfirm: () => void;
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
      data-slot="chip"
      className={cn(
        cx(
          "ui-chip",
          (small ?? hasClass(className, "chip-small")) && "ui-chip--small",
          extraClasses(className, ["chip", "chip-small"]),
        ),
      )}
      {...props}
    />
  );
}

export function IconButton({
  className,
  type = "button",
  "aria-label": ariaLabel,
  ...props
}: ComponentPropsWithRef<"button"> & { "aria-label": string }) {
  return (
    <ShadcnButton
      type={type}
      variant="ghost"
      size="icon"
      aria-label={ariaLabel}
      className={cn(cx("ui-icon-btn", extraClasses(className, ["icon-btn"])))}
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
    <ShadcnBadge
      data-slot="badge"
      className={cn(
        cx(
          "ui-badge",
          count && "ui-badge--count",
          tag && "ui-badge--tag",
          extraClasses(className, ["ev-badge", "kind-tag"]),
        ),
      )}
      {...props}
    />
  );
}

export function TextField({
  className,
  ...props
}: ComponentPropsWithRef<"input">) {
  return <input data-slot="input" className={cn("ui-field", className)} {...props} />;
}

export function TextArea({
  className,
  ...props
}: ComponentPropsWithRef<"textarea">) {
  return <textarea data-slot="textarea" className={cn("ui-field", className)} {...props} />;
}

/* ---------- Select (backed by Radix / shadcn Select) ---------- */

const EMPTY_SELECT_VALUE = "__sh_empty__";

interface ParsedOption {
  value: string;
  label: ReactNode;
  disabled?: boolean;
}

function collectOptions(children: ReactNode, out: ParsedOption[] = []): ParsedOption[] {
  Children.forEach(children, (child) => {
    if (!isValidElement(child)) return;
    const el = child as ReactElement<{
      value?: string | number;
      disabled?: boolean;
      children?: ReactNode;
    }>;
    if (el.type === Fragment) {
      collectOptions(el.props.children, out);
      return;
    }
    if (el.type === "optgroup") {
      collectOptions(el.props.children, out);
      return;
    }
    if (el.type === "option") {
      const rawValue =
        el.props.value !== undefined
          ? String(el.props.value)
          : typeof el.props.children === "string" || typeof el.props.children === "number"
            ? String(el.props.children)
            : "";
      out.push({
        value: rawValue,
        label: el.props.children,
        disabled: el.props.disabled,
      });
    }
  });
  return out;
}

function encodeValue(val: string): string {
  return val === "" ? EMPTY_SELECT_VALUE : val;
}

function decodeValue(val: string): string {
  return val === EMPTY_SELECT_VALUE ? "" : val;
}

/**
 * Unified shadcn/ui dropdown backed by @radix-ui/react-select.
 * Accepts standard `<option>` children and `onChange` events so every
 * select in the app gets a cohesive floating menu, keyboard navigation,
 * and checkmark selection without rewriting every caller.
 */
export function Select({
  className,
  children,
  value,
  defaultValue,
  onChange,
  disabled,
  id,
  name,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  "aria-describedby": ariaDescribedBy,
  required,
}: ComponentPropsWithRef<"select">) {
  const options = collectOptions(children);
  const controlled = value !== undefined;
  const encodedValue = controlled
    ? encodeValue(Array.isArray(value) ? (value[0] ?? "") : String(value))
    : undefined;
  const encodedDefault =
    !controlled && defaultValue !== undefined
      ? encodeValue(Array.isArray(defaultValue) ? (defaultValue[0] ?? "") : String(defaultValue))
      : undefined;

  const emptyOpt = options.find((o) => o.value === "");

  const handleValueChange = (nextEncoded: string) => {
    if (!onChange) return;
    const nextValue = decodeValue(nextEncoded);
    const event = {
      target: { value: nextValue, name: name ?? "" },
      currentTarget: { value: nextValue, name: name ?? "" },
    } as ChangeEvent<HTMLSelectElement>;
    onChange(event);
  };

  return (
    <SelectRoot
      value={encodedValue}
      defaultValue={encodedDefault}
      onValueChange={handleValueChange}
      disabled={disabled}
      name={name}
      required={required}
    >
      <SelectTrigger
        id={id}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-describedby={ariaDescribedBy}
        className={cn(className)}
      >
        <SelectValue placeholder={emptyOpt?.label ?? "Select…"} />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {options.map((opt, idx) => (
            <SelectItem
              key={`${opt.value}-${idx}`}
              value={encodeValue(opt.value)}
              disabled={opt.disabled}
            >
              {opt.label}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </SelectRoot>
  );
}

export function Notice({
  tone,
  className,
  ...props
}: HTMLAttributes<HTMLDivElement> & { tone?: "error" }) {
  return (
    <div
      data-slot="notice"
      className={cn(
        cx(
          "ui-notice",
          (tone === "error" || hasClass(className, "notice-error")) &&
            "ui-notice--error",
          extraClasses(className, ["notice", "notice-error"]),
        ),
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
      data-slot="list-row"
      className={cn(cx("ui-list-row", extraClasses(className, ["row-btn"])))}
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
      data-slot="segmented-toggle"
      className={cn(cx("ui-segmented", extraClasses(className, ["view-toggle"])))}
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
      data-slot="progress"
      className={cn("ui-progress", className)}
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

/* ---------- Sheet / Drawer / Dialog (backed by Radix / shadcn Dialog) ---------- */

/**
 * Unified overlay surface backed by shadcn/ui Sheet / Dialog (Radix UI):
 * - panel (default): animated slide-over drawer on desktop/tablet,
 *   bottom sheet on phone.
 * - menu: crisp elevated action menu panel.
 * - dialog: centered modal dialog (bottom sheet on phone).
 * Preserves the dirty-discard confirmation guard across Escape, backdrop
 * click, and the header close button.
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
  title?: string;
  onClose: () => void;
  dirty?: boolean;
  discardMessage?: string;
  children: ReactNode;
  className?: string;
  variant?: "panel" | "menu" | "dialog";
}) {
  const [confirming, setConfirming] = useState(false);
  const keepRef = useRef<HTMLButtonElement>(null);
  const wide = hasClass(className, "ui-sheet--wide");

  const requestClose = () => {
    if (dirty && !confirming) {
      setConfirming(true);
      return;
    }
    onClose();
  };

  useEffect(() => {
    if (confirming) keepRef.current?.focus();
  }, [confirming]);

  return (
    <ShadcnSheet
      open
      onOpenChange={(open) => {
        if (!open) requestClose();
      }}
    >
      <ShadcnSheetContent
        variant={variant}
        aria-label={label}
        className={cn(
          wide && variant === "panel" && "sh-drawer-panel--wide",
          className,
        )}
        onEscapeKeyDown={(e) => {
          if (confirming) {
            e.preventDefault();
            setConfirming(false);
          } else if (dirty) {
            e.preventDefault();
            setConfirming(true);
          }
        }}
        onPointerDownOutside={(e) => {
          if (dirty && !confirming) {
            e.preventDefault();
            setConfirming(true);
          }
        }}
        onInteractOutside={(e) => {
          // Keep clicks on nested Radix popovers/selects inside this sheet from dismissing it.
          const target = e.target as HTMLElement | null;
          if (target?.closest('[data-slot="select-content"], [data-slot="dropdown-menu-content"], [data-slot="popover-content"]')) {
            e.preventDefault();
          }
        }}
      >
        <ShadcnSheetDescription>{label}</ShadcnSheetDescription>
        {title ? (
          <div className="ui-sheet-head">
            <ShadcnSheetTitle>{title}</ShadcnSheetTitle>
            <IconButton
              type="button"
              aria-label="Close"
              onClick={requestClose}
            >
              <X className="size-4" />
            </IconButton>
          </div>
        ) : (
          <ShadcnSheetTitle className="sr-only">{label}</ShadcnSheetTitle>
        )}
        {confirming && (
          <div className="ui-sheet-discard" role="alertdialog" aria-label={discardMessage}>
            <p>{discardMessage}</p>
            <div className="ui-sheet-discard-actions">
              <Button ref={keepRef} variant="text" type="button" onClick={() => setConfirming(false)}>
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
      </ShadcnSheetContent>
    </ShadcnSheet>
  );
}
