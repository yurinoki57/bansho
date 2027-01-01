CREATE TABLE admin_logout_operation (
 operation_id TEXT PRIMARY KEY CHECK(length(operation_id)=36),
 target_hash TEXT NOT NULL CHECK(length(target_hash)=64 AND target_hash NOT GLOB '*[^0-9a-f]*'),
 admin_id TEXT NOT NULL,
 browser_hash TEXT NOT NULL CHECK(length(browser_hash)=64 AND browser_hash NOT GLOB '*[^0-9a-f]*'),
 csrf_hash TEXT NOT NULL CHECK(length(csrf_hash)=64 AND csrf_hash NOT GLOB '*[^0-9a-f]*'),
 created_at_ms INTEGER NOT NULL CHECK(created_at_ms BETWEEN 0 AND 9007199254740991),
 expires_at_ms INTEGER NOT NULL CHECK(expires_at_ms=created_at_ms+600000),
 retain_until_ms INTEGER NOT NULL CHECK(retain_until_ms=created_at_ms+86400000 AND retain_until_ms<=9007199254740991),
 ended_at_ms INTEGER CHECK(ended_at_ms>=created_at_ms AND ended_at_ms<expires_at_ms),
 cancelled_at_ms INTEGER CHECK(cancelled_at_ms IS NULL OR (ended_at_ms IS NULL AND cancelled_at_ms>=created_at_ms AND cancelled_at_ms<expires_at_ms))
) STRICT;
CREATE INDEX admin_logout_retention ON admin_logout_operation(retain_until_ms);
CREATE TABLE admin_logout_decision (
 decision_id TEXT PRIMARY KEY,
 operation_id TEXT NOT NULL,
 outcome TEXT NOT NULL CHECK(outcome IN ('ended','invalid-request','expired-request','target-changed','unavailable')),
 now_ms INTEGER NOT NULL,
 assertion INTEGER NOT NULL DEFAULT 1 CHECK(assertion=1)
) STRICT;
