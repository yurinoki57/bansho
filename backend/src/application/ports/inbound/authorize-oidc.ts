import type { OidcAuthorizationError } from "../../../domain/oidc-authorization";
export type AuthorizeOidcResult =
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
  | {
      readonly kind: "login";
      readonly requestId: string;
      readonly browserToken: string;
    }
  | { readonly kind: "denied" | "invalid" | "unavailable" };
/**
 * クライアントから受けた認可パラメーターとブラウザーの状態を渡し、ログイン連携の開始を依頼する窓口。
 * loginは一般ログインへ進む要求、responseは登録先への認可応答を表す。
 * 安全な応答先を確定できないinvalidと、処理を確認できないunavailableを区別する。
 */
export interface AuthorizeOidc {
  execute(input: {
    readonly requestOrigin: string;
    readonly entries: readonly (readonly [string, string])[];
    readonly browserToken: string | undefined;
    readonly sessionToken: string | undefined;
  }): Promise<AuthorizeOidcResult>;
}
