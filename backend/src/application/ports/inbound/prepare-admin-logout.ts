export type PrepareAdminLogoutResult =
  | {
      readonly kind: "prepared";
      readonly operationId: string;
      readonly browserProof: string;
      readonly csrfToken: string;
      readonly expiresAt: number;
      readonly userId: string;
    }
  | { readonly kind: "not-authenticated" | "expired" | "unavailable" };
/** 現在の管理ログインに結び付いた確認操作を準備する窓口。一般状態・CRUDのaction tokenから分離し、管理画面へ対象名と独立したCSRF・操作証明を返す。ここでは終了しない。 */
export interface PrepareAdminLogout {
  readonly execute: (input: {
    readonly sessionToken: string | undefined;
  }) => Promise<PrepareAdminLogoutResult>;
}
