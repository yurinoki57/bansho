export type GetOidcUserInfoResult =
  | {
      readonly kind: "claims";
      readonly subject: string;
      readonly name: string | undefined;
      readonly preferredUsername: string | undefined;
    }
  | { readonly kind: "invalid-token" | "insufficient-scope" | "unavailable" };
/**
 * Access Tokenを使って、ログインした一般ユーザーの主体IDと許可された属性を取得する窓口。
 * subjectはsubに相当する不変の識別子で、名前などはprofileの権限範囲に限る。
 * 無効トークン・権限範囲の不足・確認不能を区別する。
 */
export interface GetOidcUserInfo {
  execute(input: {
    readonly requestOrigin: string;
    readonly token: string;
  }): Promise<GetOidcUserInfoResult>;
}
