export type IntrospectOidcTokenResult =
  | {
      readonly kind: "active";
      readonly activity: "interactive" | "passive";
      readonly clientId: string;
      readonly subject: string;
      readonly audience: string;
      readonly scope: string;
      readonly expiresAtSeconds: number;
      readonly idleExpiresAtSeconds: number;
      readonly issuedAtSeconds: number;
    }
  | { readonly kind: "inactive" }
  | {
      readonly kind: "error";
      readonly error:
        "invalid_client" | "invalid_request" | "temporarily_unavailable";
    };
/**
 * 入力側Adapterが、問い合わせ元の資格情報とAccess Tokenを渡して現在の利用可否を照会する窓口。
 * passiveは親の無操作期限を延ばさず、有効時に照会方式を明示する。
 * activeは現在利用可能、inactiveは無効を表し、問い合わせ元・入力の不正や確認不能とは区別する。
 * 結果はアクセス判断の材料であり、この操作だけで保護対象へのアクセスを許可するものではない。
 */
export interface IntrospectOidcToken {
  execute(input: {
    readonly requestOrigin: string;
    readonly clientId: string;
    readonly clientSecret: string;
    readonly activity: "interactive" | "passive";
    readonly token: string | undefined;
  }): Promise<IntrospectOidcTokenResult>;
}
