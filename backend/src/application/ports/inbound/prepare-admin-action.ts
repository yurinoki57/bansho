export type PrepareAdminActionResult =
  | {
      readonly kind: "prepared";
      readonly csrfToken: string;
      readonly expiresAt: number;
    }
  | { readonly kind: "not-authenticated" | "expired" | "unavailable" };
/**
 * 一般ユーザーの更新フォームが、管理セッションに結び付く独立したCSRFトークンの準備を依頼する窓口。
 * 保存が確認できた元値と期限を返し、この操作でアカウント更新やトークン消費は行わない。
 */
export interface PrepareAdminAction {
  readonly execute: (input: {
    readonly sessionToken: string | undefined;
  }) => Promise<PrepareAdminActionResult>;
}
