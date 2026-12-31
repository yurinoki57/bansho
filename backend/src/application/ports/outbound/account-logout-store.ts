export interface AccountLogoutKey {
  readonly operationId: string;
  readonly sessionHash: string;
  readonly proofHash: string;
}
export interface AccountLogoutStore {
  readonly end: (key: AccountLogoutKey) => Promise<boolean>;
  readonly status: (key: AccountLogoutKey) => Promise<boolean>;
}
