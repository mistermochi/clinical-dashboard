import { useEffect, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { ShadcnButton } from "@/components/ui/button";
import {
  ShadcnSheet,
  ShadcnSheetContent,
  ShadcnSheetDescription,
  ShadcnSheetTitle,
} from "@/components/ui/sheet";

function hasClass(className: string | undefined, name: string): boolean {
  return (className ?? "").split(/\s+/).includes(name);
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
            <ShadcnButton
              variant="ghost"
              size="icon"
              className="ui-icon-btn"
              type="button"
              aria-label="Close"
              onClick={requestClose}
            >
              <X className="size-4" />
            </ShadcnButton>
          </div>
        ) : (
          <ShadcnSheetTitle className="sr-only">{label}</ShadcnSheetTitle>
        )}
        {confirming && (
          <div className="ui-sheet-discard" role="alertdialog" aria-label={discardMessage}>
            <p>{discardMessage}</p>
            <div className="ui-sheet-discard-actions">
              <ShadcnButton
                ref={keepRef}
                variant="ghost"
                size="sm"
                className="ui-btn ui-btn--text"
                type="button"
                onClick={() => setConfirming(false)}
              >
                Keep editing
              </ShadcnButton>
              <ShadcnButton
                variant="ghost"
                size="sm"
                className={cn("ui-btn ui-btn--text", "ui-sheet-discard-btn")}
                type="button"
                onClick={onClose}
              >
                Discard
              </ShadcnButton>
            </div>
          </div>
        )}
        {children}
      </ShadcnSheetContent>
    </ShadcnSheet>
  );
}

