export type EndGeneralLogoutResult =
  | {
      readonly kind: "ended";
      readonly clearSessionCookie: boolean;
      readonly next: string | null;
    }
  | {
      readonly kind:
        | "invalid-request"
        | "expired-request"
        | "target-changed"
        | "unavailable";
    };
/** 本人が確認した一般ログインだけの終了を依頼する。区分専用の証明・CSRFと現在対象を検証し、保存確定後だけ対象Cookieの削除可否と検証済みの戻り先を返す。応答不明時は同じ操作の結果を照会する。 */
export interface EndGeneralLogout {
  readonly execute: (input: {
    readonly requestOrigin: string;
    readonly operationId: string;
    readonly browserProof: string;
    readonly csrfToken: string;
    readonly sessionToken: string | undefined;
    readonly state: string | undefined;
  }) => Promise<EndGeneralLogoutResult>;
}
