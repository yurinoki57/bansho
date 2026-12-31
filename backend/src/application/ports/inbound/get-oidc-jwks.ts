export interface PublishedOidcJwk {
  readonly kty: "RSA";
  readonly n: string;
  readonly e: string;
  readonly kid: string;
  readonly alg: "RS256";
  readonly use: "sig";
}
export type GetOidcJwksResult =
  | { readonly kind: "available"; readonly keys: readonly PublishedOidcJwk[] }
  | { readonly kind: "unavailable" };
/**
 * ID Tokenの署名検証に使う公開鍵の集合を取得する窓口。
 * 要求Originと提供設定を確認して公開用の項目だけを返し、秘密鍵の取得は提供しない。
 */
export interface GetOidcJwks {
  readonly execute: (input: {
    readonly requestOrigin: string;
  }) => Promise<GetOidcJwksResult>;
}
