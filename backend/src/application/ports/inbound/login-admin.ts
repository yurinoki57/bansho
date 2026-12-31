export interface LoginAdminInput {
  readonly userId: string;
  readonly password: string;
  readonly requestId: string;
  readonly csrfToken: string;
  readonly browserToken: string;
}
export type LoginAdminResult =
  | { readonly kind: "authenticated"; readonly sessionToken: string }
  | { readonly kind: "invalid-input" }
  | { readonly kind: "invalid-request" }
  | { readonly kind: "invalid-credentials" }
  | { readonly kind: "limited"; readonly retryAfter: number }
  | { readonly kind: "unavailable" };
/**
 * 管理ログインフォームの資格情報と認証前要求の証明を渡し、管理ユーザーの本人確認を依頼する窓口。
 * 認証成功時だけCookie用のセッショントークンを返す。
 * 入力・要求・資格情報の不正と試行制限・確認不能を区別し、再試行までの秒数はlimitedで返す。
 */
export interface LoginAdmin {
  readonly execute: (input: LoginAdminInput) => Promise<LoginAdminResult>;
}
