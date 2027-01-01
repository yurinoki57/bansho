export type CancelAdminLogoutResult =
  | { readonly kind: "cancelled" }
  | { readonly kind: "invalid-request" | "unavailable" };
/** 未実行の管理ログアウト確認だけを取り消す窓口。管理ログインと他の操作を維持し、既に終了したログインを復活させない。 */
export interface CancelAdminLogout {
  readonly execute: (input: {
    readonly operationId: string;
    readonly browserProof: string;
    readonly csrfToken: string;
  }) => Promise<CancelAdminLogoutResult>;
}
