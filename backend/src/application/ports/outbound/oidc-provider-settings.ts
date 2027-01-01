import type {
  OidcIssuer,
  OidcClientRegistry,
} from "../../../domain/oidc-registration";
export interface OidcConfiguredPublicKey {
  readonly kty: "RSA";
  readonly n: string;
  readonly e: string;
  readonly kid: string;
  readonly alg: "RS256";
  readonly use: "sig";
}
export type LoadOidcProviderSettingsResult =
  | {
      readonly kind: "configured";
      readonly issuer: OidcIssuer;
      readonly registry: OidcClientRegistry;
      readonly publicKeys: readonly OidcConfiguredPublicKey[];
    }
  | { readonly kind: "unavailable" };
/**
 * OIDCの各操作が信頼する、発行元・登録クライアント・公開鍵の設定を取得するための契約。
 * configuredは検証済みの設定を表し、秘密鍵やクライアント秘密値そのものを公開情報へ含めない。
 * 個別ユーザーやセッションの現在状態を取得する契約ではない。
 */
export interface OidcProviderSettings {
  readonly load: () => Promise<LoadOidcProviderSettingsResult>;
}
