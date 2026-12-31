import { D1StandardLogoutRequests } from "../adapter/outbound/d1/standard-logout-requests";
import { StageStandardLogoutUseCase } from "../application/use_cases/general-auth/stage-standard-logout";
import { ConsumeStandardLogoutUseCase } from "../application/use_cases/general-auth/consume-standard-logout";
import { PrepareGeneralLogoutPageUseCase } from "../application/use_cases/general-auth/prepare-general-logout-page";
import { GeneralSessionService } from "../application/services/general-session-service";
import { D1GeneralSessionRepository } from "../adapter/outbound/d1/general-session-repository";
import { D1GeneralUserQueries } from "../adapter/outbound/d1/general-user-queries";
import type { StageStandardLogout } from "../application/ports/inbound/stage-standard-logout";
import type { ConsumeStandardLogout } from "../application/ports/inbound/consume-standard-logout";
import type { PrepareGeneralLogoutPage } from "../application/ports/inbound/prepare-general-logout-page";
import { D1GeneralLogoutUnitOfWork } from "../adapter/outbound/d1/general-logout-unit-of-work";
import { CryptoAuthTokens } from "../adapter/outbound/crypto/auth-tokens";
import { CryptoLogoutCryptography } from "../adapter/outbound/crypto/logout-cryptography";
import { CryptoOidcTokenCryptography } from "../adapter/outbound/crypto/oidc-token-cryptography";
import type { OidcSecretBindings } from "../adapter/outbound/configuration/oidc-provider-settings";
import { OidcClientAuthenticationService } from "../application/services/oidc-client-authentication-service";
import { GeneralLogoutService } from "../application/services/general-logout-service";
import { PrepareGeneralLogoutUseCase } from "../application/use_cases/general-auth/prepare-general-logout";
import { EndGeneralLogoutUseCase } from "../application/use_cases/general-auth/end-general-logout";
import { CheckGeneralLogoutUseCase } from "../application/use_cases/general-auth/check-general-logout";
import { CancelGeneralLogoutUseCase } from "../application/use_cases/general-auth/cancel-general-logout";
import { PrepareRpLogoutUseCase } from "../application/use_cases/oidc/prepare-rp-logout";
import { CheckRpLogoutUseCase } from "../application/use_cases/oidc/check-rp-logout";
import { CompleteRpLogoutUseCase } from "../application/use_cases/oidc/complete-rp-logout";
import type { PrepareGeneralLogout } from "../application/ports/inbound/prepare-general-logout";
import type { EndGeneralLogout } from "../application/ports/inbound/end-general-logout";
import type { CheckGeneralLogout } from "../application/ports/inbound/check-general-logout";
import type { CancelGeneralLogout } from "../application/ports/inbound/cancel-general-logout";
import type { PrepareRpLogout } from "../application/ports/inbound/prepare-rp-logout";
import type { CheckRpLogout } from "../application/ports/inbound/check-rp-logout";
import type { CompleteRpLogout } from "../application/ports/inbound/complete-rp-logout";
import { assembleOidcProvider } from "./oidc-provider";
// OP・RP接続・了承済みUIを提供し、公開は明示的な有効化と固定設定の検証で制御する。
export const OIDC_LOGOUT_IMPLEMENTATION: "foundation" | "complete" = "complete";
export function createGeneralLogout(
  db: D1Database,
  bindings: OidcSecretBindings & { readonly OIDC_LOGOUT_ENABLED?: string },
): {
  readonly prepare: PrepareGeneralLogout;
  readonly stage: StageStandardLogout;
  readonly consume: ConsumeStandardLogout;
  readonly page: PrepareGeneralLogoutPage;
  readonly end: EndGeneralLogout;
  readonly check: CheckGeneralLogout;
  readonly cancel: CancelGeneralLogout;
  readonly prepareRp: PrepareRpLogout;
  readonly checkRp: CheckRpLogout;
  readonly completeRp: CompleteRpLogout;
} {
  const service = new GeneralLogoutService(
    new D1GeneralLogoutUnitOfWork(db),
    new CryptoAuthTokens(),
    new CryptoLogoutCryptography(),
    assembleOidcProvider(bindings),
    new OidcClientAuthenticationService(new CryptoOidcTokenCryptography()),
    bindings.OIDC_LOGOUT_ENABLED === "true",
  );
  const requests = new D1StandardLogoutRequests(
    db,
    bindings.OIDC_SIGNING_KEYS ?? "",
  );
  return {
    stage: new StageStandardLogoutUseCase(service, requests),
    consume: new ConsumeStandardLogoutUseCase(service, requests),
    page: new PrepareGeneralLogoutPageUseCase(
      service,
      new GeneralSessionService(
        new D1GeneralSessionRepository(db),
        new CryptoAuthTokens(),
      ),
      new D1GeneralUserQueries(db),
    ),
    prepare: new PrepareGeneralLogoutUseCase(service),
    end: new EndGeneralLogoutUseCase(service),
    check: new CheckGeneralLogoutUseCase(service),
    cancel: new CancelGeneralLogoutUseCase(service),
    prepareRp: new PrepareRpLogoutUseCase(service),
    checkRp: new CheckRpLogoutUseCase(service),
    completeRp: new CompleteRpLogoutUseCase(service),
  };
}
