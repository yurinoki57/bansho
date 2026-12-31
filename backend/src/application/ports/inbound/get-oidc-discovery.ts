export interface OidcDiscoveryDocument {
  readonly issuer: string;
  readonly end_session_endpoint?: string;
  readonly authorization_endpoint: string;
  readonly token_endpoint: string;
  readonly jwks_uri: string;
  readonly userinfo_endpoint: string;
  readonly introspection_endpoint: string;
  readonly response_types_supported: readonly string[];
  readonly grant_types_supported: readonly string[];
  readonly response_modes_supported: readonly string[];
  readonly subject_types_supported: readonly string[];
  readonly id_token_signing_alg_values_supported: readonly string[];
  readonly token_endpoint_auth_methods_supported: readonly string[];
  readonly introspection_endpoint_auth_methods_supported: readonly string[];
  readonly code_challenge_methods_supported: readonly string[];
  readonly scopes_supported: readonly string[];
  readonly claims_supported: readonly string[];
  readonly authorization_response_iss_parameter_supported: boolean;
  readonly claims_parameter_supported: boolean;
  readonly request_parameter_supported: boolean;
  readonly request_uri_parameter_supported: boolean;
}
export type GetOidcDiscoveryResult =
  | { readonly kind: "available"; readonly document: OidcDiscoveryDocument }
  | { readonly kind: "unavailable" };
/**
 * OIDCクライアントが連携先と対応方式を見つけるための、公開metadataの取得窓口。
 * 要求Originに対応する固定issuerの情報を返し、提供設定を確認できなければunavailableとする。
 */
export interface GetOidcDiscovery {
  readonly execute: (input: {
    readonly requestOrigin: string;
  }) => Promise<GetOidcDiscoveryResult>;
}
