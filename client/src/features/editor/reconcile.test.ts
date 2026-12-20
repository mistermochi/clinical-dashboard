import { describe, expect, test } from "vitest";
import { parse, reconcileMarkdown } from "./reconcile";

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

  test("sample note parses footnotes and both math forms as distinct nodes", () => {
    const sample = [
      "note1",
      "test notes",
      "note 1 [^1]",
      "note 2 [^2]",
      "note line repeated",
      "The area is $A = \\pi r^2$.",
      "$$",
      "\\sum_{i=1}^n i = \\frac{n(n+1)}{2}",
      "$$",
      "[^1]: Footnote 123",
      "[^2]: Footnote 234",
    ].join("\n");

    const nodes = parse(sample);
    const paragraphs = nodes.filter((node) => node.type === "paragraph");
    const inlineTypes = paragraphs.flatMap(
      (paragraph) => paragraph.children?.map((child) => child.type) ?? [],
    );

    expect(inlineTypes).toContain("footnoteReference");
    expect(inlineTypes).toContain("inlineMath");
    expect(nodes.map((node) => node.type)).toContain("math");
    expect(nodes.filter((node) => node.type === "footnoteDefinition")).toHaveLength(2);
  });
});
