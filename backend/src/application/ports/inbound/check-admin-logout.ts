export type CheckAdminLogoutResult =
  | { readonly kind: "observed"; readonly status: "prepared" | "ended" }
  | { readonly kind: "invalid-request" | "expired-request" | "unavailable" };
/** 管理セッションが消えた後も、独立した操作証明から同じ操作の結果だけを確認する窓口。管理操作の権限や一般ログインの状態へ流用しない。 */
export interface CheckAdminLogout {
  readonly execute: (input: {
    readonly operationId: string;
    readonly browserProof: string;
    readonly csrfToken: string;
  }) => Promise<CheckAdminLogoutResult>;
}
