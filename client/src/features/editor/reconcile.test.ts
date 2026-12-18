import { describe, expect, test } from "bun:test";
import { reconcileMarkdown } from "./reconcile";

const orig = "# GERD\n\nSee [[GERD]] and dose <5 mg.\n\n- parent\n\t- tab item\n\t- second\n\n| A | B |\n|---|---|\n| 1 | 2 |\n";

describe("reconcileMarkdown", () => {
  test("untouched serialised churn keeps original blocks", () => {
    const ser = "# GERD\n\nSee \\[\\[GERD\\]\\] and dose <5 mg.\n\n- parent\n  - tab item\n  - second\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n";
    const out = reconcileMarkdown(orig, ser);
    expect(out).toContain("[[GERD]]");
    expect(out).toContain("\t- tab item");
  });
  test("one-word edit preserved, rest verbatim", () => {
    const ser = orig.replace("dose", "dosage").replace("\t- ", "- ");
    const out = reconcileMarkdown(orig, ser);
    expect(out).toContain("dosage <5 mg");
    expect(out).toContain("[[GERD]]");
  });
  test("identical returns original", () => {
    expect(reconcileMarkdown(orig, orig)).toBe(orig);
  });
});
