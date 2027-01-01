export interface PrepareAdminLoginInput {
  readonly sessionToken: string | undefined;
  readonly browserToken: string | undefined;
  readonly expiredReason: boolean;
}
export type PrepareAdminLoginResult =
  | { readonly kind: "redirect" }
  | { readonly kind: "unavailable" }
  | {
      readonly kind: "ready";
      readonly requestId: string;
      readonly csrfToken: string;
      readonly browserToken: string;
      readonly expired: boolean;
    };
/**
 * 管理ログイン画面の表示前に、既存ログインの利用または認証前フォームの準備を依頼する窓口。
 * redirectは既存の認証済み状態、readyは送信準備済みのフォームを表し、確認不能時はどちらにも進めない。
 * expiredReasonは画面表示用の過去の期限切れ理由であり、認証の証明には使わない。
 */
export interface PrepareAdminLogin {
  readonly execute: (
    input: PrepareAdminLoginInput,
  ) => Promise<PrepareAdminLoginResult>;
}
