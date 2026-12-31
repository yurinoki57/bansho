import {
  OidcAccessToken,
  authorizeOidcAccessToken,
} from "../../domain/oidc-token";
import {
  GeneralSession,
  GENERAL_SESSION_POLICY,
} from "../../domain/general-session";
import { DisplayName } from "../../domain/general-user";
import { LoginId } from "../../domain/credentials";
import type { OidcClientRegistry } from "../../domain/oidc-registration";
import type { AuthTokens } from "../ports/outbound/auth-tokens";
import type { OidcAccessTokenRepository } from "../ports/outbound/oidc-access-token-repository";
export type CheckOidcAccessTokenResult =
  | {
      readonly kind: "active";
      readonly subject: string;
      readonly clientId: string;
      readonly audience: string;
      readonly scope: string;
      readonly createdAt: number;
      readonly expiresAt: number;
      readonly idleExpiresAt: number;
      readonly name: string;
      readonly userName: string;
    }
  | { readonly kind: "invalid" | "insufficient-scope" | "unavailable" };
/**
 * UserInfoとToken Introspectionが、同じ基準でAccess Tokenの現在の利用可否を確認する共通手順。
 * Repositoryへ現在状態の取得と通常時のみ親セッションの利用更新を依頼し、Domainの判断と取得値を照合する。
 * 有効なら主体の不変IDと現在の属性を返し、公開する属性や応答の選択は各UseCaseへ委ねる。
 * 許可結果や利用者情報をキャッシュせず、無効・権限範囲の不足・確認不能を区別する。
 */
export class OidcAccessTokenService {
  constructor(
    private readonly repository: OidcAccessTokenRepository,
    private readonly tokens: AuthTokens,
  ) {}
  async check(
    value: string,
    registry: OidcClientRegistry,
    authenticatedId?: string,
    activity: "interactive" | "passive" = "interactive",
  ): Promise<CheckOidcAccessTokenResult> {
    const hash = this.tokens.hash(value);
    if (!hash) {
      return { kind: "invalid" };
    }
    const allowed =
      authenticatedId === undefined
        ? registry.bindings
        : registry.bindings.filter((b) => b.clientId === authenticatedId);
    const result = await this.repository.verifyAccess(hash, allowed, activity);
    if (result.kind !== "observed") {
      return { kind: result.kind === "missing" ? "invalid" : "unavailable" };
    }
    const client = registry.matches(
      result.token.clientId,
      result.token.registrationHash ?? "",
      result.token.audience,
    );
    if (
      !client ||
      (authenticatedId !== undefined && authenticatedId !== client.clientId)
    ) {
      return {
        kind: result.verification === "updated" ? "unavailable" : "invalid",
      };
    }
    const token = OidcAccessToken.restore({ ...result.token }),
      parent =
        result.session === undefined
          ? undefined
          : GeneralSession.restore({ ...result.session });
    if (
      !token ||
      token.state.hash !== hash ||
      (result.session !== undefined && !parent)
    ) {
      return { kind: "unavailable" };
    }
    const status = authorizeOidcAccessToken(
      token,
      parent,
      result.user !== undefined,
      { clientId: client.clientId, audience: client.resourceAudience },
      result.now,
      result.verification === (activity === "passive" ? "snapshot" : "updated"),
    );
    if (status !== "active") {
      return { kind: status };
    }
    if (
      !parent ||
      !result.user ||
      result.user.id !== parent.state.generalUserId
    ) {
      return { kind: "unavailable" };
    }
    const userId = LoginId.create(result.user.userId),
      name = DisplayName.create(result.user.displayName);
    if (
      !userId ||
      userId.value !== result.user.userId ||
      !name ||
      name.value !== result.user.displayName
    ) {
      return { kind: "unavailable" };
    }
    return {
      kind: "active",
      subject: parent.state.generalUserId,
      clientId: token.state.clientId,
      audience: token.state.audience,
      scope: token.state.scope,
      createdAt: token.state.createdAt,
      expiresAt: token.state.expiresAt,
      idleExpiresAt: Math.min(
        result.browserDeadline ?? Number.MAX_SAFE_INTEGER,
        parent.state.lastUsedAt + GENERAL_SESSION_POLICY.idle,
      ),
      name: name.value,
      userName: userId.value,
    };
  }
}
