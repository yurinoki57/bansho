import type {
  ListGeneralUsers,
  ListGeneralUsersResult,
} from "../../ports/inbound/list-general-users";
import type { AdminSessionService } from "../../services/admin-session-service";
import type { GeneralUserQueries } from "../../ports/outbound/general-user-queries";
/**
 * 管理ユーザーが管理対象の一般ユーザーを選べるよう、一覧用の公開項目を取得する。
 * 管理セッションを確認してからQueriesへ参照を依頼し、空一覧と取得不能を区別する。
 * 資格情報は取得せず、管理セッションの利用更新は共通Serviceへ委ねる。
 */
export class ListGeneralUsersUseCase implements ListGeneralUsers {
  constructor(
    private readonly sessions: Pick<AdminSessionService, "check">,
    private readonly queries: GeneralUserQueries,
  ) {}
  async execute(input: {
    readonly sessionToken: string | undefined;
  }): Promise<ListGeneralUsersResult> {
    const access = await this.sessions.check({ token: input.sessionToken });
    if (access.kind !== "authenticated") {
      return { kind: access.kind };
    }
    const result = await this.queries.list();
    if (result.kind === "unavailable") {
      return { kind: "unavailable" };
    }
    return {
      kind: "listed",
      users: result.users.map((user) => ({
        id: user.id,
        userId: user.userId,
        displayName: user.displayName,
        version: user.version,
      })),
    };
  }
}
