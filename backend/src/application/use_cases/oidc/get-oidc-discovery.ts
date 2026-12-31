import type {
  GetOidcDiscovery,
  GetOidcDiscoveryResult,
} from "../../ports/inbound/get-oidc-discovery";
import type { OidcProviderService } from "../../services/oidc-provider-service";
/**
 * ログイン連携するクライアントが、番所のエンドポイントと対応方式を知るための標準metadataを提供する。
 * OP一式の完成状態と登録設定を共通Serviceで確認し、固定issuerに対応する公開情報を組み立てる。
 * 要求Originが一致しない場合や設定を確認できない場合は公開しない。
 */
export class GetOidcDiscoveryUseCase implements GetOidcDiscovery {
  constructor(
    private readonly provider: OidcProviderService,
    private readonly logoutEnabled = false,
  ) {}
  async execute(input: {
    readonly requestOrigin: string;
  }): Promise<GetOidcDiscoveryResult> {
    const result = await this.provider.readRegistry(input.requestOrigin);
    if (result.kind !== "ready") {
      return { kind: "unavailable" };
    }
    const issuer = result.issuer;
    return {
      kind: "available",
      document: {
        issuer,
        ...(this.logoutEnabled && result.registry.supportsLogout()
          ? { end_session_endpoint: issuer + "/oidc/logout" }
          : {}),
        authorization_endpoint: issuer + "/oidc/authorize",
        token_endpoint: issuer + "/oidc/token",
        jwks_uri: issuer + "/oidc/jwks",
        userinfo_endpoint: issuer + "/oidc/userinfo",
        introspection_endpoint: issuer + "/oidc/introspect",
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code"],
        response_modes_supported: ["query", "form_post"],
        subject_types_supported: ["public"],
        id_token_signing_alg_values_supported: ["RS256"],
        token_endpoint_auth_methods_supported: ["client_secret_basic"],
        introspection_endpoint_auth_methods_supported: ["client_secret_basic"],
        code_challenge_methods_supported: ["S256"],
        scopes_supported: ["openid", "profile"],
        claims_supported: [
          "iss",
          "sub",
          "aud",
          "iat",
          "exp",
          "auth_time",
          "nonce",
          "name",
          "preferred_username",
          ...(this.logoutEnabled && result.registry.supportsLogout()
            ? ["sid"]
            : []),
        ],
        authorization_response_iss_parameter_supported: true,
        claims_parameter_supported: false,
        request_parameter_supported: false,
        request_uri_parameter_supported: false,
      },
    };
  }
}
