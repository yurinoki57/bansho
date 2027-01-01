import type { PrepareGeneralLogoutPage } from "../../ports/inbound/prepare-general-logout-page";
import type { GeneralLogoutService } from "../../services/general-logout-service";
import type { GeneralSessionService } from "../../services/general-session-service";
import type { GeneralUserQueries } from "../../ports/outbound/general-user-queries";
/** 現在の親ログインを再確認してから対象固定の準備と公開アカウント取得を取りまとめる。画面への証明以外の認証情報は返さない。 */
export class PrepareGeneralLogoutPageUseCase implements PrepareGeneralLogoutPage {
  constructor(
    private readonly service: GeneralLogoutService,
    private readonly sessions: GeneralSessionService,
    private readonly users: GeneralUserQueries,
  ) {}
  async execute(
    i: Parameters<PrepareGeneralLogoutPage["execute"]>[0],
  ): ReturnType<PrepareGeneralLogoutPage["execute"]> {
    const config = await this.service.configuration(i.requestOrigin);
    if (config.kind !== "ready") {
      return { kind: "unavailable" };
    }
    const session = await this.sessions.check(i.sessionToken);
    if (session.kind === "unavailable") {
      return { kind: "unavailable" };
    }
    const r = await this.service.prepare({
      requestOrigin: i.requestOrigin,
      parameters: i.parameters,
      browserProofs: i.browserProofs,
      sessionToken:
        session.kind === "authenticated" ? i.sessionToken : undefined,
    });
    if (r.kind !== "prepared") {
      return { kind: r.kind };
    }
    let userId = "";
    if (r.subject !== null) {
      const user = await this.users.find(r.subject);
      if (user.kind === "unavailable") {
        return user;
      }
      if (user.kind === "found") {
        userId = user.user.userId;
      }
    }
    return {
      kind: "prepared",
      operationId: r.operationId,
      browserProof: r.browserProof,
      csrfToken: r.csrfToken,
      state: r.state,
      userId,
      displayName: r.displayName,
      resourceOrigin: r.resourceOrigin,
      rpBound: r.rpBound,
      alreadyEnded: r.alreadyEnded,
      clearSessionCookie:
        i.sessionToken !== undefined && session.kind !== "authenticated",
    };
  }
}
