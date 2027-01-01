import { GeneralSession } from "../../domain/general-session";
import { GeneralLoginRequest } from "../../domain/general-login";
import {
  OidcAuthorizationRequest,
  validateOidcAuthorization,
  oidcCodeExpiresAt,
} from "../../domain/oidc-authorization";
import type { OidcClientRegistration } from "../../domain/oidc-registration";
import type { AuthorizationStorageObservation } from "../ports/outbound/oidc-authorization-unit-of-work";
/**
 * 認可開始・一般ログイン準備・認可続行で、保存結果を安全に応答へ使うための共通照合を担う。
 * 保存境界の観測をDomainへ復元し、現在の登録設定と要求・ログイン・親セッション・コードの対応を再確認する。
 * 保存操作そのものは行わず、整合しない観測を認可成功へ読み替えない。
 */
export class OidcAuthorizationService {
  verify(
    observed: AuthorizationStorageObservation,
    client: OidcClientRegistration,
  ):
    | {
        readonly request: OidcAuthorizationRequest;
        readonly session: GeneralSession | undefined;
        readonly login: GeneralLoginRequest | undefined;
      }
    | undefined {
    const request = this.restoreRequest(observed.request, client);
    const session =
      observed.session === undefined
        ? undefined
        : GeneralSession.restore({ ...observed.session });
    const login =
      observed.login === undefined
        ? undefined
        : GeneralLoginRequest.restore({ ...observed.login });
    if (
      !request ||
      request.status(observed.now) === "unavailable" ||
      request.status(observed.now) === "expired" ||
      (observed.session !== undefined && !session) ||
      (observed.login !== undefined && !login)
    ) {
      return undefined;
    }
    if (observed.outcome === "CODE") {
      const waiting = OidcAuthorizationRequest.restore({
        ...request.state,
        codeHash: null,
      });
      if (
        !session ||
        !waiting ||
        request.state.sessionId !== session.state.id ||
        request.state.codeHash === null ||
        oidcCodeExpiresAt(waiting, session, observed.now) !==
          observed.codeExpiresAt ||
        session.state.lastUsedAt !== observed.now
      ) {
        return undefined;
      }
      if (
        login &&
        (login.state.authorizationRequestId !== request.state.id ||
          login.state.browserHash !== request.state.browserHash ||
          login.state.requestHash !== request.state.loginRequestHash ||
          login.state.consumedAt === null ||
          login.state.consumedAt > observed.now ||
          login.state.revokedAt !== null ||
          observed.login?.sessionId !== session.state.id)
      ) {
        return undefined;
      }
    } else if (observed.outcome === "FORM") {
      if (
        !login ||
        request.status(observed.now) !== "waiting" ||
        login.status(observed.now) !== "valid" ||
        login.state.authorizationRequestId !== request.state.id ||
        login.state.authorizationExpiresAt !== request.state.expiresAt ||
        login.state.browserHash !== request.state.browserHash ||
        login.state.requestHash !== request.state.loginRequestHash
      ) {
        return undefined;
      }
    } else if (
      request.state.codeHash !== null ||
      request.state.sessionId !== null
    ) {
      return undefined;
    }
    return { request, session, login };
  }
  verifyExpiredRequest(
    observed: {
      readonly now: number;
      readonly request: AuthorizationStorageObservation["request"];
    },
    client: OidcClientRegistration,
  ): boolean {
    const request = this.restoreRequest(observed.request, client);
    return (
      request?.status(observed.now) === "expired" &&
      request.state.codeHash === null &&
      request.state.sessionId === null
    );
  }
  private restoreRequest(
    state: AuthorizationStorageObservation["request"],
    client: OidcClientRegistration,
  ): OidcAuthorizationRequest | undefined {
    const p = state.parameters;
    const entries: readonly (readonly [string, string])[] = [
      ["client_id", p.clientId],
      ["redirect_uri", p.redirectUri],
      ["response_type", "code"],
      ["scope", p.scope],
      ["response_mode", p.responseMode],
      ["code_challenge", p.challenge],
      ["code_challenge_method", "S256"],
      ...(p.state === undefined ? [] : [["state", p.state] as const]),
      ...(p.nonce === undefined ? [] : [["nonce", p.nonce] as const]),
      ...(p.prompt === undefined ? [] : [["prompt", p.prompt] as const]),
      ...(p.maxAge === undefined
        ? []
        : [["max_age", String(p.maxAge)] as const]),
    ];
    if (validateOidcAuthorization(client, entries).kind !== "valid") {
      return undefined;
    }
    return OidcAuthorizationRequest.restore({
      ...state,
      parameters: { ...p },
    });
  }
}
