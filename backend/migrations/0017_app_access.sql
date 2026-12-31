ALTER TABLE general_user ADD COLUMN suspended INTEGER NOT NULL DEFAULT 0 CHECK(suspended IN (0,1));
CREATE TABLE app_grant (
 general_user_id TEXT NOT NULL REFERENCES general_user(internal_id) ON DELETE CASCADE,
 client_id TEXT NOT NULL CHECK(length(client_id) BETWEEN 1 AND 64 AND client_id NOT GLOB '*[^A-Za-z0-9_-]*'),
 grant_id TEXT NOT NULL UNIQUE CHECK(length(grant_id)=36),
 PRIMARY KEY(general_user_id,client_id)
) STRICT;
