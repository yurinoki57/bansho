/** 独立したブラウザー証明に対応する標準要求を一度だけ復元する。証明欠落・期限切れ・再利用で現在のセッションを操作しない。 */
export interface ConsumeStandardLogout {
  readonly execute: (input: {
    readonly requestOrigin: string;
    readonly id: string;
    readonly proof: string;
  }) => Promise<
    | {
        readonly kind: "consumed";
        readonly parameters: Readonly<Record<string, string>>;
      }
    | { readonly kind: "invalid" | "unavailable" }
  >;
}
