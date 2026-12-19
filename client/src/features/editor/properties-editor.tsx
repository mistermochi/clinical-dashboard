/* Properties form + raw YAML (editor Phase 6).
 *
 * Collapsed summary expands to a form for the known fields and a raw
 * YAML toggle. Every control edits the frontmatter inner text
 * surgically (properties.ts), so unknown fields, comments and key
 * order are never dropped or reordered. Malformed frontmatter is
 * raw-only with the problem named; a schema-less note offers pilot
 * properties explicitly. Invalid YAML is named inline and blocks
 * review/commit in the parent surfaces. */
import { Button, SegmentedToggle, Select, TextArea, TextField } from "../../ui/primitives";
import {
  KNOWN_PROPERTIES,
  getField,
  parsePropertyFields,
  pilotPropertiesInner,
  setListProperty,
  setScalarProperty,
} from "./properties";
import { type EditorSession } from "./use-editor-session";
import { useState } from "react";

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
}) {
  const [open, setOpen] = useState(false);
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
    scalar("review_due") ? `review due ${scalar("review_due")}` : "",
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
    <label className="props-field" key={key}>
      {label}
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
    <label className="props-field" key={key}>
      {label}
      <TextField
        type="date"
        aria-label={label}
        value={/^\d{4}-\d{2}-\d{2}$/.test(scalar(key)) ? scalar(key) : ""}
        onChange={(e) => setScalar(key, e.target.value)}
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

  return (
    <div className="md-frontmatter props">
      <button
        type="button"
        className="props-summary"
        aria-expanded={open}
        aria-label="Properties"
        onClick={() => setOpen((v) => !v)}
      >
        <span className="md-frontmatter-label">Properties</span>
        {bits.length > 0 && (
          <span className="md-frontmatter-bits">{bits.join(" · ")}</span>
        )}
        <span className="props-chevron" aria-hidden="true">
          {open ? "▾" : "▸"}
        </span>
      </button>
      {open && (
        <div className="props-body">
          {malformed ? (
            <>
              <p className="props-error" role="alert">
                {malformed} Properties can only be edited as raw YAML
                until this is fixed — nothing is repaired automatically.
              </p>
              <RawYaml session={session} />
            </>
          ) : schemaLess ? (
            <>
              <p className="props-note">
                This note has no properties yet.
              </p>
              <div className="props-actions">
                <Button
                  variant="quiet"
                  type="button"
                  onClick={() =>
                    session.setFrontmatterText(
                      pilotPropertiesInner(pilotDefaults),
                    )
                  }
                >
                  Add pilot properties
                </Button>
                <Button
                  variant="text"
                  type="button"
                  aria-pressed={view === "raw"}
                  onClick={() => setView(view === "raw" ? "form" : "raw")}
                >
                  Edit as YAML
                </Button>
              </div>
              {view === "raw" && <RawYaml session={session} />}
            </>
          ) : (
            <>
              <SegmentedToggle role="group" aria-label="Properties view">
                <button
                  type="button"
                  aria-pressed={view === "form"}
                  onClick={() => setView("form")}
                >
                  Form
                </button>
                <button
                  type="button"
                  aria-pressed={view === "raw"}
                  onClick={() => setView("raw")}
                >
                  Raw YAML
                </button>
              </SegmentedToggle>
              {view === "raw" ? (
                <RawYaml session={session} />
              ) : (
                <>
                  <div className="props-grid">
                    {selectField("Status", "status", STATUS_OPTIONS)}
                    {selectField("Type", "type", TYPE_OPTIONS)}
                    {selectField("Specialty", "specialty", specialties)}
                    {selectField("Depth", "depth", DEPTH_OPTIONS)}
                    {selectField("Volatility", "volatility", VOLATILITY_OPTIONS)}
                    {dateField("Review due", "review_due")}
                    {dateField("Evidence last checked", "evidence_last_checked")}
                  </div>
                  {listField("Tags", "tags")}
                  {listField("Aliases", "aliases")}
                  {listField("Evidence sources", "evidence_sources")}
                  {unknown.length > 0 && (
                    <div className="props-unknown">
                      <p className="props-note">
                        Other properties (kept as-is)
                      </p>
                      <ul>
                        {unknown.map((field) => (
                          <li key={field.key}>
                            <code>{field.lines.join("\n")}</code>
                          </li>
                        ))}
                      </ul>
                      <Button
                        variant="text"
                        type="button"
                        onClick={() => setView("raw")}
                      >
                        Edit as YAML
                      </Button>
                    </div>
                  )}
                </>
              )}
            </>
          )}
          {session.frontmatterError && (
            <p className="props-error" role="alert">
              {session.frontmatterError} Fix the YAML to review or save —
              nothing will be committed while it is invalid.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function RawYaml({ session }: { session: PropertiesSession }) {
  return (
    <label className="props-field props-raw">
      Frontmatter YAML
      <TextArea
        aria-label="Frontmatter YAML"
        className="props-raw-area"
        rows={Math.min(16, Math.max(5, (session.frontmatterText ?? "").split("\n").length + 1))}
        value={session.frontmatterText ?? ""}
        spellCheck={false}
        placeholder={"status: to-review\nspecialty: endo"}
        onChange={(e) =>
          session.setFrontmatterText(
            e.target.value === "" ? null : e.target.value,
          )
        }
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
    <div className="props-list">
      <span className="props-list-label">{label}</span>
      {items.length > 0 && (
        <ul className="props-chips">
          {items.map((item) => (
            <li key={item} className="props-chip">
              <span>{item}</span>
              <button
                type="button"
                aria-label={`Remove ${label.toLowerCase()} item ${item}`}
                onClick={() => onChange(items.filter((i) => i !== item))}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="props-add">
        <TextField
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
        />
        <Button
          variant="quiet"
          type="button"
          aria-label={`Add to ${label.toLowerCase()}`}
          disabled={!draft.trim()}
          onClick={add}
        >
          Add
        </Button>
      </div>
    </div>
  );
}
