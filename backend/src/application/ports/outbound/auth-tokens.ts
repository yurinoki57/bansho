/**
 * 認証要求・CSRF・セッションなどに使う推測困難なトークンと、保存・照合用ハッシュを得るための契約。
 * createは独立した元値とそのハッシュを組で返し、hashは正準の発行形式だけを受理する。
 * operationIdは保存判断や内部主体を識別するUUIDであり、ログイン用の秘密トークンとは区別する。
 */
export interface AuthTokens {
  readonly create: () => { readonly value: string; readonly hash: string };
  readonly hash: (value: string) => string | undefined;
  readonly operationId: () => string;
}
