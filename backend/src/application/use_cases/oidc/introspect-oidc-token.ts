import type {
  IntrospectOidcToken,
  IntrospectOidcTokenResult,
} from "../../ports/inbound/introspect-oidc-token";
import type { OidcProviderService } from "../../services/oidc-provider-service";
import type { OidcAccessTokenService } from "../../services/oidc-access-token-service";
import type { OidcClientAuthenticationService } from "../../services/oidc-client-authentication-service";
/**
 * 発行済みAccess Tokenが現在も利用可能かを問い合わせるToken Introspectionを取りまとめる。
 * 発行後の期限切れやユーザー削除を保護対象の入口でのアクセス判断へ反映するため、
 * 問い合わせ元の認証と、トークン・親セッション・ユーザーの現在状態の確認を行う。
 * 自動照会では利用更新を求めず、有効時だけ照会方式を返す。
 * 無効と確認不能を区別して返し、保護対象へのプロキシ処理や最終的なアクセス許可は行わない。
 */
export class IntrospectOidcTokenUseCase implements IntrospectOidcToken {
  constructor(
    private readonly provider: OidcProviderService,
    private readonly clients: OidcClientAuthenticationService,
    private readonly access: OidcAccessTokenService,
  ) {}
  async execute(
    input: Parameters<IntrospectOidcToken["execute"]>[0],
  ): Promise<IntrospectOidcTokenResult> {
    const settings = await this.provider.readRegistry(input.requestOrigin);
    if (settings.kind !== "ready") {
      return { kind: "error", error: "temporarily_unavailable" };
    }
    const client = settings.registry.find(input.clientId);
    if (
      !client ||
      !this.clients.authenticate(client, {
        clientId: input.clientId,
        secret: input.clientSecret,
      })
    ) {
      return { kind: "error", error: "invalid_client" };
    }
    if (
      input.token === undefined ||
      input.token.length < 1 ||
      input.token.length > 4096
    ) {
      return { kind: "error", error: "invalid_request" };
    }
    const checked = await this.access.check(
      input.token,
      settings.registry,
      client.clientId,
      input.activity,
    );
    if (checked.kind === "unavailable") {
      return { kind: "error", error: "temporarily_unavailable" };
    }
    if (checked.kind !== "active") {
      return { kind: "inactive" };
    }
    return {
      kind: "active",
      activity: input.activity,
      clientId: checked.clientId,
      subject: checked.subject,
      audience: checked.audience,
      scope: checked.scope,
      idleExpiresAtSeconds: Math.floor(checked.idleExpiresAt / 1000),
      expiresAtSeconds: Math.floor(checked.expiresAt / 1000),
      issuedAtSeconds: Math.floor(checked.createdAt / 1000),
    };
  }
}
