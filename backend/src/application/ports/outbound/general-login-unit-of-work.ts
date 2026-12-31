export interface GeneralLoginStorageProof {
  readonly requestHash: string;
  readonly browserHash: string;
  readonly csrfHash: string;
  readonly userIdNormalised: string;
}
export type GeneralLoginSnapshot =
  | {
      readonly kind: "ready";
      readonly now: number;
      readonly request:
        | {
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
        | undefined;
      readonly failedAt: readonly number[];
      readonly blockedUntil: number;
      readonly credential:
        | {
            readonly internalId: string;
            readonly version: number;
            readonly record: string;
          }
        | undefined;
    }
  | { readonly kind: "unavailable" };
export interface ConfirmGeneralLoginInput {
  /** 別の本人による成功が確定した場合だけ、このブラウザーの旧ログインを同時に失効させる。 */
  readonly previousSessionHash?: string | undefined;
  readonly proof: GeneralLoginStorageProof;
  readonly credential:
    | {
        readonly internalId: string;
        readonly version: number;
        readonly record: string;
      }
    | undefined;
  readonly matched: boolean;
  readonly operationId: string;
  readonly session:
    { readonly id: string; readonly tokenHash: string } | undefined;
}
export type ConfirmGeneralLoginResult =
  | {
      readonly kind: "confirmed";
      readonly authorizationRequestId: string;
      readonly session: {
        readonly id: string;
        readonly generalUserId: string;
        readonly createdAt: number;
        readonly absoluteExpiresAt: number;
        readonly lastUsedAt: number;
      };
    }
  | {
      readonly kind:
        | "expired-request"
        | "invalid-request"
        | "invalid-credentials"
        | "unavailable";
    }
  | { readonly kind: "limited"; readonly retryAfter: number };
/**
 * 一般ユーザーのパスワード照合前の取得と、元の認可要求へ結び付くログインの原子的確定を依頼する契約。
 * inspectの取得結果だけでは認証を許可せず、confirmで要求・ブラウザー・資格情報・試行制限を再検証する。
 * 成功時の要求消費・親セッション保存・認可要求との対応、失敗時の計数を確定し、確認不能とは区別する。
 */
export interface GeneralLoginUnitOfWork {
  readonly inspect: (
    proof: GeneralLoginStorageProof,
  ) => Promise<GeneralLoginSnapshot>;
  readonly confirm: (
    input: ConfirmGeneralLoginInput,
  ) => Promise<ConfirmGeneralLoginResult>;
}
