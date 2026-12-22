/* Properties form + raw YAML (editor Phase 6).
 *
 * Collapsed summary expands to a form for the known fields and a raw
 * YAML toggle. Every control edits the frontmatter inner text
 * surgically (properties.ts), so unknown fields, comments and key
 * order are never dropped or reordered. Malformed frontmatter is
 * raw-only with the problem named; a schema-less note offers pilot
 * properties explicitly. Invalid YAML is named inline and blocks
 * review/commit in the parent surfaces. */
import { useState } from "react";
import { ChevronDown, ChevronRight, Plus, X } from "lucide-react";
import { cn } from "../../lib/utils";
import { ShadcnButton } from "../../components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "../../components/ui/collapsible";
import { Input } from "../../components/ui/input";
import { Separator } from "../../components/ui/separator";
import { Tabs, TabsList, TabsTrigger } from "../../components/ui/tabs";
import { Textarea } from "../../components/ui/textarea";
import { Select } from "../../ui/primitives";
import {
  KNOWN_PROPERTIES,
  getField,
  parsePropertyFields,
  pilotPropertiesInner,
  setListProperty,
  setScalarProperty,
} from "./properties";
import { type EditorSession } from "./use-editor-session";

const STATUS_OPTIONS = ["to-review", "to-verify", "active"];
const TYPE_OPTIONS = [
  "condition",
  "presentation",
  "investigation",
  "treatment",
  "other",
];
const DEPTH_OPTIONS = ["core", "stub"];
const VOLATILITY_OPTIONS = ["high", "medium", "low"];

function optionsWith(current: string, options: string[]): string[] {
  return current && !options.includes(current)
    ? [current, ...options]
    : options;
}

type PropertiesSession = Pick<
  EditorSession,
  | "frontmatterText"
  | "frontmatterMalformed"
  | "frontmatterKnown"
  | "frontmatterChanged"
  | "frontmatterError"
  | "setFrontmatterText"
>;

