import { describe, expect, test } from "bun:test";
import { classifyParseFailure, isHeading, sectionPages } from "./sectioning";

const filler = "Evidence text. ".repeat(30);
describe("sectioning", () => {
  test("splits on chapter headings with page anchors", () => {
    const s = sectionPages([
      { page: 1, text: `Title page\n${filler}` },
      { page: 16, text: `Chapter 1: Diagnosis and evaluation\n${filler}\nRecommendation 1.1: test yearly (2D)` },
      { page: 20, text: `Chapter 2: Use of iron\n${filler}` },
    ]);
    expect(s.length).toBe(3);
    expect(s[1]?.heading).toContain("Chapter 1");
    expect(s[1]?.pageStart).toBe(16);
    expect(s[1]?.text).toContain("Recommendation 1.1");
    expect(s[2]?.pageStart).toBe(20);
  });
  test("recommendation labels are not headings", () => {
    expect(isHeading("Recommendation 2.1: iron therapy")).toBe(false);
    expect(isHeading("Chapter 3: ESAs")).toBe(true);
  });
  test("scanned PDF failure named", () => {
    expect(classifyParseFailure(100, 99)).toContain("scanned");
    expect(classifyParseFailure(100000, 99)).toBeNull();
    expect(classifyParseFailure(0, 0)).toContain("No pages");
  });
});

describe("running heads + coverage (ATA)", () => {
  test("journal running heads stripped, sections reach last page", () => {
    const pages = Array.from({ length: 10 }, (_, i) => ({
      page: i + 1,
      text: `HYPERTHYROIDISM MANAGEMENT GUIDELINES ${1345 + i * 2}\n${filler}\nRECOMMENDATION ${i + 1}\nStatement text here.\nStrong recommendation, low-quality evidence.`,
    }));
    const s = sectionPages(pages);
    expect(s.some((x) => x.heading.includes("HYPERTHYROIDISM MANAGEMENT"))).toBe(false);
    expect(s[s.length - 1]?.pageEnd).toBe(10);
    expect(s.map((x) => x.text).join("")).toContain("RECOMMENDATION 10");
    expect(s.map((x) => x.text).join("")).toContain("Strong recommendation");
  });
});
