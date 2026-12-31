export type PruneAuthStateResult =
  { readonly kind: "pruned" } | { readonly kind: "unavailable" };
/**
 * 定期実行の入力側から、保持期限を過ぎた認証状態の清掃を依頼する窓口。
 * prunedは清掃完了を表し、個々の要求の認証判断や全ユーザーの強制ログアウトを依頼するものではない。
 */
export interface PruneAuthState {
  readonly execute: () => Promise<PruneAuthStateResult>;
}
