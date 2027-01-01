import type { GetOidcUserInfo } from "../application/ports/inbound/get-oidc-userinfo";
import { GetOidcUserInfoUseCase } from "../application/use_cases/oidc/get-oidc-userinfo";
import { OidcAccessTokenService } from "../application/services/oidc-access-token-service";
import { D1OidcAccessTokenRepository } from "../adapter/outbound/d1/oidc-access-token-repository";
import { CryptoAuthTokens } from "../adapter/outbound/crypto/auth-tokens";
import type { OidcSecretBindings } from "../adapter/outbound/configuration/oidc-provider-settings";
import { assembleOidcProvider } from "./oidc-provider";
export function createOidcUserInfo(
  db: D1Database,
  bindings: OidcSecretBindings,
): GetOidcUserInfo {
  return new GetOidcUserInfoUseCase(
    assembleOidcProvider(bindings),
    new OidcAccessTokenService(
      new D1OidcAccessTokenRepository(db),
      new CryptoAuthTokens(),
    ),
  );
}
