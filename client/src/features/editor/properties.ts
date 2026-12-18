/* Properties (frontmatter) model — editor Phase 6.
 *
 * Surgical line editing, not parse-and-reserialize: the frontmatter
 * inner text is the document, exactly like the body editor. A form
 * edit replaces only that field's lines; comments, blank lines, key
 * order and unknown fields are preserved byte-for-byte, and an
 * untouched frontmatter is identical by construction (round-trip
 * gate). Raw YAML edits are the inner text itself.
 *
 * Validation covers the YAML shapes a vault frontmatter can hold
 * (top-level mapping, block/flow lists, nested indented blocks,
 * comments) and names the offending line; anything it cannot vouch
 * for is reported malformed and edited raw-only, never auto-repaired.
 * Pure and unit-tested. */

export const KNOWN_PROPERTIES = [
  "status",
  "type",
  "specialty",
  "depth",
  "volatility",
  "review_due",
  "evidence_last_checked",
  "tags",
  "aliases",
  "evidence_sources",
] as const;

export type KnownProperty = (typeof KNOWN_PROPERTIES)[number];

export const LIST_PROPERTIES: ReadonlySet<string> = new Set([
  "tags",
  "aliases",
  "evidence_sources",
]);

export interface PropertyField {
  key: string;
  /** Raw lines of the field block, key line first. */
  lines: string[];
  /** Scalar value (unquoted, comment stripped); "" for lists/empty. */
  scalar: string;
  /** List items when the block is a simple list, else null. */
  list: string[] | null;
}

export interface FrontmatterSplit {
  present: boolean;
  /** Inner YAML text (no --- fences); null when absent. */
  inner: string | null;
  body: string;
  /** Named problem when a block exists but cannot be vouched for. */
  malformed: string | null;
}

