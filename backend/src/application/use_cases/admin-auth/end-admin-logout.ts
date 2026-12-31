import type {
  EndAdminLogout,
  EndAdminLogoutResult,
} from "../../ports/inbound/end-admin-logout";
import type { AdminLogoutService } from "../../services/admin-logout-service";
/** 管理専用の証明・CSRFと現在Cookieを照合し、保存時の再検証と対象親・action tokenの削除を依頼する。 */
export class EndAdminLogoutUseCase implements EndAdminLogout {
  constructor(private readonly service: AdminLogoutService) {}
  async execute(
    input: Parameters<EndAdminLogout["execute"]>[0],
  ): Promise<EndAdminLogoutResult> {
    const found = await this.service.operation(input.operationId);
    if (found.kind !== "ready") {
      return { kind: found.kind };
    }
    const browserHash = this.service.tokens.hash(input.browserProof),
      csrfHash = this.service.tokens.hash(input.csrfToken),
      currentHash =
        input.sessionToken === undefined
          ? undefined
          : this.service.tokens.hash(input.sessionToken);
    if (
      !browserHash ||
      !csrfHash ||
      (input.sessionToken !== undefined && !currentHash)
    ) {
      return { kind: "invalid-request" };
    }
    const status = found.model.status(
      {
        browserHash,
        csrfHash,
        currentHash,
        now: found.now,
        targetExists: found.targetExists,
      },
      true,
    );
    if (status !== "prepared" && status !== "ended") {
      return { kind: status };
    }
    const result = await this.service.storage.end({
      id: input.operationId,
      browserHash,
      csrfHash,
      currentHash,
      decisionId: this.service.tokens.operationId(),
    });
    return result.kind === "ended"
      ? {
          kind: "ended",
          clearSessionCookie: currentHash === found.model.state.targetHash,
          next: "/admin/login",
        }
      : { kind: result.kind };
  }
}
