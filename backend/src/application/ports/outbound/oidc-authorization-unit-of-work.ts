export interface StoredAuthorizationParameters {
  readonly registrationHash: string;
  readonly audience: string;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly scope: "openid" | "openid profile";
  readonly responseMode: "query" | "form_post";
  readonly state: string | undefined;
  readonly nonce: string | undefined;
  readonly challenge: string;
  readonly prompt: "none" | "login" | undefined;
  readonly maxAge: number | undefined;
}
export interface AuthorizationStorageObservation {
  readonly kind: "confirmed";
  readonly outcome: "LOGIN" | "CODE" | "FORM";
  readonly now: number;
  readonly request: {
    readonly reauthReason: "" | "expired";
    readonly id: string;
    readonly parameters: StoredAuthorizationParameters;
    readonly browserHash: string;
    readonly createdAt: number;
    readonly expiresAt: number;
    readonly loginRequestHash: string | null;
    readonly sessionId: string | null;
    readonly codeHash: string | null;
  };
  readonly session:
    | {
        readonly id: string;
        readonly tokenHash: string;
        readonly generalUserId: string;
        readonly createdAt: number;
        readonly absoluteExpiresAt: number;
        readonly lastUsedAt: number;
      }
    | undefined;
  readonly codeExpiresAt: number | null;
  readonly login:
    | {
        readonly requestHash: string;
        readonly browserHash: string;
        readonly csrfHash: string;
        readonly authorizationRequestId: string;
        readonly authorizationExpiresAt: number;
        readonly createdAt: number;
        readonly expiresAt: number;
        readonly consumedAt: number | null;
        readonly revokedAt: number | null;
        readonly sessionId: string | null;
      }
    | undefined;
}
export type ConfirmAuthorizationResult =
  | AuthorizationStorageObservation
  | {
      readonly kind: "expired";
      readonly now: number;
      readonly request: AuthorizationStorageObservation["request"];
    }
  | { readonly kind: "denied" | "invalid" | "login-required" | "unavailable" };
/**
 * 認可開始から一般ログインの準備・コード発行まで、要求とブラウザー・親ログインの対応を保存する契約。
 * 各操作で期限・対応・最新状態を再検証し、要求の固定期限と一度だけのコード発行を守る。
 * confirmedは保存結果の観測であり、呼出側でもDomainへ復元して整合を照合してから応答に使う。
 */
export interface OidcAuthorizationUnitOfWork {
  /**
   * 認可要求を開始し、親ログインを再利用できればコードを発行する。
   * 再入力が必要なら要求の指定に従ってログイン待ち、またはlogin-requiredを返す。
   */
  begin(input: {
    readonly operationId: string;
    readonly id: string;
    readonly parameters: StoredAuthorizationParameters;
    readonly browserHash: string;
    readonly existingBrowserHash: string | undefined;
    readonly sessionPolicy?:
      { idleSeconds: number; absoluteSeconds?: number | undefined } | undefined;
    readonly continuation?: { id: string; hash: string };
    readonly sessionHash: string | undefined;
    readonly codeHash: string;
  }): Promise<ConfirmAuthorizationResult>;
  /** 元のブラウザーとの対応を検証し、古いフォーム失効・新フォーム保存・要求との関連更新を同時に確定する。 */
  prepareLogin(input: {
    readonly operationId: string;
    readonly id: string;
    readonly browserHash: string;
    readonly requestHash: string;
    readonly csrfHash: string;
  }): Promise<ConfirmAuthorizationResult>;
  /** 同じ要求に対応する消費済みログインと親セッションを検証し、一度だけコード発行を確定する。 */
  issueCode(input: {
    readonly operationId: string;
    readonly id: string;
    readonly browserHash: string;
    readonly sessionHash: string;
    readonly codeHash: string;
    readonly bindings: readonly {
      readonly clientId: string;
      readonly registrationHash: string;
      readonly redirectUri: string;
      readonly audience: string;
    }[];
  }): Promise<ConfirmAuthorizationResult>;
}
