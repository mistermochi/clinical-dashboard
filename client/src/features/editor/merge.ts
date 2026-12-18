/* Three-way merge for note edits (editor Phase 4).
 *
 * When the note changed on GitHub since editing began, the draft is
 * never overwritten and the newer version is never silently dropped:
 * mine (the proposed note), base (the snapshot editing started from)
 * and theirs (the current main / PR-branch version) are merged with
 * node-diff3 over LINE arrays — never whitespace split, so tabs,
 * tables and wikilinks survive untouched.
 *
 * Frontmatter merges field-by-field where it parses (a field both
 * sides changed differently is a Mine/Theirs choice; evidence_sources
 * and other set-like lists merge by additions/removals). Malformed
 * frontmatter falls back to whole-file region conflicts, shown raw.
 *
 * A merge is only called clean when it has no conflicting regions
 * AND the merged text re-diffs cleanly against both sides
 * (verifyCleanMerge). Conflicts resolve only by explicit choice;
 * nothing here picks a side on its own. Pure and unit-tested. */
import { diff3Merge } from "node-diff3";
import { detabNoteFrontmatter } from "./properties";

export type MergeChoice = "mine" | "theirs" | "both";

export interface MergeConflict {
  id: string;
  kind: "body" | "frontmatter";
  /** Frontmatter key, for kind "frontmatter". */
  field: string | null;
  /** Unchanged lines just before the region (body conflicts). */
  contextBefore: string[];
  /** Unchanged lines just after the region (body conflicts). */
  contextAfter: string[];
  /** Lines each side has in the region; empty means that side deleted it. */
  mine: string[];
  theirs: string[];
  base: string[];
  /** Display values for frontmatter conflicts. */
  mineDisplay: string | null;
  theirsDisplay: string | null;
  baseDisplay: string | null;
  /** Keep both is offered for body regions, never for a single field. */
  allowBoth: boolean;
}

export interface MergeStageInput {
  base: string;
  mine: string;
  theirs: string;
  mineLabel: string;
  theirsLabel: string;
}

type BodySegment =
  | { kind: "ok"; lines: string[] }
  | { kind: "conflict"; conflict: MergeConflict };

interface FrontmatterField {
  key: string;
  /** Raw lines of the field block, key line first. */
  lines: string[];
  display: string;
  /** Parsed list items when the block is a simple list, else null. */
  listItems: string[] | null;
}

interface FrontmatterParse {
  present: boolean;
  malformed: boolean;
  innerLines: string[];
  fields: Map<string, FrontmatterField>;
  fieldOrder: string[];
  body: string;
}

export interface MergePlan {
  input: MergeStageInput;
  clean: boolean;
  conflicts: MergeConflict[];
  /** The merged text when clean; null while conflicts remain. */
  mergedText: string | null;
  /** Internal reconstruction state (segments + field choices). */
  bodySegments: BodySegment[];
  frontmatterTemplate: FrontmatterParse | null;
  frontmatterChosen: Map<string, string[] | null>;
  frontmatterFieldOrder: string[];
  structured: boolean;
}

/** Snapshot the retry save re-checks against after a merge. */
export interface MergeSnapshot {
  baseCommitSha: string | null;
  blobSha: string | null;
  mainBlobSha: string | null;
  branch: string | null;
}

/**
 * Everything the merge UI needs, captured by the pre-commit check at
 * the moment it finds the file changed. Raw texts are full notes, or
 * bodies only when no snapshot raw exists (legacy draft / queue row).
 */
export interface MergeContext {
  /** Snapshot editing started from (PR-branch version when editing a PR). */
  baseRaw: string;
  /** The proposed note: draft body + references + frontmatter choices. */
  mineRaw: string;
  /** Current base-branch version. */
  mainRaw: string;
  /** Current target-branch version, when a branch already exists. */
  branchRaw: string | null;
  /**
   * Base-branch version when editing opened. Needed when editing a PR
   * version and main moved: it is the true common ancestor, without
   * which merging would revert the PR's own changes.
   */
  ancestorRaw: string | null;
  bodyOnly: boolean;
  editingBranch: boolean;
  mainChanged: boolean;
  branchChanged: boolean;
  branch: string | null;
  prNumber: number | null;
  prUrl: string | null;
  snapshot: MergeSnapshot;
}

export interface MergeStage extends MergeStageInput {
  id: "newer" | "yours";
  intro: string;
  /** Text the final result is diffed against in review. */
  diffAgainst: string;
}

