import { AUTH_POLICY } from "../../../domain/auth-state";
import type {
  PruneAuthState,
  PruneAuthStateResult,
} from "../../ports/inbound/prune-auth-state";
import type { AuthStateUnitOfWork } from "../../ports/outbound/auth-state-unit-of-work";
/**
 * 定期実行で不要になった認証状態を取り除き、保存領域に期限切れの状態が蓄積するのを抑える。
 * 保存側へ期限に基づく清掃を依頼し、完了または確認不能を実行元へ返す。
 * 清掃は認証・失効判定の代わりではなく、認証時の期限判定は清掃の成功に依存させない。
 */
export class PruneAuthStateUseCase implements PruneAuthState {
  constructor(private readonly unitOfWork: AuthStateUnitOfWork) {}
  async execute(): Promise<PruneAuthStateResult> {
    const result = await this.unitOfWork.pruneExpired({
      sessionIdle: AUTH_POLICY.sessionIdle,
      failureWindow: AUTH_POLICY.failureWindow,
    });
    return result.kind === "completed"
      ? { kind: "pruned" }
      : { kind: "unavailable" };
  }
}
