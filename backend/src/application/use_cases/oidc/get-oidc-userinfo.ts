import type {
  GetOidcUserInfo,
  GetOidcUserInfoResult,
} from "../../ports/inbound/get-oidc-userinfo";
import type { OidcProviderService } from "../../services/oidc-provider-service";
import type { OidcAccessTokenService } from "../../services/oidc-access-token-service";
/**
 * クライアントがログインした一般ユーザーを識別し、許可されたプロフィールを得るためのUserInfoを提供する。
 * 共通ServiceでAccess Tokenの現在状態と親ログイン・ユーザーを確認し、subに対応する不変の主体IDを返す。
 * 名前などの属性はprofileの権限範囲に限り、無効トークン・権限範囲の不足・確認不能を区別する。
 */
export class GetOidcUserInfoUseCase implements GetOidcUserInfo {
  constructor(
    private readonly provider: OidcProviderService,
    private readonly access: OidcAccessTokenService,
  ) {}
  async execute(input: {
    readonly requestOrigin: string;
    readonly token: string;
  }): Promise<GetOidcUserInfoResult> {
    const settings = await this.provider.readRegistry(input.requestOrigin);
    if (settings.kind !== "ready") {
      return { kind: "unavailable" };
    }
    const checked = await this.access.check(input.token, settings.registry);
    if (checked.kind !== "active") {
      return {
        kind: checked.kind === "invalid" ? "invalid-token" : checked.kind,
      };
    }
    const profile = checked.scope.split(" ").includes("profile");
    return {
      kind: "claims",
      subject: checked.subject,
      name: profile ? checked.name : undefined,
      preferredUsername: profile ? checked.userName : undefined,
    };
  }
}
