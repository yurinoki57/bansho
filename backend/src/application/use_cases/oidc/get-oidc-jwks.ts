import type {
  GetOidcJwks,
  GetOidcJwksResult,
} from "../../ports/inbound/get-oidc-jwks";
import type { OidcProviderService } from "../../services/oidc-provider-service";
/**
 * クライアントが番所のID Tokenの署名を検証するため、対応する公開鍵の集合を提供する。
 * OPの設定と要求Originを確認し、公開鍵の固定項目だけを結果へ移す。
 * 秘密鍵のパラメーターは返さず、設定が確認できない場合は公開しない。
 */
export class GetOidcJwksUseCase implements GetOidcJwks {
  constructor(private readonly provider: OidcProviderService) {}
  async execute(input: {
    readonly requestOrigin: string;
  }): Promise<GetOidcJwksResult> {
    const result = await this.provider.readRegistry(input.requestOrigin);
    if (result.kind !== "ready") {
      return { kind: "unavailable" };
    }
    return {
      kind: "available",
      keys: result.publicKeys.map((key) => ({
        kty: key.kty,
        n: key.n,
        e: key.e,
        kid: key.kid,
        alg: key.alg,
        use: key.use,
      })),
    };
  }
}
