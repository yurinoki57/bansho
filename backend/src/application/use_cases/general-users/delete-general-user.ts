import { GeneralUserId, isUserVersion } from "../../../domain/general-user";
import type {
  DeleteGeneralUser,
  DeleteGeneralUserInput,
  DeleteGeneralUserResult,
} from "../../ports/inbound/delete-general-user";
import type { AdminActionService } from "../../services/admin-action-service";
import type { GeneralUserRepository } from "../../ports/outbound/general-user-repository";
import type { GeneralUserDeleteUnitOfWork } from "../../ports/outbound/general-user-delete-unit-of-work";
import type { AuthTokens } from "../../ports/outbound/auth-tokens";
/**
 * 管理ユーザーが確認した一般ユーザーを、別のアカウントや更新済みの版と取り違えずに削除する。
 * 管理権限と更新要求を事前確認し、不変UUIDと確認時の版を固定して削除を依頼する。
 * 削除と管理更新保護の消費・利用更新を原子的に確定し、競合・対象消失・結果不明を成功と区別する。
 */
export class DeleteGeneralUserUseCase implements DeleteGeneralUser {
  constructor(
    private readonly actions: Pick<AdminActionService, "check">,
    private readonly repository: GeneralUserRepository,
    private readonly tokens: AuthTokens,
    private readonly unit: GeneralUserDeleteUnitOfWork,
  ) {}
  async execute(
    input: DeleteGeneralUserInput,
  ): Promise<DeleteGeneralUserResult> {
    const access = await this.actions.check({
      sessionToken: input.sessionToken,
      csrfToken: input.csrfToken,
    });
    if (access.kind !== "authorized") {
      return { kind: access.kind };
    }
    const id = GeneralUserId.restore(input.id);
    if (!id || !isUserVersion(input.expectedVersion)) {
      return { kind: "invalid-input" };
    }
    const found = await this.repository.find(id);
    if (found.kind !== "found") {
      return { kind: found.kind };
    }
    if (!found.user.canDelete(input.expectedVersion)) {
      return { kind: "version-conflict" };
    }
    const result = await this.unit.confirm({
      operationId: this.tokens.operationId(),
      sessionHash: access.sessionHash,
      actionHash: access.actionHash,
      id: found.user.id,
      expectedVersion: input.expectedVersion,
    });
    return { kind: result.kind };
  }
}
