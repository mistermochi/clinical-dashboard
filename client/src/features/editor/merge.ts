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

// Re-export shared merge primitives from the lower layer
export {
  type MergeChoice,
  type MergeConflict,
  type MergeStageInput,
  type MergePlan,
  type MergeSnapshot,
  type MergeContext,
  type MergeStage,
  type FrontmatterOverrides,
  KNOWN_FRONTMATTER_FIELDS,
  planThreeWayMerge,
  resolveMerge,
  verifyCleanMerge,
  frontmatterOverridesFor,
  applyFrontmatterOverrides as applySharedFrontmatterOverrides,
  mergeStages,
  hasMalformedFrontmatter,
} from "../../lib/merge-primitives";

import { detabNoteFrontmatter } from "./properties";
import { applyFrontmatterOverrides as applyShared, type FrontmatterOverrides } from "../../lib/merge-primitives";

/** Apply raw field-block overrides to a note, preserving every other
 *  frontmatter line. Used so the submitted note matches the merged
 *  version the user reviewed, byte for byte in its properties.
 *  This wrapper adds the detabNoteFrontmatter call that the editor needs.
 */
export function applyFrontmatterOverrides(
  raw: string,
  overrides: FrontmatterOverrides | null | undefined,
): string {
  const result = applyShared(raw, overrides);
  return detabNoteFrontmatter(result);
}