export interface StoredOidcCode {
  readonly registrationHash: string | null;
  readonly audience: string | null;
  readonly hash: string;
  readonly authorizationRequestId: string;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly scope: "openid" | "openid profile";
  readonly nonce: string | null;
  readonly challenge: string;
  readonly sessionId: string;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly retainUntil: number;
  readonly consumedAt: number | null;
}
export interface OidcTokenSessionSnapshot {
  readonly authenticatedAt?: number;
  readonly id: string;
  readonly tokenHash: string;
  readonly generalUserId: string;
  readonly createdAt: number;
  readonly absoluteExpiresAt: number;
  readonly lastUsedAt: number;
}
export type InspectOidcTokenResult =
  | {
      readonly kind: "observed";
      readonly now: number;
      readonly code: StoredOidcCode | undefined;
      readonly session: OidcTokenSessionSnapshot | undefined;
    }
  | { readonly kind: "unavailable" };
export interface ConfirmOidcTokenInput {
  readonly registrationHash: string;
  readonly operationId: string;
  readonly codeHash: string;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly challenge: string;
  readonly audience: string;
  readonly observedAt: number;
  readonly expectedCode:
    | {
        readonly nonce: string | null;
        readonly scope: "openid" | "openid profile";
        readonly expiresAt: number;
        readonly authorizationRequestId: string;
      }
    | undefined;
  readonly expectedSessionId: string | undefined;
  readonly expectedSubject: string | undefined;
  readonly expectedCodeCreatedAt: number | undefined;
  readonly idTokenExpiresAt: number | undefined;
  readonly accessTokenHash: string | undefined;
}
export type ConfirmOidcTokenResult =
  | {
      readonly kind: "exchanged";
      readonly now: number;
      readonly expiresIn: number;
      readonly session: OidcTokenSessionSnapshot;
      readonly access: {
        readonly hash: string;
        readonly codeHash: string;
        readonly sessionId: string;
        readonly clientId: string;
        readonly audience: string;
        readonly scope: "openid" | "openid profile";
        readonly createdAt: number;
        readonly expiresAt: number;
        readonly revokedAt: number | null;
      };
    }
  | { readonly kind: "invalid-grant" | "unavailable" };
/**
 * 認可コードを一度だけトークンへ交換し、正当な再送による関連トークンの失効を確定するための保存契約。
 * inspectの事前観測と署名後のconfirmを分け、最新のコード・親ログイン・ユーザーと署名内容の対応を再検証する。
 * コード消費・Access Token保存・親利用更新は原子的に行い、交換拒否と確認不能を区別する。
 */
export interface OidcTokenUnitOfWork {
  inspect(codeHash: string): Promise<InspectOidcTokenResult>;
  confirm(input: ConfirmOidcTokenInput): Promise<ConfirmOidcTokenResult>;
}
