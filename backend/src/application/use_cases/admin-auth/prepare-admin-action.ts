import { AdminSession } from "../../../domain/auth-state";
import { AdminActionToken } from "../../../domain/admin-action-token";
import type {
  PrepareAdminAction,
  PrepareAdminActionResult,
} from "../../ports/inbound/prepare-admin-action";
import type { AdminActionRepository } from "../../ports/outbound/admin-action-repository";
import type { AuthTokens } from "../../ports/outbound/auth-tokens";
/**
 * 管理ユーザーが一般ユーザーを追加・編集・削除するフォームの更新用CSRFトークンを準備する。
 * 有効な管理セッションに独立したトークンを結び付け、保存した状態とDomainの判断を照合する。
 * 保存確認後だけ元値を返し、アカウントの更新やトークン消費自体は行わない。
 */
export class PrepareAdminActionUseCase implements PrepareAdminAction {
  constructor(
    private readonly repository: AdminActionRepository,
    private readonly tokens: AuthTokens,
    private readonly scope: (hash: string) => string = (hash) => hash,
  ) {}
  async execute(input: {
    readonly sessionToken: string | undefined;
  }): Promise<PrepareAdminActionResult> {
    const hash =
      input.sessionToken === undefined
        ? undefined
        : this.tokens.hash(input.sessionToken);
    if (!hash) {
      return { kind: "not-authenticated" };
    }
    const raw = this.tokens.create();
    const token = { value: raw.value, hash: this.scope(raw.hash) };
    const result = await this.repository.issue(hash, token.hash);
    if (result.kind === "missing") {
      return { kind: "not-authenticated" };
    }
    if (result.kind === "unavailable") {
      return { kind: "unavailable" };
    }
    const status =
      AdminSession.restore(result.session)?.status(
        result.now,
        result.accountExists,
      ) ?? "unavailable";
    if (status === "expired") {
      return { kind: "expired" };
    }
    if (status === "missing") {
      return { kind: "not-authenticated" };
    }
    const action =
      result.action === undefined
        ? undefined
        : AdminActionToken.restore(result.action);
    if (
      status !== "active" ||
      result.session.tokenHash !== hash ||
      action?.state.tokenHash !== token.hash ||
      action.status(hash, result.now) !== "valid"
    ) {
      return { kind: "unavailable" };
    }
    return {
      kind: "prepared",
      csrfToken: token.value,
      expiresAt: action.state.expiresAt,
    };
  }
}
