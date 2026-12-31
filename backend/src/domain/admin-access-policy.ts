import {
  AdminSession,
  type SessionState,
  type SessionStatus,
} from "./auth-state";
/**
 * 管理画面や管理APIで、保存済みのログインを認証済みとして扱ってよいかを判断する。
 * セッションの有効性と保存側の利用更新結果を合わせ、状態が有効でも更新不成立なら確認不能を返す。
 * 拒否後の読取りは理由の判別に限り、許可へ昇格させない。保存処理自体は行わない。
 */
export function authorizeAdminSession(
  state: SessionState,
  now: number,
  accountExists: boolean,
  applied: boolean,
): SessionStatus {
  const session = AdminSession.restore(state);
  const status = session?.status(now, accountExists) ?? "unavailable";
  // 更新不成立後の読み取りは拒否理由の説明専用であり、許可への判定変更には使わない。
  if (status === "active") {
    return applied && session?.touch(now, accountExists) !== undefined
      ? "active"
      : "unavailable";
  }
  return status;
}
