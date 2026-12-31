import { GeneralSessionId } from "../../../domain/general-session";
import type {
  PrepareGeneralLogin,
  PrepareGeneralLoginResult,
} from "../../ports/inbound/prepare-general-login";
import type { OidcAuthorizationUnitOfWork } from "../../ports/outbound/oidc-authorization-unit-of-work";
import type { AuthTokens } from "../../ports/outbound/auth-tokens";
import type { OidcProviderService } from "../../services/oidc-provider-service";
import type { GeneralLoginPreparationService } from "../../services/general-login-preparation-service";
import { OidcAuthorizationService } from "../../services/oidc-authorization-service";
/**
 * 認可要求に対応する一般ログイン画面を再表示し、安全に入力・送信できるフォームを準備する。
 * 要求とブラウザーを確認し、古いフォームの失効と新しいCSRFの保存確定後だけ画面用の値を返す。
 * 元の認可要求の期限は延長せず、期限切れ・不正・確認不能を区別する。
 */
export class PrepareGeneralLoginUseCase implements PrepareGeneralLogin {
  constructor(
    private readonly provider: OidcProviderService,
    private readonly storage: OidcAuthorizationUnitOfWork,
    private readonly tokens: AuthTokens,
    private readonly preparation: GeneralLoginPreparationService,
    private readonly saved: OidcAuthorizationService = new OidcAuthorizationService(),
  ) {}
  async execute(
    input: Parameters<PrepareGeneralLogin["execute"]>[0],
  ): Promise<PrepareGeneralLoginResult> {
    const settings = await this.provider.readRegistry(input.requestOrigin);
    if (settings.kind !== "ready") {
      return { kind: "unavailable" };
    }
    const browserHash =
      input.browserToken === undefined
        ? undefined
        : this.tokens.hash(input.browserToken);
    if (
      !GeneralSessionId.restore(input.authorizationRequestId) ||
      !browserHash
    ) {
      return { kind: "invalid" };
    }
    const prepared = this.preparation.prepare(input.browserToken);
    const result = await this.storage.prepareLogin({
      operationId: this.tokens.operationId(),
      id: input.authorizationRequestId,
      browserHash,
      requestHash: prepared.request.hash,
      csrfHash: prepared.csrf.hash,
    });
    if (result.kind !== "confirmed" && result.kind !== "expired") {
      return { kind: result.kind === "invalid" ? "invalid" : "unavailable" };
    }
    const params = result.request.parameters;
    const client = settings.registry.matches(
      params.clientId,
      params.registrationHash,
      params.audience,
    );
    if (!client) {
      return { kind: "invalid" };
    }
    if (result.kind === "expired") {
      return result.request.id === input.authorizationRequestId &&
        result.request.browserHash === browserHash &&
        this.saved.verifyExpiredRequest(result, client)
        ? {
            kind: "expired",
            displayName: client.displayName,
            resourceOrigin: client.resourceOrigin,
          }
        : { kind: "unavailable" };
    }

    const verified = this.saved.verify(result, client);
    if (
      result.outcome !== "FORM" ||
      !verified ||
      !verified.login ||
      verified.request.state.id !== input.authorizationRequestId ||
      verified.request.state.browserHash !== browserHash ||
      verified.login.state.requestHash !== prepared.request.hash ||
      verified.login.state.csrfHash !== prepared.csrf.hash
    ) {
      return { kind: "unavailable" };
    }
    return {
      kind: "prepared",
      displayName: client.displayName,
      resourceOrigin: client.resourceOrigin,
      expiredSession: result.request.reauthReason === "expired",
      requestId: prepared.request.value,
      csrfToken: prepared.csrf.value,
      expiresAt: verified.login.state.expiresAt,
    };
  }
}
