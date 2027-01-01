import resetMigration from "../migrations/0024_password_reset.sql?raw";
import emailMigration from "../migrations/0023_email.sql?raw";
import accessMigration from "../migrations/0017_app_access.sql?raw";
import appMigration from "../migrations/0019_app_authorization.sql?raw";
import sharedMigration from "../migrations/0020_browser_login.sql?raw";
import rpMigration from "../migrations/0021_rp_session.sql?raw";
const browserMigration =
  sharedMigration + rpMigration + emailMigration + resetMigration;
const grantMigration = appMigration + browserMigration;
import individualMigration from "../migrations/0018_individual_logout.sql?raw";
import { createHash as registrationDigest } from "node:crypto";
import codeBindingMigration from "../migrations/0014_oidc_code_binding.sql?raw";
import standardLogoutMigration from "../migrations/0013_standard_logout_request.sql?raw";
import adminLogoutMigration from "../migrations/0012_admin_logout.sql?raw";
import logoutMigration from "../migrations/0011_general_logout.sql?raw";
import oidcTokenMigration from "../migrations/0009_oidc_token.sql?raw";
import loginReasonMigration from "../migrations/0010_general_login_reason.sql?raw";
import type { LoadOidcProviderSettingsResult } from "../src/application/ports/outbound/oidc-provider-settings";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import m1 from "../migrations/0001_admin_account.sql?raw";
import m2 from "../migrations/0002_admin_login.sql?raw";
import m3 from "../migrations/0003_admin_action_token.sql?raw";
import m4 from "../migrations/0004_general_user.sql?raw";
import m5 from "../migrations/0005_admin_user_mutation_decision.sql?raw";
import m6 from "../migrations/0006_general_session.sql?raw";
import m7 from "../migrations/0007_general_login.sql?raw";
import oidcAuthorizationMigration from "../migrations/0008_oidc_authorization.sql?raw";
import { CryptoAuthTokens } from "../src/adapter/outbound/crypto/auth-tokens";
import { CryptoPasswordHasher } from "../src/adapter/outbound/crypto/password-hasher";
import { CryptoPasswordVerifier } from "../src/adapter/outbound/crypto/password-verifier";
import {
  OidcIssuer,
  OidcClientRegistration,
  OidcClientRegistry,
} from "../src/domain/oidc-registration";
import {
  validateOidcAuthorization,
  mayReuseOidcSession,
  OidcAuthorizationRequest,
  oidcCodeExpiresAt,
} from "../src/domain/oidc-authorization";
import { GeneralSession } from "../src/domain/general-session";
import { OidcProviderService } from "../src/application/services/oidc-provider-service";
import { GeneralLoginPreparationService } from "../src/application/services/general-login-preparation-service";
import { GeneralSessionService } from "../src/application/services/general-session-service";
import { D1GeneralSessionRepository } from "../src/adapter/outbound/d1/general-session-repository";
import { D1GeneralLoginUnitOfWork } from "../src/adapter/outbound/d1/general-login-unit-of-work";
import { D1AuthStateUnitOfWork } from "../src/adapter/outbound/d1/auth-state-unit-of-work";
import { D1OidcAuthorizationUnitOfWork } from "../src/adapter/outbound/d1/oidc-authorization-unit-of-work";
import { AuthorizeOidcUseCase } from "../src/application/use_cases/oidc/authorize-oidc";
import { ContinueOidcUseCase } from "../src/application/use_cases/oidc/continue-oidc";
import { PrepareGeneralLoginUseCase } from "../src/application/use_cases/general-auth/prepare-general-login";
import { LoginGeneralUserUseCase } from "../src/application/use_cases/general-auth/login-general-user";
import { authorizeOidc } from "../src/adapter/inbound/http/oidc/authorize";
import { continueOidc } from "../src/adapter/inbound/http/oidc/continue";
import { postGeneralLogin } from "../src/adapter/inbound/http/user-login/post";
import { parseOidcForm } from "../src/adapter/shared/oidc-form";
const origin = "https://localhost:8787",
  password = "fictional-general-password",
  userId = "22222222-2222-4222-8222-222222222222",
  base = 100_000_000;
