import { BookOpen, GitBranch, Share2, Sparkles, type LucideIcon } from "lucide-react";
import { cn } from "../../lib/utils";
import { OPENALEX_KEY_STORAGE, TAVILY_KEY_STORAGE, storageGet } from "../../storage";

export type SettingsSection = "github" | "evidence" | "copilot" | "shortcut";

export interface SettingsSectionMeta {
  id: SettingsSection;
  label: string;
  shortLabel: string;
  icon: LucideIcon;
  status: string;
}

export function evidenceKeyStatus(): string {
  const tavily = (storageGet(TAVILY_KEY_STORAGE) ?? "").trim().length > 0;
  const openAlex = (storageGet(OPENALEX_KEY_STORAGE) ?? "").trim().length > 0;
  const count = (tavily ? 1 : 0) + (openAlex ? 1 : 0);
  if (count === 0) return "Optional";
  return count === 1 ? "1 key set" : "2 keys set";
}

export function buildSettingsSections({
  connected,
  copilotConfigured,
}: {
  connected: boolean;
  copilotConfigured: boolean;
}): SettingsSectionMeta[] {
  return [
    {
      id: "github",
      label: "GitHub",
      shortLabel: "GitHub",
      icon: GitBranch,
      status: connected ? "Connected" : "Not set",
    },
    {
      id: "evidence",
      label: "Evidence",
      shortLabel: "Evidence",
      icon: BookOpen,
      status: evidenceKeyStatus(),
    },
    {
      id: "copilot",
      label: "Copilot",
      shortLabel: "Copilot",
      icon: Sparkles,
      status: copilotConfigured ? "Configured" : "Optional",
    },
    {
      id: "shortcut",
      label: "Share shortcut",
      shortLabel: "Shortcut",
      icon: Share2,
      status: "Template ready",
    },
  ];
}

export function SettingsSidebarNav({
  active,
  connected,
  copilotConfigured,
  onSelect,
}: {
  active: SettingsSection;
  connected: boolean;
  copilotConfigured: boolean;
  onSelect: (section: SettingsSection) => void;
}) {
  const sections = buildSettingsSections({ connected, copilotConfigured });

  return (
    <nav
      aria-label="Settings sections"
      className="flex flex-col gap-1 px-2 py-2"
    >
      {sections.map((section) => {
        const Icon = section.icon;
        const isActive = active === section.id;
        return (
          <button
            key={section.id}
            type="button"
            aria-current={isActive ? "page" : undefined}
            onClick={() => onSelect(section.id)}
            className={cn(
              "flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-left transition-colors outline-none min-h-[44px]",
              "focus-visible:ring-2 focus-visible:ring-ring",
              isActive
                ? "bg-accent text-foreground"
                : "text-foreground hover:bg-accent/60",
            )}
          >
            <Icon
              className={cn(
                "size-4 shrink-0",
                isActive ? "text-foreground" : "text-muted-foreground",
              )}
              aria-hidden="true"
            />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-[13.5px] font-medium leading-tight">
                {section.label}
              </span>
              <span
                className={cn(
                  "truncate text-xs leading-tight tabular-nums",
                  section.status === "Connected" ||
                    section.status === "Configured" ||
                    section.status.includes("key")
                    ? "text-[var(--done)]"
                    : "text-muted-foreground",
                )}
              >
                {section.status}
              </span>
            </span>
          </button>
        );
      })}
    </nav>
  );
}
