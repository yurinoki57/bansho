export interface CheckAdminSessionInput {
  readonly token: string | undefined;
}
export type CheckAdminSessionResult =
  | { readonly kind: "authenticated" }
  | { readonly kind: "not-authenticated" }
  | { readonly kind: "expired" }
  | { readonly kind: "unavailable" };
/**
 * 管理画面の再表示などで、保持している管理セッショントークンの現在の認証状態を問い合わせる窓口。
 * 認証済み・未認証・期限切れ・確認不能を区別し、結果を利用更新の確定と合わせて返す。
 */
export interface CheckAdminSession {
  readonly execute: (
    input: CheckAdminSessionInput,
  ) => Promise<CheckAdminSessionResult>;
}
