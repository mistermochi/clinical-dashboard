import { describe, expect, test } from "vitest";
import { renderToString } from "react-dom/server";
import {
  bandForTotal,
  keyPoints,
  scenarioView,
  topicLabel,
  type CorpusRecord,
} from "./corpus-model";
import { RecordCard } from "./corpus";
import { searchRecords } from "./corpus-data";

function rec(partial: Partial<CorpusRecord>): CorpusRecord {
  return {
    id: "r1",
    topic: "hypertension",
    type: "recommendation",
    action: "target",
    scenario: "general",
    metric: "blood_pressure",
    key: "hypertension.target.blood_pressure.general",
    claim: "Target BP <140/90",
    sourceId: "hk",
    jurisdiction: "HK",
    year: 2021,
    hierarchy: 0,
    rank: 90,
    keyPoint: false,
    payload: {},
    ...partial,
  };
}

describe("evidence corpus model", () => {
  test("topic labels", () => {
    expect(topicLabel("hypertension")).toBe("Hypertension");
    expect(topicLabel("dose_conversion")).toBe("Dose conversions");
    expect(topicLabel("sore_throat_tonsillitis")).toBe("Sore throat tonsillitis");
  });

  test("scenario override dims general record from same source/key", () => {
    const records = [
      rec({ id: "g1" }),
      rec({
        id: "s1",
        scenario: "diabetes",
        key: "hypertension.target.blood_pressure.diabetes",
        claim: "Target BP <130/80 in diabetes",
      }),
      rec({ id: "g2", sourceId: "nice", jurisdiction: "UK", hierarchy: 2 }),
    ];
    const view = scenarioView(records, "diabetes");
    expect(view.scenarioRecords.map((r) => r.id)).toEqual(["s1"]);
    expect(view.overriddenIds.has("g1")).toBe(true);
    expect(view.overriddenIds.has("g2")).toBe(false);
    expect(view.abstain).toBe(false);
  });

  test("pregnancy without records abstains instead of inheriting", () => {
    const view = scenarioView([rec({})], "pregnancy");
    expect(view.abstain).toBe(true);
    expect(keyPoints([rec({})], "pregnancy")).toEqual([]);
  });

  test("key points: HK first, one per key, capped", () => {
    const records = [
      rec({ id: "us", sourceId: "aha", jurisdiction: "USA", hierarchy: 2, rank: 99 }),
      rec({ id: "hk" }),
      rec({
        id: "hk2",
        key: "hypertension.start.drug.general",
        action: "start",
        claim: "Start ACEi",
      }),
    ];
    const points = keyPoints(records, "general");
    expect(points.map((r) => r.id)).toEqual(["hk", "hk2"]);
  });

  test("score bands", () => {
    const bands = [
      { min: 0, max: 2, label: "low" },
      { min: 3, max: 4, label: "high" },
    ];
    expect(bandForTotal(bands, 2)?.label).toBe("low");
    expect(bandForTotal(bands, 4)?.label).toBe("high");
    expect(bandForTotal(bands, 9)).toBeNull();
  });

  test("record card renders claim + HK badge, quote behind disclosure", () => {
    const html = renderToString(
      <RecordCard
        record={rec({
          payload: { quote: "target below 140/90", rationale_tldr: "Stroke" },
        })}
        source={{
          id: "hk", title: "HK HTN guideline", year: 2021,
          jurisdiction: "HK", url: "https://example.org", access: "full",
          note: null, hierarchy: 0,
        }}
      />,
    );
    expect(html).toContain("Target BP &lt;140/90");
    expect(html).toContain("corpus-badge--hk");
    expect(html).toContain("2021");
    expect(html).toContain("Why · source");
    expect(html).not.toContain("target below 140/90");
  });

  test("search: multi-term AND, ranking preserved", () => {
    const records = [
      rec({ id: "a", claim: "Target BP <130/80 in CKD", scenario: "ckd" }),
      rec({ id: "b", claim: "Target BP <140/90", hierarchy: 2 }),
      rec({ id: "c", claim: "Start metformin", topic: "diabetes", metric: "hba1c" }),
    ];
    expect(searchRecords(records, "bp ckd").map((r) => r.id)).toEqual(["a"]);
    expect(searchRecords(records, "target bp").map((r) => r.id)).toEqual(["a", "b"]);
    expect(searchRecords(records, "  ")).toEqual([]);
  });
});
