import type {
  CheckAdminLogout,
  CheckAdminLogoutResult,
} from "../../ports/inbound/check-admin-logout";
import type { AdminLogoutService } from "../../services/admin-logout-service";
/** 管理Cookieの有無から成功を推定せず、元の操作証明で保持済み結果を確認する。セッションを再作成・再終了しない。 */
export class CheckAdminLogoutUseCase implements CheckAdminLogout {
  constructor(private readonly service: AdminLogoutService) {}
  async execute(
    input: Parameters<CheckAdminLogout["execute"]>[0],
  ): Promise<CheckAdminLogoutResult> {
    const found = await this.service.operation(input.operationId);
    if (found.kind !== "ready") {
      return { kind: found.kind };
    }
    const browserHash = this.service.tokens.hash(input.browserProof),
      csrfHash = this.service.tokens.hash(input.csrfToken);
    if (!browserHash || !csrfHash) {
      return { kind: "invalid-request" };
    }
    const status = found.model.status(
      {
        browserHash,
        csrfHash,
        currentHash: undefined,
        now: found.now,
        targetExists: found.targetExists,
      },
      false,
    );
    if (status !== "prepared" && status !== "ended") {
      return { kind: status === "target-changed" ? "invalid-request" : status };
    }
    if (status === "ended" && found.targetExists) {
      return { kind: "unavailable" };
    }
    return { kind: "observed", status };
  }
}
