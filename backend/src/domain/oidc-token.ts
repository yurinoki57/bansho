import { isTimestamp, TokenHash } from "./auth-state";
import { GeneralSessionId, type GeneralSession } from "./general-session";
/** codeは短期交換用。消費済み情報の保持期間はAccess Tokenの再送失効に必要な親期限とする。 */
export interface OidcCodeState {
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
/**
 * 一般ログインの結果をクライアントがトークンへ交換するための、短期の一度限りの認可コード。
 * 不透明なコードのハッシュと認可要求・client・交換時の証明・親ログインを対応付け、元値やJWTは保持しない。
 * 交換期限と再送検出の保持期限を分け、保持期限は関連Access Tokenを再送時に失効させるために使う。
 */
export class OidcAuthorizationCode {
  private constructor(readonly state: Readonly<OidcCodeState>) {}
  static restore(state: OidcCodeState): OidcAuthorizationCode | undefined {
    if (
      !TokenHash.restore(state.hash) ||
      !GeneralSessionId.restore(state.authorizationRequestId) ||
      !GeneralSessionId.restore(state.sessionId) ||
      !/^[A-Za-z0-9_-]{1,64}$/u.test(state.clientId) ||
      (state.nonce !== null &&
        (state.nonce.length === 0 ||
          new TextEncoder().encode(state.nonce).byteLength > 512 ||
          /[\p{Cc}\p{Cs}]/u.test(state.nonce))) ||
      !/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/u.test(state.challenge) ||
      !isTimestamp(state.createdAt) ||
      !isTimestamp(state.expiresAt) ||
      !isTimestamp(state.retainUntil) ||
      state.expiresAt <= state.createdAt ||
      state.expiresAt > state.createdAt + 60000 ||
      state.retainUntil < state.expiresAt ||
      (state.consumedAt !== null &&
        (!isTimestamp(state.consumedAt) ||
          state.consumedAt < state.createdAt ||
          state.consumedAt >= state.expiresAt))
    ) {
      return undefined;
    }
    try {
      const callback = new URL(state.redirectUri);
      if (
        callback.protocol !== "https:" ||
        callback.href !== state.redirectUri ||
        callback.username !== "" ||
        callback.password !== "" ||
        callback.search !== "" ||
        callback.hash !== "" ||
        callback.origin + callback.pathname !== state.redirectUri
      ) {
        return undefined;
      }
    } catch {
      return undefined;
    }
    return new OidcAuthorizationCode(Object.freeze({ ...state }));
  }
}
/**
 * 認可コードの交換で、提示したクライアントが正当な交換先であり交換可能な状態かを判断する。
 * client・戻り先・PKCEの証明とコード・親ログインの期限を確認し、有効な交換候補を返す。
 * 正当な消費済みコードの再送だけを関連トークン失効の対象とし、不正な提示や時刻の確認不能とは区別する。
 * コードの消費・トークン失効自体は保存側で確定する。
 */
export function inspectOidcCodeGrant(
  code: OidcAuthorizationCode | undefined,
  session: GeneralSession | undefined,
  proof: {
    readonly clientId: string;
    readonly redirectUri: string;
    readonly challenge: string;
  },
  now: number,
): "ready" | "replay" | "invalid" | "unavailable" {
  if (!isTimestamp(now)) {
    return "unavailable";
  }
  if (!code) {
    return "invalid";
  }
  const c = code.state;
  if (now < c.createdAt || (c.consumedAt !== null && now < c.consumedAt)) {
    return "unavailable";
  }
  if (
    c.clientId !== proof.clientId ||
    c.redirectUri !== proof.redirectUri ||
    c.challenge !== proof.challenge
  ) {
    return "invalid";
  }
  if (c.consumedAt !== null) {
    return "replay";
  }
  if (
    !session ||
    session.state.id !== c.sessionId ||
    c.retainUntil !== session.state.absoluteExpiresAt ||
    now >= c.expiresAt
  ) {
    return "invalid";
  }
  const status = session.status(now, true);
  if (status === "unavailable") {
    return "unavailable";
  }
  return status === "active" &&
    Math.floor((session.state.absoluteExpiresAt - now) / 1000) > 0
    ? "ready"
    : "invalid";
}
export interface OidcIdTokenClaims {
  readonly iss: string;
  readonly sub: string;
  readonly aud: string;
  readonly iat: number;
  readonly exp: number;
  readonly auth_time: number;
  readonly nonce: string | undefined;
  readonly sid: string;
}
/**
 * クライアントへ一般ユーザーの認証結果を伝えるID Tokenの内容を、交換可能なコードと親ログインから作る。
 * subは主体の不変ID、nonceはクライアントが要求と結果を対応付ける値であり、指定された場合だけ引き継ぐ。
 * 親の認証時刻を維持し、有効期限は5分または親の絶対期限の早い方にする。署名と保存は行わない。
 */
export function createOidcIdTokenClaims(
  issuer: string,
  clientId: string,
  code: OidcAuthorizationCode,
  session: GeneralSession,
  now: number,
): OidcIdTokenClaims | undefined {
  if (
    inspectOidcCodeGrant(
      code,
      session,
      {
        clientId,
        redirectUri: code.state.redirectUri,
        challenge: code.state.challenge,
      },
      now,
    ) !== "ready"
  ) {
    return undefined;
  }
  const iat = Math.floor(now / 1000),
    exp = Math.min(
      iat + 300,
      Math.floor(session.state.absoluteExpiresAt / 1000),
    );
  return exp > iat
    ? Object.freeze({
        iss: issuer,
        sub: session.state.generalUserId,
        sid: session.state.id,
        aud: clientId,
        iat,
        exp,
        auth_time: Math.floor(session.state.createdAt / 1000),
        nonce: code.state.nonce ?? undefined,
      })
    : undefined;
}
export interface OidcAccessTokenState {
  readonly hash: string;
  readonly codeHash: string;
  readonly sessionId: string;
  readonly clientId: string;
  readonly audience: string;
  readonly scope: string;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly revokedAt: number | null;
}
/**
 * 発行後も利用の可否を確認できるよう、Access Tokenと発行元の一般セッション・用途の対応を表す。
 * ログインの認証結果を伝えるID Tokenとは用途を分け、元のトークン値ではなくハッシュを保持する。
 * 有効性の判断では自身の失効・期限と親セッションの状態を照合し、時刻の矛盾は無効と区別する。
 */
export class OidcAccessToken {
  private constructor(readonly state: Readonly<OidcAccessTokenState>) {}
  static restore(state: OidcAccessTokenState): OidcAccessToken | undefined {
    if (
      !TokenHash.restore(state.hash) ||
      !TokenHash.restore(state.codeHash) ||
      !GeneralSessionId.restore(state.sessionId) ||
      !/^[A-Za-z0-9_-]{1,64}$/u.test(state.clientId) ||
      !/^[A-Za-z0-9_-]{1,64}$/u.test(state.audience) ||
      !/^[\x21\x23-\x5B\x5D-\x7E]+(?: [\x21\x23-\x5B\x5D-\x7E]+)*$/u.test(
        state.scope,
      ) ||
      state.scope.length > 512 ||
      new Set(state.scope.split(" ")).size !== state.scope.split(" ").length ||
      !isTimestamp(state.createdAt) ||
      !isTimestamp(state.expiresAt) ||
      state.expiresAt <= state.createdAt ||
      (state.revokedAt !== null &&
        (!isTimestamp(state.revokedAt) || state.revokedAt < state.createdAt))
    ) {
      return undefined;
    }
    return new OidcAccessToken(Object.freeze({ ...state }));
  }
  status(
    session: GeneralSession | undefined,
    now: number,
  ): "active" | "invalid" | "unavailable" {
    if (
      !isTimestamp(now) ||
      now < this.state.createdAt ||
      (this.state.revokedAt !== null && now < this.state.revokedAt)
    ) {
      return "unavailable";
    }
    if (
      this.state.revokedAt !== null ||
      now >= this.state.expiresAt ||
      !session ||
      session.state.id !== this.state.sessionId ||
      session.state.absoluteExpiresAt !== this.state.expiresAt
    ) {
      return "invalid";
    }
    const status = session.status(now, true);
    return status === "active"
      ? "active"
      : status === "unavailable"
        ? "unavailable"
        : "invalid";
  }
}

/**
 * 発行済みAccess Tokenの利用を認めてよいか、用途・権限範囲と現在のログイン状態から判断する。
 * Applicationから渡された親セッション・ユーザーの存在・照会方式に応じた確定結果を合わせて評価する。
 * 状態が有効に見えても通常の利用更新や自動照会の一括読取りが不成立なら確認不能とし、拒否後の読取りだけで許可へ昇格させない。
 * 保存や更新自体は行わず、無効・権限範囲の不足・確認不能を呼出側へ区別して返す。
 */
export function authorizeOidcAccessToken(
  token: OidcAccessToken | undefined,
  parent: GeneralSession | undefined,
  userExists: boolean,
  expected: { readonly clientId: string; readonly audience: string },
  now: number,
  confirmed: boolean,
): "active" | "invalid" | "insufficient-scope" | "unavailable" {
  if (!token) {
    return "invalid";
  }
  const status = token.status(parent, now);
  if (status !== "active") {
    return status;
  }
  if (
    !userExists ||
    token.state.clientId !== expected.clientId ||
    token.state.audience !== expected.audience
  ) {
    return "invalid";
  }
  const scopes = token.state.scope.split(" ");
  if (scopes.some((s) => s !== "openid" && s !== "profile")) {
    return "invalid";
  }
  if (!scopes.includes("openid")) {
    return "insufficient-scope";
  }
  return confirmed &&
    (token.state.scope === "openid" || token.state.scope === "openid profile")
    ? "active"
    : "unavailable";
}
