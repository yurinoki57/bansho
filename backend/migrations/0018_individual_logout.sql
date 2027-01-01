CREATE TABLE individual_logout_result (
 operation_id TEXT PRIMARY KEY CHECK(length(operation_id)=36),
 client_id TEXT NOT NULL,
 registration_hash TEXT NOT NULL CHECK(length(registration_hash)=64),
 token_hash TEXT NOT NULL CHECK(length(token_hash)=64),
 proof_hash TEXT NOT NULL CHECK(length(proof_hash)=64),
 ended_at_ms INTEGER NOT NULL CHECK(ended_at_ms>=0),
 retain_until_ms INTEGER NOT NULL CHECK(retain_until_ms=ended_at_ms+86400000)
) STRICT;
CREATE INDEX individual_logout_expiry ON individual_logout_result(retain_until_ms);
