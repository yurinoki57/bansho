import type { OidcAuthorizationError } from "../../../domain/oidc-authorization";
export type ContinueOidcResult =
  | {
      readonly kind: "response";
      readonly resourceName: string;
      readonly redirectUri: string;
      readonly responseMode: "query" | "form_post";
      readonly issuer: string;
      readonly state: string | undefined;
      readonly code: string | undefined;
      readonly error: OidcAuthorizationError | undefined;
    }
  | { readonly kind: "denied" | "invalid" | "unavailable" };
/**
 * 一般ログイン後、同じ認可要求へのコード発行とクライアントへの応答の再開を依頼する窓口。
 * 要求ID・ブラウザー・セッションの対応を必要とし、不正な続行と確認不能を区別する。
 */
export interface ContinueOidc {
  execute(input: {
    readonly requestOrigin: string;
    readonly requestId: string;
    readonly browserToken: string | undefined;
    readonly sessionToken: string | undefined;
  }): Promise<ContinueOidcResult>;
}
