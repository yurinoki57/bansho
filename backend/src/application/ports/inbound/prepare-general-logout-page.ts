/** 一般ログアウトの対象照合と公開アカウント項目を確認画面へ返す。期限切れCookieの正規化は既知の失効時だけ行い、別の有効なログインを変更しない。 */
export interface PrepareGeneralLogoutPage {
  readonly execute: (i: {
    readonly requestOrigin: string;
    readonly sessionToken: string | undefined;
    readonly parameters: {
      readonly clientId: string | undefined;
      readonly redirectUri: string | undefined;
      readonly state: string | undefined;
      readonly hint: string | undefined;
    };
    readonly browserProofs: Readonly<Record<string, string>>;
  }) => Promise<
    | {
        readonly kind: "prepared";
        readonly operationId: string;
        readonly browserProof: string;
        readonly csrfToken: string;
        readonly state: string | undefined;
        readonly userId: string;
        readonly displayName: string;
        readonly resourceOrigin: string;
        readonly rpBound: boolean;
        readonly alreadyEnded: boolean;
        readonly clearSessionCookie: boolean;
      }
    | {
        readonly kind:
          | "invalid-request"
          | "target-changed"
          | "expired-request"
          | "not-authenticated"
          | "unavailable";
      }
  >;
}
