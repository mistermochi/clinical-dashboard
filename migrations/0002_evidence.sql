-- Evidence automation Phase 0+1: surveillance inbox (spec 2026-12-17).
CREATE TABLE watch_sources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  label TEXT NOT NULL,
  url_or_query TEXT NOT NULL,
  hierarchy_tier TEXT NOT NULL,
  cadence TEXT NOT NULL DEFAULT 'weekly',
  last_checked_at INTEGER,
  etag TEXT,
  last_seen_hash TEXT,
  UNIQUE(kind, url_or_query)
);
CREATE TABLE evidence_inbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_id INTEGER REFERENCES watch_sources(id),
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  doi TEXT,
  published_at TEXT,
  detected_at INTEGER NOT NULL,
  dedupe_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'new',
  matched_note_slugs TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}',
  state TEXT NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0,
  next_run_at INTEGER,
  last_error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '{}'
);
-- Endo pilot seed (spec open decision 6, recommended scope) + global issuers.
INSERT OR IGNORE INTO watch_sources (kind,label,url_or_query,hierarchy_tier) VALUES
 ('pubmed-query','Diabetes guidelines','(diabetes mellitus) AND (guideline[pt] OR consensus[pt])','global'),
 ('pubmed-query','Thyroid guidelines','(thyroid diseases) AND (guideline[pt] OR consensus[pt])','global'),
 ('pubmed-query','Osteoporosis guidelines','osteoporosis AND (guideline[pt] OR consensus[pt])','global'),
 ('pubmed-query','Obesity guidelines','obesity AND (guideline[pt] OR consensus[pt])','global'),
 ('pubmed-query','Adrenal guidelines','adrenal insufficiency AND (guideline[pt] OR consensus[pt])','global'),
 ('pubmed-query','CKD anemia guidelines','(anemia AND chronic kidney disease) AND (guideline[pt] OR consensus[pt])','global'),
 ('registry','KDIGO','https://kdigo.org/guidelines/','global'),
 ('registry','NICE','https://www.nice.org.uk/guidance','uk-us'),
 ('registry','RACGP','https://www.racgp.org.au/clinical-resources/clinical-guidelines','aus'),
 ('registry','MAGICapp','https://app.magicapp.org/','global');
