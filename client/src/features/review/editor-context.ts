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
