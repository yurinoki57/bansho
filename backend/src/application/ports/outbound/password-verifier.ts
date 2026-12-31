export type VerifyPasswordResult =
  | { readonly kind: "verified"; readonly matched: boolean }
  | { readonly kind: "unavailable" };
/**
 * ログイン時、入力パスワードと保存資格情報の一致を安全に調べるための契約。
 * recordがない場合もダミー計算を行って必ず不一致とし、不存在アカウントを成功へ変換しない。
 * verifiedは計算を完了した意味であり、一致はmatchedで示す。記録不正や計算不能はunavailableとする。
 */
export interface PasswordVerifier {
  readonly verify: (
    password: string,
    record: string | undefined,
  ) => Promise<VerifyPasswordResult>;
}
