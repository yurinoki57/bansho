export interface LoginProof {
  readonly requestHash: string;
  readonly browserHash: string;
  readonly csrfHash: string;
  readonly userIdNormalised: string;
}
export type LoginSnapshot =
  | {
      readonly kind: "ready";
      readonly now: number;
      readonly request:
        | {
            readonly requestHash: string;
            readonly browserHash: string;
            readonly csrfHash: string;
            readonly createdAt: number;
            readonly expiresAt: number;
          }
        | undefined;
      readonly failedAt: readonly number[];
      readonly blockedUntil: number;
      readonly credential:
        { readonly internalId: string; readonly record: string } | undefined;
    }
  | { readonly kind: "unavailable" };
export interface ConfirmLoginInput {
  readonly proof: LoginProof;
  readonly credential:
    { readonly internalId: string; readonly record: string } | undefined;
  readonly matched: boolean;
  readonly operationId: string;
  readonly sessionHash: string;
}
export type ConfirmLoginResult =
  | { readonly kind: "confirmed" }
  | { readonly kind: "invalid-request" }
  | { readonly kind: "invalid-credentials" }
  | { readonly kind: "limited"; readonly retryAfter: number }
  | { readonly kind: "unavailable" };
/**
 * 管理ログインの事前取得と、最新状態に基づく認証結果の原子的な確定を保存先へ依頼する契約。
 * inspectは要求・制限・資格情報と時刻を返すだけで、成功を確定しない。
 * confirmは照合時の資格情報と最新状態を再検証し、成功時の要求消費・セッション保存・失敗履歴リセット、
 * 不一致時の失敗計数を確定する。確認不能を認証成功へ読み替えない。
 */
export interface LoginUnitOfWork {
  readonly inspect: (proof: LoginProof) => Promise<LoginSnapshot>;
  readonly confirm: (input: ConfirmLoginInput) => Promise<ConfirmLoginResult>;
}