function normalise(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

export function splitFrontmatter(rawInput: string): FrontmatterSplit {
  const raw = normalise(rawInput);
  if (!/^---\n/.test(raw) && raw !== "---")
    return { present: false, inner: null, body: raw, malformed: null };
  const match = raw.match(/^---\n([\s\S]*?)\n---[ \t]*(\n|$)/);
  if (!match)
    return {
      present: true,
      inner: raw.replace(/^---\n?/, ""),
      body: "",
      malformed: "Frontmatter has no closing --- line.",
    };
  const inner = match[1] ?? "";
  return {
    present: true,
    inner,
    body: raw.slice(match[0].length),
    malformed: validateFrontmatterInner(inner),
  };
}

/**
 * YAML forbids tabs as indentation, but vault templates/notes use
 * tab-indented lists (aliases especially). Expand leading tabs in
 * frontmatter to two spaces each so generated/saved notes parse.
 * Body text is never touched — tab lists are vault dialect there.
 */
export function detabFrontmatterInner(inner: string): string {
  return inner
    .split("\n")
    .map((line) =>
      line.replace(/^[ \t]+/, (indent) => indent.replace(/\t/g, "  ")),
    )
    .join("\n");
}

/** Detab only the frontmatter block of a full note, if present. */
export function detabNoteFrontmatter(rawInput: string): string {
  const raw = normalise(rawInput);
  const match = raw.match(/^---\n([\s\S]*?)\n---[ \t]*(\n|$)/);
  if (!match) return rawInput;
  const inner = detabFrontmatterInner(match[1] ?? "");
  if (inner === (match[1] ?? "")) return rawInput;
  return `---\n${inner}\n---${match[2] ?? ""}${raw.slice(match[0].length)}`;
}

/** Compose a full note from frontmatter inner text + body. */
export function composeNote(inner: string | null, body: string): string {
  if (inner === null || inner.trim() === "") return body;
  return `---\n${detabFrontmatterInner(inner).replace(/\n+$/, "")}\n---\n\n${body.replace(/^\n+/, "")}`;
}

function stripQuotes(value: string): string {
  if (value.length >= 2) {
    if (value.startsWith('"') && value.endsWith('"')) {
      try {
        return JSON.parse(value) as string;
      } catch {
        return value.slice(1, -1);
      }
    }
    if (value.startsWith("'") && value.endsWith("'"))
      return value.slice(1, -1).replace(/''/g, "'");
  }
  return value;
}

/** Split a scalar's trailing ` # comment` (unquoted values only). */
function splitComment(value: string): { value: string; comment: string } {
  if (value.startsWith('"') || value.startsWith("'"))
    return { value, comment: "" };
  const match = value.match(/^(.*?)([ \t]+#.*)$/);
  if (!match) return { value, comment: "" };
  return { value: (match[1] ?? "").trimEnd(), comment: match[2] ?? "" };
}

function flowItems(inline: string): string[] | null {
  if (!inline.startsWith("[") || !inline.endsWith("]")) return null;
  const inner = inline.slice(1, -1).trim();
  if (!inner) return [];
  const items: string[] = [];
  let current = "";
  let quote: string | null = null;
  for (const ch of inner) {
    if (quote) {
      current += ch;
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
    } else if (ch === ",") {
      items.push(current.trim());
      current = "";
    } else current += ch;
  }
  if (quote) return null;
  items.push(current.trim());
  return items.filter(Boolean).map(stripQuotes);
}

/**
 * Validate frontmatter inner YAML. Returns a named problem (with the
 * line) or null when the block is a top-level mapping this editor can
 * edit field-by-field without guessing.
 */
export function validateFrontmatterInner(inner: string): string | null {
  const seen = new Set<string>();
  let haveField = false;
  const lines = inner.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const at = `line ${i + 1}`;
    if (/^\t/.test(line) || /^ +\t/.test(line))
      return `Frontmatter ${at} is indented with a tab — YAML needs spaces there.`;
    if (line.trim() === "" || line.trim().startsWith("#")) continue;
    const kv = line.match(/^([A-Za-z0-9_-]+):(.*)$/);
    if (kv) {
      const key = kv[1] ?? "";
      const rest = kv[2] ?? "";
      if (seen.has(key))
        return `Frontmatter repeats the field "${key}" (${at}).`;
      seen.add(key);
      haveField = true;
      if (rest !== "" && !/^[ \t]/.test(rest))
        return `Frontmatter ${at} ("${key}:…") needs a space after the colon.`;
      const value = splitComment(rest.trim()).value;
      if (
        (value.startsWith('"') && !(value.length > 1 && value.endsWith('"'))) ||
        (value.startsWith("'") && !(value.length > 1 && value.endsWith("'")))
      )
        return `Frontmatter ${at} ("${key}") has an unclosed quote.`;
      if (value.startsWith("[")) {
        if (flowItems(value) === null)
          return `Frontmatter ${at} ("${key}") has an unclosed [ list.`;
        if (!/^\[[^\]]*\]$/.test(value.replace(/"[^"]*"|'[^']*'/g, '""')))
          return `Frontmatter ${at} ("${key}") has stray characters after its [ list.`;
      }
      if (value.startsWith("{")) {
        if (!value.endsWith("}"))
          return `Frontmatter ${at} ("${key}") has an unclosed { map.`;
        if (!/^\{[^}]*\}$/.test(value.replace(/"[^"]*"|'[^']*'/g, '""')))
          return `Frontmatter ${at} ("${key}") has stray characters after its { map.`;
      }
      if (
        value !== "" &&
        !value.startsWith('"') &&
        !value.startsWith("'") &&
        !value.startsWith("[") &&
        !value.startsWith("{") &&
        /:\s/.test(value)
      )
        return `Frontmatter ${at} ("${key}") has a second ": " inside its value — quote the value if it is meant as text.`;
      continue;
    }
    if (/^\s+\S/.test(line) || /^\s*-\s/.test(line) || line.trim() === "-") {
      if (!haveField)
        return `Frontmatter ${at} is a list item before any field.`;
      continue;
    }
    return `Frontmatter ${at} is not a field: "${line.trim()}".`;
  }
  return null;
}

/** Parse fields with their raw line blocks. Call only on valid inner
 *  text (validate first); malformed lines are skipped, not repaired. */
export function parsePropertyFields(inner: string): PropertyField[] {
  const fields: PropertyField[] = [];
  let current: { key: string; lines: string[] } | null = null;
  const flush = () => {
    if (current) fields.push(describeField(current.key, current.lines));
    current = null;
  };
  for (const line of inner.split("\n")) {
    const kv = line.match(/^([A-Za-z0-9_-]+):(.*)$/);
    if (kv) {
      flush();
      current = { key: kv[1] ?? "", lines: [line] };
      continue;
    }
    if ((/^\s+\S/.test(line) || /^\s*-\s/.test(line)) && current) {
      current.lines.push(line);
      continue;
    }
    flush();
  }
  flush();
  return fields;
}

function describeField(key: string, lines: string[]): PropertyField {
  const first = lines[0] ?? `${key}:`;
  const inline = splitComment(first.slice(first.indexOf(":") + 1).trim()).value;
  const rest = lines.slice(1);
  let list: string[] | null = null;
  if (inline.startsWith("[")) list = flowItems(inline);
  else if (inline === "") {
    const items: string[] = [];
    let ok = true;
    for (const line of rest) {
      const item = line.match(/^\s+-\s+(.*)$/) ?? line.match(/^-\s+(.*)$/);
      if (!item) {
        ok = false;
        break;
      }
      items.push(stripQuotes(splitComment((item[1] ?? "").trim()).value));
    }
    if (ok) list = items;
  }
  const scalar =
    list !== null || inline === "null" || inline === "~"
      ? ""
      : stripQuotes(inline);
  return { key, lines, scalar, list };
}

export function getField(
  inner: string | null,
  key: string,
): PropertyField | null {
  if (inner === null) return null;
  return parsePropertyFields(inner).find((f) => f.key === key) ?? null;
}

export function yamlScalar(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  if (
    /^[A-Za-z0-9][A-Za-z0-9 _\-/().]*$/.test(value) &&
    !/^(true|false|null|yes|no|on|off)$/i.test(value)
  )
    return value;
  return JSON.stringify(value);
}

export function renderListBlock(
  key: string,
  items: string[],
  inlineStyle = false,
): string[] {
  if (inlineStyle)
    return [`${key}: [${items.map(yamlScalar).join(", ")}]`];
  if (!items.length) return [`${key}: []`];
  return [`${key}:`, ...items.map((item) => `  - ${yamlScalar(item)}`)];
}

/** Replace (or append/remove) one field's lines, preserving every
 *  other line exactly. Returns the new inner text. */
function replaceFieldLines(
  inner: string | null,
  key: string,
  block: string[] | null,
): string {
  const lines = inner === null || inner === "" ? [] : inner.split("\n");
  const fields = parsePropertyFields(lines.join("\n"));
  const existing = fields.find((f) => f.key === key);
  if (!existing) {
    if (!block) return lines.join("\n");
    const out = [...lines];
    while (out.length && (out[out.length - 1] ?? "").trim() === "")
      out.pop();
    out.push(...block);
    return out.join("\n");
  }
  const start = lines.findIndex((line) =>
    new RegExp(`^${key}:`).test(line),
  );
  const out = [
    ...lines.slice(0, start),
    ...(block ?? []),
    ...lines.slice(start + existing.lines.length),
  ];
  return out.join("\n");
}

/** Set a scalar property; empty/null removes the field. An existing
 *  trailing comment and quoting style survive the edit. */
export function setScalarProperty(
  inner: string | null,
  key: string,
  value: string | null,
): string {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) return replaceFieldLines(inner, key, null);
  const existing = getField(inner, key);
  let comment = "";
  let quoted = false;
  if (existing) {
    const first = existing.lines[0] ?? "";
    const rest = first.slice(first.indexOf(":") + 1).trim();
    comment = splitComment(rest).comment;
    quoted = rest.startsWith('"') || rest.startsWith("'");
  }
  const rendered = quoted ? JSON.stringify(trimmed) : yamlScalar(trimmed);
  return replaceFieldLines(inner, key, [`${key}: ${rendered}${comment}`]);
}

/** Set a list property, keeping the field's existing inline/block
 *  style. An empty list renders as `key: []` (field kept). */
export function setListProperty(
  inner: string | null,
  key: string,
  items: string[],
): string {
  const clean = items.map((i) => i.trim()).filter(Boolean);
  const existing = getField(inner, key);
  const inlineStyle = existing
    ? /:\s*\[/.test(existing.lines[0] ?? "")
    : false;
  return replaceFieldLines(
    inner,
    key,
    renderListBlock(key, clean, inlineStyle),
  );
}

/**
 * Raw field-block overrides that turn `originalInner` into
 * `editedInner` — the shape the atomic-commit path already applies
 * (applyFrontmatterOverrides), so property edits ride the same PR,
 * queue and merge machinery as every other change. Null when either
 * side is malformed (raw-only editing commits the exact text) or
 * nothing differs.
 */
export function propertyOverridesBetween(
  originalInner: string | null,
  editedInner: string | null,
): Record<string, string[] | null> | null {
  if (originalInner !== null && validateFrontmatterInner(originalInner))
    return null;
  if (editedInner !== null && validateFrontmatterInner(editedInner))
    return null;
  const before = new Map(
    parsePropertyFields(originalInner ?? "").map((f) => [f.key, f.lines]),
  );
  const after = new Map(
    parsePropertyFields(editedInner ?? "").map((f) => [f.key, f.lines]),
  );
  const overrides: Record<string, string[] | null> = {};
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const b = before.get(key) ?? null;
    const a = after.get(key) ?? null;
    if (JSON.stringify(b) !== JSON.stringify(a)) overrides[key] = a;
  }
  return Object.keys(overrides).length ? overrides : null;
}

/** Apply field-block overrides onto an inner text (draft rebase when
 *  the real snapshot arrives after editing began on a cached copy). */
export function applyOverridesToInner(
  inner: string | null,
  overrides: Record<string, string[] | null>,
): string {
  let next = inner ?? "";
  for (const [key, block] of Object.entries(overrides))
    next = replaceFieldLines(next, key, block);
  return next;
}

/** Pilot-schema starter properties for a schema-less note. Only ever
 *  inserted by the explicit "Add pilot properties" action, and shown
 *  in the diff like any other change. */
export function pilotPropertiesInner(defaults: {
  id?: string;
  type?: string;
  specialty?: string;
  depth?: string;
  volatility?: string;
  status?: string;
}): string {
  const lines: string[] = [];
  if (defaults.id) lines.push(`id: ${yamlScalar(defaults.id)}`);
  if (defaults.type) lines.push(`type: ${yamlScalar(defaults.type)}`);
  if (defaults.specialty)
    lines.push(`specialty: ${yamlScalar(defaults.specialty)}`);
  lines.push(`depth: ${yamlScalar(defaults.depth || "core")}`);
  lines.push(`volatility: ${yamlScalar(defaults.volatility || "medium")}`);
  lines.push(`status: ${yamlScalar(defaults.status || "to-review")}`);
  lines.push("aliases: []");
  lines.push("tags: []");
  lines.push("evidence_sources: []");
  return lines.join("\n");
}
