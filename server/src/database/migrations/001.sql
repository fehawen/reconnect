CREATE TABLE application_metadata (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  application TEXT NOT NULL CHECK (application = 'reconnect'),
  schema_version INTEGER NOT NULL CHECK (schema_version = 1),
  created_at TEXT NOT NULL
) STRICT;

CREATE TABLE targets (
  id INTEGER PRIMARY KEY,
  root_domain TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
) STRICT;

CREATE TABLE ingestion_batches (
  id INTEGER PRIMARY KEY,
  filename TEXT NOT NULL,
  bytes INTEGER NOT NULL CHECK (bytes >= 0),
  sha256 TEXT NOT NULL,
  imported_at TEXT NOT NULL,
  report TEXT NOT NULL CHECK (json_valid(report))
) STRICT;

CREATE TABLE entries (
  id INTEGER PRIMARY KEY,
  target_id INTEGER NOT NULL REFERENCES targets(id),
  scope_domain TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('hostname', 'wildcard', 'url')),
  normalized_value TEXT NOT NULL,
  hostname TEXT NOT NULL,
  original_value TEXT NOT NULL,
  scheme TEXT CHECK (scheme IN ('http', 'https')),
  has_query_params INTEGER NOT NULL CHECK (has_query_params IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  merged_data_json TEXT NOT NULL CHECK (json_valid(merged_data_json)),
  probe_observation_id INTEGER REFERENCES observations(id),
  UNIQUE (target_id, scope_domain, kind, normalized_value)
) STRICT;

CREATE TABLE observations (
  id INTEGER PRIMARY KEY,
  entry_id INTEGER NOT NULL REFERENCES entries(id),
  batch_id INTEGER NOT NULL REFERENCES ingestion_batches(id),
  line_number INTEGER NOT NULL CHECK (line_number > 0),
  producer TEXT NOT NULL CHECK (producer IN ('subdominer', 'urleech', 'probator', 'merged', 'unknown')),
  imported_at TEXT NOT NULL,
  raw TEXT NOT NULL CHECK (json_valid(raw)),
  fingerprint TEXT NOT NULL,
  conflicts TEXT NOT NULL CHECK (json_valid(conflicts)),
  UNIQUE (batch_id, line_number)
) STRICT;

CREATE TABLE entry_sources (
  entry_id INTEGER NOT NULL REFERENCES entries(id),
  provider TEXT NOT NULL,
  PRIMARY KEY (entry_id, provider)
) STRICT;

CREATE TABLE entry_query_params (
  entry_id INTEGER NOT NULL REFERENCES entries(id),
  ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
  name TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (entry_id, ordinal)
) STRICT;

CREATE INDEX entries_target_host ON entries(target_id, scope_domain, kind, hostname);
CREATE INDEX entries_target_updated ON entries(target_id, updated_at, id);
CREATE INDEX entries_target_created ON entries(target_id, created_at, id);
CREATE INDEX observations_entry ON observations(entry_id, id);
CREATE INDEX entry_sources_provider ON entry_sources(provider, entry_id);
CREATE INDEX entry_query_params_pair ON entry_query_params(name, value, entry_id);
