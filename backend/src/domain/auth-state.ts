import { AdminAccountId } from "./credentials";
/**
 * Domainと保存側が共有する認証状態の期限・試行制限の値。
 */
export const AUTH_POLICY = Object.freeze({
  sessionLifetime: 43_200_000,
  sessionIdle: 3_600_000,
  requestLifetime: 600_000,
  failureWindow: 300_000,
  failureThreshold: 5,
  blockDuration: 300_000,
});
export function isTimestamp(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}
/**
 * 保存・照合用ハッシュの形式を表す値。
 * 生トークンとは異なり、この値だけでは認証の成立を示さない。
 */
export class TokenHash {
  readonly #value: string;
  private constructor(value: string) {
    this.#value = value;
  }
  get value(): string {
    return this.#value;
  }
  static restore(value: string): TokenHash | undefined {
    return /^[0-9a-f]{64}(?![\s\S])/u.test(value)
      ? new TokenHash(value)
      : undefined;
  }
}
export interface RequestState {
  readonly requestHash: string;
  readonly browserHash: string;
  readonly csrfHash: string;
  readonly createdAt: number;
  readonly expiresAt: number;
}
/**
 * 管理ログインの送信を、入力フォームを開いたブラウザーと結び付ける認証前要求。
 * ログイン資格情報とは別にブラウザー・CSRF・期限の対応を検証し、意図しないログイン要求を拒否する材料とする。
 * 成功時の一度限りの消費は保存の確定処理で守り、このモデル自体は認証や消費を行わない。
 */
export class AdminLoginRequest {
  private constructor(readonly state: Readonly<RequestState>) {}
  static restore(state: RequestState): AdminLoginRequest | undefined {
    if (
      !TokenHash.restore(state.requestHash) ||
      !TokenHash.restore(state.browserHash) ||
      !TokenHash.restore(state.csrfHash) ||
      !isTimestamp(state.createdAt) ||
      !isTimestamp(state.expiresAt) ||
      state.expiresAt !== state.createdAt + AUTH_POLICY.requestLifetime
    ) {
      return undefined;
    }
    return new AdminLoginRequest(Object.freeze({ ...state }));
  }
  status(now: number): "valid" | "expired" | "unavailable" {
    if (!isTimestamp(now) || now < this.state.createdAt) {
      return "unavailable";
    }
    return this.expired(now) ? "expired" : "valid";
  }
  matches(proof: {
    readonly requestHash: string;
    readonly browserHash: string;
    readonly csrfHash: string;
  }): boolean {
    return (
      this.state.requestHash === proof.requestHash &&
      this.state.browserHash === proof.browserHash &&
      this.state.csrfHash === proof.csrfHash
    );
  }
  expired(now: number): boolean {
    return now >= this.state.expiresAt;
  }
}
export interface SessionState {
  readonly tokenHash: string;
  readonly adminId: string;
  readonly createdAt: number;
  readonly absoluteExpiresAt: number;
  readonly lastUsedAt: number;
}
export type SessionStatus = "active" | "missing" | "expired" | "unavailable";
/**
 * 管理ユーザーがログイン後の管理操作を続けるための状態と、その有効性を表す。
 * アカウントの存在・絶対期限・無操作期限を評価し、利用更新後の状態を作る。
 * 絶対期限は延長せず、保存先への更新・確定は担わない。
 */
export class AdminSession {
  private constructor(readonly state: Readonly<SessionState>) {}
  static restore(state: SessionState): AdminSession | undefined {
    if (
      !TokenHash.restore(state.tokenHash) ||
      !AdminAccountId.restore(state.adminId) ||
      !isTimestamp(state.createdAt) ||
      !isTimestamp(state.lastUsedAt) ||
      !isTimestamp(state.absoluteExpiresAt) ||
      state.absoluteExpiresAt !==
        state.createdAt + AUTH_POLICY.sessionLifetime ||
      state.lastUsedAt < state.createdAt ||
      state.lastUsedAt >= state.absoluteExpiresAt
    ) {
      return undefined;
    }
    return new AdminSession(Object.freeze({ ...state }));
  }
  status(now: number, accountExists: boolean): SessionStatus {
    if (
      !isTimestamp(now) ||
      now < this.state.createdAt ||
      now < this.state.lastUsedAt
    ) {
      return "unavailable";
    }
    if (!accountExists) {
      return "missing";
    }
    return this.expired(now) ? "expired" : "active";
  }
  expired(now: number): boolean {
    return (
      now >= this.state.absoluteExpiresAt ||
      now >= this.state.lastUsedAt + AUTH_POLICY.sessionIdle
    );
  }
  touch(now: number, accountExists: boolean): AdminSession | undefined {
    return this.status(now, accountExists) === "active"
      ? AdminSession.restore({
          ...this.state,
          lastUsedAt: Math.max(this.state.lastUsedAt, now),
        })
      : undefined;
  }
}
/**
 * 管理ログインでパスワードの連続推測を制限する、ログインIDごとの失敗履歴と制限期限。
 * 照合の前後に待機時間と失敗回数を判断するために使い、不存在IDにも同じ規則を適用する。
 * 制限中の試行では期限を延長せず、認証成功時は履歴と制限をリセットする。
 */
export class LoginAttemptLimit {
  private constructor(
    readonly failedAt: readonly number[],
    readonly blockedUntil: number,
  ) {}
  static restore(
    failedAt: readonly number[],
    blockedUntil: number,
  ): LoginAttemptLimit | undefined {
    if (!failedAt.every(isTimestamp) || !isTimestamp(blockedUntil)) {
      return undefined;
    }
    return new LoginAttemptLimit(Object.freeze([...failedAt]), blockedUntil);
  }
  isBlocked(now: number): boolean {
    return this.blockedUntil > now;
  }
  retryAfter(now: number): number {
    return Math.max(1, Math.ceil((this.blockedUntil - now) / 1000));
  }
  failureCount(now: number): number {
    return this.failedAt.filter(
      (t) => t > now - AUTH_POLICY.failureWindow && t <= now,
    ).length;
  }
  fail(now: number): LoginAttemptLimit {
    if (this.isBlocked(now)) {
      return this;
    }
    const next = [
      ...this.failedAt.filter(
        (t) => t > now - AUTH_POLICY.failureWindow && t <= now,
      ),
      now,
    ];
    return new LoginAttemptLimit(
      Object.freeze(next),
      next.length >= AUTH_POLICY.failureThreshold
        ? now + AUTH_POLICY.blockDuration
        : this.blockedUntil,
    );
  }
  reset(): LoginAttemptLimit {
    return new LoginAttemptLimit([], 0);
  }
}
