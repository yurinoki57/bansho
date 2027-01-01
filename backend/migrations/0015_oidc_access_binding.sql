ALTER TABLE oidc_access_token ADD COLUMN registration_hash TEXT CHECK(registration_hash IS NULL OR (length(registration_hash)=64 AND registration_hash NOT GLOB '*[^0-9a-f]*'));
