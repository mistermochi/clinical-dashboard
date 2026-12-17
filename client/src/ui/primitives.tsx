import { useEffect, type ComponentPropsWithRef, type HTMLAttributes, type ReactNode } from "react";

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
 * Overlay surface (redesign Phase 4 — no floating UI):
 * - panel (default): flat side panel on desktop/tablet, bottom panel
 *   on phone. Capture, pending, basket, refine, forms.
 * - menu: anchored flat menu for short option lists (+, status,
 *   note/evidence/files overflow).
 * - dialog: centred only for diff/conflict review.
 * All hairline-bordered, radius <=6px, Esc closes.
 */
export function Sheet({
  label,
  onClose,
  children,
  className,
  variant = "panel",
}: {
  label: string;
  onClose: () => void;
  children: ReactNode;
  className?: string;
  variant?: "panel" | "menu" | "dialog";
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div
      className={`ui-sheet-backdrop ui-sheet-backdrop--${variant}`}
      role="presentation"
      onClick={onClose}
    >
      <div
        className={cx("ui-sheet pb-safe", `ui-sheet--${variant}`, className)}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
}
