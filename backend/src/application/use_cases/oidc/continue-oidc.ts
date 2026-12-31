import { GeneralSessionId } from "../../../domain/general-session";
import type {
  ContinueOidc,
  ContinueOidcResult,
} from "../../ports/inbound/continue-oidc";
import type { OidcAuthorizationUnitOfWork } from "../../ports/outbound/oidc-authorization-unit-of-work";
import type { AuthTokens } from "../../ports/outbound/auth-tokens";
import type { OidcProviderService } from "../../services/oidc-provider-service";
import { OidcAuthorizationService } from "../../services/oidc-authorization-service";
/**
 * 一般ログインの成功後、元のクライアントへの認可応答を再開して認可コードを渡す。
 * 同じブラウザー・要求・消費済みログイン・親セッションの対応を再検証し、一度だけのコード発行を手配する。
 * 発行の確定と保存結果の整合を確認した場合だけ元値を返し、トークンへの交換は担当しない。
 */
export class ContinueOidcUseCase implements ContinueOidc {
  constructor(
    private readonly provider: OidcProviderService,
    private readonly storage: OidcAuthorizationUnitOfWork,
    private readonly tokens: AuthTokens,
    private readonly saved: OidcAuthorizationService = new OidcAuthorizationService(),
  ) {}
  async execute(
    input: Parameters<ContinueOidc["execute"]>[0],
  ): Promise<ContinueOidcResult> {
    const settings = await this.provider.readRegistry(input.requestOrigin);
    if (settings.kind !== "ready") {
      return { kind: "unavailable" };
    }
    const browserHash =
        input.browserToken === undefined
          ? undefined
          : this.tokens.hash(input.browserToken),
      sessionHash =
        input.sessionToken === undefined
          ? undefined
          : this.tokens.hash(input.sessionToken);
    if (
      !GeneralSessionId.restore(input.requestId) ||
      !browserHash ||
      !sessionHash
    ) {
      return { kind: "invalid" };
    }
    const code = this.tokens.create();
    const result = await this.storage.issueCode({
      operationId: this.tokens.operationId(),
      id: input.requestId,
      browserHash,
      sessionHash,
      codeHash: code.hash,
      bindings: settings.registry.bindings,
    });
    if (result.kind === "denied") {
      return { kind: "denied" };
    }
    if (result.kind !== "confirmed") {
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
    const verified = this.saved.verify(result, client);
    if (
      !verified ||
      result.outcome !== "CODE" ||
      verified.request.state.id !== input.requestId ||
      verified.request.state.browserHash !== browserHash ||
      verified.request.state.codeHash !== code.hash ||
      verified.session?.state.tokenHash !== sessionHash ||
      result.login?.sessionId !== verified.session.state.id ||
      verified.login?.state.consumedAt === null ||
      verified.login?.state.revokedAt !== null
    ) {
      return { kind: "unavailable" };
    }
    const p = verified.request.state.parameters;
    return {
      kind: "response",
      resourceName: client.displayName,
      redirectUri: p.redirectUri,
      responseMode: p.responseMode,
      state: p.state,
      issuer: settings.issuer,
      code: code.value,
      error: undefined,
    };
  }
}
