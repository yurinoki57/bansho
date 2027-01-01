CREATE TABLE admin_session (
  token_hash TEXT PRIMARY KEY CHECK(length(token_hash) = 64 AND token_hash NOT GLOB '*[^0-9a-f]*'),
  admin_id TEXT NOT NULL REFERENCES admin_account(internal_id) ON DELETE CASCADE,
  created_at_ms INTEGER NOT NULL CHECK(created_at_ms >= 0),
  absolute_expires_at_ms INTEGER NOT NULL CHECK(absolute_expires_at_ms = created_at_ms + 43200000),
  last_used_at_ms INTEGER NOT NULL CHECK(last_used_at_ms >= created_at_ms AND last_used_at_ms < absolute_expires_at_ms)
) STRICT;
CREATE INDEX admin_session_expiry ON admin_session(absolute_expires_at_ms, last_used_at_ms);
CREATE TABLE admin_login_request (
  request_hash TEXT PRIMARY KEY CHECK(length(request_hash) = 64 AND request_hash NOT GLOB '*[^0-9a-f]*'),
  browser_hash TEXT NOT NULL CHECK(length(browser_hash) = 64 AND browser_hash NOT GLOB '*[^0-9a-f]*'),
  csrf_hash TEXT NOT NULL CHECK(length(csrf_hash) = 64 AND csrf_hash NOT GLOB '*[^0-9a-f]*'),
  created_at_ms INTEGER NOT NULL CHECK(created_at_ms >= 0),
  expires_at_ms INTEGER NOT NULL CHECK(expires_at_ms = created_at_ms + 600000)
) STRICT;
CREATE INDEX admin_login_request_browser ON admin_login_request(browser_hash, expires_at_ms);
CREATE TABLE admin_login_failure (
  operation_id TEXT PRIMARY KEY,
  user_id_normalised TEXT NOT NULL,
  failed_at_ms INTEGER NOT NULL CHECK(failed_at_ms >= 0)
) STRICT;
CREATE INDEX admin_login_failure_window ON admin_login_failure(user_id_normalised, failed_at_ms);
CREATE TABLE admin_login_limit (
  user_id_normalised TEXT PRIMARY KEY,
  blocked_until_ms INTEGER NOT NULL CHECK(blocked_until_ms >= 0)
) STRICT;
CREATE TABLE auth_decision (
  operation_id TEXT PRIMARY KEY,
  outcome TEXT NOT NULL CHECK(outcome IN ('INVALID_REQUEST','LOGIN_LIMITED','INVALID_CREDENTIALS','SUCCESS','AUTH_UNAVAILABLE')),
  user_id_normalised TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  count_failure INTEGER NOT NULL CHECK(count_failure IN (0,1)),
  admin_id TEXT,
  session_hash TEXT NOT NULL CHECK(length(session_hash) = 64 AND session_hash NOT GLOB '*[^0-9a-f]*'),
  blocked_until_ms INTEGER NOT NULL CHECK(blocked_until_ms >= 0),
  decided_at_ms INTEGER NOT NULL CHECK(decided_at_ms >= 0)
) STRICT;
