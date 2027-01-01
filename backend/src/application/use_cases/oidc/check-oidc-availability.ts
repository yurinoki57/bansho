import type {
  CheckOidcAvailability,
  CheckOidcAvailabilityResult,
} from "../../ports/inbound/check-oidc-availability";
import type { OidcProviderService } from "../../services/oidc-provider-service";
/**
 * 一般認証の入力処理を始めてよいか、番所がOIDCの提供に必要な状態かを入力側Adapterへ伝える。
 * 固定issuer・登録設定・鍵・実装の完成状態を共通Serviceで確認する。
 * 個々のユーザーの認証やトークンの有効性は、この利用可能判定に含めない。
 */
export class CheckOidcAvailabilityUseCase implements CheckOidcAvailability {
  constructor(private readonly provider: OidcProviderService) {}
  async execute(input: {
    readonly requestOrigin: string;
  }): Promise<CheckOidcAvailabilityResult> {
    const result = await this.provider.readRegistry(input.requestOrigin);
    return { kind: result.kind === "ready" ? "available" : "unavailable" };
  }
}
