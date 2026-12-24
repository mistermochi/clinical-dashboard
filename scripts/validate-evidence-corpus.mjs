#!/usr/bin/env node
/** Validate the JSONL evidence corpus. Governance enforcement:
 * a record using an action/type/scenario/metric not declared in
 * evidence-corpus/registries.json is rejected — declare it there
 * in the same PR so the addition is reviewable. Same key from
 * different sources is intended (comparison); duplicate ids and
 * exact duplicate lines are errors. */
import fs from "node:fs";
import path from "node:path";
import {
  CORPUS_DIR, loadCorpus, readJsonl, recordSortKey, buildIndexes,
} from "./evidence-corpus-lib.mjs";

const errors = [];
const err = (m) => errors.push(m);
const corpus = loadCorpus();
const { meta, registries } = corpus;

if (!meta.version) err("meta.json: missing version");
const counts = {
  records: corpus.records.length,
  sources: corpus.sources.length,
  scores: corpus.scores.length,
  topics: corpus.topicFiles.length,
};
for (const [k, v] of Object.entries(counts)) {
  if (meta.counts?.[k] !== v) err(`meta.json counts.${k}=${meta.counts?.[k]} != actual ${v}`);
}

const sourceIds = new Set();
for (const s of corpus.sources) {
  if (!s.id || !s.title) err(`sources.jsonl: source missing id/title: ${JSON.stringify(s).slice(0, 80)}`);
  if (sourceIds.has(s.id)) err(`sources.jsonl: duplicate source id ${s.id}`);
  sourceIds.add(s.id);
}
const scoreIds = new Set();
for (const s of corpus.scores) {
  if (!s.score_id || !s.name) err(`scores.jsonl: score missing score_id/name`);
  if (scoreIds.has(s.score_id)) err(`scores.jsonl: duplicate score id ${s.score_id}`);
  scoreIds.add(s.score_id);
}

const actions = new Set(registries.actions);
const types = new Set(registries.types);
const metrics = new Set(registries.metrics);
const ids = new Set();
const lines = new Set();

for (const f of corpus.topicFiles) {
  const topic = f.replace(/\.jsonl$/, "");
  const rows = readJsonl(path.join(CORPUS_DIR, "topics", f));
  const declaredScenarios = new Set(registries.scenariosByTopic[topic] ?? []);
  if (!registries.scenariosByTopic[topic]) err(`${f}: topic not declared in registries.scenariosByTopic`);
  let prev = "";
  for (const r of rows) {
    const at = `${f} ${r.id ?? "?"}`;
    for (const field of ["id", "topic", "type", "scenario", "key", "claim", "sourceId"]) {
      if (!r[field]) err(`${at}: missing ${field}`);
    }
    if (r.topic !== topic) err(`${at}: topic ${r.topic} != file topic ${topic}`);
    if (ids.has(r.id)) err(`${at}: duplicate record id`);
    ids.add(r.id);
    const line = JSON.stringify(r);
    if (lines.has(line)) err(`${at}: exact duplicate record`);
    lines.add(line);
    if (!sourceIds.has(r.sourceId)) err(`${at}: unknown sourceId ${r.sourceId}`);
    if (!types.has(r.type)) err(`${at}: undeclared type "${r.type}" — declare in registries.json`);
    if (r.action && !actions.has(r.action)) err(`${at}: undeclared action "${r.action}" — declare in registries.json`);
    if (r.metric && !metrics.has(r.metric)) err(`${at}: undeclared metric "${r.metric}" — declare in registries.json`);
    if (!declaredScenarios.has(r.scenario)) {
      err(`${at}: undeclared scenario "${r.scenario}" for ${topic} — declare in registries.json`);
    }
    const sk = recordSortKey(r);
    if (sk < prev) err(`${at}: out of sort order (key, sourceId, id)`);
    prev = sk;
  }
}

// Generated indexes must be current.
for (const [name, rows] of Object.entries(buildIndexes(corpus))) {
  const file = path.join(CORPUS_DIR, "index", name);
  const expected = rows.map((r) => JSON.stringify(r)).join("\n") + "\n";
  if (!fs.existsSync(file) || fs.readFileSync(file, "utf8") !== expected) {
    err(`index/${name} stale — run npm run corpus:index`);
  }
}

if (errors.length) {
  console.error(`Evidence corpus INVALID (${errors.length}):`);
  for (const e of errors.slice(0, 50)) console.error(" -", e);
  process.exit(1);
}
console.log(
  `Evidence corpus OK: ${counts.records} records, ${counts.topics} topics, ` +
  `${counts.sources} sources, ${counts.scores} scores (version ${meta.version})`,
);
