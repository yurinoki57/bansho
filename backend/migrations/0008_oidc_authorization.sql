CREATE TABLE oidc_authorization_request (
 internal_id TEXT PRIMARY KEY CHECK(length(internal_id)=36 AND internal_id GLOB '????????-????-????-????-????????????' AND length(replace(internal_id,'-',''))=32 AND replace(internal_id,'-','') NOT GLOB '*[^0-9a-f]*'),
 parameters_json TEXT NOT NULL CHECK(json_valid(parameters_json)),
 browser_hash TEXT NOT NULL CHECK(length(browser_hash)=64 AND browser_hash NOT GLOB '*[^0-9a-f]*'),
 created_at_ms INTEGER NOT NULL CHECK(created_at_ms BETWEEN 0 AND 9007199254740991),
 expires_at_ms INTEGER NOT NULL CHECK(expires_at_ms=created_at_ms+600000 AND expires_at_ms<=9007199254740991),
 login_request_hash TEXT REFERENCES general_login_request(request_hash) ON DELETE SET NULL,
 session_id TEXT REFERENCES general_session(internal_id) ON DELETE CASCADE,
 code_hash TEXT UNIQUE CHECK(code_hash IS NULL OR (length(code_hash)=64 AND code_hash NOT GLOB '*[^0-9a-f]*')),
 CHECK(code_hash IS NULL OR session_id IS NOT NULL)
) STRICT;
CREATE INDEX oidc_authorization_expiry ON oidc_authorization_request(expires_at_ms);
CREATE INDEX oidc_authorization_browser ON oidc_authorization_request(browser_hash,expires_at_ms);
CREATE TABLE oidc_authorization_code (
 code_hash TEXT PRIMARY KEY CHECK(length(code_hash)=64 AND code_hash NOT GLOB '*[^0-9a-f]*'),
 authorization_request_id TEXT NOT NULL UNIQUE,
 client_id TEXT NOT NULL,
 redirect_uri TEXT NOT NULL,
 scope TEXT NOT NULL CHECK(scope IN ('openid','openid profile')),
 nonce TEXT,
 challenge TEXT NOT NULL CHECK(length(challenge)=43 AND challenge NOT GLOB '*[^A-Za-z0-9_-]*' AND substr(challenge,43,1) GLOB '[AEIMQUYcgkosw048]'),
 session_id TEXT NOT NULL REFERENCES general_session(internal_id) ON DELETE CASCADE,
 created_at_ms INTEGER NOT NULL CHECK(created_at_ms BETWEEN 0 AND 9007199254740991),
 expires_at_ms INTEGER NOT NULL CHECK(expires_at_ms>created_at_ms AND expires_at_ms<=created_at_ms+60000),
 retain_until_ms INTEGER NOT NULL CHECK(retain_until_ms>=expires_at_ms AND retain_until_ms<=9007199254740991),
 consumed_at_ms INTEGER CHECK(consumed_at_ms>=created_at_ms AND consumed_at_ms<expires_at_ms)
) STRICT;
CREATE INDEX oidc_code_retention ON oidc_authorization_code(retain_until_ms);
CREATE TABLE oidc_authorization_decision (
 operation_id TEXT PRIMARY KEY,
 outcome TEXT NOT NULL CHECK(outcome IN ('LOGIN','CODE','FORM','INVALID','LOGIN_REQUIRED','UNAVAILABLE')),
 authorization_request_id TEXT NOT NULL,
 browser_hash TEXT NOT NULL,
 session_id TEXT,
 now_ms INTEGER NOT NULL CHECK(now_ms BETWEEN 0 AND 9007199254740991),
 code_expires_at_ms INTEGER,
 assertion INTEGER NOT NULL DEFAULT 1 CHECK(assertion=1)
) STRICT;
