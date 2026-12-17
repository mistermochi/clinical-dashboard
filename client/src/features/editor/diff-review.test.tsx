/* Diff review surface rendering (editor Phase 2): unified on phone,
 * side-by-side at desktop width, summary + frontmatter shown.
 * Server-rendered with a matchMedia stub; live layout is verified
 * in the audit probe. Run: bun test diff-review.test.tsx */
import { DiffReview } from "./diff-review";
import { describe, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";

const BEFORE =
  "---\nstatus: draft\nreview_due: 2027-01-04\n---\n\n## Plan\n\n- Start levothyroxine 25 mcg\n- Recheck TSH\n";
const AFTER =
  "---\nstatus: active\nreview_due: 2027-07-04\n---\n\n## Plan\n\n- Start levothyroxine 50 mcg\n- Recheck TSH\n";

function renderAtWidth(wide: boolean): string {
  const stub = {
    matchMedia: () => ({
      matches: wide,
      addEventListener: () => {},
      removeEventListener: () => {},
    }),
  };
  (globalThis as { window?: unknown }).window = stub;
  try {
    return renderToString(<DiffReview before={BEFORE} after={AFTER} />);
  } finally {
    delete (globalThis as { window?: unknown }).window;
  }
}

describe("diff review surface", () => {
  test("phone: unified with summary, properties, word highlight", () => {
    const html = renderAtWidth(false);
    expect(html).toContain("1 section changed");
    expect(html).toContain("2 properties changed");
    expect(html).toContain("+1 −1 lines");
    expect(html).toContain("Plan");
    expect(html).toContain("status");
    expect(html).toContain("draft");
    expect(html).toContain("active");
    expect(html).toContain("diff-row--remove");
    expect(html).toContain("diff-row--add");
    expect(html).toContain("<mark");
    expect(html).toContain("25");
    expect(html).toContain("50");
    expect(html).not.toContain("diff-split-head");
    expect(html).toContain("Unified");
    expect(html).toContain("Side by side");
  });

  test("desktop: side-by-side with Original/New columns", () => {
    const html = renderAtWidth(true);
    expect(html).toContain("diff-split-head");
    expect(html).toContain("Original");
    expect(html).toContain("New");
    expect(html).toContain("diff-cell");
    expect(html).toContain("Start levothyroxine");
  });

  test("no change state", () => {
    const stub = {
      matchMedia: () => ({
        matches: false,
        addEventListener: () => {},
        removeEventListener: () => {},
      }),
    };
    (globalThis as { window?: unknown }).window = stub;
    try {
      const html = renderToString(<DiffReview before={BEFORE} after={BEFORE} />);
      expect(html).toContain("No changes");
      expect(html).not.toContain("diff-row--add");
    } finally {
      delete (globalThis as { window?: unknown }).window;
    }
  });
});
