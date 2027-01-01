import type { OidcClientRegistration } from "../../domain/oidc-registration";
import type { OidcTokenCryptography } from "../ports/outbound/oidc-token-cryptography";
/**
 * コード交換とToken Introspectionで共通する、番所へ問い合わせる登録クライアントの認証を担う。
 * 秘密情報のハッシュを定数時間比較するPortと、登録clientのIDを照合するDomainの判断を組み合わせる。
 * 利用者のパスワード認証やブラウザーのCookieを代用せず、クライアント認証だけを返す。
 */
export class OidcClientAuthenticationService {
  constructor(private readonly cryptography: OidcTokenCryptography) {}
  authenticate(
    client: OidcClientRegistration,
    credentials: { readonly clientId: string; readonly secret: string },
  ): boolean {
    const valid = this.cryptography.verifyClientSecret(
      credentials.secret,
      client.clientSecretHash,
    );
    return client.acceptsAuthentication(credentials.clientId, valid);
  }
}
