export interface NewLoginRequest {
  readonly requestHash: string;
  readonly csrfHash: string;
  readonly newBrowserHash: string;
  readonly existingBrowserHash: string | undefined;
}
export type SaveLoginRequestResult =
  | { readonly kind: "saved"; readonly browserHash: string }
  | { readonly kind: "unavailable" };
/**
 * 管理ログインフォームの送信を検証できるよう、要求・CSRF・ブラウザーのハッシュを保存する契約。
 * 既知の有効な認証前要求に対応する既存ブラウザー値だけを再利用し、それ以外は新しい値へ結び付ける。
 * savedでは実際に結び付いたbrowserHashを返し、呼出側が公開するCookie値との対応を確認できるようにする。
 */
export interface AdminLoginRequestRepository {
  readonly save: (request: NewLoginRequest) => Promise<SaveLoginRequestResult>;
}
