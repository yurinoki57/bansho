import { isTimestamp, TokenHash } from "./auth-state";
import type { GeneralUserId } from "./general-user";
import type { StoredCredential } from "./credentials";
/** 一般ログインの要求期限と試行制限。管理ログインの保存状態とは分離する。 */
export const GENERAL_LOGIN_POLICY = Object.freeze({
  requestLifetime: 600_000,
  failureWindow: 300_000,
  failureThreshold: 5,
  blockDuration: 300_000,
});
/** 直接ログインの予約値。通常の認可要求で発行するUUID v4と区別する。 */
export const ACCOUNT_LOGIN_ID = "00000000-0000-0000-0000-000000000000";
export interface GeneralLoginRequestState {
  readonly requestHash: string;
  readonly browserHash: string;
  readonly csrfHash: string;
  readonly authorizationRequestId: string;
  readonly authorizationExpiresAt: number;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly consumedAt: number | null;
  readonly revokedAt: number | null;
}
export interface GeneralLoginProof {
  readonly requestHash: string;
  readonly browserHash: string;
  readonly csrfHash: string;
}
/**
 * 保護対象から始まった認可要求と、一般ユーザーのログインフォームの送信を結び付ける認証前状態。
 * OIDCの認可パラメーターとは別に、ブラウザー・CSRF・要求の対応と期限・消費・失効を検証する。
 * 要求の期限は元の認可要求を超えず、成功時の一度限りの消費は保存の確定処理で守る。
 */
export class GeneralLoginRequest {
  private constructor(readonly state: Readonly<GeneralLoginRequestState>) {}
  static restore(
    state: GeneralLoginRequestState,
  ): GeneralLoginRequest | undefined {
    if (
      !TokenHash.restore(state.requestHash) ||
      !TokenHash.restore(state.browserHash) ||
      !TokenHash.restore(state.csrfHash) ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(
        state.authorizationRequestId,
      ) ||
      !isTimestamp(state.authorizationExpiresAt) ||
      !isTimestamp(state.createdAt) ||
      !isTimestamp(state.expiresAt) ||
      state.expiresAt !==
        Math.min(
          state.createdAt + GENERAL_LOGIN_POLICY.requestLifetime,
          state.authorizationExpiresAt,
        ) ||
      state.expiresAt <= state.createdAt ||
      (state.consumedAt !== null &&
        (!isTimestamp(state.consumedAt) ||
          state.consumedAt < state.createdAt ||
          state.consumedAt >= state.expiresAt)) ||
      (state.revokedAt !== null &&
        (!isTimestamp(state.revokedAt) || state.revokedAt < state.createdAt))
    ) {
      return undefined;
    }
    return new GeneralLoginRequest(Object.freeze({ ...state }));
  }
  matches(proof: GeneralLoginProof): boolean {
    return (
      this.state.requestHash === proof.requestHash &&
      this.state.browserHash === proof.browserHash &&
      this.state.csrfHash === proof.csrfHash
    );
  }
  status(now: number): "valid" | "expired" | "invalid" | "unavailable" {
    if (
      !isTimestamp(now) ||
      now < this.state.createdAt ||
      (this.state.consumedAt !== null && now < this.state.consumedAt) ||
      (this.state.revokedAt !== null && now < this.state.revokedAt)
    ) {
      return "unavailable";
    }
    return this.state.consumedAt !== null || this.state.revokedAt !== null
      ? "invalid"
      : now >= this.state.expiresAt
        ? "expired"
        : "valid";
  }
}
/**
 * 一般ログインで連続したパスワード推測を抑える、一般ユーザーのログインIDごとの試行制限。
 * 不存在IDにも同じ窓・閾値を適用し、制限中の試行では制限期限を延長しない。
 * 時刻の矛盾による確認不能を制限中と区別し、管理ログインの保存状態とは分離する。
 */
