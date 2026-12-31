export type ExchangeOidcCodeResult =
  | {
      readonly kind: "tokens";
      readonly accessToken: string;
      readonly idToken: string;
      readonly expiresIn: number;
      readonly scope: "openid" | "openid profile";
    }
  | {
      readonly kind: "error";
      readonly error:
        | "invalid_client"
        | "invalid_request"
        | "unsupported_grant_type"
        | "invalid_grant"
        | "temporarily_unavailable";
    };
/**
 * クライアントが、受け取った認可コードをID TokenとAccess Tokenへ交換する窓口。
 * クライアントの資格情報・登録した戻り先・PKCEの元の証明値を伴って渡す。
 * 交換成功とclient認証失敗・要求不正・交換拒否・確認不能を区別し、Refresh Tokenは返さない。
 */
export interface ExchangeOidcCode {
  execute(input: {
    readonly requestOrigin: string;
    readonly clientId: string;
    readonly clientSecret: string;
    readonly grantType: string;
    readonly code: string | undefined;
    readonly redirectUri: string | undefined;
    readonly verifier: string | undefined;
  }): Promise<ExchangeOidcCodeResult>;
}
