/* Merge review surface (editor Phase 4): conflict cards with
 * Mine/Theirs/Keep both, frontmatter property choice, clean-merge
 * notice with diff. Server-rendered; live layout is verified in the
 * audit probe. Run: bun test merge-review.test.tsx */
import { type MergeContext } from "./merge";
import { MergeReview } from "./merge-review";
import { describe, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";

function context(overrides: Partial<MergeContext>): MergeContext {
  return {
    baseRaw: "## Plan\n\n- Start 25 mcg\n- Recheck TSH\n",
    mineRaw: "## Plan\n\n- Start 50 mcg\n- Recheck TSH\n",
    mainRaw: "## Plan\n\n- Start 75 mcg\n- Recheck TSH\n",
    branchRaw: null,
    ancestorRaw: null,
    bodyOnly: true,
    editingBranch: false,
    mainChanged: true,
    branchChanged: false,
    branch: null,
    prNumber: null,
    prUrl: null,
    snapshot: {
      baseCommitSha: "main222",
      blobSha: "blob2",
      mainBlobSha: "blob2",
      branch: null,
    },
    ...overrides,
  };
}

function render(ctx: MergeContext): string {
  const stub = {
    matchMedia: () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }),
  };
  (globalThis as { window?: unknown }).window = stub;
  try {
    return renderToString(
      <MergeReview
        context={ctx}
        noteTitle="Hypothyroidism"
        onUse={() => {}}
        onAbandon={() => {}}
      />,
    ).replace(/<!-- -->/g, "");
  } finally {
    delete (globalThis as { window?: unknown }).window;
  }
}

describe("merge review surface", () => {
  test("same-line conflict card: context, both sides, three choices, commit blocked", () => {
    const html = render(context({}));
    expect(html).toContain("Combine versions — Hypothyroidism");
    expect(html).toContain("changed on GitHub since you started editing");
    expect(html).toContain("One part needs your choice");
    expect(html).toContain("Your version");
    expect(html).toContain("Newer version");
    expect(html).toContain("Start 50 mcg");
    expect(html).toContain("Start 75 mcg");
    expect(html).toContain("Recheck TSH");
    expect(html).toContain(">Mine<");
    expect(html).toContain(">Theirs<");
    expect(html).toContain("Keep both");
    expect(html).toContain("Abandon merge");
    expect(html).toContain("draft is kept");
    // Continue is disabled until a choice is made.
    expect(html).toMatch(/disabled=""[^>]*>Continue to review/);
  });

  test("clean merge: combined notice and diff against the newer version", () => {
    const html = render(
      context({
        baseRaw: "## Plan\n\n- Start 25 mcg\n\n## Notes\n\n- Review in spring\n",
        mineRaw: "## Plan\n\n- Start 50 mcg\n\n## Notes\n\n- Review in spring\n",
        mainRaw: "## Plan\n\n- Start 25 mcg\n\n## Notes\n\n- Review in autumn\n",
      }),
    );
    expect(html).toContain("Combined with newer version — review before saving");
    expect(html).toContain("<mark");
    expect(html).toContain(">50</mark>");
    expect(html).not.toContain("Keep both");
    expect(html).not.toMatch(/disabled=""[^>]*>Continue to review/);
  });

  test("frontmatter conflict: property card with Mine/Theirs only", () => {
    const fm = (status: string) =>
      `---\nstatus: ${status}\nreview_due: 2027-01-04\n---\n\n## Plan\n\n- Start 25 mcg\n`;
    const html = render(
      context({
        baseRaw: fm("draft"),
        mineRaw: fm("active"),
        mainRaw: fm("archived"),
        bodyOnly: false,
      }),
    );
    expect(html).toContain("Property");
    expect(html).toContain("status");
    expect(html).toContain("Before: draft");
    expect(html).toContain("active");
    expect(html).toContain("archived");
    expect(html).toContain(">Mine<");
    expect(html).toContain(">Theirs<");
    expect(html).not.toContain("Keep both");
  });
});
