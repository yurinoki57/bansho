ALTER TABLE oidc_authorization_code ADD COLUMN registration_hash TEXT CHECK(registration_hash IS NULL OR (length(registration_hash)=64 AND registration_hash NOT GLOB '*[^0-9a-f]*'));
ALTER TABLE oidc_authorization_code ADD COLUMN audience TEXT;
