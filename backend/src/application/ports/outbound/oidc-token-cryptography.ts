/**
 * OIDCのクライアント認証とコード交換で必要な、秘密情報の照合とPKCEの証明計算を提供する契約。
 * 登録secretのハッシュを定数時間比較し、verifierからS256のchallengeを生成する。
 * PKCEは認可要求時のchallengeと交換時の元の証明値を照合し、コードの横取りだけで交換されることを防ぐ。
 * 利用者のパスワード照合やJWT署名とは用途を分け、認可の最終判断は呼出側が担う。
 */
export interface OidcTokenCryptography {
  verifyClientSecret(secret: string, expectedHash: string): boolean;
  challenge(verifier: string): string;
}
/**
 * 認可コード交換で、クライアントが検証できる署名付きの認証結果としてID Tokenを作るための契約。
 * 呼出側が決めた主体・宛先・時刻・要求対応用nonceを署名し、JWTの元値だけを返す。
 * 署名成功はコード消費やトークン保存の確定を意味せず、それらの再検証と確定は呼出側が別に行う。
 */
export interface OidcIdTokenSigner {
  sign(input: {
    readonly issuer: string;
    readonly subject: string;
    readonly clientId: string;
    readonly issuedAt: number;
    readonly expiresAt: number;
    readonly authenticatedAt: number;
    readonly nonce: string | undefined;
    readonly sessionId?: string | undefined;
  }): Promise<
    | { readonly kind: "signed"; readonly token: string }
    | { readonly kind: "unavailable" }
  >;
}
