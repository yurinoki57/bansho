export type CheckGeneralLogoutResult =
  | {
      readonly kind: "observed";
      readonly status: "prepared" | "ended";
      readonly next: string | null;
    }
  | { readonly kind: "invalid-request" | "expired-request" | "unavailable" };
/** 一般セッションが既に無い場合にも、元の操作証明を使って終了結果を確認する窓口。認証状態の不在だけで成功とせず、同じ操作の保持済み結果を返す。セッションの終了・再作成を行わない。 */
export interface CheckGeneralLogout {
  readonly execute: (input: {
    readonly requestOrigin: string;
    readonly operationId: string;
    readonly browserProof: string;
    readonly csrfToken: string;
    readonly state: string | undefined;
  }) => Promise<CheckGeneralLogoutResult>;
}
