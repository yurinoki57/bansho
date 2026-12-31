import { isTimestamp, TokenHash } from "./auth-state";
import { GeneralUserId } from "./general-user";
/** 一般ログインの最大・無操作期限。管理状態やCookieの残存を有効性の根拠にしない。 */
export const GENERAL_SESSION_POLICY = Object.freeze({
  lifetime: 43_200_000,
  idle: 14_400_000,
});
/** 認可コードとAccess Tokenが参照する、一般セッションの不変内部UUID。 */
export class GeneralSessionId {
  private constructor(readonly value: string) {}
  static restore(value: string): GeneralSessionId | undefined {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(
      value,
    )
      ? new GeneralSessionId(value)
      : undefined;
  }
}
export interface GeneralSessionState {
  readonly id: string;
  readonly tokenHash: string;
  readonly generalUserId: string;
  readonly createdAt: number;
  readonly absoluteExpiresAt: number;
  readonly lastUsedAt: number;
}
export type GeneralSessionStatus =
  "active" | "missing" | "expired" | "unavailable";
/**
 * 一般ユーザーのログイン状態を表し、認可コードとAccess Tokenの有効性を支える親セッション。
 * 一般ユーザーの存在と絶対・無操作期限から利用可否を判断し、ログイン用IDの編集では同一性を保つ。
 * 利用更新で絶対期限を延長せず、保存先の変更自体は行わない。
 */
export class GeneralSession {
  private constructor(readonly state: Readonly<GeneralSessionState>) {}
  static create(
    id: GeneralSessionId,
    user: GeneralUserId,
    hash: TokenHash,
    now: number,
  ): GeneralSession | undefined {
    return GeneralSession.restore({
      id: id.value,
      generalUserId: user.value,
      tokenHash: hash.value,
      createdAt: now,
      absoluteExpiresAt: now + GENERAL_SESSION_POLICY.lifetime,
      lastUsedAt: now,
    });
  }
  static restore(state: GeneralSessionState): GeneralSession | undefined {
    if (
      !GeneralSessionId.restore(state.id) ||
      !GeneralUserId.restore(state.generalUserId) ||
      !TokenHash.restore(state.tokenHash) ||
      !isTimestamp(state.createdAt) ||
      !isTimestamp(state.absoluteExpiresAt) ||
      !isTimestamp(state.lastUsedAt) ||
      state.absoluteExpiresAt !==
        state.createdAt + GENERAL_SESSION_POLICY.lifetime ||
      state.lastUsedAt < state.createdAt ||
      state.lastUsedAt >= state.absoluteExpiresAt
    ) {
      return undefined;
    }
    return new GeneralSession(Object.freeze({ ...state }));
  }
  status(now: number, userExists: boolean): GeneralSessionStatus {
    if (
      !isTimestamp(now) ||
      now < this.state.createdAt ||
      now < this.state.lastUsedAt
    ) {
      return "unavailable";
    }
    if (!userExists) {
      return "missing";
    }
    return now >= this.state.absoluteExpiresAt ||
      now >= this.state.lastUsedAt + GENERAL_SESSION_POLICY.idle
      ? "expired"
      : "active";
  }
  touch(now: number, userExists: boolean): GeneralSession | undefined {
    return this.status(now, userExists) === "active"
      ? GeneralSession.restore({ ...this.state, lastUsedAt: now })
      : undefined;
  }
}
/**
 * 一般ログインの継続を認めるため、親セッションの有効性と保存側の利用更新成立を合わせて判断する。
 * 更新不成立後の追加読取りでactiveに見えても認証へ昇格させず、確認不能を返す。
 * 渡された状態からの判断だけを担い、保存や時刻取得は呼出側へ委ねる。
 */
export function authorizeGeneralSession(
  state: GeneralSessionState,
  now: number,
  userExists: boolean,
  applied: boolean,
): GeneralSessionStatus {
  const session = GeneralSession.restore(state);
  const status = session?.status(now, userExists) ?? "unavailable";
  return status === "active"
    ? applied && session?.touch(now, userExists) !== undefined
      ? "active"
      : "unavailable"
    : status;
}
