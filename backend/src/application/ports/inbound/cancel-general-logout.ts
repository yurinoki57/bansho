export type CancelGeneralLogoutResult =
  | { readonly kind: "cancelled" }
  | { readonly kind: "invalid-request" | "unavailable" };
/** 一般ログアウトの確認を取り消し、親ログインを維持する窓口。終了前の対象操作と独立した証明を検証し、終了済みの状態を復活させない。 */
export interface CancelGeneralLogout {
  readonly execute: (input: {
    readonly requestOrigin: string;
    readonly operationId: string;
    readonly browserProof: string;
    readonly csrfToken: string;
  }) => Promise<CancelGeneralLogoutResult>;
}
