export type VerifyOidcAccessTokenResult =
  | {
      readonly kind: "observed";
      readonly now: number;
      readonly browserDeadline?: number;
      readonly verification: "updated" | "snapshot" | "refused";
      readonly token: {
        readonly hash: string;
        readonly codeHash: string;
        readonly sessionId: string;
        readonly clientId: string;
        readonly registrationHash: string | null;
        readonly audience: string;
        readonly scope: string;
        readonly createdAt: number;
        readonly expiresAt: number;
        readonly revokedAt: number | null;
      };
      readonly session:
        | {
            readonly id: string;
            readonly tokenHash: string;
            readonly generalUserId: string;
            readonly createdAt: number;
            readonly absoluteExpiresAt: number;
            readonly lastUsedAt: number;
          }
        | undefined;
      readonly user:
        | {
            readonly id: string;
            readonly userId: string;
            readonly displayName: string;
          }
        | undefined;
    }
  | { readonly kind: "missing" | "unavailable" };
/**
 * Access Tokenを利用する際、現在のトークン・親セッション・一般ユーザーを照合するための保存先契約。
 * 用途・権限範囲・失効・期限・ユーザーの存在を条件に、親セッションの最終利用時刻を更新する。
 * observedは観測できた状態であって利用許可ではなく、updatedは利用更新成立、refusedは更新不成立。
 * passiveでは最終利用を更新せず、同じ時点の発行記録・親・利用者と時刻をsnapshotとして返す。
 * 更新不成立後の観測は拒否理由の判別だけに使い、missingと保存先の確認不能も区別する。
 */
export interface OidcAccessTokenRepository {
  verifyAccess(
    tokenHash: string,
    expected: readonly {
      readonly clientId: string;
      readonly audience: string;
      readonly registrationHash: string;
      readonly browserContinuation?: boolean;
    }[],
    activity: "interactive" | "passive",
  ): Promise<VerifyOidcAccessTokenResult>;
}
