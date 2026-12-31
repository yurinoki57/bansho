import type { ExchangeOidcCode } from "../application/ports/inbound/exchange-oidc-code";
import { ExchangeOidcCodeUseCase } from "../application/use_cases/oidc/exchange-oidc-code";
import { CryptoAuthTokens } from "../adapter/outbound/crypto/auth-tokens";
import {
  CryptoOidcTokenCryptography,
  JoseOidcIdTokenSigner,
} from "../adapter/outbound/crypto/oidc-token-cryptography";
import { D1OidcTokenUnitOfWork } from "../adapter/outbound/d1/oidc-token-unit-of-work";
import type { OidcSecretBindings } from "../adapter/outbound/configuration/oidc-provider-settings";
import { assembleOidcProvider } from "./oidc-provider";
let signer:
  | {
      readonly configuration: string | undefined;
      readonly value: JoseOidcIdTokenSigner;
    }
  | undefined;
export function createExchangeOidcCode(
  db: D1Database,
  bindings: OidcSecretBindings,
): ExchangeOidcCode {
  if (!signer || signer.configuration !== bindings.OIDC_SIGNING_KEYS) {
    signer = {
      configuration: bindings.OIDC_SIGNING_KEYS,
      value: new JoseOidcIdTokenSigner(bindings.OIDC_SIGNING_KEYS),
    };
  }
  return new ExchangeOidcCodeUseCase(
    assembleOidcProvider(bindings),
    new D1OidcTokenUnitOfWork(db),
    new CryptoAuthTokens(),
    new CryptoOidcTokenCryptography(),
    signer.value,
  );
}
