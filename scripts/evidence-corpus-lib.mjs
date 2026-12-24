/** Shared loader for the JSONL evidence corpus.
 *
 * Layout (source of truth, GitHub-indexable, one record per line):
 *   evidence-corpus/meta.json            version + counts
 *   evidence-corpus/topics/<topic>.jsonl records, sorted key/source/id
 *   evidence-corpus/sources.jsonl        one source per line
 *   evidence-corpus/scores.jsonl         one score per line
 *   evidence-corpus/registries.json      declared actions/types/
 *                                        scenarios-per-topic/metrics
 *   evidence-corpus/index/*.jsonl        generated, do not hand-edit
 */
import fs from "node:fs";
import path from "node:path";

export const CORPUS_DIR = path.resolve("evidence-corpus");

export function readJsonl(file) {
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter((l) => l.trim())
    .map((l, i) => {
      try {
        return JSON.parse(l);
      } catch (e) {
        throw new Error(`${file}:${i + 1}: invalid JSON: ${e.message}`);
      }
    });
}

export function loadCorpus(dir = CORPUS_DIR) {
  const meta = JSON.parse(fs.readFileSync(path.join(dir, "meta.json"), "utf8"));
  const topicsDir = path.join(dir, "topics");
  const topicFiles = fs
    .readdirSync(topicsDir)
    .filter((f) => f.endsWith(".jsonl"))
    .sort();
  const records = [];
  for (const f of topicFiles) {
    records.push(...readJsonl(path.join(topicsDir, f)));
  }
  return {
    meta,
    version: meta.version,
    topicFiles,
    records,
    sources: readJsonl(path.join(dir, "sources.jsonl")),
    scores: readJsonl(path.join(dir, "scores.jsonl")),
    registries: JSON.parse(
      fs.readFileSync(path.join(dir, "registries.json"), "utf8"),
    ),
  };
}

export const recordSortKey = (r) => `${r.key}\0${r.sourceId}\0${r.id}`;

/** Conflicts: same key, different sources, differing structured
 * thresholds; summary/abstract provenance excluded. Mirrors
 * findConflicts in src/actions/corpus.ts. */
export function findConflicts(records) {
  const sig = (payload) => {
    const th = payload?.thresholds;
    if (!Array.isArray(th) || th.length === 0) return null;
    return th
      .map((t) => `${t.metric ?? ""}${t.comparator ?? t.op ?? ""}${t.value ?? ""}${t.unit ?? ""}`)
      .sort()
      .join("|");
  };
  const byKey = new Map();
  for (const r of records) {
    if (r.type !== "recommendation") continue;
    const tier = String(r.payload?.provenance_tier ?? r.payload?.access_level ?? "");
    if (tier === "summary" || tier === "abstract") continue;
    const list = byKey.get(r.key) ?? [];
    list.push(r);
    byKey.set(r.key, list);
  }
  const out = [];
  for (const [key, list] of [...byKey.entries()].sort()) {
    if (new Set(list.map((r) => r.sourceId)).size < 2) continue;
    const sigs = new Set(list.map((r) => sig(r.payload)).filter(Boolean));
    if (sigs.size > 1) {
      out.push({
        key,
        recordIds: list.map((r) => r.id).sort(),
        sourceIds: [...new Set(list.map((r) => r.sourceId))].sort(),
        thresholdSigs: [...sigs].sort(),
      });
    }
  }
  return out;
}

export function buildIndexes(corpus) {
  const bySource = new Map();
  for (const r of corpus.records) {
    const e = bySource.get(r.sourceId) ?? { sourceId: r.sourceId, records: [], topics: new Set() };
    e.records.push(r.id);
    e.topics.add(r.topic);
    bySource.set(r.sourceId, e);
  }
  return {
    "by-source.jsonl": [...bySource.values()]
      .sort((a, b) => a.sourceId.localeCompare(b.sourceId))
      .map((e) => ({
        sourceId: e.sourceId,
        recordCount: e.records.length,
        topics: [...e.topics].sort(),
        recordIds: e.records.sort(),
      })),
    "conflicts.jsonl": findConflicts(corpus.records),
  };
}
