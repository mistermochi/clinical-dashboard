/** Build-time evidence pages: JSONL -> static JSON, no D1. */
import { buildEvidencePages } from "../scripts/build-evidence-pages.mjs";
import { loadCorpus, findConflicts } from "../scripts/evidence-corpus-lib.mjs";
import { describe, expect, test } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const corpus = loadCorpus();
const out = fs.mkdtempSync(path.join(os.tmpdir(), "corpus-pages-"));
const index = buildEvidencePages(out, corpus);
const read = (rel: string) => JSON.parse(fs.readFileSync(path.join(out, rel), "utf8"));

describe("evidence corpus build-time pages", () => {
  test("index counts match corpus", () => {
    expect(index.recordCount).toBe(corpus.meta.counts.records);
    expect(index.sourceCount).toBe(corpus.meta.counts.sources);
    expect(index.scoreCount).toBe(corpus.meta.counts.scores);
    expect(index.topics).toHaveLength(corpus.meta.counts.topics);
    expect(index.version).toBe(corpus.meta.version);
  });

  test("topic page: HK first, conflicts agree with lib logic", () => {
    const htn = read("topics/hypertension.json");
    expect(htn.records.length).toBeGreaterThan(0);
    expect(htn.records[0].hierarchy).toBe(0);
    const expected = findConflicts(htn.records).map((c: { key: string }) => c.key);
    expect(htn.conflicts.map((c: { key: string }) => c.key)).toEqual(expected);
    for (const r of htn.records) {
      expect(htn.sources.some((s: { id: string }) => s.id === r.sourceId)).toBe(true);
    }
  });

  test("every topic/source page exists and totals reconcile", () => {
    let total = 0;
    for (const t of index.topics) {
      const page = read(`topics/${t.topic}.json`);
      expect(page.records).toHaveLength(t.records);
      total += t.records;
    }
    expect(total).toBe(index.recordCount);
    const sources = read("sources.json").sources;
    expect(sources).toHaveLength(index.sourceCount);
    for (const s of sources) {
      expect(read(`sources/${s.id}.json`).records).toHaveLength(s.records);
    }
  });

  test("scores and search set are complete and rank-sorted", () => {
    expect(read("scores.json").scores).toHaveLength(index.scoreCount);
    const search = read("search.json");
    expect(search.records).toHaveLength(index.recordCount);
    const hier = search.records.map((r: { hierarchy: number }) => r.hierarchy);
    expect([...hier].sort((a: number, b: number) => a - b)).toEqual(hier);
  });
});
