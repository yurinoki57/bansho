export type CompleteRpLogoutResult =
  | { readonly kind: "complete" }
  | {
      readonly kind:
        | "invalid-client"
        | "invalid-request"
        | "expired-request"
        | "unavailable";
    };
/** RP接続が新しいブラウザー要求でCookie終了を確認した後、元のOP終了結果を再検証して全体完了を記録する。RPの確認は信頼する登録clientの責務とし、この操作でセッション削除を再実行しない。 */
export interface CompleteRpLogout {
  readonly execute: (input: {
    readonly requestOrigin: string;
    readonly clientId: string;
    readonly clientSecret: string;
    readonly operationId: string;
    readonly browserProof: string;
    readonly state: string;
  }) => Promise<CompleteRpLogoutResult>;
}
