export interface LogoutConfirmation {
  readonly operationId: string;
  readonly token: string;
  readonly proof: string;
}
export type AccountLogoutState = "ended" | "unknown" | "unavailable";
/** 終了と照会には同じ証明を使うが、照会は終了処理を呼ばない。 */
export interface AccountLogout {
  readonly execute: (input: LogoutConfirmation) => Promise<AccountLogoutState>;
}
