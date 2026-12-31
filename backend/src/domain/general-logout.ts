import { LOGOUT_POLICY } from "./logout-policy";
import { isTimestamp, TokenHash } from "./auth-state";
import { GeneralSessionId } from "./general-session";
export interface GeneralLogoutState {
  readonly id: string;
  readonly targetHash: string | null;
  readonly sessionId: string | null;
  readonly subject: string | null;
  readonly browserHash: string | null;
  readonly csrfHash: string | null;
  readonly rpProofHash: string | null;
  readonly rpAccessHash: string | null;
  readonly stateHash: string | null;
  readonly clientId: string | null;
  readonly registrationHash: string | null;
  readonly redirectUri: string | null;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly retainUntil: number;
  readonly endedAt: number | null;
  readonly completedAt: number | null;
  readonly cancelledAt: number | null;
}
export type LogoutStatus =
  | "ended"
  | "prepared"
  | "invalid-request"
  | "expired-request"
  | "target-changed"
  | "unavailable";
/**
 * 一つの一般ログインの終了要求と、その終了後にも確認できる結果を表す。
 * 保存から復元した対象・期限・区分専用の証明を、準備／実行／結果確認の各場面で評価する。
 * セッションの削除やCookie操作は担当せず、古い要求を現在の別ログインへ読み替えない。
 */
export class GeneralLogout {
  private constructor(readonly state: Readonly<GeneralLogoutState>) {}
  static restore(s: GeneralLogoutState): GeneralLogout | undefined {
    if (
      !GeneralSessionId.restore(s.id) ||
      (s.targetHash !== null && !TokenHash.restore(s.targetHash)) ||
      (s.sessionId !== null && !GeneralSessionId.restore(s.sessionId)) ||
      (s.subject !== null && !GeneralSessionId.restore(s.subject)) ||
      (s.targetHash === null) !== (s.sessionId === null) ||
      (s.targetHash === null) !== (s.subject === null) ||
      [
        s.browserHash,
        s.csrfHash,
        s.rpProofHash,
        s.rpAccessHash,
        s.stateHash,
      ].some((v) => v !== null && !TokenHash.restore(v)) ||
      (s.browserHash === null) !== (s.csrfHash === null) ||
      (s.rpProofHash === null) !== (s.rpAccessHash === null) ||
      !isTimestamp(s.createdAt) ||
      !isTimestamp(s.expiresAt) ||
      !isTimestamp(s.retainUntil) ||
      s.expiresAt !== s.createdAt + LOGOUT_POLICY.execution ||
      s.retainUntil !== s.createdAt + LOGOUT_POLICY.retention ||
      [s.endedAt, s.completedAt, s.cancelledAt].some(
        (v) =>
          v !== null &&
          (!isTimestamp(v) || v < s.createdAt || v >= s.retainUntil),
      ) ||
      (s.completedAt !== null &&
        (s.endedAt === null || s.completedAt < s.endedAt)) ||
      (s.cancelledAt !== null &&
        (s.endedAt !== null || s.cancelledAt >= s.expiresAt)) ||
      (s.endedAt !== null && s.endedAt >= s.expiresAt)
    ) {
      return undefined;
    }
    return new GeneralLogout(Object.freeze({ ...s }));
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
  ): LogoutStatus {
    const s = this.state;
    if (
      !isTimestamp(input.now) ||
      input.now < s.createdAt ||
      (s.endedAt !== null && input.now < s.endedAt) ||
      (s.completedAt !== null && input.now < s.completedAt)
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
    if (
      execute &&
      s.targetHash !== null &&
      input.currentHash === undefined &&
      input.targetExists
    ) {
      return "invalid-request";
    }
    return "prepared";
  }
}
