CREATE TABLE admin_account (
  singleton_slot INTEGER PRIMARY KEY CHECK (singleton_slot = 1),
  internal_id TEXT NOT NULL UNIQUE,
  user_id_normalised TEXT NOT NULL UNIQUE,
  password_record TEXT NOT NULL CHECK (json_valid(password_record)),
  bootstrap_operation_id TEXT NOT NULL UNIQUE,
  created_at_ms INTEGER NOT NULL CHECK (created_at_ms >= 0)
) STRICT;
