import type { OidcClientRegistration } from "./oidc-registration";
import { isTimestamp, TokenHash } from "./auth-state";
import type { GeneralSession } from "./general-session";
import { GeneralSessionId } from "./general-session";
/** Authorization Code Flowに限定した標準入力。state/nonceは指定時だけ保持する。 */
export interface OidcAuthorizationParameters {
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
export type OidcAuthorizationError =
  | "invalid_request"
  | "invalid_scope"
  | "unsupported_response_type"
  | "request_not_supported"
  | "request_uri_not_supported"
  | "registration_not_supported"
  | "access_denied"
  | "login_required"
  | "temporarily_unavailable";
export type ValidateOidcAuthorizationResult =
  | { readonly kind: "valid"; readonly parameters: OidcAuthorizationParameters }
  | {
      readonly kind: "error";
      readonly error: OidcAuthorizationError;
      readonly response:
        | {
            readonly redirectUri: string;
            readonly responseMode: "query" | "form_post";
            readonly state: string | undefined;
          }
        | undefined;
    };
const known = new Set([
  "client_id",
  "redirect_uri",
  "response_type",
  "scope",
  "response_mode",
  "state",
  "nonce",
  "code_challenge",
  "code_challenge_method",
  "prompt",
  "max_age",
  "request",
  "request_uri",
  "registration",
]);
/**
 * ログイン連携の開始時に、クライアントの要求が番所の提供する認可コード方式で扱えるかを判断する。
 * 登録済みのclient・callback・応答方式が確定するまでエラーの外部転送も許さない。
 * 既知項目の重複や非対応の要求を拒否し、未知の拡張項目は無視して、受理したパラメーターを返す。
 */
export function validateOidcAuthorization(
  client: OidcClientRegistration,
  entries: readonly (readonly [string, string])[],
): ValidateOidcAuthorizationResult {
  const values = new Map<string, string>(),
    duplicates = new Set<string>();
  for (const [key, value] of entries) {
    if (!known.has(key)) {
      continue;
    }
    if (values.has(key)) {
      duplicates.add(key);
    } else {
      values.set(key, value);
    }
  }
  const get = (key: string): string | undefined => values.get(key);
  const uri = get("redirect_uri");
  const mode = get("response_mode") ?? "query";
  if (
    duplicates.has("client_id") ||
    duplicates.has("redirect_uri") ||
    duplicates.has("response_mode") ||
    get("client_id") !== client.clientId ||
    !uri ||
    !client.redirectUris.includes(uri) ||
    (mode !== "query" && mode !== "form_post")
  ) {
    return { kind: "error", error: "invalid_request", response: undefined };
  }
  const optional = (value: string | undefined): boolean =>
    value === undefined ||
    (value.length > 0 &&
      new TextEncoder().encode(value).byteLength <= 512 &&
      !/[\p{Cc}\p{Cs}]/u.test(value));
  const state = get("state"),
    nonce = get("nonce");
  const response: {
    readonly redirectUri: string;
    readonly responseMode: "query" | "form_post";
    readonly state: string | undefined;
  } = {
    redirectUri: uri,
    responseMode: mode,
    state: optional(state) && !duplicates.has("state") ? state : undefined,
  };
  const fail = (
    error: OidcAuthorizationError,
  ): ValidateOidcAuthorizationResult => ({ kind: "error", error, response });
  if (duplicates.size > 0 || !optional(state) || !optional(nonce)) {
    return fail("invalid_request");
  }
  for (const [field, error] of [
    ["request", "request_not_supported"],
    ["request_uri", "request_uri_not_supported"],
    ["registration", "registration_not_supported"],
  ] as const) {
    if (values.has(field)) {
      return fail(error);
    }
  }
  if (get("response_type") === undefined) {
    return fail("invalid_request");
  }
  if (get("response_type") !== "code") {
    return fail("unsupported_response_type");
  }
  const scopes = get("scope")?.split(" ") ?? [];
  if (
    !scopes.includes("openid") ||
    scopes.some((s) => s !== "openid" && s !== "profile") ||
    new Set(scopes).size !== scopes.length
  ) {
    return fail("invalid_scope");
  }
  const challenge = get("code_challenge");
  if (
    challenge === undefined ||
    !/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/u.test(challenge) ||
    get("code_challenge_method") !== "S256"
  ) {
    return fail("invalid_request");
  }
  const prompt = get("prompt"),
    maxAgeValue = get("max_age");
  if (
    (prompt !== undefined && prompt !== "none" && prompt !== "login") ||
    (maxAgeValue !== undefined &&
      (!/^(?:0|[1-9][0-9]{0,4})$/u.test(maxAgeValue) ||
        Number(maxAgeValue) > 43200))
  ) {
    return fail("invalid_request");
  }
  return {
    kind: "valid",
    parameters: Object.freeze({
      clientId: client.clientId,
      redirectUri: uri,
      scope: scopes.includes("profile") ? "openid profile" : "openid",
      responseMode: mode,
      state,
      nonce,
      challenge,
      prompt,
      maxAge:
        maxAgeValue === undefined ? client.defaultMaxAge : Number(maxAgeValue),
    }),
  };
}
export interface OidcAuthorizationState {
  readonly id: string;
  readonly parameters: OidcAuthorizationParameters;
  readonly browserHash: string;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly loginRequestHash: string | null;
  readonly sessionId: string | null;
  readonly codeHash: string | null;
}
/**
 * クライアントからの認可要求を、一般ログインと認可コード発行まで引き継ぐための状態。
 * 要求・ブラウザー・ログイン・親セッション・コードの対応を保持し、固定10分期限と発行済み状態を判断する。
 * 一度だけのコード発行は保存側でも守り、親ログインの開始時刻を変更しない。
 */
export class OidcAuthorizationRequest {
  private constructor(readonly state: Readonly<OidcAuthorizationState>) {}
  static restore(
    state: OidcAuthorizationState,
  ): OidcAuthorizationRequest | undefined {
    if (
      !GeneralSessionId.restore(state.id) ||
      !TokenHash.restore(state.browserHash) ||
      !isTimestamp(state.createdAt) ||
      !isTimestamp(state.expiresAt) ||
      state.expiresAt !== state.createdAt + 600000 ||
      (state.loginRequestHash !== null &&
        !TokenHash.restore(state.loginRequestHash)) ||
      (state.sessionId !== null &&
        !GeneralSessionId.restore(state.sessionId)) ||
      (state.codeHash !== null &&
        (!TokenHash.restore(state.codeHash) || state.sessionId === null))
    ) {
      return undefined;
    }
    return new OidcAuthorizationRequest(
      Object.freeze({
        ...state,
        parameters: Object.freeze({ ...state.parameters }),
      }),
    );
  }
  status(now: number): "waiting" | "issued" | "expired" | "unavailable" {
    if (!isTimestamp(now) || now < this.state.createdAt) {
      return "unavailable";
    }
    if (now >= this.state.expiresAt) {
      return "expired";
    }
    return this.state.codeHash === null ? "waiting" : "issued";
  }
}
/**
 * 認可要求でパスワードの再入力を省略できるか、promptとmax_ageと渡された親セッションから判断する。
 * 再入力の明示要求や期限を満たさない状態では省略を認めない。
 * 現在のユーザーの存在や保存の成立は呼出側で確認し、この判断だけで認証やコード発行を確定しない。
 */
export function mayReuseOidcSession(
  parameters: OidcAuthorizationParameters,
  session: GeneralSession | undefined,
  now: number,
): boolean {
  return (
    parameters.prompt !== "login" &&
    parameters.maxAge !== 0 &&
    session?.status(now, true) === "active" &&
    (parameters.maxAge === undefined ||
      now - session.state.createdAt <= parameters.maxAge * 1000)
  );
}
/**
 * クライアントへ渡す認可コードが、元の要求やログインより長く使われないよう交換期限を決める。
 * 未発行の要求と有効な親セッションに限り、発行から60秒・認可要求期限・親の絶対期限の最も早い値を返す。
 */
export function oidcCodeExpiresAt(
  request: OidcAuthorizationRequest,
  session: GeneralSession,
  now: number,
): number | undefined {
  if (
    request.status(now) !== "waiting" ||
    session.status(now, true) !== "active"
  ) {
    return undefined;
  }
  const expires = Math.min(
    now + 60000,
    request.state.expiresAt,
    session.state.absoluteExpiresAt,
  );
  return isTimestamp(expires) && expires > now ? expires : undefined;
}
