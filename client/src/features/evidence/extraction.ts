/* Phase 3 recommendation extraction (spec 2026-12-17 §6).
 * Deterministic first: labelled Recommendation / Practice Point
 * statements with grades. LLM assist only structures population +
 * thresholds, and every row must pass the verbatim-quote gate:
 * the quote, normalised, must string-match the source text. */
import type { DocSection } from "./sectioning";

export interface Threshold {
  marker: string;
  op: string;
  value: number;
  unit: string;
  context?: string;
}

export interface ExtractedRecommendation {
  kind: "graded" | "practice-point";
  label: string;
  chapter: string;
  statement: string;
  grade: string | null;
  population: string | null;
  thresholds: Threshold[];
  quote: string;
  page: number;
  sectionOrd: number;
  sectionHeading: string;
  method: "deterministic" | "llm";
  confidence: "high" | "medium" | "verify";
}

export interface ExtractionResult {
  rows: ExtractedRecommendation[];
  graded: number;
  practicePoints: number;
  rejected: { label: string; reason: string }[];
  duplicatesSkipped: number;
}

/** Normalise PDF extraction artefacts for matching/display. */
export function normalizeText(s: string): string {
  return s
    .replace(/ﬁ/g, "fi")
    .replace(/ﬂ/g, "fl")
    .replace(/ﬀ/g, "ff")
    .replace(/ﬃ/g, "ffi")
    .replace(/ﬄ/g, "ffl")
    .replace(/\bde fi ciency\b/gi, "deficiency")
    .replace(/\bef fi cacy\b/gi, "efficacy")
    .replace(/\bde fi nition\b/gi, "definition")
    .replace(/£/g, "≤")
    .replace(/‡/g, "≥")
    .replace(/(\d)\s*m\s*g\/l/g, "$1 μg/l")
    .replace(/(\w)-\n(\w)/g, "$1$2")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeForMatch(s: string): string {
  return normalizeText(s)
    .toLowerCase()
    .replace(/[^a-z0-9≤≥<>%./]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Anti-hallucination gate: quote must appear in source text. */
export function quoteMatches(quote: string, source: string): boolean {
  const q = normalizeForMatch(quote);
  if (q.length < 20) return false;
  return normalizeForMatch(source).includes(q);
}

const LABEL_RE =
  /\b(Recommendation|Practice Point)\s+(\d+(?:\.\d+){1,3})\s*:|\bRECOMMENDATION\s+(\d{1,3})\b/g;

const CUT_RE =
  /\n\s*(?:Table|Figure)\s+\d+\s*\|[\s\S]*$|\n\s*Chapter\s+\d+[:.][\s\S]*$|\n\s*S\d+\s+Kidney International[\s\S]*$|\n\s*Kidney International\s+\(2026\)[\s\S]*$/;

function cleanStatement(raw: string): string {
  let s = raw.replace(CUT_RE, "");
  // Footer / running-head lines that survive sectioning.
  s = s
    .split("\n")
    .filter(
      (l) =>
        !/www\.kidney-international\.org/i.test(l) &&
        !/^\s*S\d+\s+Kidney International/i.test(l) &&
        !/^\s*Kidney International\s+\(2026\)/i.test(l),
    )
    .join("\n");
  return normalizeText(s)
    .replace(/^\s*[•\u000f]\s*/g, "")
    .trim();
}

const THRESHOLD_RE =
  /\b(ferritin|TSAT|transferrin saturation|Hb|hemoglobin|haemoglobin|MCV|eGFR)\b[^.;:]{0,24}?(≤|≥|<|>|=)\s*(\d+(?:\.\d+)?)\s*(ng\/ml|μg\/l|%|g\/dl|g\/l|fl|ml\/min(?:\/1\.73\s*m2)?)?/gi;

export function extractThresholds(statement: string): Threshold[] {
  const out: Threshold[] = [];
  const seen = new Set<string>();
  for (const m of statement.matchAll(THRESHOLD_RE)) {
    const markerRaw = (m[1] ?? "").toLowerCase();
    const marker =
      markerRaw === "transferrin saturation"
        ? "TSAT"
        : markerRaw === "tsat"
          ? "TSAT"
          : markerRaw === "hb" || markerRaw.startsWith("h")
            ? "Hb"
            : markerRaw === "mcv"
              ? "MCV"
              : markerRaw === "egfr"
                ? "eGFR"
                : "ferritin";
    const t: Threshold = {
      marker,
      op: m[2] ?? "",
      value: Number(m[3]),
      unit: (m[4] ?? "").replace(/\s+/g, ""),
    };
    const key = `${t.marker}${t.op}${t.value}${t.unit}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(t);
    }
  }
  return out;
}

function populationOf(statement: string): string | null {
  const m = statement.match(/^In (people|patients|adults|children)\b[^,;:]{0,140}/i);
  return m ? m[0].trim() : null;
}

function pageAt(section: DocSection, index: number): number {
  // Page markers inserted at ingestion: [[page:N]]
  const before = section.text.slice(0, index);
  const markers = [...before.matchAll(/\[\[page:(\d+)\]\]/g)];
  const last = markers[markers.length - 1];
  if (last) return Number(last[1]);
  // Legacy sections without markers: proportional estimate.
  const span = Math.max(0, section.pageEnd - section.pageStart);
  const frac = section.text.length ? index / section.text.length : 0;
  return section.pageStart + Math.round(frac * span);
}

const FRONT_MATTER =
  /executive committee|work group|nomenclature|conversion factors|supplementary material|methods committee|front matter/i;

/**
 * Extract labelled statements from ingested sections.
 * Earliest occurrence wins (summary-of-recommendations precedes the
 * chapters, which repeat the same statements); later duplicates and
 * front-matter mentions are skipped.
 */
export function extractRecommendations(
  sections: DocSection[],
): ExtractionResult {
  const rows: ExtractedRecommendation[] = [];
  const rejected: { label: string; reason: string }[] = [];
  const seen = new Set<string>();
  let duplicatesSkipped = 0;

  sections.forEach((section, sectionOrd) => {
    if (FRONT_MATTER.test(section.heading)) return;
    const matches = [...section.text.matchAll(LABEL_RE)];
    const strengths = [...section.text.matchAll(
      /(Strong|Weak) recommendation,\s*(high|moderate|low|very low)-quality evidence\.?/gi,
    )];
    const claimedStrength = new Set<number>();
    matches.forEach((m, i) => {
      const kind = m[1] === "Practice Point" ? "practice-point" : "graded";
      const label = m[2] ?? m[3] ?? "";
      const key = `${kind}:${label}`;
      if (seen.has(key)) {
        duplicatesSkipped++;
        return;
      }
      const start = (m.index ?? 0) + m[0].length;
      const end =
        i + 1 < matches.length
          ? (matches[i + 1]?.index ?? section.text.length)
          : section.text.length;
      let rawStmt = section.text.slice(start, end);
      // Strength line may be displaced by two-column layout: claim the
      // first unclaimed one after this label (in document order).
      const sIdx = strengths.findIndex(
        (s, si) => !claimedStrength.has(si) && (s.index ?? 0) > (m.index ?? 0),
      );
      const strength = sIdx >= 0 ? strengths[sIdx] : undefined;
      if (sIdx >= 0) claimedStrength.add(sIdx);
      const strengthInSlice = rawStmt.match(
        /(Strong|Weak) recommendation,\s*(high|moderate|low|very low)-quality evidence\.?/i,
      );
      if (strengthInSlice?.index !== undefined)
        rawStmt = rawStmt.slice(0, strengthInSlice.index);
      rawStmt = rawStmt.split(/\n\s*Technical remarks\b/i)[0] ?? rawStmt;
      const statement = cleanStatement(rawStmt);
      if (statement.length < 25) {
        rejected.push({ label, reason: "statement too short" });
        return;
      }
      // Quote = first sentence-ish chunk, verbatim from source.
      const quote = statement.slice(0, 220).trim();
      if (!quoteMatches(quote, section.text)) {
        rejected.push({ label, reason: "quote gate: not in source" });
        return;
      }
      seen.add(key);
      const grade =
        statement.match(/\(\s*([12][A-D])\s*\)/)?.[1] ??
        (strength ? `${strength[1]} recommendation, ${strength[2]}-quality evidence` : null);
      rows.push({
        kind,
        label,
        chapter: label.split(".")[0] ?? "",
        statement,
        grade: kind === "graded" ? grade : null,
        population: populationOf(statement),
        thresholds: extractThresholds(statement),
        quote,
        page: pageAt(section, m.index ?? 0),
        sectionOrd,
        sectionHeading: section.heading,
        method: "deterministic",
        confidence: "high",
      });
    });
  });

  rows.sort((a, b) =>
    a.label.localeCompare(b.label, undefined, { numeric: true }),
  );
  return {
    rows,
    graded: rows.filter((r) => r.kind === "graded").length,
    practicePoints: rows.filter((r) => r.kind === "practice-point").length,
    rejected,
    duplicatesSkipped,
  };
}

/* ---------- LLM structured-field assist (quote-gated) ---------- */

export interface LlmFields {
  label: string;
  population?: string | null;
  thresholds?: Threshold[];
  quote?: string;
}

export function buildLlmPrompt(rows: ExtractedRecommendation[]): string {
  const items = rows.map((r) => ({
    label: `${r.kind}:${r.label}`,
    kind: r.kind,
    statement: r.statement.slice(0, 900),
  }));
  return [
    "For each guideline statement below, extract structured fields.",
    'Reply ONLY with a JSON array: [{"label":"2.1","population":"...","thresholds":[{"marker":"ferritin","op":"<=","value":500,"unit":"ng/ml","context":"HD"}],"quote":"verbatim substring of the statement"}].',
    "Rules: quote MUST be copied verbatim from the statement. Thresholds only if explicitly stated with numbers; otherwise []. Population short phrase or null. No invented values. No patient data.",
    JSON.stringify(items),
  ].join("\n");
}

export function parseLlmFields(text: string): LlmFields[] {
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  if (start < 0 || end <= start) return [];
  try {
    const parsed = JSON.parse(text.slice(start, end + 1)) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (x): x is LlmFields =>
        !!x && typeof x === "object" && typeof (x as LlmFields).label === "string",
    );
  } catch {
    return [];
  }
}

/**
 * Merge LLM fields into deterministic rows. A row's LLM fields are
 * accepted only if its quote string-matches the statement; otherwise
 * the deterministic fields stand and the rejection is counted.
 */
export function applyLlmFields(
  rows: ExtractedRecommendation[],
  fields: LlmFields[],
): { rows: ExtractedRecommendation[]; accepted: number; rejected: number } {
  const byLabel = new Map(fields.map((f) => [f.label, f]));
  let accepted = 0;
  let rejected = 0;
  const out = rows.map((r) => {
    const f = byLabel.get(`${r.kind}:${r.label}`) ?? byLabel.get(r.label);
    if (!f) return r;
    if (!f.quote || !quoteMatches(f.quote, r.statement)) {
      rejected++;
      return r;
    }
    accepted++;
    const thresholds = (f.thresholds ?? []).filter(
      (t) =>
        t &&
        typeof t.marker === "string" &&
        typeof t.value === "number" &&
        // threshold value must literally appear in the statement
        r.statement.includes(String(t.value)),
    );
    return {
      ...r,
      population: f.population?.trim() || r.population,
      thresholds: thresholds.length ? thresholds : r.thresholds,
      method: "llm" as const,
      confidence: "verify" as const,
    };
  });
  return { rows: out, accepted, rejected };
}
