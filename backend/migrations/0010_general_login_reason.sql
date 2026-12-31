ALTER TABLE oidc_authorization_request ADD COLUMN reauth_reason TEXT NOT NULL DEFAULT '' CHECK (reauth_reason IN ('','expired'));
