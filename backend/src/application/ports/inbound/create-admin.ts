export interface CreateAdminInput {
  readonly userId: string;
  readonly password: string;
}

export type CreateAdminResult =
  | { readonly kind: "created" }
  | { readonly kind: "invalid-input"; readonly field: "userId" | "password" }
  | { readonly kind: "already-exists" }
  | { readonly kind: "unavailable" };

/**
 * 運用者の初回作成コマンドが、管理機能に入る最初のアカウントの登録を依頼する窓口。
 * 入力不正・既存アカウントあり・保存の確認不能を作成成功と区別し、既存アカウントは上書きしない。
 */
export interface CreateAdmin {
  execute(input: CreateAdminInput): Promise<CreateAdminResult>;
}
