import type {
  PrepareGeneralLogout,
  PrepareGeneralLogoutResult,
} from "../../ports/inbound/prepare-general-logout";
import type { GeneralLogoutService } from "../../services/general-logout-service";
/** 標準要求と現在の一般Cookieを照合し、確認画面用の独立した証明を保存する。親は終了しない。 */
export class PrepareGeneralLogoutUseCase implements PrepareGeneralLogout {
  constructor(private readonly service: GeneralLogoutService) {}
  async execute(
    i: Parameters<PrepareGeneralLogout["execute"]>[0],
  ): Promise<PrepareGeneralLogoutResult> {
    const r = await this.service.prepare(i);
    return r.kind === "prepared"
      ? {
          kind: r.kind,
          operationId: r.operationId,
          browserProof: r.browserProof,
          csrfToken: r.csrfToken,
          expiresAt: r.expiresAt,
          subject: r.subject,
          state: r.state,
          alreadyEnded: r.alreadyEnded,
          rpBound: r.rpBound,
        }
      : { kind: r.kind };
  }
}