export class GeneralLoginLimit {
  private constructor(
    readonly failedAt: readonly number[],
    readonly blockedUntil: number,
  ) {}
  static restore(
    failedAt: readonly number[],
    blockedUntil: number,
  ): GeneralLoginLimit | undefined {
    return failedAt.every(isTimestamp) && isTimestamp(blockedUntil)
      ? new GeneralLoginLimit(Object.freeze([...failedAt]), blockedUntil)
      : undefined;
  }
  readiness(now: number): "ready" | "limited" | "unavailable" {
    if (
      !isTimestamp(now) ||
      !isTimestamp(this.blockedUntil) ||
      this.failedAt.some((time) => time > now) ||
      this.blockedUntil - GENERAL_LOGIN_POLICY.blockDuration > now
    ) {
      return "unavailable";
    }
    return this.blockedUntil > now ? "limited" : "ready";
  }
  retryAfter(now: number): number {
    return Math.max(1, Math.ceil((this.blockedUntil - now) / 1000));
  }
  fail(now: number): GeneralLoginLimit {
    if (this.readiness(now) !== "ready") {
      return this;
    }
    const failures = [
      ...this.failedAt.filter(
        (time) =>
          time > now - GENERAL_LOGIN_POLICY.failureWindow && time <= now,
      ),
      now,
    ];
    return new GeneralLoginLimit(
      Object.freeze(failures),
      failures.length >= GENERAL_LOGIN_POLICY.failureThreshold
        ? now + GENERAL_LOGIN_POLICY.blockDuration
        : this.blockedUntil,
    );
  }
  reset(): GeneralLoginLimit {
    return new GeneralLoginLimit(Object.freeze([]), 0);
  }
}
/**
 * パスワード照合中に一般ユーザーや資格情報が変わっていないかを比較するための認証対象。
 * 照合に使った不変の主体IDと保存資格情報を組にし、同じログイン用IDを持つ別ユーザーとの混同を防ぐ。
 * 照合結果や認証済み状態そのものは保持しない。
 */
export class GeneralLoginCredential {
  constructor(
    readonly user: GeneralUserId,
    readonly credential: StoredCredential,
  ) {}
  same(other: GeneralLoginCredential | undefined): boolean {
    return (
      other !== undefined &&
      this.user.value === other.user.value &&
      this.credential.equals(other.credential)
    );
  }
}
export interface GeneralLoginContext {
  readonly request: GeneralLoginRequest | undefined;
  readonly proof: GeneralLoginProof;
  readonly limit: GeneralLoginLimit;
  readonly now: number;
}
export type GeneralLoginReadiness =
  | { readonly kind: "ready" }
  | { readonly kind: "invalid-request" | "expired-request" | "unavailable" }
  | { readonly kind: "limited"; readonly retryAfter: number };
/**
 * 一般ログインでパスワード照合へ進めるか、認証前要求とブラウザー・CSRFの対応から判断する。
 * 要求の期限切れ・不正・現在の試行制限・確認不能を区別し、保存やパスワード導出計算の前の拒否に使う。
 * ここでの通過だけでは認証や要求消費を確定しない。
 */
export function prepareGeneralLogin(
  context: GeneralLoginContext,
): GeneralLoginReadiness {
  if (!isTimestamp(context.now)) {
    return { kind: "unavailable" };
  }
  if (!context.request || !context.request.matches(context.proof)) {
    return { kind: "invalid-request" };
  }
  const request = context.request.status(context.now);
  if (request === "unavailable") {
    return { kind: "unavailable" };
  }
  if (request === "expired") {
    return { kind: "expired-request" };
  }
  if (request !== "valid") {
    return { kind: "invalid-request" };
  }
  const limit = context.limit.readiness(context.now);
  return limit === "ready"
    ? { kind: "ready" }
    : limit === "limited"
      ? { kind: "limited", retryAfter: context.limit.retryAfter(context.now) }
      : { kind: "unavailable" };
}
export type GeneralLoginDecision =
  | { readonly kind: "success"; readonly limit: GeneralLoginLimit }
  | {
      readonly kind: "invalid-credentials";
      readonly limit: GeneralLoginLimit;
      readonly countFailure: true;
    }
  | {
      readonly kind: "limited";
      readonly retryAfter: number;
      readonly limit: GeneralLoginLimit;
      readonly countFailure: boolean;
    }
  | { readonly kind: "invalid-request" | "expired-request" | "unavailable" };
/**
 * 一般ログインの照合結果から、認証候補と失敗回数の加算・リセットを判断する。
 * 照合時と現在の主体・資格情報の一致を確認し、不存在ユーザーの照合を成功へ読み替えない。
 * 実際の発行は、最新状態を再検証して要求消費とセッション保存を原子的に確定する処理が担う。
 */
export function decideGeneralLogin(
  context: GeneralLoginContext,
  expected: GeneralLoginCredential | undefined,
  current: GeneralLoginCredential | undefined,
  matched: boolean,
): GeneralLoginDecision {
  const ready = prepareGeneralLogin(context);
  if (ready.kind === "limited") {
    return { ...ready, limit: context.limit, countFailure: false };
  }
  if (ready.kind !== "ready") {
    return ready;
  }
  if (
    expected === undefined ? current !== undefined : !expected.same(current)
  ) {
    return { kind: "unavailable" };
  }
  if (matched && current !== undefined) {
    return { kind: "success", limit: context.limit.reset() };
  }
  const limit = context.limit.fail(context.now);
  const status = limit.readiness(context.now);
  if (status === "unavailable") {
    return { kind: "unavailable" };
  }
  return status === "limited"
    ? {
        kind: "limited",
        retryAfter: limit.retryAfter(context.now),
        limit,
        countFailure: true,
      }
    : { kind: "invalid-credentials", limit, countFailure: true };
}
