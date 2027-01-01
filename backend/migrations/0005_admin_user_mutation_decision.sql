CREATE TABLE admin_user_mutation_decision (
  operation_id TEXT PRIMARY KEY,
  operation_kind TEXT NOT NULL CHECK(operation_kind IN ('create','edit','delete')),
  outcome TEXT NOT NULL CHECK(outcome IN ('SUCCESS','NOT_AUTHENTICATED','SESSION_EXPIRED','INVALID_REQUEST','USER_ID_CONFLICT','VERSION_CONFLICT','USER_NOT_FOUND','AUTH_UNAVAILABLE')),
  target_id TEXT NOT NULL,
  decided_at_ms INTEGER NOT NULL CHECK(decided_at_ms BETWEEN 0 AND 9007199254740991)
) STRICT;
