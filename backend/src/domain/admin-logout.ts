import { TokenHash, isTimestamp } from "./auth-state";
import { AdminAccountId } from "./credentials";
import { LOGOUT_POLICY } from "./logout-policy";
export interface AdminLogoutState {
  readonly id: string;
  readonly targetHash: string;
  readonly adminId: string;
  readonly browserHash: string;
  readonly csrfHash: string;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly retainUntil: number;
  readonly endedAt: number | null;
  readonly cancelledAt: number | null;
}
export type AdminLogoutStatus =
  | "prepared"
  | "ended"
  | "invalid-request"
  | "expired-request"
  | "target-changed"
  | "unavailable";
/**
 * 一つの管理ログインに対する終了要求と、管理セッション削除後にも照会できる結果を表す。
 * 管理専用の対象・操作証明・CSRF・期限を評価し、一般ログインや管理CRUDのaction tokenへ読み替えない。
 * 実際の親削除と結果の保持は保存側で同時に確定する。
 */
export class AdminLogout {
  private constructor(readonly state: Readonly<AdminLogoutState>) {}
  static restore(s: AdminLogoutState): AdminLogout | undefined {
    if (
      !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u.test(s.id) ||
      !AdminAccountId.restore(s.adminId) ||
      [s.targetHash, s.browserHash, s.csrfHash].some(
        (v) => !TokenHash.restore(v),
      ) ||
      !isTimestamp(s.createdAt) ||
      !isTimestamp(s.expiresAt) ||
      !isTimestamp(s.retainUntil) ||
      s.expiresAt !== s.createdAt + LOGOUT_POLICY.execution ||
      s.retainUntil !== s.createdAt + LOGOUT_POLICY.retention ||
      [s.endedAt, s.cancelledAt].some(
        (v) =>
          v !== null &&
          (!isTimestamp(v) || v < s.createdAt || v >= s.expiresAt),
      ) ||
      (s.endedAt !== null && s.cancelledAt !== null)
    ) {
      return undefined;
    }
    return new AdminLogout(Object.freeze({ ...s }));
  }
  status(
    input: {
      readonly browserHash: string;
      readonly csrfHash: string;
      readonly currentHash: string | undefined;
      readonly now: number;
      readonly targetExists: boolean;
    },
    execute: boolean,
  ): AdminLogoutStatus {
    const s = this.state;
    if (
      !isTimestamp(input.now) ||
      input.now < s.createdAt ||
      (s.endedAt !== null && input.now < s.endedAt)
    ) {
      return "unavailable";
    }
    if (
      s.browserHash !== input.browserHash ||
      s.csrfHash !== input.csrfHash ||
      s.cancelledAt !== null
    ) {
      return "invalid-request";
    }
    if (input.now >= s.retainUntil) {
      return "expired-request";
    }
    if (
      execute &&
      input.currentHash !== undefined &&
      input.currentHash !== s.targetHash
    ) {
      return "target-changed";
    }
    if (s.endedAt !== null) {
      return "ended";
    }
    if (execute && input.now >= s.expiresAt) {
      return "expired-request";
    }
    if (execute && input.currentHash === undefined && input.targetExists) {
      return "invalid-request";
    }
    return "prepared";
  }
}
