export interface GeneralUserListEntry {
  readonly id: string;
  readonly userId: string;
  readonly displayName: string;
  readonly version: number;
}
export type GeneralUserListResult =
  | { readonly kind: "found"; readonly users: readonly GeneralUserListEntry[] }
  | { readonly kind: "unavailable" };
export type GeneralUserFindResult =
  | { readonly kind: "found"; readonly user: GeneralUserListEntry }
  | { readonly kind: "not-found" }
  | { readonly kind: "unavailable" };
/**
 * 管理画面の一覧・編集・削除や、本人のログアウト確認に必要な、一般ユーザーの公開項目と版を取得する契約。
 * 資格情報を含むDomainモデルの復元を要求せず、アカウント更新や認証判断を担当しない。
 * 一覧の0件は成功として返し、単体の対象不在と取得不能は区別する。
 */
export interface GeneralUserQueries {
  readonly find: (id: string) => Promise<GeneralUserFindResult>;
  readonly list: () => Promise<GeneralUserListResult>;
}
