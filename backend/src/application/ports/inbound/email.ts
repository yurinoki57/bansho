export interface EmailActor {
  readonly sessionToken: string;
  readonly version: number;
}
/** アカウント画面からの申請。配信受付と受信確認を区別する。 */
export interface SendEmail {
  execute(
    input: EmailActor & {
      readonly currentPassword: string;
      readonly address: string;
    },
  ): Promise<
    | "pending"
    | "expired"
    | "invalid"
    | "incorrect"
    | "limited"
    | "conflict"
    | "rejected"
    | "unavailable"
  >;
}
/** 現在のブラウザーに発行した申請だけを一度確定する。 */
export interface VerifyEmail {
  execute(
    input: EmailActor & { readonly requestId: string; readonly code: string },
  ): Promise<"verified" | "expired" | "wrong" | "invalid" | "unavailable">;
}