const SET_LIST_FIELDS = new Set(["evidence_sources", "aliases", "tags"]);

export const KNOWN_FRONTMATTER_FIELDS = [
  "id",
  "specialty",
  "depth",
  "volatility",
  "status",
  "evidence_sources",
  "evidence_last_checked",
  "review_due",
] as const;

function normalise(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

/** Line array for diff3; a trailing newline stays as a final "" line. */
function toLines(text: string): string[] {
  return normalise(text).split("\n");
}

function stripQuotes(value: string): string {
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  )
    return value.slice(1, -1);
  return value;
}

function parseFrontmatter(rawInput: string): FrontmatterParse {
  const raw = normalise(rawInput);
  const none: FrontmatterParse = {
    present: false,
    malformed: false,
    innerLines: [],
    fields: new Map(),
    fieldOrder: [],
    body: raw,
  };
  if (!/^---\n/.test(raw) && raw !== "---") return none;
  const match = raw.match(/^---\n([\s\S]*?)\n---[ \t]*(\n|$)/);
  if (!match) return { ...none, present: true, malformed: true, body: raw };
  const innerLines = (match[1] ?? "").split("\n");
  const fields = new Map<string, FrontmatterField>();
  const fieldOrder: string[] = [];
  let malformed = false;
  let current: { key: string; lines: string[] } | null = null;
  const flush = () => {
    if (!current) return;
    fields.set(current.key, describeField(current.key, current.lines));
    current = null;
  };
  for (const line of innerLines) {
    const kv = line.match(/^([A-Za-z0-9_-]+):(.*)$/);
    if (kv) {
      flush();
      const key = kv[1] ?? "";
      if (fields.has(key) || fieldOrder.includes(key)) malformed = true;
      fieldOrder.push(key);
      current = { key, lines: [line] };
      continue;
    }
    if (/^\s+\S/.test(line) || /^\s*-\s/.test(line)) {
      if (current) current.lines.push(line);
      else malformed = true;
      continue;
    }
    if (line.trim() === "" || line.trim().startsWith("#")) {
      flush();
      continue;
    }
    malformed = true;
  }
  flush();
  return {
    present: true,
    malformed,
    innerLines,
    fields,
    fieldOrder,
    body: raw.slice(match[0].length),
  };
}

function describeField(key: string, lines: string[]): FrontmatterField {
  const first = lines[0] ?? `${key}:`;
  const inline = first.slice(first.indexOf(":") + 1).trim();
  const rest = lines.slice(1);
  let listItems: string[] | null = null;
  if (inline === "" && rest.length > 0) {
    const items: string[] = [];
    let ok = true;
    for (const line of rest) {
      const item = line.match(/^\s+-\s+(.*)$/);
      if (!item) {
        ok = false;
        break;
      }
      items.push(stripQuotes((item[1] ?? "").trim()));
    }
    if (ok) listItems = items;
  } else if (inline.startsWith("[") && inline.endsWith("]") && rest.length === 0) {
    const inner = inline.slice(1, -1).trim();
    // Quoted items may contain commas; only split the simple shape.
    if (!inner.includes('"') && !inner.includes("'"))
      listItems = inner
        ? inner.split(",").map((s) => s.trim()).filter(Boolean)
        : [];
  } else if (inline === "" && rest.length === 0) {
    listItems = [];
  }
  const restDisplay = rest
    .map((line) => line.trim().replace(/^-\s+/, ""))
    .filter(Boolean);
  const display = inline
    ? restDisplay.length
      ? `${inline} ${restDisplay.join("; ")}`
      : inline
    : restDisplay.length
      ? restDisplay.join("; ")
      : "(empty)";
  return { key, lines, display, listItems };
}

function yamlScalar(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  if (
    /^[A-Za-z][A-Za-z0-9 _\-/().]*$/.test(value) &&
    !/^(true|false|null|yes|no|on|off)$/i.test(value)
  )
    return value;
  return JSON.stringify(value);
}

