import {
  validateOidcAuthorization,
  mayReuseOidcSession,
} from "../../../domain/oidc-authorization";
import type {
  AuthorizeOidc,
  AuthorizeOidcResult,
} from "../../ports/inbound/authorize-oidc";
import type { OidcAuthorizationUnitOfWork } from "../../ports/outbound/oidc-authorization-unit-of-work";
import type { AuthTokens } from "../../ports/outbound/auth-tokens";
import type { OidcProviderService } from "../../services/oidc-provider-service";
import { OidcAuthorizationService } from "../../services/oidc-authorization-service";
/**
 * 保護対象のクライアントから届くOIDC認可要求を受け、一般ログインまたは認可コードの受渡しへ進める。
 * 登録設定に対する要求検証と保存結果の照合を取りまとめ、既存の親ログインを再利用できるか判断する。
 * 安全な戻り先が確認できた応答だけを返し、コード発行でも親の認証時刻は維持する。
 */
export class AuthorizeOidcUseCase implements AuthorizeOidc {
  constructor(
    private readonly provider: OidcProviderService,
    private readonly storage: OidcAuthorizationUnitOfWork,
    private readonly tokens: AuthTokens,
    private readonly saved: OidcAuthorizationService = new OidcAuthorizationService(),
  ) {}
  async execute(
    input: Parameters<AuthorizeOidc["execute"]>[0],
  ): Promise<AuthorizeOidcResult> {
    const settings = await this.provider.readRegistry(input.requestOrigin);
    if (settings.kind !== "ready") {
      return { kind: "unavailable" };
    }
    const ids = input.entries.filter(([key]) => key === "client_id");
    const id = ids.length === 1 ? ids[0]?.[1] : undefined;
    const client = id === undefined ? undefined : settings.registry.find(id);
    const binding = settings.registry.bindings.find((b) => b.clientId === id);
    if (!client || !binding) {
      return { kind: "invalid" };
    }
    const checked = validateOidcAuthorization(client, input.entries);
    if (checked.kind === "error") {
      return checked.response === undefined
        ? { kind: "invalid" }
        : {
            kind: "response",
            resourceName: client.displayName,
            redirectUri: checked.response.redirectUri,
            responseMode: checked.response.responseMode,
            state: checked.response.state,
            issuer: settings.issuer,
            code: undefined,
            error: checked.error,
          };
    }
    const browser = this.tokens.create(),
      code = this.tokens.create();
    const existingBrowserHash =
      input.browserToken === undefined
        ? undefined
        : this.tokens.hash(input.browserToken);
    const result = await this.storage.begin({
      operationId: this.tokens.operationId(),
      id: this.tokens.operationId(),
      parameters: {
        ...checked.parameters,
        registrationHash: binding.registrationHash,
        audience: binding.audience,
      },
      browserHash: browser.hash,
      existingBrowserHash,
      sessionPolicy: client.sessionPolicy,
      ...(client.browserContinuation &&
      checked.parameters.prompt !== "login" &&
      checked.parameters.maxAge !== 0 &&
      input.sessionToken
        ? {
            continuation: {
              id: this.tokens.operationId(),
              hash: this.tokens.create().hash,
            },
          }
        : {}),
      sessionHash:
        input.sessionToken === undefined
          ? undefined
          : this.tokens.hash(input.sessionToken),
      codeHash: code.hash,
    });
    if (result.kind === "denied" && checked.parameters.prompt !== "none") {
      return { kind: "denied" };
    }
    if (result.kind === "login-required" || result.kind === "denied") {
      return {
        kind: "response",
        resourceName: client.displayName,
        redirectUri: checked.parameters.redirectUri,
        responseMode: checked.parameters.responseMode,
        state: checked.parameters.state,
        issuer: settings.issuer,
        code: undefined,
        error: result.kind === "denied" ? "access_denied" : "login_required",
      };
    }
    if (result.kind !== "confirmed") {
      return { kind: "unavailable" };
    }
    if (
      result.request.parameters.registrationHash !== binding.registrationHash ||
      result.request.parameters.audience !== binding.audience
    ) {
      return { kind: "unavailable" };
    }
    const verified = this.saved.verify(result, client);
    if (!verified) {
      return { kind: "unavailable" };
    }
    const p = verified.request.state.parameters;
    if (
      result.outcome === "CODE" &&
      verified.request.state.codeHash === code.hash &&
      mayReuseOidcSession(checked.parameters, verified.session, result.now)
    ) {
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
    const browserToken =
      verified.request.state.browserHash === browser.hash
        ? browser.value
        : existingBrowserHash !== undefined &&
            verified.request.state.browserHash === existingBrowserHash
          ? input.browserToken
          : undefined;
    return result.outcome === "LOGIN" && browserToken !== undefined
      ? { kind: "login", requestId: verified.request.state.id, browserToken }
      : { kind: "unavailable" };
  }
}
