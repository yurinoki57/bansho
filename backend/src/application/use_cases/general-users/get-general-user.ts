import { GeneralUserId } from "../../../domain/general-user";
import type {
  GetGeneralUser,
  GetGeneralUserResult,
} from "../../ports/inbound/get-general-user";
import type { AdminSessionService } from "../../services/admin-session-service";
import type { GeneralUserQueries } from "../../ports/outbound/general-user-queries";
/**
 * 管理ユーザーが編集・削除の前に、選んだ一般ユーザーの現在値と版を確認するための参照操作。
 * 管理セッションを検証し、不変UUIDで公開項目を取得して、対象消失と確認不能を区別する。
 * 資格情報の復元やアカウントの変更は行わない。
 */
export class GetGeneralUserUseCase implements GetGeneralUser {
  constructor(
    private readonly sessions: Pick<AdminSessionService, "check">,
    private readonly queries: GeneralUserQueries,
  ) {}
  async execute(input: {
    readonly sessionToken: string | undefined;
    readonly id: string;
  }): Promise<GetGeneralUserResult> {
    const access = await this.sessions.check({ token: input.sessionToken });
    if (access.kind !== "authenticated") {
      return { kind: access.kind };
    }
    const id = GeneralUserId.restore(input.id);
    if (!id) {
      return { kind: "invalid-input" };
    }
    const result = await this.queries.find(id.value);
    if (result.kind !== "found") {
      return { kind: result.kind };
    }
    return {
      kind: "found",
      user: {
        id: result.user.id,
        userId: result.user.userId,
        displayName: result.user.displayName,
        version: result.user.version,
      },
    };
  }
}
