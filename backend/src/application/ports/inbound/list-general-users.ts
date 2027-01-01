export interface ListedGeneralUser {
  readonly id: string;
  readonly userId: string;
  readonly displayName: string;
  readonly version: number;
}
export type ListGeneralUsersResult =
  | { readonly kind: "listed"; readonly users: readonly ListedGeneralUser[] }
  | { readonly kind: "not-authenticated" | "expired" | "unavailable" };
/**
 * 管理画面の一覧に必要な一般ユーザーの公開項目を、管理セッションの確認付きで取得する窓口。
 * 空配列は正常な0件の結果であり、未認証・期限切れ・確認不能とは区別する。
 */
export interface ListGeneralUsers {
  readonly execute: (input: {
    readonly sessionToken: string | undefined;
  }) => Promise<ListGeneralUsersResult>;
}
