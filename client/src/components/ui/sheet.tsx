import type { ComponentProps } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { cn } from "@/lib/utils";

export function ShadcnSheet(props: ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="sheet" {...props} />;
}

export function ShadcnSheetTrigger(props: ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="sheet-trigger" {...props} />;
}

export function ShadcnSheetClose(props: ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="sheet-close" {...props} />;
}

export function ShadcnSheetOverlay({
  className,
  transparent = false,
  ...props
}: ComponentProps<typeof DialogPrimitive.Overlay> & { transparent?: boolean }) {
  return (
    <DialogPrimitive.Overlay
      data-slot="sheet-overlay"
      className={cn(
        "sh-backdrop sh-overlay",
        transparent && "sh-backdrop--transparent",
        className,
      )}
      {...props}
    />
  );
}

export function ShadcnSheetContent({
  className,
  children,
  variant = "panel",
  ...props
}: ComponentProps<typeof DialogPrimitive.Content> & {
  variant?: "panel" | "menu" | "dialog";
}) {
  const panelClass =
    variant === "dialog"
      ? "sh-dialog-panel"
      : variant === "menu"
        ? "sh-menu-panel sh-pop-content"
        : "sh-drawer-panel";
  return (
    <DialogPrimitive.Portal>
      <ShadcnSheetOverlay transparent={variant === "menu"} />
      <DialogPrimitive.Content
        data-slot="sheet-content"
        data-variant={variant}
        className={cn(panelClass, "pb-safe", className)}
        {...props}
      >
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

export function ShadcnSheetTitle({
  className,
  ...props
}: ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="sheet-title"
      className={cn("ui-sheet-title", className)}
      {...props}
    />
  );
}

export function ShadcnSheetDescription({
  className,
  ...props
}: ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="sheet-description"
      className={cn("sr-only", className)}
      {...props}
    />
  );
}
