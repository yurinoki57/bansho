import type { AdminAccount } from "./credentials";
import type { AdminLoginRequest, LoginAttemptLimit } from "./auth-state";
import { isTimestamp } from "./auth-state";
export type LoginReadiness =
  | { readonly kind: "ready" }
  | { readonly kind: "invalid-request" }
  | { readonly kind: "limited"; readonly retryAfter: number }
  | { readonly kind: "unavailable" };
export interface LoginContext {
  readonly request: AdminLoginRequest | undefined;
  readonly proof: {
    readonly requestHash: string;
    readonly browserHash: string;
    readonly csrfHash: string;
  };
  readonly limit: LoginAttemptLimit;
  readonly now: number;
}
/**
 * 管理ログインで不要なパスワード導出計算へ進まないよう、認証前要求と試行制限を事前評価する。
 * 取得済みの要求・ブラウザー・CSRFの対応と期限から照合へ進めるかを返す。
 * 認証成功を確定する判断ではなく、最新の保存状態での再検証を置き換えない。
 */
export function prepareLogin(context: LoginContext): LoginReadiness {
  if (!isTimestamp(context.now)) {
    return { kind: "unavailable" };
  }
  if (
    context.request !== undefined &&
    !context.request.matches(context.proof)
  ) {
    return { kind: "invalid-request" };
  }
  const status = context.request?.status(context.now);
  if (status === "unavailable") {
    return { kind: "unavailable" };
  }
  if (status !== "valid") {
    return { kind: "invalid-request" };
  }
  if (context.limit.isBlocked(context.now)) {
    return {
      kind: "limited",
      retryAfter: context.limit.retryAfter(context.now),
    };
  }
  return { kind: "ready" };
}
export type LoginDecision =
  | { readonly kind: "success"; readonly limit: LoginAttemptLimit }
  | {
      readonly kind: "invalid-credentials";
      readonly limit: LoginAttemptLimit;
      readonly countFailure: true;
    }
  | {
      readonly kind: "limited";
      readonly retryAfter: number;
      readonly limit: LoginAttemptLimit;
      readonly countFailure: boolean;
    }
  | { readonly kind: "invalid-request" | "unavailable" };
/**
 * 管理ログインの照合結果から、認証候補と失敗回数の加算・リセットを判断する。
 * 照合に使ったアカウントと現在のアカウントを区別し、資格情報の変更を成功へ読み替えない。
 * 成功候補でも保存側での再検証・要求消費・セッション保存による確定が必要。
 */
export function decideLogin(
  context: LoginContext,
  expected: AdminAccount | undefined,
  current: AdminAccount | undefined,
  matched: boolean,
): LoginDecision {
  const ready = prepareLogin(context);
  if (ready.kind === "limited") {
    return { ...ready, limit: context.limit, countFailure: false };
  }
  if (ready.kind !== "ready") {
    return ready;
  }
  if (
    expected === undefined
      ? current !== undefined
      : !expected.sameCredential(current)
  ) {
    return { kind: "unavailable" };
  }
  if (matched && current !== undefined) {
    return { kind: "success", limit: context.limit.reset() };
  }
  const limit = context.limit.fail(context.now);
  return limit.isBlocked(context.now)
    ? {
        kind: "limited",
        retryAfter: limit.retryAfter(context.now),
        limit,
        countFailure: true,
      }
    : { kind: "invalid-credentials", limit, countFailure: true };
}
