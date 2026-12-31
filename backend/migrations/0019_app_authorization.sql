DELETE FROM general_session;
ALTER TABLE oidc_authorization_code ADD COLUMN grant_id TEXT CHECK(grant_id IS NULL OR length(grant_id)=36);
ALTER TABLE oidc_access_token ADD COLUMN grant_id TEXT CHECK(grant_id IS NULL OR length(grant_id)=36);
ALTER TABLE oidc_authorization_decision RENAME TO previous_authorization_decision;
CREATE TABLE oidc_authorization_decision (
 operation_id TEXT PRIMARY KEY,
 outcome TEXT NOT NULL CHECK(outcome IN ('LOGIN','CODE','FORM','INVALID','LOGIN_REQUIRED','UNAVAILABLE','DENIED')),
 authorization_request_id TEXT NOT NULL,
 browser_hash TEXT NOT NULL,
 session_id TEXT,
 now_ms INTEGER NOT NULL CHECK(now_ms BETWEEN 0 AND 9007199254740991),
 code_expires_at_ms INTEGER,
 assertion INTEGER NOT NULL DEFAULT 1 CHECK(assertion=1)
) STRICT;
INSERT INTO oidc_authorization_decision SELECT * FROM previous_authorization_decision;
DROP TABLE previous_authorization_decision;
