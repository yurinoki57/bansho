export interface LogoutVerificationKey {
  readonly kty: "RSA";
  readonly n: string;
  readonly e: string;
  readonly kid: string;
  readonly alg: "RS256";
  readonly use: "sig";
}
/** ログアウト要求のstateの照合と、番所が発行したhintの署名確認に必要な暗号能力。期限切れJWTも署名を検証し、現在の対象との対応はApplicationへ返して判断を分ける。 */
export interface LogoutCryptography {
  readonly digest: (value: string) => string;
  readonly verifyHint: (input: {
    readonly token: string;
    readonly issuer: string;
    readonly clientId: string | undefined;
    readonly keys: readonly LogoutVerificationKey[];
  }) => Promise<
    | {
        readonly kind: "verified";
        readonly clientId: string;
        readonly subject: string;
        readonly sessionId: string | undefined;
        readonly issuedAt: number;
      }
    | { readonly kind: "invalid" | "unavailable" }
  >;
}
