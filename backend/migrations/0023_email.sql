CREATE TABLE verified_email (
 user_id TEXT PRIMARY KEY REFERENCES general_user(internal_id) ON DELETE CASCADE,
 address TEXT NOT NULL,
 verified_ms INTEGER NOT NULL
) STRICT;

CREATE TABLE pending_email (
 user_id TEXT PRIMARY KEY REFERENCES general_user(internal_id) ON DELETE CASCADE,
 browser_id TEXT NOT NULL REFERENCES browser_login(id) ON DELETE CASCADE,
 version INTEGER NOT NULL,
 request_id TEXT NOT NULL UNIQUE,
 address TEXT NOT NULL,
 proof TEXT NOT NULL,
 expires_ms INTEGER NOT NULL,
 failures INTEGER NOT NULL CHECK(failures BETWEEN 0 AND 5)
) STRICT;

CREATE TABLE email_dispatch (
 request_id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL REFERENCES general_user(internal_id) ON DELETE CASCADE,
 destination TEXT NOT NULL,
 sent_ms INTEGER NOT NULL
) STRICT;
CREATE INDEX email_dispatch_user ON email_dispatch(user_id,sent_ms);
CREATE INDEX email_dispatch_destination ON email_dispatch(destination,sent_ms);
