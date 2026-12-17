-- Evidence automation Phase 3: extracted recommendations (spec 2026-12-17).
CREATE TABLE recommendations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id INTEGER NOT NULL REFERENCES documents(id),
  kind TEXT NOT NULL,
  label TEXT NOT NULL,
  chapter TEXT,
  statement TEXT NOT NULL,
  grade TEXT,
  population TEXT,
  thresholds TEXT NOT NULL DEFAULT '[]',
  quote TEXT NOT NULL,
  page INTEGER NOT NULL DEFAULT 0,
  section_id INTEGER REFERENCES doc_sections(id),
  section_heading TEXT,
  extraction_method TEXT NOT NULL DEFAULT 'deterministic',
  confidence TEXT NOT NULL DEFAULT 'high',
  status TEXT NOT NULL DEFAULT 'extracted',
  created_at INTEGER NOT NULL,
  UNIQUE(document_id, kind, label)
);
CREATE INDEX idx_recommendations_doc ON recommendations(document_id, chapter, label);
