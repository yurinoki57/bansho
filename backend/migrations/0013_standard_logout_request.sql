CREATE TABLE standard_logout_request (
  id TEXT PRIMARY KEY NOT NULL,
  browser_hash TEXT NOT NULL,
  sealed_parameters TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL,
  expires_at_ms INTEGER NOT NULL CHECK(expires_at_ms = created_at_ms + 600000)
) STRICT;
CREATE INDEX standard_logout_request_expiry ON standard_logout_request(expires_at_ms);
