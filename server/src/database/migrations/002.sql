ALTER TABLE observations DROP COLUMN producer;

ALTER TABLE application_metadata RENAME TO application_metadata_v1;
CREATE TABLE application_metadata (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  application TEXT NOT NULL CHECK (application = 'reconnect'),
  schema_version INTEGER NOT NULL CHECK (schema_version = 2),
  created_at TEXT NOT NULL
) STRICT;
INSERT INTO application_metadata
SELECT singleton, application, 2, created_at FROM application_metadata_v1;
DROP TABLE application_metadata_v1;

PRAGMA user_version = 2;
