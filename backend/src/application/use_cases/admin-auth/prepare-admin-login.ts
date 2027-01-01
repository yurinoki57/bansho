import type {
  PrepareAdminLogin,
  PrepareAdminLoginInput,
  PrepareAdminLoginResult,
} from "../../ports/inbound/prepare-admin-login";
import type { AdminSessionService } from "../../services/admin-session-service";
import type { AdminLoginRequestRepository } from "../../ports/outbound/admin-login-request-repository";
import type { AuthTokens } from "../../ports/outbound/auth-tokens";

/**
 * 管理ログイン画面を開く際、再入力の要否と安全に送信できるフォームの準備を取りまとめる。
 * 共通Serviceで管理セッションを確認し、未認証・期限切れならブラウザーとCSRFに結び付く認証前要求を発行する。
 * 確認不能時は発行せず、要求の保存を確認してから画面用の値を返す。
 */
export class PrepareAdminLoginUseCase implements PrepareAdminLogin {
  constructor(
    private readonly sessions: Pick<AdminSessionService, "check">,
    private readonly repository: AdminLoginRequestRepository,
    private readonly tokens: AuthTokens,
  ) {}
  async execute(
    input: PrepareAdminLoginInput,
  ): Promise<PrepareAdminLoginResult> {
    const session = await this.sessions.check({ token: input.sessionToken });
    if (session.kind === "authenticated") {
      return { kind: "redirect" };
    }
    if (session.kind === "unavailable") {
      return { kind: "unavailable" };
    }
    const request = this.tokens.create();
    const csrf = this.tokens.create();
    const browser = this.tokens.create();
    const existingBrowserHash =
      input.browserToken === undefined
        ? undefined
        : this.tokens.hash(input.browserToken);
    const saved = await this.repository.save({
      requestHash: request.hash,
      csrfHash: csrf.hash,
      newBrowserHash: browser.hash,
      existingBrowserHash,
    });
    if (saved.kind === "unavailable") {
      return { kind: "unavailable" };
    }
    let browserToken: string;
    if (saved.browserHash === browser.hash) {
      browserToken = browser.value;
    } else if (
      saved.browserHash === existingBrowserHash &&
      input.browserToken !== undefined
    ) {
      browserToken = input.browserToken;
    } else {
      return { kind: "unavailable" };
    }
    return {
      kind: "ready",
      requestId: request.value,
      csrfToken: csrf.value,
      browserToken,
      expired: session.kind === "expired" || input.expiredReason,
    };
  }
}
