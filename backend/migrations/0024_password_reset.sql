CREATE TABLE password_reset (
 token_hash TEXT PRIMARY KEY,
 source TEXT NOT NULL,
 created_ms INTEGER NOT NULL,
 expires_ms INTEGER NOT NULL,
 login_key TEXT,
 destination TEXT,
 sent_ms INTEGER,
 user_id TEXT REFERENCES general_user(internal_id) ON DELETE SET NULL,
 version INTEGER,
 verified_ms INTEGER,
 proof TEXT,
 failures INTEGER NOT NULL DEFAULT 0 CHECK(failures BETWEEN 0 AND 5),
 confirmed INTEGER NOT NULL DEFAULT 0 CHECK(confirmed IN (0,1))
) STRICT;
CREATE INDEX reset_source ON password_reset(source,created_ms);
CREATE INDEX reset_login ON password_reset(login_key,sent_ms);
CREATE INDEX reset_destination ON password_reset(destination,sent_ms);
CREATE INDEX reset_prune ON password_reset(created_ms);
