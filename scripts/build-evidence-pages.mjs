#!/usr/bin/env node
/** Build-time evidence pages: JSONL corpus -> static JSON.
 *
 * The corpus is read-only and versioned in git, so it ships as
 * static assets generated during `npm run build` instead of rows
 * seeded into D1. Output (gitignored, copied to dist/ by Vite):
 *   client/public/corpus/index.json          topic index + counts
 *   client/public/corpus/topics/<topic>.json records+sources+conflicts
 *   client/public/corpus/sources.json        source index
 *   client/public/corpus/sources/<id>.json   one guideline/paper page
 *   client/public/corpus/scores.json         score calculators
 *   client/public/corpus/search.json         all records (lazy: only
 *                                            fetched on first search)
 * Validation (governance, counts, sort order, stale indexes) runs
 * first and fails the build on any error. */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadCorpus, findConflicts } from "./evidence-corpus-lib.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DEFAULT_OUT = path.join(ROOT, "client/public/corpus");

const byRank = (a, b) =>
  a.hierarchy - b.hierarchy || b.rank - a.rank || (b.year ?? 0) - (a.year ?? 0);

const recordOut = (r) => ({
  ...r,
  action: r.action ?? null,
  metric: r.metric ?? null,
  jurisdiction: r.jurisdiction ?? null,
  year: r.year ?? null,
});

const sourceOut = (s) => ({
  id: s.id,
  title: s.title,
  year: s.year ?? null,
  jurisdiction: s.jurisdiction ?? null,
  url: s.url ?? null,
  access: s.access ?? null,
  note: s.note ?? null,
  hierarchy: s.hierarchy,
});

export function buildEvidencePages(outDir = DEFAULT_OUT, corpus = loadCorpus()) {
  const records = corpus.records.map(recordOut);
  const sources = corpus.sources.map(sourceOut);
  const sourceById = new Map(sources.map((s) => [s.id, s]));

  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(outDir, "topics"), { recursive: true });
  fs.mkdirSync(path.join(outDir, "sources"), { recursive: true });
  const write = (rel, data) =>
    fs.writeFileSync(path.join(outDir, rel), JSON.stringify(data));

  const byTopic = new Map();
  const bySource = new Map();
  for (const r of records) {
    if (!byTopic.has(r.topic)) byTopic.set(r.topic, []);
    byTopic.get(r.topic).push(r);
    if (!bySource.has(r.sourceId)) bySource.set(r.sourceId, []);
    bySource.get(r.sourceId).push(r);
  }

  const topics = [...byTopic.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([topic, recs]) => {
      const sorted = [...recs].sort(byRank);
      const topicSources = [...new Set(sorted.map((r) => r.sourceId))]
        .map((id) => sourceById.get(id))
        .filter(Boolean)
        .sort((a, b) => a.hierarchy - b.hierarchy || (b.year ?? 0) - (a.year ?? 0));
      write(`topics/${topic}.json`, {
        topic,
        records: sorted,
        sources: topicSources,
        conflicts: findConflicts(sorted).map(({ key, recordIds }) => ({
          key,
          recordIds,
        })),
      });
      return {
        topic,
        records: recs.length,
        sources: topicSources.length,
        scenarios: new Set(recs.map((r) => r.scenario)).size,
        hkRecords: recs.filter((r) => r.hierarchy === 0).length,
      };
    });

  const sourceIndex = sources
    .map((s) => ({ ...s, records: bySource.get(s.id)?.length ?? 0 }))
    .sort(
      (a, b) =>
        a.hierarchy - b.hierarchy ||
        (b.year ?? 0) - (a.year ?? 0) ||
        a.title.localeCompare(b.title),
    );
  write("sources.json", { sources: sourceIndex });
  for (const s of sources) {
    const recs = [...(bySource.get(s.id) ?? [])].sort(
      (a, b) => a.topic.localeCompare(b.topic) || byRank(a, b),
    );
    write(`sources/${s.id}.json`, { source: s, records: recs });
  }

  write("scores.json", {
    scores: [...corpus.scores]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((s) => ({
        id: s.score_id,
        name: s.name,
        topic: s.topic ?? null,
        payload: s,
      })),
  });

  write("search.json", {
    records: [...records].sort(byRank),
    sources,
  });

  const index = {
    version: corpus.version,
    recordCount: records.length,
    sourceCount: sources.length,
    scoreCount: corpus.scores.length,
    topics,
  };
  write("index.json", index);
  return index;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  execFileSync(
    process.execPath,
    [path.join(ROOT, "scripts/validate-evidence-corpus.mjs")],
    { stdio: "inherit", cwd: ROOT },
  );
  const index = buildEvidencePages();
  console.log(
    `Evidence pages built: ${index.recordCount} records, ` +
      `${index.topics.length} topics, ${index.sourceCount} sources, ` +
      `${index.scoreCount} scores -> client/public/corpus/`,
  );
}
