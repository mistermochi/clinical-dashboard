-- Clinical Dashboard D1 schema.
-- Consolidated final state of the Muse space's drizzle migrations
-- 0002 + 0003 (notes incl. aliases, uncertainties incl. kind).
-- Timestamps are epoch milliseconds.

CREATE TABLE notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  specialty TEXT NOT NULL,
  volatility TEXT NOT NULL,
  depth TEXT NOT NULL,
  status TEXT NOT NULL,
  review_due TEXT NOT NULL,
  batch_due TEXT NOT NULL,
  evidence_last_checked TEXT,
  evidence_sources TEXT NOT NULL DEFAULT '[]',
  keywords TEXT NOT NULL DEFAULT '',
  aliases TEXT NOT NULL DEFAULT '[]',
  excerpt TEXT NOT NULL DEFAULT '[]',
  summary TEXT NOT NULL DEFAULT '[]',
  repo_path TEXT NOT NULL,
  outcome TEXT,
  outcome_at INTEGER,
  updated_at INTEGER NOT NULL
);

CREATE TABLE flags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  note_id INTEGER NOT NULL REFERENCES notes(id),
  reason TEXT NOT NULL,
  source TEXT NOT NULL,
  flagged_on TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending_verification',
  decided_at INTEGER
);

CREATE TABLE uncertainties (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  note_id INTEGER REFERENCES notes(id),
  kind TEXT NOT NULL DEFAULT 'uncertainty',
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  note_id INTEGER REFERENCES notes(id),
  note_slug TEXT NOT NULL,
  note_title TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  synced_at INTEGER
);

CREATE TABLE sync_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  last_synced_at INTEGER,
  last_refresh_at INTEGER
);

INSERT INTO sync_state (id) VALUES (1);
