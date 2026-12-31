export type HashPasswordResult =
  | { readonly kind: "hashed"; readonly record: string }
  | { readonly kind: "unavailable" };

/**
 * アカウント作成時、生パスワードを平文で保存せず照合可能な資格情報へ変換するための契約。
 * 合意したパスワード導出方式・パラメーターとsaltを含む保存記録を返し、作成処理不能と区別する。
 * 入力の業務規則の検証やアカウント保存は呼出側が担う。
 */
export interface PasswordHasher {
  readonly hash: (password: string) => Promise<HashPasswordResult>;
}
