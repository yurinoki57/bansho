import type {
  CheckAdminSession,
  CheckAdminSessionInput,
  CheckAdminSessionResult,
} from "../../ports/inbound/check-admin-session";
import type { AdminSessionService } from "../../services/admin-session-service";

/**
 * 管理画面の再表示などで、ブラウザーが保持する管理ログインを現在も使えるか確認する。
 * 共通Serviceへ検証と利用更新を依頼し、入力側Adapterへ認証済み・未認証・期限切れ・確認不能を返す。
 * Cookieの残存だけを根拠にせず、新たなログインやセッション発行は行わない。
 */
export class CheckAdminSessionUseCase implements CheckAdminSession {
  constructor(private readonly sessions: Pick<AdminSessionService, "check">) {}

  async execute(
    input: CheckAdminSessionInput,
  ): Promise<CheckAdminSessionResult> {
    const result = await this.sessions.check({ token: input.token });
    switch (result.kind) {
      case "authenticated":
        return { kind: "authenticated" };
      case "not-authenticated":
        return { kind: "not-authenticated" };
      case "expired":
        return { kind: "expired" };
      case "unavailable":
        return { kind: "unavailable" };
    }
  }
}
