CREATE TABLE oidc_access_token (
 token_hash TEXT PRIMARY KEY CHECK(length(token_hash)=64 AND token_hash NOT GLOB '*[^0-9a-f]*'),
 code_hash TEXT NOT NULL UNIQUE CHECK(length(code_hash)=64 AND code_hash NOT GLOB '*[^0-9a-f]*'),
 session_id TEXT NOT NULL REFERENCES general_session(internal_id) ON DELETE CASCADE,
 client_id TEXT NOT NULL,
 audience TEXT NOT NULL,
 scope TEXT NOT NULL CHECK(scope IN ('openid','openid profile')),
 created_at_ms INTEGER NOT NULL CHECK(created_at_ms BETWEEN 0 AND 9007199254740991),
 expires_at_ms INTEGER NOT NULL CHECK(expires_at_ms>created_at_ms AND expires_at_ms<=9007199254740991),
 revoked_at_ms INTEGER CHECK(revoked_at_ms>=created_at_ms AND revoked_at_ms<=9007199254740991)
) STRICT;
CREATE INDEX oidc_access_token_expiry ON oidc_access_token(expires_at_ms);
CREATE INDEX oidc_access_token_session ON oidc_access_token(session_id);
CREATE TABLE oidc_token_decision (
 operation_id TEXT PRIMARY KEY,
 outcome TEXT NOT NULL CHECK(outcome IN ('SUCCESS','REPLAY','INVALID','UNAVAILABLE')),
 code_hash TEXT NOT NULL,
 token_hash TEXT,
 session_id TEXT,
 general_user_id TEXT,
 client_id TEXT NOT NULL,
 audience TEXT NOT NULL,
 scope TEXT,
 now_ms INTEGER NOT NULL CHECK(now_ms BETWEEN 0 AND 9007199254740991),
 expires_at_ms INTEGER,
 assertion INTEGER NOT NULL DEFAULT 1 CHECK(assertion=1)
) STRICT;
