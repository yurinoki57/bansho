import type {
  CancelAdminLogout,
  CancelAdminLogoutResult,
} from "../../ports/inbound/cancel-admin-logout";
import type { AdminLogoutService } from "../../services/admin-logout-service";
/** 未実行の管理確認を取り消し、対象親と管理Cookieを変更しない。 */
export class CancelAdminLogoutUseCase implements CancelAdminLogout {
  constructor(private readonly service: AdminLogoutService) {}
  async execute(
    input: Parameters<CancelAdminLogout["execute"]>[0],
  ): Promise<CancelAdminLogoutResult> {
    const browserHash = this.service.tokens.hash(input.browserProof),
      csrfHash = this.service.tokens.hash(input.csrfToken);
    if (!browserHash || !csrfHash) {
      return { kind: "invalid-request" };
    }
    return this.service.storage.cancel({
      id: input.operationId,
      browserHash,
      csrfHash,
    });
  }
}
