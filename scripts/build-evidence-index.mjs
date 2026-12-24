#!/usr/bin/env node
/** Regenerate evidence-corpus/index/*.jsonl from the JSONL corpus. */
import fs from "node:fs";
import path from "node:path";
import { CORPUS_DIR, loadCorpus, buildIndexes } from "./evidence-corpus-lib.mjs";

const corpus = loadCorpus();
fs.mkdirSync(path.join(CORPUS_DIR, "index"), { recursive: true });
for (const [name, rows] of Object.entries(buildIndexes(corpus))) {
  fs.writeFileSync(
    path.join(CORPUS_DIR, "index", name),
    rows.map((r) => JSON.stringify(r)).join("\n") + "\n",
  );
  console.log(`index/${name}: ${rows.length} lines`);
}
