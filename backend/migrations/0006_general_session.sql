CREATE TABLE general_session (
  internal_id TEXT PRIMARY KEY CHECK(length(internal_id) = 36 AND internal_id GLOB '????????-????-????-????-????????????' AND length(replace(internal_id, '-', '')) = 32 AND replace(internal_id, '-', '') NOT GLOB '*[^0-9a-f]*'),
  token_hash TEXT NOT NULL UNIQUE CHECK(length(token_hash) = 64 AND token_hash NOT GLOB '*[^0-9a-f]*'),
  general_user_id TEXT NOT NULL REFERENCES general_user(internal_id) ON DELETE CASCADE,
  created_at_ms INTEGER NOT NULL CHECK(created_at_ms BETWEEN 0 AND 9007199254740991),
  absolute_expires_at_ms INTEGER NOT NULL CHECK(absolute_expires_at_ms BETWEEN 0 AND 9007199254740991 AND absolute_expires_at_ms = created_at_ms + 43200000),
  last_used_at_ms INTEGER NOT NULL CHECK(last_used_at_ms >= created_at_ms AND last_used_at_ms < absolute_expires_at_ms)
) STRICT;
CREATE INDEX general_session_user ON general_session(general_user_id);
CREATE INDEX general_session_expiry ON general_session(absolute_expires_at_ms);
