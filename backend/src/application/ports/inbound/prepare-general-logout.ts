export type PrepareGeneralLogoutResult =
  | {
      readonly kind: "prepared";
      readonly operationId: string;
      readonly browserProof: string;
      readonly csrfToken: string;
      readonly expiresAt: number;
      readonly subject: string | null;
      readonly state: string | undefined;
      readonly alreadyEnded: boolean;
      readonly rpBound: boolean;
    }
  | {
      readonly kind:
        | "invalid-request"
        | "target-changed"
        | "expired-request"
        | "not-authenticated"
        | "unavailable";
    };
/** 一般ログアウト確認画面のため、現在の一般ログインと標準要求を照合し、対象固定の操作・CSRF・結果照会用の証明を準備する。ここでは親を終了せず、画面が明示実行へ引き継ぐ値だけを返す。 */
export interface PrepareGeneralLogout {
  readonly execute: (input: {
    readonly requestOrigin: string;
    readonly sessionToken: string | undefined;
    readonly parameters: {
      readonly clientId: string | undefined;
      readonly redirectUri: string | undefined;
      readonly state: string | undefined;
      readonly hint: string | undefined;
    };
    readonly browserProofs: Readonly<Record<string, string>>;
  }) => Promise<PrepareGeneralLogoutResult>;
}
