import type {
  PrepareAdminLogout,
  PrepareAdminLogoutResult,
} from "../../ports/inbound/prepare-admin-logout";
import type { AdminSessionService } from "../../services/admin-session-service";
import type { AdminLogoutService } from "../../services/admin-logout-service";
/** 管理認証の現在状態を確認してから、対象固定の確認操作を保存する。準備後にも親を再検証し、終了は行わない。 */
export class PrepareAdminLogoutUseCase implements PrepareAdminLogout {
  constructor(
    private readonly sessions: Pick<AdminSessionService, "check">,
    private readonly service: AdminLogoutService,
  ) {}
  async execute(
    input: Parameters<PrepareAdminLogout["execute"]>[0],
  ): Promise<PrepareAdminLogoutResult> {
    const checked = await this.sessions.check({ token: input.sessionToken });
    if (checked.kind !== "authenticated") {
      return { kind: checked.kind };
    }
    const hash =
      input.sessionToken === undefined
        ? undefined
        : this.service.tokens.hash(input.sessionToken);
    if (!hash) {
      return { kind: "not-authenticated" };
    }
    const browser = this.service.tokens.create(),
      csrf = this.service.tokens.create(),
      id = this.service.tokens.operationId();
    const saved = await this.service.storage.prepare({
      id,
      targetHash: hash,
      browserHash: browser.hash,
      csrfHash: csrf.hash,
    });
    if (saved.kind !== "observed") {
      return { kind: "unavailable" };
    }
    if (
      saved.operation.id !== id ||
      saved.operation.targetHash !== hash ||
      saved.operation.browserHash !== browser.hash ||
      saved.operation.csrfHash !== csrf.hash ||
      saved.userId === null
    ) {
      return { kind: "unavailable" };
    }
    return {
      kind: "prepared",
      operationId: id,
      browserProof: browser.value,
      csrfToken: csrf.value,
      expiresAt: saved.operation.expiresAt,
      userId: saved.userId,
    };
  }
}
