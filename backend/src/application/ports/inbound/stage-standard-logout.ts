/** 標準ログアウト要求を認証と切り離して短期間預かる。現在のログインの確認・終了は行わず、Cookie付きGETへの独立した証明を返す。 */
export interface StageStandardLogout {
  readonly execute: (input: {
    readonly requestOrigin: string;
    readonly parameters: Readonly<Record<string, string>>;
  }) => Promise<
    | { readonly kind: "staged"; readonly id: string; readonly proof: string }
    | { readonly kind: "invalid" | "unavailable" }
  >;
}
