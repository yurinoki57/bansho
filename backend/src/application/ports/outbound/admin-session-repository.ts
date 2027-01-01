export type VerifyAdminSessionResult =
  | {
      readonly kind: "observed";
      readonly applied: boolean;
      readonly now: number;
      readonly accountExists: boolean;
      readonly session: {
        readonly tokenHash: string;
        readonly adminId: string;
        readonly createdAt: number;
        readonly absoluteExpiresAt: number;
        readonly lastUsedAt: number;
      };
    }
  | { readonly kind: "missing" | "unavailable" };
/**
 * 管理アクセスの認証判断に使う現在のセッションを取得し、有効な場合の最終利用時刻更新を依頼する契約。
 * observedは読取り結果であり、appliedが保存側の条件を満たした利用更新の成立を示す。
 * 更新不成立後の観測だけでは許可せず、セッション不在と確認不能も区別する。
 */
export interface AdminSessionRepository {
  readonly verifyAndTouch: (
    tokenHash: string,
  ) => Promise<VerifyAdminSessionResult>;
}
