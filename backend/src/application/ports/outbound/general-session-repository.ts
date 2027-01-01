export type VerifyGeneralSessionResult =
  | {
      readonly kind: "observed";
      readonly applied: boolean;
      readonly now: number;
      readonly userExists: boolean;
      readonly session: {
        readonly id: string;
        readonly tokenHash: string;
        readonly generalUserId: string;
        readonly createdAt: number;
        readonly absoluteExpiresAt: number;
        readonly lastUsedAt: number;
      };
    }
  | { readonly kind: "missing" | "unavailable" };
/**
 * 一般ログインの継続を判断するため、現在の親セッションとユーザーの存在を確認し利用更新を依頼する契約。
 * observedは取得できた状態、appliedは条件付き利用更新の成立を表し、取得だけでは認証済みとしない。
 * 親の絶対期限は延長せず、未登録のトークンと確認不能を区別する。
 */
export interface GeneralSessionRepository {
  readonly verifyAndTouch: (
    tokenHash: string,
  ) => Promise<VerifyGeneralSessionResult>;
}
