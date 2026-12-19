/* Whether the one editor's review step carries review context
 * (outcome row, basket references, practice-change line): opened
 * from Review, or references are waiting in the basket. A plain
 * edit shows none of it. */
export function editorShowsContext(
  reviewContext: boolean,
  basketCount: number,
): boolean {
  return reviewContext || basketCount > 0;
}

/** Only a Review outcome bumps evidence_last_checked / review_due
 *  (audit P0-4). A plain edit — even one adding basket references —
 *  leaves both dates exactly as they were; an explicit edit in the
 *  Properties form still wins via frontmatter overrides. Needs-work
 *  opens an uncertainty issue and never touches the note. */
export function editorBumpsReviewDates(
  reviewContext: boolean,
  outcome: "updated" | "no-change" | "needs-work",
): boolean {
  return reviewContext && outcome !== "needs-work";
}
