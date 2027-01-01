export interface PasswordChange {
  readonly sessionToken: string;
  readonly version: number;
  readonly currentPassword: string;
  readonly newPassword: string;
}
export type ChangeResult =
  | "changed"
  | "expired"
  | "invalid"
  | "incorrect"
  | "limited"
  | "conflict"
  | "unavailable";
/** 現在の秘密を確認し、変更に成功した本人のすべての一般ログインを終了する。 */
export interface ChangePassword {
  readonly execute: (input: PasswordChange) => Promise<ChangeResult>;
}
