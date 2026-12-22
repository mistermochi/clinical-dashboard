import { type DisplayNote } from "../../app/types";
import type { EvidenceItem } from "../../evidence/types";

import { type GithubConnection, slugify } from "../../github/base";
import type { MergeContext } from "../editor/merge";
import { appendReferencesToNote, buildUpdatedNote, mergeEvidenceSources, parseFrontmatter } from "../../github/frontmatter";

import { buildDiffModel } from "../editor/diff-model";
import {
  type FrontmatterOverrides,
  applyFrontmatterOverrides,
  frontmatterOverridesFor,
  hasMalformedFrontmatter,
} from "../editor/merge";
import {
  composeNote,
  getField,
  renderListBlock,
} from "../editor/properties";

export type EditorOutcome = "updated" | "no-change" | "needs-work";

/** A reviewed three-way merge waiting for the normal save (Phase 4).
 *  The draft itself is untouched until the combined version saves. */
export interface MergeOverlay {
  resolvedBody: string;
  theirsRaw: string;
  ancestorRaw: string;
  snapshot: MergeContext["snapshot"];
  overrides: FrontmatterOverrides;
  bodyOnly: boolean;
  /** Exact reviewed text when frontmatter is malformed. */
  exactNoteText: string | null;
}

export function isDuplicateEvidence(item: EvidenceItem, text: string): boolean {
  if (item.doi && text.includes(item.doi)) return true;
  if (item.url && text.includes(item.url)) return true;
  return false;
}

export function buildMergeOverlay(
  mergeContext: MergeContext,
  resolved: string,
  diffAgainst: string,
): MergeOverlay {
  return {
    resolvedBody: mergeContext.bodyOnly
      ? resolved
      : parseFrontmatter(resolved).body.trim(),
    theirsRaw: diffAgainst,
    ancestorRaw: mergeContext.mainRaw,
    snapshot: mergeContext.snapshot,
    overrides: mergeContext.bodyOnly
      ? {}
      : frontmatterOverridesFor(resolved, diffAgainst),
    bodyOnly: mergeContext.bodyOnly,
    exactNoteText:
      !mergeContext.bodyOnly &&
      (hasMalformedFrontmatter(resolved) ||
        hasMalformedFrontmatter(diffAgainst))
        ? resolved
        : null,
  };
}

