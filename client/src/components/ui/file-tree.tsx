import type { ComponentProps, MouseEvent, ReactNode, Ref } from "react";
import * as CollapsiblePrimitive from "@radix-ui/react-collapsible";
import { ChevronRight, File as FileIcon, Folder, FolderOpen } from "lucide-react";
import { cn } from "@/lib/utils";

export function FileTree({
  className,
  ...props
}: ComponentProps<"div">) {
  return (
    <div
      data-slot="file-tree"
      role="tree"
      aria-label="Vault files"
      className={cn("flex flex-col gap-0.5 text-[13.5px] select-none", className)}
      {...props}
    />
  );
}

export function FileTreeFolder({
  name,
  path,
  expanded,
  onToggle,
  onRowClick,
  rowRef,
  leading,
  children,
  icon,
  badge,
  actions,
  active,
  selected,
  className,
  ...props
}: Omit<ComponentProps<"div">, "onClick"> & {
  name: string;
  path: string;
  expanded: boolean;
  onToggle: () => void;
  onRowClick?: (e: MouseEvent<HTMLDivElement>) => void;
  rowRef?: Ref<HTMLDivElement>;
  leading?: ReactNode;
  icon?: ReactNode;
  badge?: ReactNode;
  actions?: ReactNode;
  active?: boolean;
  selected?: boolean;
}) {
  return (
    <CollapsiblePrimitive.Root
      open={expanded}
      onOpenChange={onToggle}
      data-slot="file-tree-folder"
      className="group/folder"
    >
      <div
        ref={rowRef}
        role="treeitem"
        aria-level={path.split("/").length}
        aria-expanded={expanded}
        aria-selected={selected || active || undefined}
        aria-label={name}
        className={cn(
          "files-row group/row flex items-center justify-between gap-1.5 rounded-md px-2 py-1.5 min-h-[34px] text-foreground transition-colors cursor-pointer",
          "hover:bg-accent/70 focus-visible:outline-2 focus-visible:outline-primary focus-visible:-outline-offset-2",
          active && "bg-[var(--panel-active)] font-medium",
          selected && "bg-accent font-medium",
          className,
        )}
        onClick={(e) => {
          if (onRowClick) onRowClick(e);
          else onToggle();
        }}
        {...props}
      >
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          {leading && (
            <div onClick={(e) => e.stopPropagation()} className="shrink-0 flex items-center">
              {leading}
            </div>
          )}
          <button
            type="button"
            tabIndex={-1}
            aria-label={expanded ? `Collapse ${name}` : `Expand ${name}`}
            onClick={(e) => {
              e.stopPropagation();
              onToggle();
            }}
            className="shrink-0 grid place-items-center size-4 rounded text-muted-foreground hover:text-foreground"
          >
            <ChevronRight
              className={cn(
                "size-3.5 transition-transform duration-150",
                expanded && "rotate-90",
              )}
            />
          </button>
          <span className="shrink-0 text-muted-foreground">
            {icon ?? (expanded ? <FolderOpen className="size-4" /> : <Folder className="size-4" />)}
          </span>
          <span className="truncate font-medium leading-snug">{name}</span>
          {badge}
        </div>
        {actions && (
          <div onClick={(e) => e.stopPropagation()} className="shrink-0 flex items-center gap-0.5">
            {actions}
          </div>
        )}
      </div>
      {children && (
        <CollapsiblePrimitive.Content
          data-slot="file-tree-content"
          className="ml-3.5 pl-2 border-l border-border/70 flex flex-col gap-0.5 py-0.5 overflow-hidden"
        >
          {children}
        </CollapsiblePrimitive.Content>
      )}
    </CollapsiblePrimitive.Root>
  );
}

export function FileTreeFile({
  name,
  path,
  selected,
  active,
  rowRef,
  leading,
  icon,
  badge,
  actions,
  className,
  ...props
}: ComponentProps<"div"> & {
  name: string;
  path: string;
  selected?: boolean;
  active?: boolean;
  rowRef?: Ref<HTMLDivElement>;
  leading?: ReactNode;
  icon?: ReactNode;
  badge?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div
      ref={rowRef}
      role="treeitem"
      aria-level={path.split("/").length}
      aria-selected={selected || active}
      aria-current={active ? "page" : undefined}
      aria-label={name}
      className={cn(
        "files-row group/row flex items-center justify-between gap-1.5 rounded-md px-2 py-1.5 min-h-[34px] text-foreground transition-colors cursor-pointer",
        "hover:bg-accent/70 focus-visible:outline-2 focus-visible:outline-primary focus-visible:-outline-offset-2",
        active && "bg-[var(--panel-active)] text-primary font-medium",
        selected && "bg-accent font-medium",
        className,
      )}
      {...props}
    >
      <div className="flex items-center gap-1.5 min-w-0 flex-1 pl-5">
        {leading && (
          <div onClick={(e) => e.stopPropagation()} className="shrink-0 flex items-center -ml-5 mr-0.5">
            {leading}
          </div>
        )}
        <span className={cn("shrink-0", active ? "text-primary" : "text-muted-foreground")}>
          {icon ?? <FileIcon className="size-3.5" />}
        </span>
        <span className="truncate leading-snug">{name}</span>
        {badge}
      </div>
      {actions && (
        <div onClick={(e) => e.stopPropagation()} className="shrink-0 flex items-center gap-0.5">
          {actions}
        </div>
      )}
    </div>
  );
}
