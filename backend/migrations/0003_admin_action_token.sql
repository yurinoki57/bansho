CREATE TABLE admin_action_token (
  token_hash TEXT PRIMARY KEY CHECK(length(token_hash) = 64 AND token_hash NOT GLOB '*[^0-9a-f]*'),
  session_hash TEXT NOT NULL REFERENCES admin_session(token_hash) ON DELETE CASCADE,
  created_at_ms INTEGER NOT NULL CHECK(created_at_ms >= 0),
  expires_at_ms INTEGER NOT NULL CHECK(expires_at_ms = created_at_ms + 600000)
) STRICT;
CREATE INDEX admin_action_token_expiry ON admin_action_token(expires_at_ms);
