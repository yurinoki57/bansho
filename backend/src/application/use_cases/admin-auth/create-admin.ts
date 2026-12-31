import {
  LoginId,
  InputPassword,
  AdminAccountId,
  AdminAccount,
  StoredCredential,
} from "../../../domain/credentials";
import type {
  CreateAdmin,
  CreateAdminInput,
  CreateAdminResult,
} from "../../ports/inbound/create-admin";
import type { AdminBootstrapRepository } from "../../ports/outbound/admin-bootstrap-repository";
import type { PasswordHasher } from "../../ports/outbound/password-hasher";

/**
 * 管理機能を使い始めるため、初回作成コマンドから最初の管理ユーザーを用意する。
 * 入力検証・パスワードのハッシュ化・内部IDの生成・保存結果の確認を取りまとめる。
 * 既存ユーザーを上書きしない保存Portを使い、作成済みと保存の確認不能を成功とは区別する。
 */
export class CreateAdminUseCase implements CreateAdmin {
  constructor(
    private readonly repository: AdminBootstrapRepository,
    private readonly hasher: PasswordHasher,
    private readonly uuid: () => string,
  ) {}

  async execute(input: CreateAdminInput): Promise<CreateAdminResult> {
    const loginId = LoginId.create(input.userId);
    if (loginId === undefined) {
      return { kind: "invalid-input", field: "userId" };
    }
    const password = InputPassword.create(input.password);
    if (password === undefined) {
      return { kind: "invalid-input", field: "password" };
    }
    const hashed = await this.hasher.hash(password.reveal());
    if (hashed.kind === "unavailable") {
      return { kind: "unavailable" };
    }
    const id = AdminAccountId.restore(this.uuid());
    if (!id) {
      return { kind: "unavailable" };
    }
    const account = new AdminAccount(
      id,
      loginId,
      StoredCredential.restore(hashed.record),
    );
    const saved = await this.repository.saveOnce({
      internalId: account.id.value,
      userIdNormalised: account.loginId.value,
      passwordRecord: account.credential.reveal(),
      operationId: this.uuid(),
    });
    switch (saved.kind) {
      case "created":
        return { kind: "created" };
      case "already-exists":
        return { kind: "already-exists" };
      case "unavailable":
        return { kind: "unavailable" };
    }
  }
}
