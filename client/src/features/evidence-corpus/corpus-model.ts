/* Pure helpers for the evidence corpus UI (topic labels, scenario
 * inheritance, key points, score bands). Kept separate so the
 * clinical logic is unit-testable without rendering. */
import type { ApiResponse, api } from "../../api";

export type CorpusRecord = ApiResponse<typeof api, "corpusTopic">["records"][number];
export type CorpusSource = ApiResponse<typeof api, "corpusTopic">["sources"][number];

const TOPIC_LABELS: Record<string, string> = {
  hypertension: "Hypertension",
  diabetes: "Type 2 diabetes",
  lipids: "Lipids & statins",
  atrial_fibrillation: "Atrial fibrillation",
  dose_conversion: "Dose conversions",
  immunisation: "Immunisation",
  cancer_screening: "Cancer screening",
  contraception: "Contraception",
  copd: "COPD",
  hiv_prep: "HIV PrEP",
  gerd_dyspepsia: "GERD / dyspepsia",
  paediatric_fever_urti: "Paediatric fever / URTI",
  benign_prostatic_hyperplasia: "BPH / LUTS",
  ischaemic_heart_disease: "Ischaemic heart disease",
  chronic_kidney_disease: "Chronic kidney disease",
  sexually_transmitted_infections: "Sexually transmitted infections",
};

export function topicLabel(topic: string): string {
  return (
    TOPIC_LABELS[topic] ??
    topic.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase())
  );
}

export function scenarioLabel(scenario: string): string {
  if (scenario === "general") return "General";
  return scenario
    .replace(/[-_]/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .replace(/\bCkd\b/g, "CKD")
    .replace(/\bCvd\b/g, "CVD")
    .replace(/\bHf\b/g, "HF")
    .replace(/\bBp\b/g, "BP");
}

/** Scenarios where general records must not silently apply. */
export const DO_NOT_INHERIT = new Set([
  "pregnancy",
  "valvular",
  "valvular-af",
  "paediatric",
  "children",
]);

export interface ScenarioView {
  scenarioRecords: CorpusRecord[];
  generalRecords: CorpusRecord[];
  /** General records from a source that has a scenario record for
   * the same key: overridden in this scenario. */
  overriddenIds: Set<string>;
  abstain: boolean;
}

export function scenarioView(
  records: CorpusRecord[],
  scenario: string,
): ScenarioView {
  if (scenario === "general") {
    return {
      scenarioRecords: records.filter((r) => r.scenario === "general"),
      generalRecords: [],
      overriddenIds: new Set(),
      abstain: false,
    };
  }
  const scenarioRecords = records.filter((r) => r.scenario === scenario);
  const abstain =
    DO_NOT_INHERIT.has(scenario) &&
    !scenarioRecords.some((r) => r.type === "recommendation");
  const scenarioKeys = new Map<string, Set<string>>();
  for (const r of scenarioRecords) {
    const set = scenarioKeys.get(r.sourceId) ?? new Set();
    set.add(r.key.replace(/\.[^.]+$/, ""));
    scenarioKeys.set(r.sourceId, set);
  }
  const overriddenIds = new Set<string>();
  const generalRecords = records.filter((r) => r.scenario === "general");
  for (const r of generalRecords) {
    const base = r.key.replace(/\.[^.]+$/, "");
    if (scenarioKeys.get(r.sourceId)?.has(base)) overriddenIds.add(r.id);
  }
  return { scenarioRecords, generalRecords, overriddenIds, abstain };
}

/** Key points: flagged records first, then hierarchy/rank order,
 * one per key, capped at one phone screen. */
export function keyPoints(
  records: CorpusRecord[],
  scenario: string,
  cap = 6,
): CorpusRecord[] {
  const view = scenarioView(records, scenario);
  if (view.abstain) return [];
  const pool = [
    ...view.scenarioRecords,
    ...view.generalRecords.filter((r) => !view.overriddenIds.has(r.id)),
  ].filter((r) => r.type === "recommendation" || r.type === "abstention");
  const sorted = [...pool].sort(
    (a, b) =>
      Number(b.keyPoint) - Number(a.keyPoint) ||
      a.hierarchy - b.hierarchy ||
      b.rank - a.rank,
  );
  const seen = new Set<string>();
  const out: CorpusRecord[] = [];
  for (const r of sorted) {
    if (seen.has(r.key)) continue;
    seen.add(r.key);
    out.push(r);
    if (out.length >= cap) break;
  }
  return out;
}

export interface ScoreBand {
  min: number;
  max: number;
  label?: string;
  action?: string;
  accuracy?: { note?: string } | null;
}

export function bandForTotal(
  bands: ScoreBand[],
  total: number,
): ScoreBand | null {
  return bands.find((b) => total >= b.min && total <= b.max) ?? null;
}

export function typedRows(
  typed: Record<string, unknown>,
): [string, string][] {
  return Object.entries(typed)
    .filter(([, v]) => v !== null && v !== undefined && v !== "" &&
      !(Array.isArray(v) && v.length === 0))
    .map(([k, v]) => [
      k.replace(/_/g, " "),
      Array.isArray(v)
        ? v.map((x) =>
            typeof x === "object" ? JSON.stringify(x) : String(x),
          ).join("; ")
        : typeof v === "object"
          ? JSON.stringify(v)
          : String(v),
    ]);
}
