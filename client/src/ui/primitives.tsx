import {
  useEffect,
  useState,
  type ComponentPropsWithRef,
  type HTMLAttributes,
} from "react";
import { cn } from "@/lib/utils";
import { ShadcnButton } from "@/components/ui/button";
import { ShadcnBadge } from "@/components/ui/badge";

export { Select } from "./select";
export { useModalTrap } from "./modal-trap";
export { Sheet } from "./sheet";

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
