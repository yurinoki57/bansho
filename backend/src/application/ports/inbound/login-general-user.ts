export interface LoginGeneralUserInput {
  readonly purpose?: "account" | "oidc";
  readonly userId: string;
  readonly password: string;
  readonly requestId: string;
  readonly csrfToken: string;
  readonly browserToken: string;
  readonly previousSessionToken?: string | undefined;
}
export type LoginGeneralUserResult =
  | {
      readonly kind: "authenticated";
      readonly sessionToken: string;
      readonly authorizationRequestId: string;
    }
  | {
      readonly kind:
        | "invalid-input"
        | "expired-request"
        | "invalid-request"
        | "invalid-credentials"
        | "unavailable";
    }
  | { readonly kind: "limited"; readonly retryAfter: number };
/**
 * 認可要求につながるログインフォームから、一般ユーザーの資格情報と要求の証明を渡す窓口。
 * 成功時はCookie用トークンと認可続行の要求IDを返し、認可コードやトークン交換の結果とは区別する。
 * 要求期限切れ・資格情報不正・試行制限・確認不能を別の結果として返す。
 */
export interface LoginGeneralUser {
  readonly execute: (
    input: LoginGeneralUserInput,
  ) => Promise<LoginGeneralUserResult>;
}
