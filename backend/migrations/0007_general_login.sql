CREATE TABLE general_login_request (
  request_hash TEXT PRIMARY KEY CHECK(length(request_hash)=64 AND request_hash NOT GLOB '*[^0-9a-f]*'),
  browser_hash TEXT NOT NULL CHECK(length(browser_hash)=64 AND browser_hash NOT GLOB '*[^0-9a-f]*'),
  csrf_hash TEXT NOT NULL CHECK(length(csrf_hash)=64 AND csrf_hash NOT GLOB '*[^0-9a-f]*'),
  authorization_request_id TEXT NOT NULL CHECK(length(authorization_request_id)=36 AND authorization_request_id GLOB '????????-????-????-????-????????????' AND length(replace(authorization_request_id,'-',''))=32 AND replace(authorization_request_id,'-','') NOT GLOB '*[^0-9a-f]*'),
  authorization_expires_at_ms INTEGER NOT NULL CHECK(authorization_expires_at_ms BETWEEN 0 AND 9007199254740991),
  created_at_ms INTEGER NOT NULL CHECK(created_at_ms BETWEEN 0 AND 9007199254740991),
  expires_at_ms INTEGER NOT NULL CHECK(expires_at_ms=MIN(created_at_ms+600000,authorization_expires_at_ms) AND expires_at_ms>created_at_ms),
  consumed_at_ms INTEGER CHECK(consumed_at_ms>=created_at_ms AND consumed_at_ms<expires_at_ms),
  revoked_at_ms INTEGER CHECK(revoked_at_ms>=created_at_ms),
  session_id TEXT REFERENCES general_session(internal_id) ON DELETE SET NULL,
  CHECK(session_id IS NULL OR consumed_at_ms IS NOT NULL)
) STRICT;
CREATE INDEX general_login_request_browser ON general_login_request(browser_hash,expires_at_ms);
CREATE INDEX general_login_request_authorization ON general_login_request(authorization_request_id);
CREATE TABLE general_login_failure (
  operation_id TEXT PRIMARY KEY,
  user_id_normalised TEXT NOT NULL,
  failed_at_ms INTEGER NOT NULL CHECK(failed_at_ms BETWEEN 0 AND 9007199254740991)
) STRICT;
CREATE INDEX general_login_failure_window ON general_login_failure(user_id_normalised,failed_at_ms);
CREATE TABLE general_login_limit (
  user_id_normalised TEXT PRIMARY KEY,
  blocked_until_ms INTEGER NOT NULL CHECK(blocked_until_ms BETWEEN 0 AND 9007199254740991)
) STRICT;
CREATE TABLE general_login_decision (
  operation_id TEXT PRIMARY KEY,
  outcome TEXT NOT NULL CHECK(outcome IN ('INVALID_REQUEST','LOGIN_LIMITED','INVALID_CREDENTIALS','SUCCESS','AUTH_UNAVAILABLE')),
  user_id_normalised TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  authorization_request_id TEXT,
  count_failure INTEGER NOT NULL CHECK(count_failure IN (0,1)),
  general_user_id TEXT,
  session_id TEXT,
  session_hash TEXT CHECK(session_hash IS NULL OR (length(session_hash)=64 AND session_hash NOT GLOB '*[^0-9a-f]*')),
  blocked_until_ms INTEGER NOT NULL CHECK(blocked_until_ms BETWEEN 0 AND 9007199254740991),
  decided_at_ms INTEGER NOT NULL CHECK(decided_at_ms BETWEEN 0 AND 9007199254740991)
) STRICT;
