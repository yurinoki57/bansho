DELETE FROM general_session;
CREATE TABLE browser_login (
 id TEXT PRIMARY KEY,
 token_hash TEXT NOT NULL UNIQUE,
 general_user_id TEXT NOT NULL REFERENCES general_user(internal_id) ON DELETE CASCADE,
 authenticated_at_ms INTEGER NOT NULL,
 sensitive_used_at_ms INTEGER NOT NULL,
 last_used_at_ms INTEGER NOT NULL CHECK(last_used_at_ms>=authenticated_at_ms)
) STRICT;
ALTER TABLE general_session ADD COLUMN browser_id TEXT REFERENCES browser_login(id) ON DELETE CASCADE;
CREATE INDEX general_session_browser ON general_session(browser_id);
