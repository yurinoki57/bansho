import type { AuthorizeOidc } from "../application/ports/inbound/authorize-oidc";
import type { ContinueOidc } from "../application/ports/inbound/continue-oidc";
import type { PrepareGeneralLogin } from "../application/ports/inbound/prepare-general-login";
import { AuthorizeOidcUseCase } from "../application/use_cases/oidc/authorize-oidc";
import { ContinueOidcUseCase } from "../application/use_cases/oidc/continue-oidc";
import { PrepareGeneralLoginUseCase } from "../application/use_cases/general-auth/prepare-general-login";
import { GeneralLoginPreparationService } from "../application/services/general-login-preparation-service";
import { CryptoAuthTokens } from "../adapter/outbound/crypto/auth-tokens";
import { D1OidcAuthorizationUnitOfWork } from "../adapter/outbound/d1/oidc-authorization-unit-of-work";
import type { OidcSecretBindings } from "../adapter/outbound/configuration/oidc-provider-settings";
import { assembleOidcProvider } from "./oidc-provider";
export function createAuthorizeOidc(
  db: D1Database,
  bindings: OidcSecretBindings,
): AuthorizeOidc {
  return new AuthorizeOidcUseCase(
    assembleOidcProvider(bindings),
    new D1OidcAuthorizationUnitOfWork(db),
    new CryptoAuthTokens(),
  );
}
export function createContinueOidc(
  db: D1Database,
  bindings: OidcSecretBindings,
): ContinueOidc {
  return new ContinueOidcUseCase(
    assembleOidcProvider(bindings),
    new D1OidcAuthorizationUnitOfWork(db),
    new CryptoAuthTokens(),
  );
}
export function createPrepareGeneralLogin(
  db: D1Database,
  bindings: OidcSecretBindings,
): PrepareGeneralLogin {
  const tokens = new CryptoAuthTokens();
  return new PrepareGeneralLoginUseCase(
    assembleOidcProvider(bindings),
    new D1OidcAuthorizationUnitOfWork(db),
    tokens,
    new GeneralLoginPreparationService(tokens),
  );
}
