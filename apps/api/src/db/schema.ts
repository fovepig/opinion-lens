export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS sources (
  name TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '',
  path TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  last_status TEXT,
  last_fetched_at TEXT,
  last_error TEXT
);

CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trigger TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'running',
  started_at TEXT NOT NULL,
  finished_at TEXT,
  ok_count INTEGER NOT NULL DEFAULT 0,
  error_count INTEGER NOT NULL DEFAULT 0,
  source_count INTEGER NOT NULL DEFAULT 0,
  item_count INTEGER NOT NULL DEFAULT 0,
  new_item_count INTEGER NOT NULL DEFAULT 0,
  hit_count INTEGER NOT NULL DEFAULT 0,
  new_hit_count INTEGER NOT NULL DEFAULT 0,
  error_text TEXT
);

CREATE TABLE IF NOT EXISTS source_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL,
  source TEXT NOT NULL,
  status TEXT NOT NULL,
  http_status INTEGER,
  latency_ms INTEGER,
  total INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  fetched_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_source_runs_run ON source_runs(run_id);
CREATE INDEX IF NOT EXISTS idx_source_runs_source ON source_runs(source, fetched_at);

CREATE TABLE IF NOT EXISTS snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  update_time TEXT,
  total INTEGER NOT NULL DEFAULT 0,
  hash TEXT NOT NULL,
  raw_zlib BLOB
);
CREATE INDEX IF NOT EXISTS idx_snapshots_source ON snapshots(source, fetched_at);

CREATE TABLE IF NOT EXISTS hot_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL,
  item_key TEXT NOT NULL,
  external_id TEXT,
  title TEXT NOT NULL,
  "desc" TEXT NOT NULL DEFAULT '',
  hot TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  mobile_url TEXT NOT NULL DEFAULT '',
  rank INTEGER NOT NULL DEFAULT 0,
  update_time TEXT,
  first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  seen_count INTEGER NOT NULL DEFAULT 1,
  last_run_id INTEGER,
  UNIQUE(source, item_key)
);
CREATE INDEX IF NOT EXISTS idx_items_source_seen ON hot_items(source, last_seen);
CREATE INDEX IF NOT EXISTS idx_items_last_seen ON hot_items(last_seen);
CREATE INDEX IF NOT EXISTS idx_items_first_seen ON hot_items(first_seen);

CREATE TABLE IF NOT EXISTS watchlists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  include_any TEXT NOT NULL,
  context_any TEXT NOT NULL,
  exclude_any TEXT NOT NULL,
  strong_markers TEXT NOT NULL,
  actor_markers TEXT NOT NULL DEFAULT '[]',
  enabled INTEGER NOT NULL DEFAULT 1,
  show_in_alerts INTEGER NOT NULL DEFAULT 1,
  entities TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS hits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id INTEGER NOT NULL,
  watchlist_id INTEGER NOT NULL,
  tier TEXT NOT NULL,
  score INTEGER NOT NULL,
  matched_terms TEXT NOT NULL,
  first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  ack INTEGER NOT NULL DEFAULT 0,
  acked_at TEXT,
  entity TEXT,
  UNIQUE(item_id, watchlist_id)
);
CREATE INDEX IF NOT EXISTS idx_hits_tier_seen ON hits(tier, first_seen);
CREATE INDEX IF NOT EXISTS idx_hits_watchlist ON hits(watchlist_id);

CREATE TABLE IF NOT EXISTS mirrors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id INTEGER NOT NULL,
  source TEXT NOT NULL,
  url TEXT NOT NULL,
  final_url TEXT,
  title TEXT,
  dir TEXT NOT NULL,
  html_path TEXT,
  text_path TEXT,
  screenshot_path TEXT,
  sha256 TEXT,
  http_status INTEGER,
  fetched_at TEXT NOT NULL,
  server_ip TEXT,
  ip_country TEXT,
  ip_country_code TEXT,
  ip_city TEXT,
  ip_isp TEXT,
  ip_in_china INTEGER,
  published_at TEXT,
  exposure_seconds INTEGER,
  evidence_error TEXT,
  UNIQUE(item_id)
);
CREATE INDEX IF NOT EXISTS idx_mirrors_source ON mirrors(source, fetched_at);

CREATE TABLE IF NOT EXISTS sso_users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'admin',
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  last_login_at TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  ip TEXT,
  user_agent TEXT,
  last_seen_at TEXT,
  FOREIGN KEY(user_id) REFERENCES sso_users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS api_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  token_prefix TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  role TEXT NOT NULL DEFAULT 'viewer',
  created_at TEXT NOT NULL,
  expires_at TEXT,
  last_used_at TEXT,
  revoked_at TEXT,
  FOREIGN KEY(user_id) REFERENCES sso_users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_api_tokens_user ON api_tokens(user_id);
`;
