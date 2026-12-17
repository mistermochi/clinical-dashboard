-- Evidence automation Phase 2: ingested documents (spec 2026-12-17).
CREATE TABLE documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  inbox_id INTEGER REFERENCES evidence_inbox(id),
  title TEXT NOT NULL,
  issuer TEXT,
  year INTEGER,
  doi TEXT,
  source_url TEXT,
  r2_key TEXT,
  sha256 TEXT,
  page_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'parsed',
  failure TEXT,
  supersedes TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE doc_sections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id INTEGER NOT NULL REFERENCES documents(id),
  ord INTEGER NOT NULL,
  heading TEXT NOT NULL,
  page_start INTEGER NOT NULL,
  page_end INTEGER NOT NULL,
  text_r2_key TEXT,
  char_count INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_doc_sections_doc ON doc_sections(document_id, ord);
