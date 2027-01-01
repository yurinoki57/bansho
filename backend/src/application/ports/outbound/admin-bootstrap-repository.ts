export interface NewAdminAccount {
  readonly internalId: string;
  readonly userIdNormalised: string;
  readonly passwordRecord: string;
  readonly operationId: string;
}

export type SaveAdminResult =
  | { readonly kind: "created" }
  | { readonly kind: "already-exists" }
  | { readonly kind: "unavailable" };

/**
 * 管理機能の初回起動に必要な管理アカウントを、一度だけ保存するための契約。
 * ハッシュ化済み資格情報と不変IDを受け取り、既存アカウントを上書きせず重複する作成を拒否する。
 * operationIdは保存処理の判断を結ぶ識別子であり、結果不明時の再送保証を表さない。
 */
export interface AdminBootstrapRepository {
  readonly saveOnce: (account: NewAdminAccount) => Promise<SaveAdminResult>;
}
