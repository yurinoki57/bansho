CREATE TABLE rp_session (
 browser_id TEXT NOT NULL REFERENCES browser_login(id) ON DELETE CASCADE,
 client_id TEXT NOT NULL,
 registration_hash TEXT NOT NULL,
 started_ms INTEGER NOT NULL,
 used_ms INTEGER NOT NULL CHECK(used_ms>=started_ms),
 idle_ms INTEGER NOT NULL CHECK(idle_ms>0),
 absolute_ms INTEGER,
 PRIMARY KEY(browser_id,client_id)
) STRICT;