export function computePropertyOverrides({
  mergeOverlay,
  malformedExact,
  frontmatterOverrides,
  frontmatterText,
  outcome,
  sourceAdditions,
}: {
  mergeOverlay: MergeOverlay | null;
  malformedExact: boolean;
  frontmatterOverrides: FrontmatterOverrides | null;
  frontmatterText: string | null;
  outcome: EditorOutcome;
  sourceAdditions: string[];
}): FrontmatterOverrides | null {
  if (mergeOverlay || malformedExact || !frontmatterOverrides) return null;
  const overrides = { ...frontmatterOverrides };
  const sources = overrides.evidence_sources;
  if (sources && outcome === "updated" && sourceAdditions.length) {
    const items = getField(frontmatterText ?? "", "evidence_sources")?.list ?? [];
    overrides.evidence_sources = renderListBlock(
      "evidence_sources",
      mergeEvidenceSources(items, sourceAdditions),
      /:\s*\[/.test(sources[0] ?? ""),
    );
  }
  return overrides;
}

export function buildUpdatePreview({
  previewRaw,
  mergeOverlay,
  note,
  bodyKnown,
  baseBody,
  editedBody,
  outcome,
  depth,
  volatility,
  setActive,
  today,
  reviewDue,
  bumpReviewDates,
  references,
  sourceAdditions,
  malformedExact,
  propertyOverrides,
  frontmatterText,
}: {
  previewRaw: string | null;
  mergeOverlay: MergeOverlay | null;
  note: DisplayNote;
  bodyKnown: boolean;
  baseBody: string | null;
  editedBody: string | null;
  outcome: EditorOutcome;
  depth: "stub" | "core";
  volatility: string;
  setActive: boolean;
  today: string;
  reviewDue: string;
  bumpReviewDates: boolean;
  references: string[];
  sourceAdditions: string[];
  malformedExact: boolean;
  propertyOverrides: FrontmatterOverrides | null;
  frontmatterText: string | null;
}) {
  const rawForPreview =
    previewRaw ??
    [
      "---",
      ...(note.status ? [`status: ${note.status}`] : []),
      ...(note.evidenceLastChecked
        ? [`evidence_last_checked: ${note.evidenceLastChecked}`]
        : []),
      ...(note.reviewDue ? [`review_due: ${note.reviewDue}`] : []),
      "---",
      "",
      bodyKnown ? (baseBody ?? "") : "",
    ].join("\n");
  const parsed = parseFrontmatter(rawForPreview);
  // Body-only merge (legacy draft without snapshot raw): preview the
  // combined body against the newer body; properties still apply on
  // save against the full current note.
  if (mergeOverlay?.bodyOnly) {
    const withRefs = appendReferencesToNote(
      mergeOverlay.resolvedBody,
      outcome === "updated" ? references : [],
    );
    const built = {
      text: withRefs.text,
      addedRefs: withRefs.added,
      skippedRefs: withRefs.skipped,
      frontmatterChanges: [],
    };
    return {
      rawForPreview,
      built,
      model: buildDiffModel(rawForPreview, built.text),
    };
  }
  const built = buildUpdatedNote(rawForPreview, {
    editedBody,
    references: outcome === "updated" ? references : [],
    frontmatter: {
      id: parsed.fields.id || slugify(note.title) || note.slug,
      specialty:
        parsed.fields.specialty ||
        note.folderSpecialty ||
        note.specialty ||
        undefined,
      depth,
      volatility,
      status: setActive ? "active" : null,
      evidenceSources: mergeEvidenceSources(
        parsed.lists.evidence_sources?.length
          ? parsed.lists.evidence_sources
          : note.evidenceSources,
        outcome === "updated" ? sourceAdditions : [],
      ),
      evidenceLastChecked: bumpReviewDates ? today : undefined,
      reviewDue: bumpReviewDates ? reviewDue : undefined,
    },
  });
  const builtWithOverrides = mergeOverlay
    ? {
        ...built,
        text:
          mergeOverlay.exactNoteText ??
          (mergeOverlay.bodyOnly
            ? built.text
            : applyFrontmatterOverrides(built.text, mergeOverlay.overrides)),
      }
    : malformedExact
      ? {
          ...built,
          text: composeNote(
            frontmatterText ?? "",
            appendReferencesToNote(
              editedBody ?? parseFrontmatter(rawForPreview).body,
              outcome === "updated" ? references : [],
            ).text,
          ),
        }
      : propertyOverrides
        ? {
            ...built,
            text: applyFrontmatterOverrides(built.text, propertyOverrides),
          }
        : built;
  return {
    rawForPreview,
    built: builtWithOverrides,
    model: buildDiffModel(rawForPreview, builtWithOverrides.text),
  };
}

export function editorOutcomeLabel({
  mergeOverlay,
  github,
  outcome,
  openPr,
}: {
  mergeOverlay: MergeOverlay | null;
  github: GithubConnection | null;
  outcome: EditorOutcome;
  openPr: { number: number; url: string; branch: string } | null;
}): string {
  if (mergeOverlay) {
    return github ? "Save combined version" : "Queue combined version";
  }
  if (outcome === "updated") {
    if (!github) return "Queue update";
    return openPr ? `Update PR #${openPr.number}` : "Open update PR";
  }
  if (outcome === "no-change") {
    if (!github) return "Queue review";
    return openPr ? `Update PR #${openPr.number}` : "Open review PR";
  }
  return github ? "Open uncertainty" : "Queue uncertainty";
}
