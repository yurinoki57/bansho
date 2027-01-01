CREATE TABLE general_logout_operation (
 operation_id TEXT PRIMARY KEY CHECK(length(operation_id)=36),
 target_hash TEXT CHECK(target_hash IS NULL OR (length(target_hash)=64 AND target_hash NOT GLOB '*[^0-9a-f]*')),
 session_id TEXT,
 subject_id TEXT,
 browser_hash TEXT CHECK(browser_hash IS NULL OR (length(browser_hash)=64 AND browser_hash NOT GLOB '*[^0-9a-f]*')),
 csrf_hash TEXT CHECK(csrf_hash IS NULL OR (length(csrf_hash)=64 AND csrf_hash NOT GLOB '*[^0-9a-f]*')),
 rp_proof_hash TEXT CHECK(rp_proof_hash IS NULL OR (length(rp_proof_hash)=64 AND rp_proof_hash NOT GLOB '*[^0-9a-f]*')),
 rp_access_hash TEXT CHECK(rp_access_hash IS NULL OR (length(rp_access_hash)=64 AND rp_access_hash NOT GLOB '*[^0-9a-f]*')),
 state_hash TEXT UNIQUE CHECK(state_hash IS NULL OR (length(state_hash)=64 AND state_hash NOT GLOB '*[^0-9a-f]*')),
 client_id TEXT,
 redirect_uri TEXT,
 created_at_ms INTEGER NOT NULL CHECK(created_at_ms BETWEEN 0 AND 9007199254740991),
 expires_at_ms INTEGER NOT NULL CHECK(expires_at_ms=created_at_ms+600000),
 retain_until_ms INTEGER NOT NULL CHECK(retain_until_ms=created_at_ms+86400000 AND retain_until_ms<=9007199254740991),
 ended_at_ms INTEGER CHECK(ended_at_ms>=created_at_ms AND ended_at_ms<retain_until_ms),
 completed_at_ms INTEGER CHECK(completed_at_ms IS NULL OR (ended_at_ms IS NOT NULL AND completed_at_ms>=ended_at_ms AND completed_at_ms<retain_until_ms)),
 cancelled_at_ms INTEGER CHECK(cancelled_at_ms IS NULL OR (ended_at_ms IS NULL AND cancelled_at_ms>=created_at_ms AND cancelled_at_ms<expires_at_ms)),
 CHECK((target_hash IS NULL)=(session_id IS NULL) AND (target_hash IS NULL)=(subject_id IS NULL)),
 CHECK((browser_hash IS NULL)=(csrf_hash IS NULL)),
 CHECK((rp_proof_hash IS NULL)=(rp_access_hash IS NULL))
) STRICT;
CREATE INDEX general_logout_retention ON general_logout_operation(retain_until_ms);
CREATE TABLE general_logout_decision (
 decision_id TEXT PRIMARY KEY,
 operation_id TEXT NOT NULL,
 outcome TEXT NOT NULL CHECK(outcome IN ('ended','invalid-request','expired-request','target-changed','unavailable')),
 now_ms INTEGER NOT NULL,
 assertion INTEGER NOT NULL DEFAULT 1 CHECK(assertion=1)
) STRICT;