const tokens = new CryptoAuthTokens();
let record: string;
function required<T>(v: T | undefined): T {
  if (v === undefined) {
    throw new Error("Invalid fictional fixture");
  }
  return v;
}
const issuer = required(OidcIssuer.create(origin));
const client = required(
  OidcClientRegistration.create(issuer, {
    clientId: "fixture-client",
    clientSecretHash: "0".repeat(64),
    displayName: "サンプルアプリ",
    redirectUri: "https://app.example.invalid/oauth2/callback",
    resourceOrigin: "https://app.example.invalid",
    resourceAudience: "fixture-resource",
  }),
);
const provider = new OidcProviderService(
  {
    load: (): Promise<LoadOidcProviderSettingsResult> =>
      Promise.resolve({
        kind: "configured",
        issuer,
        registry: required(
          OidcClientRegistry.create(issuer, [client], false, (value) =>
            registrationDigest("sha256").update(value).digest("hex"),
          ),
        ),
        publicKeys: [],
      }),
  },
  "complete",
);
const challenge = tokens.create().value;
function entries(
  extra: Record<string, string | undefined> = {},
): readonly (readonly [string, string])[] {
  const fields: Record<string, string | undefined> = {
    client_id: client.clientId,
    redirect_uri: client.redirectUri,
    response_type: "code",
    scope: "openid profile",
    state: "fixture-state",
    nonce: "fixture-nonce",
    code_challenge: challenge,
    code_challenge_method: "S256",
    ...extra,
  };
  return Object.entries(fields).filter(
    (e): e is [string, string] => e[1] !== undefined,
  );
}
beforeAll(async () => {
  const hashed = await new CryptoPasswordHasher().hash(password);
  if (hashed.kind !== "hashed") {
    throw new Error("Fixture KDF unavailable");
  }
  record = hashed.record;
});
beforeEach(async () => {
  for (const table of [
    "individual_logout_result",
    "standard_logout_request",
    "admin_logout_decision",
    "admin_logout_operation",
    "general_logout_decision",
    "general_logout_operation",
    "oidc_token_decision",
    "oidc_access_token",
    "oidc_authorization_decision",
    "oidc_authorization_code",
    "oidc_authorization_request",
    "general_login_decision",
    "general_login_request",
    "general_login_failure",
    "general_login_limit",
    "general_session",
    "rp_session",
    "password_reset",
    "pending_email",
    "verified_email",
    "email_dispatch",
    "browser_login",
    "admin_user_mutation_decision",
    "admin_action_token",
    "auth_decision",
    "admin_session",
    "admin_login_request",
    "admin_login_failure",
    "admin_login_limit",
    "app_grant",
    "general_user",
    "admin_account",
  ]) {
    await env.DB.prepare(`DROP TABLE IF EXISTS ${table}`).run();
  }
  for (const sql of (
    m1 +
    m2 +
    m3 +
    m4 +
    m5 +
    m6 +
    m7 +
    oidcAuthorizationMigration +
    oidcTokenMigration +
    loginReasonMigration +
    logoutMigration +
    adminLogoutMigration +
    standardLogoutMigration +
    individualMigration +
    codeBindingMigration +
    accessMigration +
    grantMigration
  )
    .split(";")
    .filter((value) => value.trim())) {
    await env.DB.prepare(sql).run();
  }
  await env.DB.prepare(
    "INSERT INTO general_user(internal_id,user_id_normalised,display_name,password_record,version,created_at_ms) VALUES (?, 'fixture-user', 'fictional', ?, 1, 0)",
  )
    .bind(userId, record)
    .run();
  await env.DB.prepare(
    "INSERT INTO app_grant SELECT internal_id,'fixture-client',? FROM general_user",
  )
    .bind(crypto.randomUUID())
    .run();
});

