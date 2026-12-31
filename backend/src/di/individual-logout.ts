import type { IndividualLogout } from "../application/ports/inbound/individual-logout";
import { IndividualLogoutUseCase } from "../application/use_cases/oidc/individual-logout";
import { D1IndividualLogoutStore } from "../adapter/outbound/d1/individual-logout";
import { OidcClientAuthenticationService } from "../application/services/oidc-client-authentication-service";
import { CryptoAuthTokens } from "../adapter/outbound/crypto/auth-tokens";
import { CryptoOidcTokenCryptography } from "../adapter/outbound/crypto/oidc-token-cryptography";
import type { OidcSecretBindings } from "../adapter/outbound/configuration/oidc-provider-settings";
import { assembleOidcProvider } from "./oidc-provider";
export function createIndividualLogout(
  db: D1Database,
  bindings: OidcSecretBindings,
  scope: "session" | "individual" = "individual",
): IndividualLogout {
  return new IndividualLogoutUseCase(
    assembleOidcProvider(bindings),
    new OidcClientAuthenticationService(new CryptoOidcTokenCryptography()),
    new CryptoAuthTokens(),
    new D1IndividualLogoutStore(db, scope),
  );
}
