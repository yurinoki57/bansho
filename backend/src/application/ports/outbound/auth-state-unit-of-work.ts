export type PruneAuthStateStorageResult =
  { readonly kind: "completed" } | { readonly kind: "unavailable" };
/**
 * 保持期限を過ぎたログイン要求・セッション・試行制限・OIDC派生状態を、保存先から取り除くための契約。
 * 認証に必要な再送検出情報は保持期限まで残し、清掃完了と確認不能を区別する。
 * 認証時の期限確認を置き換えず、清掃の未実行を状態の有効性の根拠にしない。
 */
export interface AuthStateUnitOfWork {
  readonly pruneExpired: (policy: {
    readonly sessionIdle: number;
    readonly failureWindow: number;
  }) => Promise<PruneAuthStateStorageResult>;
}
