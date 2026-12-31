/** 標準GET/POSTをCookie付き確認GETへ引き継ぐ短期保管。パラメーターは暗号化し、ブラウザー証明の一致した要求を一度だけ取り出す。障害・期限切れでは終了処理へ進めない。 */
export interface StandardLogoutRequests {
  readonly stage: (
    parameters: Readonly<Record<string, string>>,
  ) => Promise<
    | { readonly kind: "staged"; readonly id: string; readonly proof: string }
    | { readonly kind: "unavailable" }
  >;
  readonly consume: (
    id: string,
    proof: string,
  ) => Promise<
    | {
        readonly kind: "consumed";
        readonly parameters: Readonly<Record<string, string>>;
      }
    | { readonly kind: "invalid" | "unavailable" }
  >;
}
