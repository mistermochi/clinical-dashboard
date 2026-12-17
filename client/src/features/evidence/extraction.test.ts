import { describe, expect, test } from "bun:test";
import {
  applyLlmFields,
  extractRecommendations,
  extractThresholds,
  parseLlmFields,
  quoteMatches,
} from "./extraction";
import type { DocSection } from "./sectioning";

const summary: DocSection = {
  heading: "Summary of recommendation statements and practice points",
  pageStart: 18,
  pageEnd: 22,
  text: [
    "[[page:18]]",
    "Practice Point 1.2.1: In people with chronic kidney disease (CKD), test for anemia at referral and regularly during follow-up.",
    "[[page:20]]",
    "Recommendation 2.1: In people with anemia and CKD G5 receiving hemodialysis (CKD G5HD), we suggest initiating iron therapy if ferritin £ 500 ng/ml ( £ 500 m g/l) and TSAT £ 30% ( 2D ).",
    "Practice Point 2.2: In people with CKD treated with iron, it is reasonable to withhold routine iron if ferritin > 700 ng/ml or TSAT ‡ 40%.",
    "Recommendation 3.3.1: In adults with anemia and CKD treated with ESAs, we recommend targeting the Hb level to below 11.5 g/dl (115 g/l) ( 1D ).",
  ].join("\n"),
};
const chapter: DocSection = {
  heading: "Chapter 2: Use of iron",
  pageStart: 37,
  pageEnd: 49,
  text: "[[page:41]]\nRecommendation 2.1: duplicate chapter statement that must be skipped (2D).",
};
const front: DocSection = {
  heading: "KDIGO EXECUTIVE COMMITTEE",
  pageStart: 7,
  pageEnd: 8,
  text: "Recommendation 9.9: front matter mention must be skipped entirely (1A).",
};

describe("extraction", () => {
  test("deterministic labels, grades, pages, dedupe, front matter skip", () => {
    const r = extractRecommendations([front, summary, chapter]);
    expect(r.graded).toBe(2);
    expect(r.practicePoints).toBe(2);
    expect(r.duplicatesSkipped).toBe(1);
    expect(r.rejected.length).toBe(0);
    const iron = r.rows.find((x) => x.label === "2.1");
    expect(iron?.grade).toBe("2D");
    expect(iron?.page).toBe(20);
    expect(iron?.thresholds).toEqual([
      { marker: "ferritin", op: "≤", value: 500, unit: "ng/ml" },
      { marker: "TSAT", op: "≤", value: 30, unit: "%" },
    ]);
    expect(r.rows.find((x) => x.label === "3.3.1")?.grade).toBe("1D");
  });

  test("quote gate normalises ligatures/whitespace, rejects fabrication", () => {
    expect(
      quoteMatches(
        "iron deficiency in CKD should be assessed",
        "Iron de fi ciency   in CKD should be assessed yearly.",
      ),
    ).toBe(true);
    expect(
      quoteMatches(
        "ferritin below 999 ng/ml requires transfusion",
        "ferritin below 45 ng/ml requires evaluation",
      ),
    ).toBe(false);
  });

  test("LLM fields accepted only with verbatim quote + literal values", () => {
    const r = extractRecommendations([summary]);
    const fields = parseLlmFields(
      JSON.stringify([
        {
          label: "graded:2.1",
          population: "CKD G5HD",
          thresholds: [
            { marker: "ferritin", op: "<=", value: 500, unit: "ng/ml", context: "HD" },
            { marker: "ferritin", op: "<=", value: 999, unit: "ng/ml" },
          ],
          quote: "we suggest initiating iron therapy if ferritin",
        },
        {
          label: "graded:3.3.1",
          population: "fabricated",
          thresholds: [{ marker: "Hb", op: "<", value: 99, unit: "g/dl" }],
          quote: "target Hb below 99 g/dl always",
        },
      ]),
    );
    const merged = applyLlmFields(r.rows, fields);
    expect(merged.accepted).toBe(1);
    expect(merged.rejected).toBe(1);
    const iron = merged.rows.find((x) => x.label === "2.1");
    expect(iron?.method).toBe("llm");
    expect(iron?.confidence).toBe("verify");
    expect(iron?.thresholds.length).toBe(1);
    expect(merged.rows.find((x) => x.label === "3.3.1")?.method).toBe(
      "deterministic",
    );
  });

  test("threshold regex", () => {
    expect(
      extractThresholds("withhold if ferritin > 700 ng/ml or TSAT ≥ 40%"),
    ).toEqual([
      { marker: "ferritin", op: ">", value: 700, unit: "ng/ml" },
      { marker: "TSAT", op: "≥", value: 40, unit: "%" },
    ]);
  });
});

describe("ATA Recommendation N format", () => {
  test("uppercase label + strength/quality grade", () => {
    const ata: DocSection = {
      heading: "METHODS OF DEVELOPMENT", pageStart: 2, pageEnd: 56,
      text: [
        "[[page:7]]",
        "RECOMMENDATION 1",
        "The etiology of thyrotoxicosis should be determined and diagnostic testing is indicated when not apparent.",
        "Strong recommendation, moderate-quality evidence.",
        "RECOMMENDATION 2",
        "Beta-adrenergic blockade is recommended in symptomatic thyrotoxicosis patients.",
        "Weak recommendation, low-quality evidence.",
      ].join("\n"),
    };
    const r = extractRecommendations([ata]);
    expect(r.graded).toBe(2);
    expect(r.rows[0]?.grade).toBe("Strong recommendation, moderate-quality evidence");
    expect(r.rows[1]?.grade).toBe("Weak recommendation, low-quality evidence");
    expect(r.rows[0]?.statement).not.toContain("Strong recommendation");
  });
});