function storage(
  now = base,
  batch?: (s: D1PreparedStatement[]) => Promise<readonly D1Result[]>,
): D1OidcAuthorizationUnitOfWork {
  return new D1OidcAuthorizationUnitOfWork(env.DB, batch, now);
}
function authorizer(
  now = base,
  batch?: (s: D1PreparedStatement[]) => Promise<readonly D1Result[]>,
): AuthorizeOidcUseCase {
  return new AuthorizeOidcUseCase(provider, storage(now, batch), tokens);
}
function preparer(
  now = base,
  batch?: (s: D1PreparedStatement[]) => Promise<readonly D1Result[]>,
): PrepareGeneralLoginUseCase {
  return new PrepareGeneralLoginUseCase(
    provider,
    storage(now, batch),
    tokens,
    new GeneralLoginPreparationService(tokens),
  );
}
function continuation(
  now = base,
  batch?: (s: D1PreparedStatement[]) => Promise<readonly D1Result[]>,
): ContinueOidcUseCase {
  return new ContinueOidcUseCase(provider, storage(now, batch), tokens);
}
async function count(table: string): Promise<number> {
  return required(
    (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<number>(
      "n",
    )) ?? undefined,
  );
}
async function parent(
  created = base - 1000,
  last = base - 1000,
): Promise<{ token: string; id: string }> {
  const token = tokens.create(),
    id = tokens.operationId();
  await env.DB.prepare(
    "INSERT INTO general_session(internal_id,token_hash,general_user_id,created_at_ms,absolute_expires_at_ms,last_used_at_ms) VALUES(?,?,?, ?,?,?)",
  )
    .bind(id, token.hash, userId, created, created + 43200000, last)
    .run();
  return { token: token.value, id };
}
async function waiting(
  extra: Record<string, string | undefined> = {},
  browserToken?: string,
): Promise<{ requestId: string; browserToken: string }> {
  const result = await authorizer().execute({
    requestOrigin: origin,
    entries: entries(extra),
    browserToken,
    sessionToken: undefined,
  });
  if (result.kind !== "login") {
    throw new Error("Expected login");
  }
  return { requestId: result.requestId, browserToken: result.browserToken };
}
async function form(
  w: { requestId: string; browserToken: string },
  now = base,
): Promise<{ requestId: string; csrfToken: string; expiresAt: number }> {
  const result = await preparer(now).execute({
    requestOrigin: origin,
    authorizationRequestId: w.requestId,
    browserToken: w.browserToken,
  });
  if (result.kind !== "prepared") {
    throw new Error("Expected prepared");
  }
  return {
    requestId: result.requestId,
    csrfToken: result.csrfToken,
    expiresAt: result.expiresAt,
  };
}
async function authenticated(
  w: { requestId: string; browserToken: string },
  f: { requestId: string; csrfToken: string },
): Promise<string> {
  const usecase = new LoginGeneralUserUseCase(
    new D1GeneralLoginUnitOfWork(env.DB, undefined, base + 100),
    new CryptoPasswordVerifier(),
    tokens,
    new GeneralSessionService(new D1GeneralSessionRepository(env.DB), tokens),
  );
  const response = await postGeneralLogin(
    new Request(origin + "/api/user/login", {
      method: "POST",
      headers: {
        Origin: origin,
        Cookie: `__Host-bansho_user_prelogin=${w.browserToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        userId: "fixture-user",
        password,
        requestId: f.requestId,
        csrfToken: f.csrfToken,
      }),
    }),
    origin,
    usecase,
  );
  expect(response.status).toBe(200);
  const cookie = required(response.headers.get("Set-Cookie") ?? undefined);
  return required(cookie.match(/__Host-bansho_user_session=([^;]+)/u)?.[1]);
}
describe("standard authorization parameters", () => {
  it("supports optional state/nonce, both scopes, extension ignore and canonical scope order", () => {
    for (const fields of [
      entries(),
      entries({ state: undefined, nonce: undefined }),
      entries({ scope: "profile openid", custom: "<ignored>" }),
      entries({
        scope: "openid",
        response_mode: "form_post",
        prompt: "none",
        max_age: "43200",
      }),
    ]) {
      expect(validateOidcAuthorization(client, fields).kind).toBe("valid");
    }
    expect(
      validateOidcAuthorization(client, [
        ...entries(),
        ["custom", "one"],
        ["custom", "two"],
      ]).kind,
    ).toBe("valid");
  });
  it.each([
    ["client_id", "other"],
    ["client_id", undefined],
    ["redirect_uri", "https://evil.example.invalid/callback"],
    ["redirect_uri", client.redirectUri + "?x=1"],
    ["redirect_uri", undefined],
    ["response_mode", "fragment"],
  ])("never redirects an unsafe %s", (key, value) => {
    const result = validateOidcAuthorization(client, entries({ [key]: value }));
    expect(result).toEqual({
      kind: "error",
      error: "invalid_request",
      response: undefined,
    });
  });
  it.each([
    ["response_type", undefined, "invalid_request"],
    ["response_type", "token", "unsupported_response_type"],
    ["scope", "profile", "invalid_scope"],
    ["scope", "openid openid", "invalid_scope"],
    ["scope", "openid offline_access", "invalid_scope"],
    ["scope", "openid  profile", "invalid_scope"],
    ["scope", undefined, "invalid_scope"],
    ["code_challenge", undefined, "invalid_request"],
    ["code_challenge", "A".repeat(42) + "B", "invalid_request"],
    ["code_challenge_method", "plain", "invalid_request"],
    ["prompt", "none login", "invalid_request"],
    ["prompt", "consent", "invalid_request"],
    ["max_age", "00", "invalid_request"],
    ["max_age", "43201", "invalid_request"],
    ["max_age", "-1", "invalid_request"],
    ["max_age", "1.0", "invalid_request"],
    ["state", "", "invalid_request"],
    ["nonce", "x\n", "invalid_request"],
    ["state", "あ".repeat(171), "invalid_request"],
    ["request", "x", "request_not_supported"],
    ["request_uri", "x", "request_uri_not_supported"],
    ["registration", "x", "registration_not_supported"],
  ])("rejects unsupported %s=%s", (key, value, error) => {
    const result = validateOidcAuthorization(client, entries({ [key]: value }));
    expect(result.kind).toBe("error");
    if (result.kind === "error") {
      expect(result.error).toBe(error);
      expect(result.response?.redirectUri).toBe(client.redirectUri);
    }
  });
  it.each([
    "client_id",
    "redirect_uri",
    "response_mode",
    "state",
    "nonce",
    "scope",
    "code_challenge",
  ])("rejects known duplicate %s", (key) => {
    expect(
      validateOidcAuthorization(client, [...entries(), [key, "duplicate"]])
        .kind,
    ).toBe("error");
  });
  it("bounds state by UTF-8 bytes and preserves exact Unicode", () => {
    const result = validateOidcAuthorization(
      client,
      entries({ state: "あ".repeat(170) + "<&", nonce: "é é" }),
    );
    expect(result.kind).toBe("valid");
    if (result.kind === "valid") {
      expect(result.parameters.nonce).toBe("é é");
    }
  });
});
describe("authorization D1/application and HTTP", () => {
  it("reuses a current parent without extending auth time and binds all code fields", async () => {
    const p = await parent(),
      result = await authorizer().execute({
        requestOrigin: origin,
        entries: entries(),
        browserToken: undefined,
        sessionToken: p.token,
      });
    expect(result.kind).toBe("response");
    if (result.kind !== "response") {
      return;
    }
    expect(result.error).toBeUndefined();
    expect(result.code).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    const row = await env.DB.prepare(
      "SELECT * FROM oidc_authorization_code",
    ).first();
    expect(row).toMatchObject({
      code_hash: tokens.hash(required(result.code)),
      client_id: client.clientId,
      redirect_uri: client.redirectUri,
      scope: "openid profile",
      nonce: "fixture-nonce",
      challenge,
      session_id: p.id,
      created_at_ms: base,
      expires_at_ms: base + 60000,
      retain_until_ms: base - 1000 + 43200000,
      consumed_at_ms: null,
    });
    expect(JSON.stringify(row)).not.toContain(result.code);
    expect(
      await env.DB.prepare(
        "SELECT created_at_ms FROM general_session WHERE internal_id=?",
      )
        .bind(p.id)
        .first("created_at_ms"),
    ).toBe(base - 1000);
  });
  it("connects prepare, real KDF login, fixed continue and standard query callback", async () => {
    const w = await waiting(),
      f = await form(w),
      session = await authenticated(w, f);
    const response = await continueOidc(
      new Request(origin + "/oidc/continue?request=" + w.requestId, {
        headers: {
          Cookie: `__Host-bansho_user_prelogin=${w.browserToken}; __Host-bansho_user_session=${session}`,
        },
      }),
      continuation(base + 200),
    );
    expect(response.status).toBe(302);
    const url = new URL(
      required(response.headers.get("Location") ?? undefined),
    );
    expect(url.origin + url.pathname).toBe(client.redirectUri);
    expect(url.searchParams.get("state")).toBe("fixture-state");
    expect(url.searchParams.get("iss")).toBe(origin);
    expect(url.searchParams.get("code")).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(await count("general_session")).toBe(1);
    expect(await count("oidc_authorization_code")).toBe(1);
    expect(
      await continuation(base + 201).execute({
        requestOrigin: origin,
        requestId: w.requestId,
        browserToken: w.browserToken,
        sessionToken: session,
      }),
    ).toEqual({ kind: "invalid" });
  });
  it("does not accept admin cookies and does not publish incomplete endpoints", async () => {
    const response = await authorizeOidc(
      new Request(
        origin +
          "/oidc/authorize?" +
          new URLSearchParams(entries().map((e) => [e[0], e[1]])).toString(),
        {
          headers: {
            Cookie: "__Host-bansho_admin_session=" + tokens.create().value,
          },
        },
      ),
      authorizer(),
    );
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toMatch(/^\/login\?request=/u);
    expect(response.headers.get("Set-Cookie")).toContain(
      "__Host-bansho_user_prelogin=",
    );
  });
  it.each([{ prompt: "login" }, { max_age: "0" }, { max_age: "1" }])(
    "requires fresh credentials for %s",
    async (extra) => {
      const p = await parent(base - 2000);
      const result = await authorizer().execute({
        requestOrigin: origin,
        entries: entries(extra),
        browserToken: undefined,
        sessionToken: p.token,
      });
      expect(result.kind).toBe("login");
      expect(await count("oidc_authorization_code")).toBe(0);
    },
  );
  it("prompt none returns login_required without request/form/session mutation", async () => {
    const result = await authorizer().execute({
      requestOrigin: origin,
      entries: entries({ prompt: "none" }),
      browserToken: undefined,
      sessionToken: undefined,
    });
    expect(result).toMatchObject({
      kind: "response",
      error: "login_required",
      code: undefined,
    });
    expect(await count("oidc_authorization_request")).toBe(0);
    expect(await count("general_login_request")).toBe(0);
  });
  it.each([-1, 0, 1])(
    "matches max_age equality boundary %i",
    async (offset) => {
      const p = await parent(base - 1000),
        now = base + offset;
      const result = await authorizer(now).execute({
        requestOrigin: origin,
        entries: entries({ max_age: "1" }),
        browserToken: undefined,
        sessionToken: p.token,
      });
      expect(result.kind).toBe(offset <= 0 ? "response" : "login");
    },
  );
  it("expired parent goes to login and clock reversal stays unavailable", async () => {
    const p = await parent(base - 14400000, base - 14400000);
    expect(
      (
        await authorizer().execute({
          requestOrigin: origin,
          entries: entries(),
          browserToken: undefined,
          sessionToken: p.token,
        })
      ).kind,
    ).toBe("login");
    const q = await parent(base + 1, base + 1);
    expect(
      await authorizer().execute({
        requestOrigin: origin,
        entries: entries(),
        browserToken: undefined,
        sessionToken: q.token,
      }),
    ).toEqual({ kind: "unavailable" });
  });
  it("retains only a server-confirmed expired-parent reason and ignores query claims", async () => {
    const p = await parent(base - 14400000, base - 14400000);
    const value = await authorizer().execute({
      requestOrigin: origin,
      entries: entries({ reason: "expired" }),
      browserToken: undefined,
      sessionToken: p.token,
    });
    if (value.kind !== "login") {
      throw new Error("Expected login");
    }
    const ready = await preparer().execute({
      requestOrigin: origin,
      authorizationRequestId: value.requestId,
      browserToken: value.browserToken,
    });
    expect(ready).toMatchObject({
      kind: "prepared",
      expiredSession: true,
      resourceOrigin: client.resourceOrigin,
    });
    const fresh = await waiting({ reason: "expired" });
    expect(
      await preparer().execute({
        requestOrigin: origin,
        authorizationRequestId: fresh.requestId,
        browserToken: fresh.browserToken,
      }),
    ).toMatchObject({ kind: "prepared", expiredSession: false });
  });
  it("expired request recovery requires the original browser, unused request and current registration", async () => {
    const w = await waiting();
    expect(
      await preparer(base + 600000).execute({
        requestOrigin: origin,
        authorizationRequestId: w.requestId,
        browserToken: tokens.create().value,
      }),
    ).toEqual({ kind: "invalid" });
    expect(
      await preparer(base + 600000).execute({
        requestOrigin: origin,
        authorizationRequestId: w.requestId,
        browserToken: w.browserToken,
      }),
    ).toEqual({
      kind: "expired",
      displayName: client.displayName,
      resourceOrigin: client.resourceOrigin,
    });
    await env.DB.prepare(
      "UPDATE oidc_authorization_request SET parameters_json=json_set(parameters_json,'$.redirectUri','https://other.example.invalid') WHERE internal_id=?",
    )
      .bind(w.requestId)
      .run();
    expect(
      await preparer(base + 600000).execute({
        requestOrigin: origin,
        authorizationRequestId: w.requestId,
        browserToken: w.browserToken,
      }),
    ).toEqual({ kind: "unavailable" });
  });
  it("reload replaces CSRF atomically and old form cannot authenticate", async () => {
    const w = await waiting(),
      first = await form(w),
      next = await form(w, base + 10);
    expect(next.requestId).not.toBe(first.requestId);
    expect(next.expiresAt).toBe(base + 600000);
    expect(
      await env.DB.prepare(
        "SELECT revoked_at_ms FROM general_login_request WHERE request_hash=?",
      )
        .bind(tokens.hash(first.requestId))
        .first("revoked_at_ms"),
    ).toBe(base + 10);
    expect(
      await preparer(base + 600000).execute({
        requestOrigin: origin,
        authorizationRequestId: w.requestId,
        browserToken: w.browserToken,
      }),
    ).toEqual({
      kind: "expired",
      displayName: client.displayName,
      resourceOrigin: client.resourceOrigin,
    });
  });
  it("isolates tabs and refuses a different successful session", async () => {
    const w = await waiting(),
      second = await waiting({}, w.browserToken);
    expect(second.browserToken).toBe(w.browserToken);
    const firstForm = await form(w),
      secondForm = await form(second),
      one = await authenticated(w, firstForm),
      two = await authenticated(second, secondForm);
    expect(one).not.toBe(two);
    expect(
      await continuation(base + 200).execute({
        requestOrigin: origin,
        requestId: w.requestId,
        browserToken: w.browserToken,
        sessionToken: two,
      }),
    ).toEqual({ kind: "invalid" });
    expect(
      (
        await continuation(base + 200).execute({
          requestOrigin: origin,
          requestId: w.requestId,
          browserToken: w.browserToken,
          sessionToken: one,
        })
      ).kind,
    ).toBe("response");
  });
  it("binds form and continue to the original browser and refuses raw UUID as form requestId", async () => {
    const w = await waiting();
    expect(
      await preparer().execute({
        requestOrigin: origin,
        authorizationRequestId: w.requestId,
        browserToken: tokens.create().value,
      }),
    ).toEqual({ kind: "invalid" });
    const f = await form(w);
    expect(f.requestId).toHaveLength(43);
    expect(f.requestId).not.toBe(w.requestId);
    expect(
      await continuation().execute({
        requestOrigin: origin,
        requestId: w.requestId,
        browserToken: w.browserToken,
        sessionToken: tokens.create().value,
      }),
    ).toEqual({ kind: "invalid" });
  });
  it("parallel continuations produce exactly one code", async () => {
    const w = await waiting(),
      f = await form(w),
      session = await authenticated(w, f);
    const results = await Promise.all(
      [1, 2].map(() =>
        continuation(base + 200).execute({
          requestOrigin: origin,
          requestId: w.requestId,
          browserToken: w.browserToken,
          sessionToken: session,
        }),
      ),
    );
    expect(results.map((r) => r.kind).sort()).toEqual(["invalid", "response"]);
    expect(await count("oidc_authorization_code")).toBe(1);
  });
  it("code expires at the earliest parent/request/code limit", async () => {
    const p = await parent(base - 43200000 + 30000, base - 1);
    const result = await authorizer().execute({
      requestOrigin: origin,
      entries: entries(),
      browserToken: undefined,
      sessionToken: p.token,
    });
    expect(result.kind).toBe("response");
    expect(
      await env.DB.prepare(
        "SELECT expires_at_ms FROM oidc_authorization_code",
      ).first("expires_at_ms"),
    ).toBe(base + 30000);
  });
  it("parent deletion cascades codes and retained requests", async () => {
    const p = await parent();
    await authorizer().execute({
      requestOrigin: origin,
      entries: entries(),
      browserToken: undefined,
      sessionToken: p.token,
    });
    await env.DB.prepare("DELETE FROM general_user WHERE internal_id=?")
      .bind(userId)
      .run();
    expect(await count("general_session")).toBe(0);
    expect(await count("oidc_authorization_code")).toBe(0);
    expect(await count("oidc_authorization_request")).toBe(0);
  });
  it("does not cascade retained code when the 10-minute request is pruned", async () => {
    const p = await parent();
    await authorizer().execute({
      requestOrigin: origin,
      entries: entries(),
      browserToken: undefined,
      sessionToken: p.token,
    });
    expect(
      await new D1AuthStateUnitOfWork(env.DB, base + 600000).pruneExpired(),
    ).toEqual({ kind: "completed" });
    expect(await count("oidc_authorization_request")).toBe(0);
    expect(await count("oidc_authorization_code")).toBe(1);
  });
  it.each(["oidc_authorization_request", "oidc_authorization_code"])(
    "rolls back ignored %s insert",
    async (table) => {
      const p = await parent();
      await env.DB.prepare(
        `CREATE TRIGGER ignore_insert BEFORE INSERT ON ${table} BEGIN SELECT RAISE(IGNORE); END`,
      ).run();
      expect(
        await authorizer().execute({
          requestOrigin: origin,
          entries: entries(),
          browserToken: undefined,
          sessionToken: p.token,
        }),
      ).toEqual({ kind: "unavailable" });
      expect(await count("oidc_authorization_request")).toBe(0);
      expect(await count("oidc_authorization_code")).toBe(0);
      expect(
        await env.DB.prepare(
          "SELECT last_used_at_ms FROM general_session WHERE internal_id=?",
        )
          .bind(p.id)
          .first("last_used_at_ms"),
      ).toBe(base - 1000);
    },
  );
  it("rollback preserves the old form when rotation write is ignored", async () => {
    const w = await waiting(),
      old = await form(w);
    await env.DB.prepare(
      "CREATE TRIGGER ignore_login BEFORE INSERT ON general_login_request BEGIN SELECT RAISE(IGNORE); END",
    ).run();
    expect(
      await preparer(base + 10).execute({
        requestOrigin: origin,
        authorizationRequestId: w.requestId,
        browserToken: w.browserToken,
      }),
    ).toEqual({ kind: "unavailable" });
    expect(
      await env.DB.prepare(
        "SELECT revoked_at_ms FROM general_login_request WHERE request_hash=?",
      )
        .bind(tokens.hash(old.requestId))
        .first("revoked_at_ms"),
    ).toBeNull();
  });
  it("uncertain code response is not retried as success", async () => {
    const w = await waiting(),
      f = await form(w),
      session = await authenticated(w, f);
    const lost = async (
      s: D1PreparedStatement[],
    ): Promise<readonly D1Result[]> => {
      await env.DB.batch(s);
      throw new Error("fictional response lost");
    };
    expect(
      await continuation(base + 200, lost).execute({
        requestOrigin: origin,
        requestId: w.requestId,
        browserToken: w.browserToken,
        sessionToken: session,
      }),
    ).toEqual({ kind: "unavailable" });
    expect(await count("oidc_authorization_code")).toBe(1);
    expect(
      await continuation(base + 201).execute({
        requestOrigin: origin,
        requestId: w.requestId,
        browserToken: w.browserToken,
        sessionToken: session,
      }),
    ).toEqual({ kind: "invalid" });
  });
  it("rejects deletion immediately before code confirmation", async () => {
    const w = await waiting(),
      f = await form(w),
      session = await authenticated(w, f);
    const deleting = async (
      s: D1PreparedStatement[],
    ): Promise<readonly D1Result[]> => {
      await env.DB.prepare("DELETE FROM general_user WHERE internal_id=?")
        .bind(userId)
        .run();
      return env.DB.batch(s);
    };
    expect(
      await continuation(base + 200, deleting).execute({
        requestOrigin: origin,
        requestId: w.requestId,
        browserToken: w.browserToken,
        sessionToken: session,
      }),
    ).toEqual({ kind: "invalid" });
    expect(await count("oidc_authorization_code")).toBe(0);
  });
  it("refuses mismatched origin/configuration before storage", async () => {
    expect(
      await authorizer().execute({
        requestOrigin: "https://other.example.invalid",
        entries: entries(),
        browserToken: undefined,
        sessionToken: undefined,
      }),
    ).toEqual({ kind: "unavailable" });
    expect(await count("oidc_authorization_request")).toBe(0);
  });
});
describe("HTTP/form trust boundary", () => {
  it.each([
    "x=%",
    "x=%C0%AF",
    "x=%E3%81",
    "x=" + "a".repeat(8193),
    Array.from({ length: 33 }, () => "x=1").join("&"),
  ])("rejects malformed or oversized form", (value) => {
    expect(parseOidcForm(value)).toBeUndefined();
  });
  it("preserves escaped names, plus semantics and unknown fields", () => {
    expect(parseOidcForm("st%61te=a%2Bb+c&unknown=%3C%26")).toEqual([
      ["state", "a+b c"],
      ["unknown", "<&"],
    ]);
  });
  it("accepts POST form authorization and escapes standard query output", async () => {
    const p = await parent();
    const values = entries({ state: '<&"é+a b' });
    const response = await authorizeOidc(
      new Request(origin + "/oidc/authorize", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Cookie: `__Host-bansho_user_session=${p.token}`,
        },
        body: new URLSearchParams(values.map((e) => [e[0], e[1]])),
      }),
      authorizer(),
    );
    expect(response.status).toBe(302);
    expect(
      new URL(
        required(response.headers.get("Location") ?? undefined),
      ).searchParams.get("state"),
    ).toBe('<&"é+a b');
  });
  it("renders form_post only after code issuance and uses form_post for safe protocol errors", async () => {
    const p = await parent();
    for (const extra of [{}, { scope: "openid offline_access" }]) {
      const result = await authorizeOidc(
        new Request(
          origin +
            "/oidc/authorize?" +
            new URLSearchParams(
              entries({ ...extra, response_mode: "form_post" }).map((e) => [
                e[0],
                e[1],
              ]),
            ).toString(),
          {
            headers: { Cookie: `__Host-bansho_user_session=${p.token}` },
          },
        ),
        authorizer(),
      );
      expect(result.status).toBe(200);
      const html = await result.text();
      expect(html).toContain(`action="${client.redirectUri}"`);
      expect(html).toContain(
        extra.scope ? 'name="error" value="invalid_scope"' : 'name="code"',
      );
    }
  });
  it("refuses duplicate cookies, malformed body and wrong methods", async () => {
    for (const request of [
      new Request(
        origin +
          "/oidc/authorize?" +
          new URLSearchParams(entries().map((e) => [e[0], e[1]])).toString(),
        {
          headers: {
            Cookie:
              "__Host-bansho_user_session=x; __Host-bansho_user_session=y",
          },
        },
      ),
      new Request(origin + "/oidc/authorize", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new Uint8Array([255]),
      }),
    ]) {
      expect((await authorizeOidc(request, authorizer())).status).toBe(400);
    }
    expect(
      (
        await authorizeOidc(
          new Request(origin + "/oidc/authorize", { method: "PUT" }),
          authorizer(),
        )
      ).status,
    ).toBe(405);
    expect(
      (
        await continueOidc(
          new Request(origin + "/oidc/continue?request=x&request=y"),
          continuation(),
        )
      ).status,
    ).toBe(400);
  });
  it("safe errors use registered callback with exact state while unsafe callback stays local", async () => {
    for (const [extra, status] of [
      [{ scope: "openid offline_access" }, 302],
      [{ redirect_uri: "https://evil.example.invalid" }, 400],
    ] as const) {
      const response = await authorizeOidc(
        new Request(
          origin +
            "/oidc/authorize?" +
            new URLSearchParams(
              entries(extra).map((e) => [e[0], e[1]]),
            ).toString(),
        ),
        authorizer(),
      );
      expect(response.status).toBe(status);
      if (status === 302) {
        expect(
          new URL(
            required(response.headers.get("Location") ?? undefined),
          ).searchParams.get("error"),
        ).toBe("invalid_scope");
      } else {
        expect(response.headers.has("Location")).toBe(false);
      }
    }
  });
});
it("Domain session reuse/code deadline and D1 agree on the same current state", async () => {
  for (const offset of [-1, 0, 1]) {
    const p = await parent(base - 1000);
    const model = required(
      GeneralSession.restore({
        id: p.id,
        tokenHash: required(tokens.hash(p.token)),
        generalUserId: userId,
        createdAt: base - 1000,
        absoluteExpiresAt: base - 1000 + 43200000,
        lastUsedAt: base - 1000,
      }),
    );
    const checked = validateOidcAuthorization(
      client,
      entries({ max_age: "1" }),
    );
    if (checked.kind !== "valid") {
      throw new Error("Invalid parameters");
    }
    const result = await authorizer(base + offset).execute({
      requestOrigin: origin,
      entries: entries({ max_age: "1" }),
      browserToken: undefined,
      sessionToken: p.token,
    });
    expect(result.kind === "response").toBe(
      mayReuseOidcSession(checked.parameters, model, base + offset),
    );
    const request = required(
      OidcAuthorizationRequest.restore({
        id: tokens.operationId(),
        parameters: checked.parameters,
        browserHash: tokens.create().hash,
        createdAt: base - 500000,
        expiresAt: base + 100000,
        loginRequestHash: null,
        sessionId: null,
        codeHash: null,
      }),
    );
    expect(oidcCodeExpiresAt(request, model, base + offset)).toBe(
      base + offset + 60000,
    );
  }
});

it.each([-1, 0, 1])(
  "continuation has no grace at the request deadline %i",
  async (offset) => {
    const w = await waiting(),
      f = await form(w),
      session = await authenticated(w, f),
      result = await continuation(base + 600000 + offset).execute({
        requestOrigin: origin,
        requestId: w.requestId,
        browserToken: w.browserToken,
        sessionToken: session,
      });
    expect(result.kind).toBe(offset < 0 ? "response" : "invalid");
    if (offset < 0) {
      expect(
        await env.DB.prepare(
          "SELECT expires_at_ms FROM oidc_authorization_code",
        ).first("expires_at_ms"),
      ).toBe(base + 600000);
    }
  },
);
it("concurrent form preparation leaves exactly one usable form", async () => {
  const w = await waiting(),
    forms = await Promise.all(
      [1, 2].map(() =>
        preparer().execute({
          requestOrigin: origin,
          authorizationRequestId: w.requestId,
          browserToken: w.browserToken,
        }),
      ),
    );
  expect(forms.every((f) => f.kind === "prepared")).toBe(true);
  expect(
    await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM general_login_request WHERE revoked_at_ms IS NULL AND consumed_at_ms IS NULL",
    ).first("n"),
  ).toBe(1);
});
it("refuses failed old-form revocation without publishing a new CSRF", async () => {
  const w = await waiting(),
    f = await form(w);
  await env.DB.prepare(
    "CREATE TRIGGER ignore_revoke BEFORE UPDATE OF revoked_at_ms ON general_login_request BEGIN SELECT RAISE(IGNORE); END",
  ).run();
  expect(
    await preparer(base + 1).execute({
      requestOrigin: origin,
      authorizationRequestId: w.requestId,
      browserToken: w.browserToken,
    }),
  ).toEqual({ kind: "unavailable" });
  expect(await count("general_login_request")).toBe(1);
  expect(
    await env.DB.prepare(
      "SELECT login_request_hash FROM oidc_authorization_request WHERE internal_id=?",
    )
      .bind(w.requestId)
      .first("login_request_hash"),
  ).toBe(tokens.hash(f.requestId));
});
it("failed request-code update rolls back code insert and parent use", async () => {
  const w = await waiting(),
    f = await form(w),
    session = await authenticated(w, f);
  await env.DB.prepare(
    "CREATE TRIGGER ignore_code_update BEFORE UPDATE OF code_hash ON oidc_authorization_request BEGIN SELECT RAISE(IGNORE); END",
  ).run();
  expect(
    await continuation(base + 200).execute({
      requestOrigin: origin,
      requestId: w.requestId,
      browserToken: w.browserToken,
      sessionToken: session,
    }),
  ).toEqual({ kind: "unavailable" });
  expect(await count("oidc_authorization_code")).toBe(0);
});

function multiProvider(
  audience = client.resourceAudience,
): OidcProviderService {
  const first = required(
    OidcClientRegistration.create(issuer, {
      clientId: client.clientId,
      clientSecretHash: client.clientSecretHash,
      displayName: client.displayName,
      resourceOrigin: client.resourceOrigin,
      redirectUri: client.redirectUri,
      resourceAudience: audience,
    }),
  );
  const second = required(
    OidcClientRegistration.create(issuer, {
      clientId: "second",
      clientSecretHash: "1".repeat(64),
      displayName: "第二",
      resourceOrigin: "https://second.example.invalid",
      redirectUri: "https://second.example.invalid/oauth2/callback",
      resourceAudience: "second-resource",
    }),
  );
  const registry = required(
    OidcClientRegistry.create(issuer, [second, first], false, (value) =>
      registrationDigest("sha256").update(value).digest("hex"),
    ),
  );
  return new OidcProviderService(
    {
      load: (): Promise<LoadOidcProviderSettingsResult> =>
        Promise.resolve({
          kind: "configured",
          issuer,
          registry,
          publicKeys: [],
        }),
    },
    "complete",
  );
}
it("binds parallel grants to their RP and never redirects a mixed request", async () => {
  const op = new AuthorizeOidcUseCase(multiProvider(), storage(), tokens);
  const session = await parent();
  await env.DB.prepare("INSERT INTO app_grant VALUES(?,'second',?)")
    .bind(userId, crypto.randomUUID())
    .run();
  const uri = "https://second.example.invalid/oauth2/callback";
  const run = (
    id: string,
    redirect: string,
  ): ReturnType<AuthorizeOidcUseCase["execute"]> =>
    op.execute({
      requestOrigin: origin,
      entries: entries({ client_id: id, redirect_uri: redirect }),
      browserToken: undefined,
      sessionToken: session.token,
    });
  const [a, b] = await Promise.all([
    run(client.clientId, client.redirectUri),
    run("second", uri),
  ]);
  expect(a).toMatchObject({
    kind: "response",
    redirectUri: client.redirectUri,
  });
  expect(b).toMatchObject({ kind: "response", redirectUri: uri });
  for (const [id, redirect] of [
    [client.clientId, uri],
    ["second", client.redirectUri],
    ["unknown", uri],
  ] as const) {
    expect(await run(id, redirect)).toEqual({ kind: "invalid" });
  }
  const rows = await env.DB.prepare(
    "SELECT client_id,audience,length(registration_hash) AS n FROM oidc_authorization_code ORDER BY client_id",
  ).all();
  expect(rows.results).toEqual([
    { client_id: client.clientId, audience: client.resourceAudience, n: 64 },
    { client_id: "second", audience: "second-resource", n: 64 },
  ]);
});
it("rejects a registration change during login before consuming the grant", async () => {
  const w = await waiting(),
    sessionToken = await authenticated(w, await form(w));
  const input = { ...w, requestOrigin: origin, sessionToken };
  const changed = new ContinueOidcUseCase(
    multiProvider("changed"),
    storage(base + 200),
    tokens,
  );
  expect(await changed.execute(input)).toEqual({ kind: "invalid" });
  expect(await count("oidc_authorization_code")).toBe(0);
  const current = new ContinueOidcUseCase(
    multiProvider(),
    storage(base + 200),
    tokens,
  );
  expect(await current.execute(input)).toMatchObject({
    kind: "response",
    redirectUri: client.redirectUri,
  });
});
