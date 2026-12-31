import {
  GeneralUserId,
  DisplayName,
  isUserVersion,
} from "../../../domain/general-user";
import { LoginId } from "../../../domain/credentials";
import type {
  EditGeneralUser,
  EditGeneralUserInput,
  EditGeneralUserResult,
} from "../../ports/inbound/edit-general-user";
import type { AdminActionService } from "../../services/admin-action-service";
import type { GeneralUserRepository } from "../../ports/outbound/general-user-repository";
import type { GeneralUserEditUnitOfWork } from "../../ports/outbound/general-user-edit-unit-of-work";
import type { AuthTokens } from "../../ports/outbound/auth-tokens";
/**
 * 管理ユーザーが一般ユーザーのログイン用ID・表示名を、確認した版に基づいて変更する。
 * 権限と更新要求・入力を検証し、Domainで変更候補を作って保存時にも競合を再検証する。
 * 不変UUIDと資格情報を保ち、保存結果を確認できた場合だけ更新済みの公開項目を返す。
 */
export class EditGeneralUserUseCase implements EditGeneralUser {
  constructor(
    private readonly actions: Pick<AdminActionService, "check">,
    private readonly repository: GeneralUserRepository,
    private readonly tokens: AuthTokens,
    private readonly unit: GeneralUserEditUnitOfWork,
  ) {}
  async execute(input: EditGeneralUserInput): Promise<EditGeneralUserResult> {
    const access = await this.actions.check({
      sessionToken: input.sessionToken,
      csrfToken: input.csrfToken,
    });
    if (access.kind !== "authorized") {
      return { kind: access.kind };
    }
    const id = GeneralUserId.restore(input.id);
    const loginId = LoginId.create(input.userId);
    const name = DisplayName.create(input.displayName);
    if (!id || !loginId || !name || !isUserVersion(input.expectedVersion)) {
      return { kind: "invalid-input" };
    }
    const found = await this.repository.find(id);
    if (found.kind !== "found") {
      return { kind: found.kind };
    }
    const change = found.user.edit(input.expectedVersion, loginId, name);
    if (change.kind === "conflict") {
      return { kind: "version-conflict" };
    }
    if (change.kind === "unavailable") {
      return { kind: "unavailable" };
    }
    const result = await this.unit.confirm({
      operationId: this.tokens.operationId(),
      sessionHash: access.sessionHash,
      actionHash: access.actionHash,
      expectedVersion: input.expectedVersion,
      user: change.user,
    });
    if (result.kind !== "updated") {
      return { kind: result.kind };
    }
    return {
      kind: "updated",
      user: {
        id: result.user.id,
        userId: result.user.userId,
        displayName: result.user.displayName,
        version: result.user.version,
      },
    };
  }
}
