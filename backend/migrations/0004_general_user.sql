CREATE TABLE general_user (
  internal_id TEXT PRIMARY KEY CHECK(length(internal_id) = 36 AND internal_id GLOB '????????-????-????-????-????????????' AND length(replace(internal_id, '-', '')) = 32 AND replace(internal_id, '-', '') NOT GLOB '*[^0-9a-f]*'),
  user_id_normalised TEXT NOT NULL UNIQUE CHECK(length(user_id_normalised) BETWEEN 3 AND 64 AND user_id_normalised NOT GLOB '*[^a-z0-9_-]*'),
  display_name TEXT NOT NULL CHECK(length(display_name) BETWEEN 1 AND 100),
  password_record TEXT NOT NULL CHECK(json_valid(password_record)),
  version INTEGER NOT NULL CHECK(version BETWEEN 1 AND 9007199254740991),
  created_at_ms INTEGER NOT NULL CHECK(created_at_ms BETWEEN 0 AND 9007199254740991)
) STRICT;