export function PropertiesEditor({
  session,
  pilotDefaults,
  specialties,
  open: controlledOpen,
  onOpenChange,
  hideTriggerOnMobile = false,
}: {
  session: PropertiesSession;
  pilotDefaults: {
    id?: string;
    type?: string;
    specialty?: string;
    depth?: string;
    volatility?: string;
    status?: string;
  };
  specialties: string[];
  open?: boolean;
  onOpenChange?: (next: boolean) => void;
  hideTriggerOnMobile?: boolean;
}) {
  const [localOpen, setLocalOpen] = useState(false);
  const open = controlledOpen ?? localOpen;
  const setOpen = (next: boolean) => {
    setLocalOpen(next);
    onOpenChange?.(next);
  };
  const [view, setView] = useState<"form" | "raw">("form");
  const inner = session.frontmatterText;
  const malformed = session.frontmatterMalformed;
  const schemaLess = session.frontmatterKnown && inner === null;
  const fields = inner !== null && !malformed ? parsePropertyFields(inner) : [];
  const unknown = fields.filter(
    (f) => !(KNOWN_PROPERTIES as readonly string[]).includes(f.key),
  );
  const scalar = (key: string) => getField(inner, key)?.scalar ?? "";
  const list = (key: string) => getField(inner, key)?.list ?? [];

  const bits = [
    scalar("status"),
    scalar("depth"),
    scalar("volatility") ? `${scalar("volatility")} volatility` : "",
    scalar("review_due") ? `due ${scalar("review_due")}` : "",
    scalar("evidence_last_checked")
      ? `checked ${scalar("evidence_last_checked")}`
      : "",
    list("aliases").length ? `${list("aliases").length} aliases` : "",
    list("tags").length ? list("tags").map((t) => `#${t}`).join(" ") : "",
    session.frontmatterChanged ? "edited" : "",
  ].filter(Boolean);

  const setScalar = (key: string, value: string) =>
    session.setFrontmatterText(setScalarProperty(inner, key, value || null));
  const setList = (key: string, items: string[]) =>
    session.setFrontmatterText(setListProperty(inner, key, items));

  const selectField = (
    label: string,
    key: string,
    options: string[],
  ) => (
    <label className="flex min-w-0 flex-col gap-1.5 text-xs font-medium text-foreground" key={key}>
      <span>{label}</span>
      <Select
        aria-label={label}
        value={scalar(key)}
        onChange={(e) => setScalar(key, e.target.value)}
      >
        <option value="">Not set</option>
        {optionsWith(scalar(key), options).map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </Select>
    </label>
  );

  const dateField = (label: string, key: string) => (
    <label className="flex min-w-0 flex-col gap-1.5 text-xs font-medium text-foreground" key={key}>
      <span>{label}</span>
      <Input
        type="date"
        aria-label={label}
        value={/^\d{4}-\d{2}-\d{2}$/.test(scalar(key)) ? scalar(key) : ""}
        onChange={(e) => setScalar(key, e.target.value)}
        className="h-9 text-xs tabular-nums"
      />
    </label>
  );

  const listField = (label: string, key: string) => (
    <ListEditor
      key={key}
      label={label}
      items={list(key)}
      onChange={(items) => setList(key, items)}
    />
  );

  const hideCollapsedMobile =
    hideTriggerOnMobile && !open && !session.frontmatterError;

  return (
    <div
      className={cn(
        "w-full shrink-0 border-b border-border bg-muted/25",
        hideCollapsedMobile && "hidden md:block",
      )}
    >
      <div className="mx-auto max-h-[42dvh] w-full max-w-[74ch] overflow-y-auto px-4">
        <Collapsible open={open} onOpenChange={setOpen}>
          <CollapsibleTrigger
            aria-label="Properties"
            className="flex w-full cursor-pointer items-center gap-2 py-2.5 text-left text-xs transition-colors hover:text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
          >
            {open ? (
              <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            ) : (
              <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            )}
            <span className="shrink-0 font-semibold text-foreground">Properties</span>
            {bits.length > 0 && (
              <span className="min-w-0 flex-1 truncate text-muted-foreground tabular-nums">
                {bits.join(" · ")}
              </span>
            )}
            {session.frontmatterError && (
              <span className="shrink-0 font-medium text-destructive">
                Invalid YAML
              </span>
            )}
          </CollapsibleTrigger>

          <CollapsibleContent className="flex flex-col gap-3 pb-4 pt-1">
            {malformed ? (
              <>
                <p
                  className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive"
                  role="alert"
                >
                  {`${malformed} Properties can only be edited as raw YAML until this is fixed — nothing is repaired automatically.`}
                </p>
                <RawYaml session={session} />
              </>
            ) : schemaLess ? (
              <>
                <p className="text-xs text-muted-foreground">
                  This note has no properties yet.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <ShadcnButton
                    variant="outline"
                    size="sm"
                    type="button"
                    className="h-8 text-xs"
                    onClick={() =>
                      session.setFrontmatterText(
                        pilotPropertiesInner(pilotDefaults),
                      )
                    }
                  >
                    <Plus className="size-3.5" aria-hidden="true" />
                    Add pilot properties
                  </ShadcnButton>
                  <ShadcnButton
                    variant="ghost"
                    size="sm"
                    type="button"
                    className="h-8 text-xs"
                    aria-pressed={view === "raw"}
                    onClick={() => setView(view === "raw" ? "form" : "raw")}
                  >
                    Edit as YAML
                  </ShadcnButton>
                </div>
                {view === "raw" && <RawYaml session={session} />}
              </>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2">
                  <Tabs
                    value={view}
                    onValueChange={(next) => setView(next as "form" | "raw")}
                  >
                    <TabsList aria-label="Properties view" className="h-8">
                      <TabsTrigger value="form" className="px-2.5 py-1 text-xs">
                        Form
                      </TabsTrigger>
                      <TabsTrigger value="raw" className="px-2.5 py-1 text-xs">
                        Raw YAML
                      </TabsTrigger>
                    </TabsList>
                  </Tabs>
                </div>

                {view === "raw" ? (
                  <RawYaml session={session} />
                ) : (
                  <div className="flex flex-col gap-3.5">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {selectField("Status", "status", STATUS_OPTIONS)}
                      {selectField("Type", "type", TYPE_OPTIONS)}
                      {selectField("Specialty", "specialty", specialties)}
                      {selectField("Depth", "depth", DEPTH_OPTIONS)}
                      {selectField("Volatility", "volatility", VOLATILITY_OPTIONS)}
                      {dateField("Review due", "review_due")}
                      {dateField("Evidence last checked", "evidence_last_checked")}
                    </div>
                    <Separator />
                    <div className="flex flex-col gap-3">
                      {listField("Tags", "tags")}
                      {listField("Aliases", "aliases")}
                      {listField("Evidence sources", "evidence_sources")}
                    </div>
                    {unknown.length > 0 && (
                      <>
                        <Separator />
                        <div className="flex flex-col gap-2">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs font-medium text-muted-foreground">
                              Other properties (kept as-is)
                            </p>
                            <ShadcnButton
                              variant="ghost"
                              size="sm"
                              type="button"
                              className="h-7 px-2 text-xs"
                              onClick={() => setView("raw")}
                            >
                              Edit as YAML
                            </ShadcnButton>
                          </div>
                          <ul className="flex flex-col gap-1.5">
                            {unknown.map((field) => (
                              <li key={field.key}>
                                <code className="block overflow-wrap-anywhere whitespace-pre-wrap rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-xs text-foreground">
                                  {field.lines.join("\n")}
                                </code>
                              </li>
                            ))}
                          </ul>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </>
            )}

            {session.frontmatterError && (
              <p
                className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive"
                role="alert"
              >
                {`${session.frontmatterError} Fix the YAML to review or save — nothing will be committed while it is invalid.`}
              </p>
            )}
          </CollapsibleContent>
        </Collapsible>
      </div>
    </div>
  );
}

function RawYaml({ session }: { session: PropertiesSession }) {
  return (
    <label className="flex flex-col gap-1.5 text-xs font-medium text-foreground">
      <span>Frontmatter YAML</span>
      <Textarea
        aria-label="Frontmatter YAML"
        rows={Math.min(16, Math.max(5, (session.frontmatterText ?? "").split("\n").length + 1))}
        value={session.frontmatterText ?? ""}
        spellCheck={false}
        placeholder={"status: to-review\nspecialty: endo"}
        onChange={(e) =>
          session.setFrontmatterText(
            e.target.value === "" ? null : e.target.value,
          )
        }
        className="overflow-x-auto whitespace-pre bg-background font-mono text-xs leading-relaxed"
      />
    </label>
  );
}

function ListEditor({
  label,
  items,
  onChange,
}: {
  label: string;
  items: string[];
  onChange: (items: string[]) => void;
}) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const value = draft.trim();
    if (!value || items.includes(value)) return;
    onChange([...items, value]);
    setDraft("");
  };
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-foreground">{label}</span>
      {items.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {items.map((item) => (
            <li
              key={item}
              className="inline-flex max-w-full items-center gap-1 rounded-md border border-border bg-background py-0.5 pl-2.5 pr-1 text-xs text-foreground"
            >
              <span className="min-w-0 truncate">{item}</span>
              <button
                type="button"
                aria-label={`Remove ${label.toLowerCase()} item ${item}`}
                onClick={() => onChange(items.filter((i) => i !== item))}
                className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-destructive outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center gap-2">
        <Input
          aria-label={`Add ${label.toLowerCase()} item`}
          value={draft}
          placeholder={`Add ${label === "Aliases" ? "alias" : label.toLowerCase().replace(/s$/, "")}…`}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
          className="h-8 flex-1 text-xs"
        />
        <ShadcnButton
          variant="outline"
          size="sm"
          type="button"
          aria-label={`Add to ${label.toLowerCase()}`}
          disabled={!draft.trim()}
          onClick={add}
          className="h-8 px-2.5 text-xs"
        >
          <Plus className="size-3.5" aria-hidden="true" />
          Add
        </ShadcnButton>
      </div>
    </div>
  );
}