function renderListField(
  key: string,
  items: string[],
  template: FrontmatterField | undefined,
): string[] {
  const inlineStyle =
    template && /:\s*\[/.test(template.lines[0] ?? "");
  if (inlineStyle)
    return [`${key}: [${items.map(yamlScalar).join(", ")}]`];
  if (!items.length) return [`${key}: []`];
  return [`${key}:`, ...items.map((item) => `  - ${yamlScalar(item)}`)];
}

/** Set-like three-way list merge: removals from either side win,
 *  additions from either side are kept. */
function mergeListItems(
  base: string[],
  mine: string[],
  theirs: string[],
): string[] {
  const removed = new Set([
    ...base.filter((item) => !mine.includes(item)),
    ...base.filter((item) => !theirs.includes(item)),
  ]);
  const merged: string[] = [];
  for (const item of [...theirs, ...mine]) {
    if (removed.has(item) || merged.includes(item)) continue;
    merged.push(item);
  }
  return merged;
}

function blockText(field: FrontmatterField | undefined): string | null {
  return field ? field.lines.join("\n") : null;
}

/**
 * Render frontmatter from a template parse (comments, blank lines and
 * field order preserved) with chosen field blocks substituted.
 * Returns null when no frontmatter should remain.
 */
function renderFrontmatter(
  template: FrontmatterParse | null,
  chosen: Map<string, string[] | null>,
  fieldOrder: string[],
): string | null {
  const anyField = [...chosen.values()].some((lines) => lines !== null);
  if (!template || !template.present) {
    if (!anyField) return null;
    const lines: string[] = [];
    for (const key of fieldOrder) {
      const block = chosen.get(key);
      if (block) lines.push(...block);
    }
    return lines.length ? `---\n${lines.join("\n")}\n---\n` : null;
  }
  const out: string[] = [];
  const emitted = new Set<string>();
  let i = 0;
  const inner = template.innerLines;
  while (i < inner.length) {
    const line = inner[i] ?? "";
    const kv = line.match(/^([A-Za-z0-9_-]+):/);
    if (kv && template.fields.has(kv[1] ?? "")) {
      const key = kv[1] ?? "";
      const block = chosen.get(key);
      if (block) out.push(...block);
      emitted.add(key);
      i += template.fields.get(key)?.lines.length ?? 1;
      continue;
    }
    out.push(line);
    i++;
  }
  for (const key of fieldOrder) {
    if (emitted.has(key)) continue;
    const block = chosen.get(key);
    if (block) out.push(...block);
  }
  while (out.length && (out[out.length - 1] ?? "").trim() === "") out.pop();
  if (!out.length) return null;
  return `---\n${out.join("\n")}\n---\n`;
}

function bodySegments(
  base: string,
  mine: string,
  theirs: string,
): BodySegment[] {
  const regions = diff3Merge(toLines(mine), toLines(base), toLines(theirs), {
    excludeFalseConflicts: true,
  });
  const segments: BodySegment[] = [];
  let conflictCount = 0;
  for (const region of regions) {
    if (region.ok) {
      if (region.ok.length)
        segments.push({ kind: "ok", lines: region.ok });
      continue;
    }
    const c = region.conflict;
    conflictCount++;
    segments.push({
      kind: "conflict",
      conflict: {
        id: `body-${conflictCount}`,
        kind: "body",
        field: null,
        contextBefore: [],
        contextAfter: [],
        mine: c.a,
        theirs: c.b,
        base: c.o,
        mineDisplay: null,
        theirsDisplay: null,
        baseDisplay: null,
        allowBoth: true,
      },
    });
  }
  // Context: neighbouring unchanged lines around each conflict.
  segments.forEach((segment, index) => {
    if (segment.kind !== "conflict") return;
    const before = segments[index - 1];
    const after = segments[index + 1];
    if (before?.kind === "ok")
      segment.conflict.contextBefore = before.lines.slice(-3);
    if (after?.kind === "ok")
      segment.conflict.contextAfter = after.lines.slice(0, 3);
  });
  return segments;
}

function resolveBody(
  segments: BodySegment[],
  choices: Record<string, MergeChoice>,
): string | null {
  const lines: string[] = [];
  for (const segment of segments) {
    if (segment.kind === "ok") {
      lines.push(...segment.lines);
      continue;
    }
    const choice = choices[segment.conflict.id];
    if (!choice) return null;
    if (choice === "mine") lines.push(...segment.conflict.mine);
    else if (choice === "theirs") lines.push(...segment.conflict.theirs);
    else lines.push(...segment.conflict.mine, ...segment.conflict.theirs);
  }
  return lines.join("\n");
}

/** Plan one three-way merge stage. Clean only when conflict-free and
 *  the merged text passes the re-diff gate against both sides. */
export function planThreeWayMerge(input: MergeStageInput): MergePlan {
  const baseFm = parseFrontmatter(input.base);
  const mineFm = parseFrontmatter(input.mine);
  const theirsFm = parseFrontmatter(input.theirs);
  const structured =
    !baseFm.malformed && !mineFm.malformed && !theirsFm.malformed;

  if (!structured) {
    const segments = bodySegments(input.base, input.mine, input.theirs);
    const conflicts = segments
      .filter((s): s is Extract<BodySegment, { kind: "conflict" }> =>
        s.kind === "conflict",
      )
      .map((s) => s.conflict);
    const mergedText = conflicts.length
      ? null
      : resolveBody(segments, {});
    const plan: MergePlan = {
      input,
      clean: false,
      conflicts,
      mergedText: null,
      bodySegments: segments,
      frontmatterTemplate: null,
      frontmatterChosen: new Map(),
      frontmatterFieldOrder: [],
      structured: false,
    };
    if (mergedText !== null && verifyCleanMerge(input, mergedText)) {
      plan.clean = true;
      plan.mergedText = mergedText;
    }
    return plan;
  }

  // Frontmatter: field-by-field.
  const template = theirsFm.present
    ? theirsFm
    : mineFm.present
      ? mineFm
      : baseFm.present
        ? baseFm
        : null;
  const fieldOrder: string[] = [];
  for (const key of [
    ...theirsFm.fieldOrder,
    ...mineFm.fieldOrder,
    ...baseFm.fieldOrder,
  ])
    if (!fieldOrder.includes(key)) fieldOrder.push(key);

  const chosen = new Map<string, string[] | null>();
  const fmConflicts: MergeConflict[] = [];
  for (const key of fieldOrder) {
    const b = baseFm.fields.get(key);
    const m = mineFm.fields.get(key);
    const t = theirsFm.fields.get(key);
    const bText = blockText(b);
    const mText = blockText(m);
    const tText = blockText(t);
    if (mText === bText) {
      chosen.set(key, t ? t.lines : null);
    } else if (tText === bText || mText === tText) {
      chosen.set(key, m ? m.lines : null);
    } else if (
      SET_LIST_FIELDS.has(key) &&
      b?.listItems &&
      m?.listItems &&
      t?.listItems
    ) {
      chosen.set(
        key,
        renderListField(
          key,
          mergeListItems(b.listItems, m.listItems, t.listItems),
          t,
        ),
      );
    } else {
      fmConflicts.push({
        id: `fm-${key}`,
        kind: "frontmatter",
        field: key,
        contextBefore: [],
        contextAfter: [],
        mine: m ? m.lines : [],
        theirs: t ? t.lines : [],
        base: b ? b.lines : [],
        mineDisplay: m ? m.display : "(removed)",
        theirsDisplay: t ? t.display : "(removed)",
        baseDisplay: b ? b.display : "(not set)",
        allowBoth: false,
      });
      chosen.set(key, null);
    }
  }

  const segments = bodySegments(baseFm.body, mineFm.body, theirsFm.body);
  const bodyConflicts = segments
    .filter((s): s is Extract<BodySegment, { kind: "conflict" }> =>
      s.kind === "conflict",
    )
    .map((s) => s.conflict);
  const conflicts = [...fmConflicts, ...bodyConflicts];

  const plan: MergePlan = {
    input,
    clean: false,
    conflicts,
    mergedText: null,
    bodySegments: segments,
    frontmatterTemplate: template,
    frontmatterChosen: chosen,
    frontmatterFieldOrder: fieldOrder,
    structured: true,
  };
  if (!conflicts.length) {
    const merged = resolveMerge(plan, {});
    if (merged !== null && verifyCleanMerge(input, merged)) {
      plan.clean = true;
      plan.mergedText = merged;
    }
  }
  return plan;
}

/** Resolve a plan with explicit choices; null until every conflict
 *  has one. Frontmatter fields never accept "both". */
export function resolveMerge(
  plan: MergePlan,
  choices: Record<string, MergeChoice>,
): string | null {
  const body = resolveBody(plan.bodySegments, choices);
  if (body === null) return null;
  if (!plan.structured) return body;
  const chosen = new Map(plan.frontmatterChosen);
  for (const conflict of plan.conflicts) {
    if (conflict.kind !== "frontmatter" || !conflict.field) continue;
    const choice = choices[conflict.id];
    if (!choice || choice === "both") return null;
    chosen.set(
      conflict.field,
      choice === "mine"
        ? conflict.mine.length
          ? conflict.mine
          : null
        : conflict.theirs.length
          ? conflict.theirs
          : null,
    );
  }
  const frontmatter = renderFrontmatter(
    plan.frontmatterTemplate,
    chosen,
    plan.frontmatterFieldOrder,
  );
  return frontmatter ? `${frontmatter}${body}` : body;
}

/**
 * The clean-merge gate: re-diff the merged text against both sides.
 * The body must be exactly what diff3 produces from base/mine/theirs
 * with no conflicting regions, and every frontmatter field must hold
 * the three-way outcome (set-like lists merged). A merged text that
 * dropped or invented a change fails.
 */
export function verifyCleanMerge(
  input: MergeStageInput,
  merged: string,
): boolean {
  const baseFm = parseFrontmatter(input.base);
  const mineFm = parseFrontmatter(input.mine);
  const theirsFm = parseFrontmatter(input.theirs);
  const mergedFm = parseFrontmatter(merged);
  const structured =
    !baseFm.malformed &&
    !mineFm.malformed &&
    !theirsFm.malformed &&
    !mergedFm.malformed;

  if (!structured) {
    const regions = diff3Merge(
      toLines(input.mine),
      toLines(input.base),
      toLines(input.theirs),
      { excludeFalseConflicts: true },
    );
    if (regions.some((r) => r.conflict)) return false;
    const expected = regions.flatMap((r) => r.ok ?? []).join("\n");
    return normalise(merged) === expected;
  }

  // Body: merged body is exactly the conflict-free diff3 result.
  const regions = diff3Merge(
    toLines(mineFm.body),
    toLines(baseFm.body),
    toLines(theirsFm.body),
    { excludeFalseConflicts: true },
  );
  if (regions.some((r) => r.conflict)) return false;
  const expectedBody = regions.flatMap((r) => r.ok ?? []).join("\n");
  if (mergedFm.body !== expectedBody) return false;

  // Frontmatter: every field holds its three-way outcome.
  const keys = new Set([
    ...baseFm.fieldOrder,
    ...mineFm.fieldOrder,
    ...theirsFm.fieldOrder,
    ...mergedFm.fieldOrder,
  ]);
  for (const key of keys) {
    const b = baseFm.fields.get(key);
    const m = mineFm.fields.get(key);
    const t = theirsFm.fields.get(key);
    const got = mergedFm.fields.get(key);
    const bText = blockText(b);
    const mText = blockText(m);
    const tText = blockText(t);
    if (mText !== bText && tText !== bText && mText !== tText) {
      // Both sides changed it: only a set-like list may merge cleanly.
      if (
        !SET_LIST_FIELDS.has(key) ||
        !b?.listItems ||
        !m?.listItems ||
        !t?.listItems ||
        !got?.listItems
      )
        return false;
      const expected = mergeListItems(b.listItems, m.listItems, t.listItems);
      if (JSON.stringify(got.listItems) !== JSON.stringify(expected))
        return false;
      continue;
    }
    const expectedText =
      mText === bText ? tText : mText;
    if (blockText(got) !== expectedText) {
      // A set-like list rendered in the other style still counts when
      // the items match the expected side.
      const expectedField = mText === bText ? t : m;
      if (
        !got?.listItems ||
        !expectedField?.listItems ||
        JSON.stringify(got.listItems) !==
          JSON.stringify(expectedField.listItems)
      )
        return false;
    }
  }
  return true;
}

/**
 * Frontmatter overrides that make a rebuild on `theirsRaw` reproduce
 * the resolved note's properties exactly: every known review field
 * (so update choices cannot overwrite a merged value), plus any
 * unknown field that differs from theirs. Values are raw field-block
 * lines; null removes the field.
 */
export type FrontmatterOverrides = Record<string, string[] | null>;

export function frontmatterOverridesFor(
  resolvedRaw: string,
  theirsRaw: string,
): FrontmatterOverrides {
  const resolved = parseFrontmatter(resolvedRaw);
  const theirs = parseFrontmatter(theirsRaw);
  if (resolved.malformed || theirs.malformed) return {};
  const overrides: FrontmatterOverrides = {};
  const known = new Set<string>(KNOWN_FRONTMATTER_FIELDS);
  for (const key of KNOWN_FRONTMATTER_FIELDS) {
    const field = resolved.fields.get(key);
    overrides[key] = field ? field.lines : null;
  }
  for (const key of new Set([
    ...resolved.fieldOrder,
    ...theirs.fieldOrder,
  ])) {
    if (known.has(key)) continue;
    const r = resolved.fields.get(key);
    const t = theirs.fields.get(key);
    if (blockText(r) !== blockText(t))
      overrides[key] = r ? r.lines : null;
  }
  return overrides;
}

/** Apply raw field-block overrides to a note, preserving every other
 *  frontmatter line. Used so the submitted note matches the merged
 *  version the user reviewed, byte for byte in its properties. */
export function applyFrontmatterOverrides(
  raw: string,
  overrides: FrontmatterOverrides | null | undefined,
): string {
  if (!overrides || !Object.keys(overrides).length) return raw;
  const parsed = parseFrontmatter(raw);
  if (parsed.malformed) return raw;
  const chosen = new Map<string, string[] | null>();
  for (const key of parsed.fieldOrder)
    chosen.set(key, parsed.fields.get(key)?.lines ?? null);
  const order = [...parsed.fieldOrder];
  for (const [key, lines] of Object.entries(overrides)) {
    chosen.set(key, lines);
    if (!order.includes(key)) order.push(key);
  }
  const frontmatter = renderFrontmatter(
    parsed.present ? parsed : null,
    chosen,
    order,
  );
  return frontmatter
    ? detabNoteFrontmatter(`${frontmatter}${parsed.body}`)
    : parsed.body;
}

/**
 * The merge stages for a context. When main and the PR branch both
 * moved, those two newer versions combine first (against the true
 * ancestor), then the draft merges with the combined version — so no
 * side's changes are ever treated as deletions.
 */
export function mergeStages(
  context: MergeContext,
  combinedNewer: string | null,
): MergeStage[] {
  const branchLabel = context.prNumber
    ? `PR #${context.prNumber} version`
    : "Branch version";
  if (
    context.branchRaw !== null &&
    context.mainChanged &&
    context.branchChanged
  ) {
    const first: MergeStage = {
      id: "newer",
      base: context.editingBranch
        ? (context.ancestorRaw ?? context.baseRaw)
        : context.baseRaw,
      mine: context.mainRaw,
      theirs: context.branchRaw,
      mineLabel: "Main version",
      theirsLabel: branchLabel,
      intro:
        "This note changed both on main and in the open update. Combine those two newer versions first.",
      diffAgainst: context.branchRaw,
    };
    if (combinedNewer === null) return [first];
    return [
      first,
      {
        id: "yours",
        base: context.baseRaw,
        mine: context.mineRaw,
        theirs: combinedNewer,
        mineLabel: "Your version",
        theirsLabel: "Combined newer version",
        intro: "Now combine your version with the newer version.",
        diffAgainst: combinedNewer,
      },
    ];
  }
  if (context.branchRaw !== null && context.branchChanged) {
    return [
      {
        id: "yours",
        base: context.baseRaw,
        mine: context.mineRaw,
        theirs: context.branchRaw,
        mineLabel: "Your version",
        theirsLabel: branchLabel,
        intro: context.prNumber
          ? "This note changed in its open update PR since you started editing."
          : "This note changed in an earlier save since you started editing.",
        diffAgainst: context.branchRaw,
      },
    ];
  }
  if (context.mainChanged && context.editingBranch) {
    return [
      {
        id: "yours",
        base: context.ancestorRaw ?? context.baseRaw,
        mine: context.mineRaw,
        theirs: context.mainRaw,
        mineLabel: "Your version",
        theirsLabel: "Main version",
        intro:
          "This note changed on main since you started editing its open update.",
        diffAgainst: context.branchRaw ?? context.mainRaw,
      },
    ];
  }
  return [
    {
      id: "yours",
      base: context.baseRaw,
      mine: context.mineRaw,
      theirs: context.mainRaw,
      mineLabel: "Your version",
      theirsLabel: "Newer version",
      intro: "This note changed on GitHub since you started editing.",
      diffAgainst: context.mainRaw,
    },
  ];
}

/** True when a frontmatter block exists but cannot be parsed
 *  field-by-field; such notes merge as raw regions and must commit
 *  the exact reviewed text rather than a rebuilt note. */
export function hasMalformedFrontmatter(raw: string): boolean {
  return parseFrontmatter(raw).malformed;
}
