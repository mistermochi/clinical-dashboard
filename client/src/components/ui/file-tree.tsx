import type { ComponentProps, MouseEvent, ReactNode, Ref } from "react";
import { ChevronRight, File as FileIcon, Folder, FolderOpen } from "lucide-react";
import { ShadcnButton } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
} from "@/components/ui/collapsible";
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
      className={cn("flex flex-col gap-px text-[13px] select-none", className)}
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
    <Collapsible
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
          "files-row group/row flex min-h-7 items-center justify-between gap-1 rounded-sm px-1.5 py-0.5 text-foreground transition-colors cursor-pointer",
          "hover:bg-accent/70 focus-visible:outline-2 focus-visible:outline-primary focus-visible:-outline-offset-2",
          active && "bg-accent/80 font-medium",
          selected && "bg-accent font-medium",
          className,
        )}
        onClick={(e) => {
          if (onRowClick) onRowClick(e);
          else onToggle();
        }}
        {...props}
      >
        <div className="flex min-w-0 flex-1 items-center gap-1">
          {leading && (
            <div onClick={(e) => e.stopPropagation()} className="shrink-0 flex items-center">
              {leading}
            </div>
          )}
          <ShadcnButton
            type="button"
            variant="ghost"
            size="icon"
            tabIndex={-1}
            aria-label={expanded ? `Collapse ${name}` : `Expand ${name}`}
            onClick={(e) => {
              e.stopPropagation();
              onToggle();
            }}
            className="h-5 w-5 shrink-0 rounded-sm p-0 text-muted-foreground hover:text-foreground"
          >
            <ChevronRight
              className={cn(
                "size-3.5 transition-transform duration-150",
                expanded && "rotate-90",
              )}
            />
          </ShadcnButton>
          <span className="shrink-0 text-muted-foreground/80">
            {icon ?? (expanded ? <FolderOpen className="size-3.5" /> : <Folder className="size-3.5" />)}
          </span>
          <span className="truncate font-medium leading-5">{name}</span>
          {badge}
        </div>
        {actions && (
          <div onClick={(e) => e.stopPropagation()} className="shrink-0 flex items-center gap-0.5">
            {actions}
          </div>
        )}
      </div>
      {children && (
        <CollapsibleContent
          data-slot="file-tree-content"
          className="ml-2.5 flex flex-col gap-px overflow-hidden border-l border-border/60 py-0.5 pl-1.5"
        >
          {children}
        </CollapsibleContent>
      )}
    </Collapsible>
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
        "files-row group/row flex min-h-7 items-center justify-between gap-1 rounded-sm px-1.5 py-0.5 text-foreground transition-colors cursor-pointer",
        "hover:bg-accent/70 focus-visible:outline-2 focus-visible:outline-primary focus-visible:-outline-offset-2",
        active && "bg-accent/80 text-primary font-medium",
        selected && "bg-accent font-medium",
        className,
      )}
      {...props}
    >
      <div className="flex min-w-0 flex-1 items-center gap-1 pl-5">
        {leading && (
          <div onClick={(e) => e.stopPropagation()} className="shrink-0 flex items-center -ml-5 mr-0.5">
            {leading}
          </div>
        )}
        <span className={cn("shrink-0", active ? "text-primary" : "text-muted-foreground")}>
          {icon ?? <FileIcon className="size-3.5" />}
        </span>
        <span className="truncate leading-5">{name}</span>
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
