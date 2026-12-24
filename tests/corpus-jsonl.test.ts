/** JSONL corpus on disk: counts, governance, generated indexes. */
import { loadCorpus, buildIndexes, readJsonl } from "../scripts/evidence-corpus-lib.mjs";
import { describe, expect, test } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { findConflicts } from "../src/actions/corpus";

const corpus = loadCorpus();

describe("evidence corpus JSONL", () => {
  test("meta counts match files, no corpus.json blob", () => {
    expect(fs.existsSync("evidence-corpus/corpus.json")).toBe(false);
    expect(corpus.records).toHaveLength(corpus.meta.counts.records);
    expect(corpus.sources).toHaveLength(corpus.meta.counts.sources);
    expect(corpus.scores).toHaveLength(corpus.meta.counts.scores);
    expect(corpus.topicFiles).toHaveLength(corpus.meta.counts.topics);
    expect(new Set(corpus.records.map((r: { id: string }) => r.id)).size)
      .toBe(corpus.records.length);
  });

  test("every record uses declared vocabulary and a known source", () => {
    const { registries } = corpus;
    const sourceIds = new Set(corpus.sources.map((s: { id: string }) => s.id));
    for (const r of corpus.records) {
      expect(sourceIds.has(r.sourceId), r.id).toBe(true);
      expect(registries.types, r.id).toContain(r.type);
      if (r.action) expect(registries.actions, r.id).toContain(r.action);
      if (r.metric) expect(registries.metrics, r.id).toContain(r.metric);
      expect(registries.scenariosByTopic[r.topic], r.id).toContain(r.scenario);
    }
  });

  test("generated indexes are current and conflicts agree with API logic", () => {
    for (const [name, rows] of Object.entries(buildIndexes(corpus))) {
      const onDisk = readJsonl(path.join("evidence-corpus/index", name));
      expect(onDisk).toEqual(rows);
    }
    const apiKeys = findConflicts(corpus.records).map((c) => c.key).sort();
    const indexKeys = readJsonl("evidence-corpus/index/conflicts.jsonl")
      .map((c: { key: string }) => c.key).sort();
    expect(indexKeys).toEqual(apiKeys);
  });
});
