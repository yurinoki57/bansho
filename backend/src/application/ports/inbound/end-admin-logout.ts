export type EndAdminLogoutResult =
  | {
      readonly kind: "ended";
      readonly clearSessionCookie: boolean;
      readonly next: "/admin/login";
    }
  | {
      readonly kind:
        | "invalid-request"
        | "expired-request"
        | "target-changed"
        | "unavailable";
    };
/** 本人が確認した管理セッションだけを終了する窓口。専用の操作証明・CSRFと現在の対象を再検証し、保存確定後だけCookie削除可否と固定ログイン先を返す。 */
export interface EndAdminLogout {
  readonly execute: (input: {
    readonly operationId: string;
    readonly browserProof: string;
    readonly csrfToken: string;
    readonly sessionToken: string | undefined;
  }) => Promise<EndAdminLogoutResult>;
}
