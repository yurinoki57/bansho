export type PrepareGeneralLoginResult =
  | {
      readonly kind: "prepared";
      readonly displayName: string;
      readonly resourceOrigin: string;
      readonly expiredSession: boolean;
      readonly requestId: string;
      readonly csrfToken: string;
      readonly expiresAt: number;
    }
  | {
      readonly kind: "expired";
      readonly displayName: string;
      readonly resourceOrigin: string;
    }
  | { readonly kind: "invalid" | "unavailable" };
/**
 * 一般ログイン画面が、認可要求IDとブラウザーの対応を示して入力フォームの準備を依頼する窓口。
 * preparedは送信準備済み、expiredは元の認可要求の期限切れであり、不正・確認不能と区別する。
 * expiredSessionは表示用の親ログイン期限切れ理由で、認可要求の期限とは別に扱う。
 */
export interface PrepareGeneralLogin {
  execute(input: {
    readonly requestOrigin: string;
    readonly authorizationRequestId: string;
    readonly browserToken: string | undefined;
  }): Promise<PrepareGeneralLoginResult>;
}
