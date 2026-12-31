import {
  GeneralUser,
  GeneralUserId,
  DisplayName,
} from "../../../domain/general-user";
import {
  LoginId,
  InputPassword,
  StoredCredential,
} from "../../../domain/credentials";
import type {
  CreateGeneralUser,
  CreateGeneralUserInput,
  CreateGeneralUserResult,
} from "../../ports/inbound/create-general-user";
import type { AdminActionService } from "../../services/admin-action-service";
import type { GeneralUserCreateUnitOfWork } from "../../ports/outbound/general-user-create-unit-of-work";
import type { AuthTokens } from "../../ports/outbound/auth-tokens";
import type { PasswordHasher } from "../../ports/outbound/password-hasher";
/**
 * 管理ユーザーが、保護対象にログインできる一般ユーザーを追加する操作を取りまとめる。
 * 管理権限と更新要求の事前確認後に、入力検証・初期パスワードのハッシュ化・不変IDの生成を行う。
 * 保存時にも権限を再検証し、作成・保護トークン消費・管理セッション利用更新を同じ確定処理へ渡す。
 */
export class CreateGeneralUserUseCase implements CreateGeneralUser {
  constructor(
    private readonly actions: Pick<AdminActionService, "check">,
    private readonly hasher: PasswordHasher,
    private readonly tokens: AuthTokens,
    private readonly unit: GeneralUserCreateUnitOfWork,
  ) {}
  async execute(
    input: CreateGeneralUserInput,
  ): Promise<CreateGeneralUserResult> {
    const access = await this.actions.check({
      sessionToken: input.sessionToken,
      csrfToken: input.csrfToken,
    });
    if (access.kind !== "authorized") {
      return { kind: access.kind };
    }
    const loginId = LoginId.create(input.userId);
    const name = DisplayName.create(input.displayName);
    const password = InputPassword.create(input.password);
    if (!loginId || !name || !password) {
      return { kind: "invalid-input" };
    }
    const hashed = await this.hasher.hash(password.reveal());
    if (hashed.kind !== "hashed") {
      return { kind: "unavailable" };
    }
    const id = GeneralUserId.restore(this.tokens.operationId());
    if (!id) {
      return { kind: "unavailable" };
    }
    const result = await this.unit.confirm({
      operationId: this.tokens.operationId(),
      sessionHash: access.sessionHash,
      actionHash: access.actionHash,
      user: GeneralUser.create(
        id,
        loginId,
        name,
        StoredCredential.restore(hashed.record),
      ),
    });
    if (result.kind !== "created") {
      return { kind: result.kind };
    }
    return {
      kind: "created",
      user: {
        id: result.user.id,
        userId: result.user.userId,
        displayName: result.user.displayName,
        version: result.user.version,
      },
    };
  }
}
