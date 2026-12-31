CREATE TABLE app_registry (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 issuer TEXT NOT NULL,
 revision INTEGER NOT NULL CHECK(revision BETWEEN 1 AND 9007199254740991),
 entries TEXT NOT NULL CHECK(json_valid(entries) AND json_type(entries)='array' AND json_array_length(entries)<=8)
) STRICT;
CREATE TABLE app_operation (
 id TEXT PRIMARY KEY,
 removed_id TEXT UNIQUE,
 attempt TEXT NOT NULL UNIQUE
) STRICT;
CREATE TRIGGER guard_oidc_authorization_code BEFORE INSERT ON oidc_authorization_code
WHEN NEW.client_id IS NOT NULL AND EXISTS(SELECT 1 FROM app_registry)
 AND NOT EXISTS(SELECT 1 FROM app_registry,json_each(entries) WHERE json_extract(value,'$.client.clientId')=NEW.client_id AND json_extract(value,'$.hash')=NEW.registration_hash)
BEGIN
 SELECT RAISE(ABORT,'registration changed');
END;
CREATE TRIGGER guard_oidc_access_token BEFORE INSERT ON oidc_access_token
WHEN NEW.client_id IS NOT NULL AND EXISTS(SELECT 1 FROM app_registry)
 AND NOT EXISTS(SELECT 1 FROM app_registry,json_each(entries) WHERE json_extract(value,'$.client.clientId')=NEW.client_id AND json_extract(value,'$.hash')=NEW.registration_hash)
BEGIN
 SELECT RAISE(ABORT,'registration changed');
END;
CREATE TRIGGER guard_rp_session BEFORE INSERT ON rp_session
WHEN NEW.client_id IS NOT NULL AND EXISTS(SELECT 1 FROM app_registry)
 AND NOT EXISTS(SELECT 1 FROM app_registry,json_each(entries) WHERE json_extract(value,'$.client.clientId')=NEW.client_id AND json_extract(value,'$.hash')=NEW.registration_hash)
BEGIN
 SELECT RAISE(ABORT,'registration changed');
END;
CREATE TRIGGER guard_general_logout_operation BEFORE INSERT ON general_logout_operation
WHEN NEW.client_id IS NOT NULL AND EXISTS(SELECT 1 FROM app_registry)
 AND NOT EXISTS(SELECT 1 FROM app_registry,json_each(entries) WHERE json_extract(value,'$.client.clientId')=NEW.client_id AND json_extract(value,'$.hash')=NEW.registration_hash)
BEGIN
 SELECT RAISE(ABORT,'registration changed');
END;
