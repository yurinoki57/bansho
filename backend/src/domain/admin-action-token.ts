import { isTimestamp, TokenHash } from "./auth-state";
export const ADMIN_ACTION_LIFETIME = 600_000;
export interface AdminActionTokenState {
  readonly tokenHash: string;
  readonly sessionHash: string;
  readonly createdAt: number;
  readonly expiresAt: number;
}
/**
 * 一般ユーザーの追加・編集・削除の要求を、ログイン中の管理セッションへ結び付ける値。
 * 管理セッションと更新用CSRFトークンの対応・期限を検証し、ログイン前の認証要求とは区別する。
 * 一度限りの消費はアカウント更新と同じ保存処理で確定し、このモデル自体は保存・消費を行わない。
 */
export class AdminActionToken {
  private constructor(readonly state: Readonly<AdminActionTokenState>) {}
  static restore(state: AdminActionTokenState): AdminActionToken | undefined {
    if (
      !TokenHash.restore(state.tokenHash) ||
      !TokenHash.restore(state.sessionHash) ||
      !isTimestamp(state.createdAt) ||
      !isTimestamp(state.expiresAt) ||
      state.expiresAt !== state.createdAt + ADMIN_ACTION_LIFETIME
    ) {
      return undefined;
    }
    return new AdminActionToken(Object.freeze({ ...state }));
  }
  status(
    sessionHash: string,
    now: number,
  ): "valid" | "invalid" | "unavailable" {
    if (!isTimestamp(now) || now < this.state.createdAt) {
      return "unavailable";
    }
    return this.state.sessionHash === sessionHash && now < this.state.expiresAt
      ? "valid"
      : "invalid";
  }
}
