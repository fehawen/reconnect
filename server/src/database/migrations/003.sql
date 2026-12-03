CREATE TABLE target_notes (
  id INTEGER PRIMARY KEY,
  target_id INTEGER NOT NULL REFERENCES targets(id),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  snippets TEXT NOT NULL CHECK (json_valid(snippets) AND json_type(snippets) = 'array'),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE INDEX target_notes_target_updated ON target_notes(target_id, updated_at DESC, id DESC);

ALTER TABLE application_metadata RENAME TO application_metadata_v2;
CREATE TABLE application_metadata (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  application TEXT NOT NULL CHECK (application = 'reconnect'),
  schema_version INTEGER NOT NULL CHECK (schema_version = 3),
  created_at TEXT NOT NULL
) STRICT;
INSERT INTO application_metadata
SELECT singleton, application, 3, created_at FROM application_metadata_v2;
DROP TABLE application_metadata_v2;

PRAGMA user_version = 3;
