-- Evidence corpus (evidence API v1, 2026-12-24): recommendation
-- records keyed {topic}.{action}.{metric}.{scenario}, typed records
-- (schedule/programme/matrix_cell/dose_conversion/trigger_set/
-- ordinal/risk_table/menu/abstention) and diagnostic scores.
-- Seeded from evidence-corpus/topics/*.jsonl (JSONL corpus) by
-- scripts/seed-evidence-corpus.mjs (idempotent, versioned in
-- ev_corpus_meta). Payload JSON carries thresholds/typed fields,
-- strength/certainty, rationale and quote-gated provenance.
CREATE TABLE ev_sources (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  year INTEGER,
  jurisdiction TEXT,
  url TEXT,
  access TEXT,
  note TEXT,
  hierarchy INTEGER NOT NULL DEFAULT 5
);
CREATE TABLE ev_records (
  id TEXT PRIMARY KEY,
  topic TEXT NOT NULL,
  record_type TEXT NOT NULL DEFAULT 'recommendation',
  action TEXT,
  scenario TEXT NOT NULL DEFAULT 'general',
  metric TEXT,
  rec_key TEXT NOT NULL,
  claim TEXT NOT NULL,
  source_id TEXT NOT NULL REFERENCES ev_sources(id),
  jurisdiction TEXT,
  source_year INTEGER,
  hierarchy INTEGER NOT NULL DEFAULT 5,
  rank_score REAL NOT NULL DEFAULT 0,
  key_point INTEGER NOT NULL DEFAULT 0,
  payload TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX idx_ev_records_topic ON ev_records(topic, scenario, rank_score DESC);
CREATE INDEX idx_ev_records_key ON ev_records(rec_key);
CREATE INDEX idx_ev_records_source ON ev_records(source_id);
CREATE INDEX idx_ev_records_type ON ev_records(record_type, topic);
CREATE TABLE ev_scores (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  topic TEXT,
  payload TEXT NOT NULL
);
CREATE TABLE ev_corpus_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
