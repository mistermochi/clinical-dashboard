-- Evidence corpus moved to build-time static pages (2026-12-24):
-- JSONL in git compiles to /corpus/*.json during npm run build,
-- so the D1 corpus tables from 0005 are no longer read or seeded.
-- Dropping them is safe: they only ever held a derived copy of
-- evidence-corpus/*.jsonl (production was never seeded).
DROP TABLE IF EXISTS ev_records;
DROP TABLE IF EXISTS ev_scores;
DROP TABLE IF EXISTS ev_sources;
DROP TABLE IF EXISTS ev_corpus_meta;
