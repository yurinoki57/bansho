import type { IntrospectOidcToken } from "../application/ports/inbound/introspect-oidc-token";
import { IntrospectOidcTokenUseCase } from "../application/use_cases/oidc/introspect-oidc-token";
import { OidcAccessTokenService } from "../application/services/oidc-access-token-service";
import { OidcClientAuthenticationService } from "../application/services/oidc-client-authentication-service";
import { D1OidcAccessTokenRepository } from "../adapter/outbound/d1/oidc-access-token-repository";
import { CryptoAuthTokens } from "../adapter/outbound/crypto/auth-tokens";
import { CryptoOidcTokenCryptography } from "../adapter/outbound/crypto/oidc-token-cryptography";
import type { OidcSecretBindings } from "../adapter/outbound/configuration/oidc-provider-settings";
import { assembleOidcProvider } from "./oidc-provider";
export function createOidcIntrospection(
  db: D1Database,
  bindings: OidcSecretBindings,
): IntrospectOidcToken {
  return new IntrospectOidcTokenUseCase(
    assembleOidcProvider(bindings),
    new OidcClientAuthenticationService(new CryptoOidcTokenCryptography()),
    new OidcAccessTokenService(
      new D1OidcAccessTokenRepository(db),
      new CryptoAuthTokens(),
    ),
  );
}
