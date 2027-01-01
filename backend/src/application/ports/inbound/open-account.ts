export type AccountView =
  | {
      readonly kind: "account";
      readonly userId: string;
      readonly version: number;
      readonly displayName: string;
      readonly email: string;
      readonly emailRequest: string;
    }
  | {
      readonly kind: "login";
      readonly requestId: string;
      readonly browserToken: string;
      readonly csrfToken: string;
      readonly expired: boolean;
    }
  | { readonly kind: "unavailable" };
/** 一般セッションから本人を決め、未認証なら直接ログインの準備だけを行う。 */
export interface OpenAccount {
  readonly execute: (sessionToken: string | undefined) => Promise<AccountView>;
}
