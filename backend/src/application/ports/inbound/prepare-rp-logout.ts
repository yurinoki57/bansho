export type PrepareRpLogoutResult =
  | {
      readonly kind: "prepared";
      readonly operationId: string;
      readonly state: string;
      readonly browserProof: string;
      readonly next: string;
      readonly expiresAt: number;
    }
  | { readonly kind: "invalid-client" | "invalid-request" | "unavailable" };
/** 認証済みの第1者RPが持つAccess Tokenから対象親を固定し、OP確認へ進むための操作を準備する。公開stateと非公開操作証明を分離し、この段でセッションを削除しない。 */
export interface PrepareRpLogout {
  readonly execute: (input: {
    readonly requestOrigin: string;
    readonly clientId: string;
    readonly clientSecret: string;
    readonly accessToken: string;
  }) => Promise<PrepareRpLogoutResult>;
}
