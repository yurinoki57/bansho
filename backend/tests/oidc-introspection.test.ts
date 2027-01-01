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
import accessBindingMigration from "../migrations/0015_oidc_access_binding.sql?raw";
import codeBindingMigration from "../migrations/0014_oidc_code_binding.sql?raw";
import standardLogoutMigration from "../migrations/0013_standard_logout_request.sql?raw";
import adminLogoutMigration from "../migrations/0012_admin_logout.sql?raw";
import logoutMigration from "../migrations/0011_general_logout.sql?raw";
import { introspectOidcToken } from "../src/adapter/inbound/http/oidc/introspect";
import { IntrospectOidcTokenUseCase } from "../src/application/use_cases/oidc/introspect-oidc-token";
import { OidcClientAuthenticationService } from "../src/application/services/oidc-client-authentication-service";
import { getOidcUserInfo } from "../src/adapter/inbound/http/oidc/userinfo";
import { GetOidcUserInfoUseCase } from "../src/application/use_cases/oidc/get-oidc-userinfo";
import { OidcAccessTokenService } from "../src/application/services/oidc-access-token-service";
import { D1OidcAccessTokenRepository } from "../src/adapter/outbound/d1/oidc-access-token-repository";
import type { OidcAccessTokenRepository } from "../src/application/ports/outbound/oidc-access-token-repository";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { z } from "zod";
import {
  generateKeyPair,
  exportJWK,
  importJWK,
  jwtVerify,
  type JWK,
} from "jose";
import { CryptoAuthTokens } from "../src/adapter/outbound/crypto/auth-tokens";
import {
  CryptoOidcTokenCryptography,
  JoseOidcIdTokenSigner,
} from "../src/adapter/outbound/crypto/oidc-token-cryptography";
import {
  OidcIssuer,
  OidcClientRegistration,
} from "../src/domain/oidc-registration";
import { OidcProviderService } from "../src/application/services/oidc-provider-service";
import { SecretOidcProviderSettings } from "../src/adapter/outbound/configuration/oidc-provider-settings";
import { D1OidcAuthorizationUnitOfWork } from "../src/adapter/outbound/d1/oidc-authorization-unit-of-work";
import { D1OidcTokenUnitOfWork } from "../src/adapter/outbound/d1/oidc-token-unit-of-work";
import { D1AuthStateUnitOfWork } from "../src/adapter/outbound/d1/auth-state-unit-of-work";
import { AuthorizeOidcUseCase } from "../src/application/use_cases/oidc/authorize-oidc";
import { ExchangeOidcCodeUseCase } from "../src/application/use_cases/oidc/exchange-oidc-code";
import { exchangeOidcCode } from "../src/adapter/inbound/http/oidc/token";
import type { OidcTokenUnitOfWork } from "../src/application/ports/outbound/oidc-token-unit-of-work";
import type { OidcIdTokenSigner } from "../src/application/ports/outbound/oidc-token-cryptography";
import m1 from "../migrations/0001_admin_account.sql?raw";
import m2 from "../migrations/0002_admin_login.sql?raw";
import m3 from "../migrations/0003_admin_action_token.sql?raw";
import m4 from "../migrations/0004_general_user.sql?raw";
import m5 from "../migrations/0005_admin_user_mutation_decision.sql?raw";
import m6 from "../migrations/0006_general_session.sql?raw";
import m7 from "../migrations/0007_general_login.sql?raw";
import m8 from "../migrations/0008_oidc_authorization.sql?raw";
import m9 from "../migrations/0009_oidc_token.sql?raw";
import m10 from "../migrations/0010_general_login_reason.sql?raw";
const origin = "https://localhost:8787",
  base = 100_000_000,
  userId = "22222222-2222-4222-8222-222222222222";
const tokens = new CryptoAuthTokens(),
  cryptography = new CryptoOidcTokenCryptography(),
  secret = tokens.create(),
  issuer = required(OidcIssuer.create(origin));
const registration = {
  clientId: "fixture-client",
  clientSecretHash: secret.hash,
  displayName: "サンプルアプリ",
  redirectUri: "https://app.example.invalid/oauth2/callback",
  resourceOrigin: "https://app.example.invalid",
  resourceAudience: "fixture-resource",
};
const client = required(OidcClientRegistration.create(issuer, registration));
let signingKeys: string;
let provider: OidcProviderService,
  signer: JoseOidcIdTokenSigner,
  publicJwk: JWK;
function required<T>(value: T | undefined): T {
  if (value === undefined) {
    throw new Error("Invalid fictional fixture");
  }
  return value;
}
beforeAll(async () => {
  const keys = await generateKeyPair("RS256", { extractable: true }),
    privateJwk = await exportJWK(keys.privateKey);
  publicJwk = await exportJWK(keys.publicKey);
  const raw = JSON.stringify({
    activePrivateJwk: privateJwk,
    previousPublicJwks: [],
  });
  provider = new OidcProviderService(
    new SecretOidcProviderSettings({
      PUBLIC_ORIGIN: origin,
      OIDC_ENABLED: "true",
      OIDC_CONFIG: JSON.stringify(registration),
      OIDC_SIGNING_KEYS: raw,
    }),
    "complete",
  );
  signingKeys = raw;
  signer = new JoseOidcIdTokenSigner(raw);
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
    m8 +
    m9 +
    m10 +
    logoutMigration +
    adminLogoutMigration +
    standardLogoutMigration +
    individualMigration +
    codeBindingMigration +
    accessBindingMigration +
    accessMigration +
    grantMigration
  )
    .split(";")
    .filter((s) => s.trim())) {
    await env.DB.prepare(sql).run();
  }
  await env.DB.prepare(
    "INSERT INTO general_user(internal_id,user_id_normalised,display_name,password_record,version,created_at_ms) VALUES (?, 'fixture-user', 'fictional', '{}', 1, 0)",
  )
    .bind(userId)
    .run();
  await env.DB.prepare(
    "INSERT INTO app_grant SELECT internal_id,'fixture-client',? FROM general_user",
  )
    .bind(crypto.randomUUID())
    .run();
});
const tokenBody = z
  .object({
    access_token: z.string(),
    token_type: z.literal("Bearer"),
    expires_in: z.number(),
    id_token: z.string(),
    scope: z.enum(["openid", "openid profile"]),
  })
  .strict();
interface Grant {
  readonly code: string;
  readonly verifier: string;
  readonly sessionId: string;
  readonly parentToken: string;
  readonly parentCreated: number;
}
async function issued(
  extra: Record<string, string | undefined> = {},
  parentCreated = base - 1000,
  lastUsed = base - 1000,
): Promise<Grant> {
  const parent = tokens.create(),
    id = tokens.operationId(),
    verifier = tokens.create().value;
  await env.DB.prepare(
    "INSERT INTO general_session(internal_id,token_hash,general_user_id,created_at_ms,absolute_expires_at_ms,last_used_at_ms) VALUES(?,?,?,?,?,?)",
  )
    .bind(
      id,
      parent.hash,
      userId,
      parentCreated,
      parentCreated + 43200000,
      lastUsed,
    )
    .run();
  const params: Record<string, string | undefined> = {
    client_id: client.clientId,
    redirect_uri: client.redirectUri,
    response_type: "code",
    scope: "openid profile",
    state: "fixture-state",
    nonce: "fixture-nonce",
    code_challenge: cryptography.challenge(verifier),
    code_challenge_method: "S256",
    ...extra,
  };
  const result = await new AuthorizeOidcUseCase(
    provider,
    new D1OidcAuthorizationUnitOfWork(env.DB, undefined, base),
    tokens,
  ).execute({
    requestOrigin: origin,
    entries: Object.entries(params).filter(
      (value): value is [string, string] => value[1] !== undefined,
    ),
    browserToken: undefined,
    sessionToken: parent.value,
  });
  if (result.kind !== "response" || !result.code) {
    throw new Error("No fixture code");
  }
  return {
    code: result.code,
    verifier,
    sessionId: id,
    parentToken: parent.value,
    parentCreated,
  };
}
function usecase(
  now = base + 1000,
  store: OidcTokenUnitOfWork = new D1OidcTokenUnitOfWork(
    env.DB,
    undefined,
    now,
  ),
  sign: OidcIdTokenSigner = signer,
): ExchangeOidcCodeUseCase {
  return new ExchangeOidcCodeUseCase(
    provider,
    store,
    tokens,
    cryptography,
    sign,
  );
}
function request(
  g: Grant,
  extra: Record<string, string | undefined> = {},
  authorization = "Basic " +
    Buffer.from(
      encodeURIComponent(client.clientId) +
        ":" +
        encodeURIComponent(secret.value),
    ).toString("base64"),
): Request {
  const fields: Record<string, string | undefined> = {
    grant_type: "authorization_code",
    code: g.code,
    redirect_uri: client.redirectUri,
    code_verifier: g.verifier,
    ...extra,
  };
  const form = new URLSearchParams();
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) {
      form.set(key, value);
    }
  }
  return new Request(origin + "/oidc/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: authorization,
    },
    body: form,
  });
}
async function response(
  g: Grant,
  extra: Record<string, string | undefined> = {},
  exchange: ExchangeOidcCodeUseCase = usecase(),
): Promise<Response> {
  return exchangeOidcCode(request(g, extra), exchange);
}
async function grant(
  scope = "openid profile",
): Promise<{ g: Grant; body: z.infer<typeof tokenBody> }> {
  const g = await issued({ scope }),
    res = await response(g);
  expect(res.status).toBe(200);
  return { g, body: tokenBody.parse(await res.json()) };
}
function info(
  now = base + 2000,
  repository: OidcAccessTokenRepository = new D1OidcAccessTokenRepository(
    env.DB,
    now,
  ),
): GetOidcUserInfoUseCase {
  return new GetOidcUserInfoUseCase(
    provider,
    new OidcAccessTokenService(repository, tokens),
  );
}
function bearer(token: string, method = "GET", body?: string): Request {
  return new Request(origin + "/oidc/userinfo", {
    method,
    headers: { Authorization: "Bearer " + token },
    ...(body === undefined ? {} : { body }),
  });
}
async function touched(): Promise<unknown> {
  return env.DB.prepare("SELECT last_used_at_ms FROM general_session").first(
    "last_used_at_ms",
  );
}

const basic =
  "Basic " +
  Buffer.from(
    encodeURIComponent(client.clientId) +
      ":" +
      encodeURIComponent(secret.value),
  ).toString("base64");
function query(
  token: string | undefined,
  extra: Record<string, string> = {},
  authorization: string | null = basic,
): Request {
  const form = new URLSearchParams({
    ...extra,
    ...(token === undefined ? {} : { token }),
  });
  return new Request(origin + "/oidc/introspect", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      ...(authorization === null ? {} : { Authorization: authorization }),
    },
    body: form,
  });
}
function introspection(
  now = base + 2000,
  repository: OidcAccessTokenRepository = new D1OidcAccessTokenRepository(
    env.DB,
    now,
  ),
): IntrospectOidcTokenUseCase {
  return new IntrospectOidcTokenUseCase(
    provider,
    new OidcClientAuthenticationService(cryptography),
    new OidcAccessTokenService(repository, tokens),
  );
}
describe("Passive introspection", () => {
  it("does not extend the idle deadline even with repeated checks", async () => {
    const { body } = await grant();
    const start = base + 1000;
    for (const age of [1000, 3600000, 14399999, 14400000, 14400001]) {
      const res = await introspectOidcToken(
        query(body.access_token, { bansho_activity: "passive" }),
        introspection(start + age),
      );
      expect(res.status).toBe(200);
      if (age < 14400000) {
        expect(await res.json()).toMatchObject({
          active: true,
          idle_expires_at: Math.floor((start + 14400000) / 1000),
          bansho_activity: "passive",
          sub: userId,
          client_id: client.clientId,
          aud: client.resourceAudience,
        });
      } else {
        expect(await res.json()).toEqual({ active: false });
      }
      expect(await touched()).toBe(start);
    }
  });
  it("rejects malformed or duplicate activity before touching the parent", async () => {
    const { body } = await grant();
    for (const value of ["", "active", "passive&bansho_activity=passive"]) {
      const req = query(body.access_token);
      const res = await introspectOidcToken(
        new Request(req.url, {
          method: "POST",
          headers: req.headers,
          body:
            "token=" +
            encodeURIComponent(body.access_token) +
            "&bansho_activity=" +
            value,
        }),
        introspection(),
      );
      expect(res.status).toBe(400);
    }
    expect(await touched()).toBe(base + 1000);
  });
});
describe("RFC7662 current state", () => {
  it("returns exact metadata for the registered client/resource and ID Token subject", async () => {
    const { g, body } = await grant(),
      res = await introspectOidcToken(
        query(body.access_token),
        introspection(),
      );
    expect(res.status).toBe(200);
    const value: unknown = await res.json();
    expect(value).toEqual({
      active: true,
      client_id: client.clientId,
      sub: userId,
      aud: client.resourceAudience,
      scope: "openid profile",
      idle_expires_at: Math.floor((base + 2000 + 14400000) / 1000),
      exp: Math.floor((g.parentCreated + 43200000) / 1000),
      iat: Math.floor((base + 1000) / 1000),
      token_type: "Bearer",
    });
    const checked = await jwtVerify(
      body.id_token,
      await importJWK(publicJwk, "RS256"),
      {
        issuer: origin,
        audience: client.clientId,
        currentDate: new Date(base + 2000),
      },
    );
    expect((value as { sub: string }).sub).toBe(checked.payload.sub);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("Pragma")).toBe("no-cache");
    expect(await touched()).toBe(base + 2000);
  });
  it("returns only active:false for unknown values and wrong token purposes", async () => {
    const { g, body } = await grant();
    for (const token of [
      tokens.create().value,
      body.id_token,
      g.parentToken,
      g.code,
      "invalid",
      "€",
      "x".repeat(4096),
    ]) {
      const res = await introspectOidcToken(query(token), introspection());
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ active: false });
      expect(res.headers.get("Cache-Control")).toBe("no-store");
    }
    expect(await touched()).toBe(base + 1000);
  });
  it.each(["revoked", "client", "audience"])(
    "reports %s as inactive without touching parent",
    async (condition) => {
      const { body } = await grant();
      if (condition === "revoked") {
        await env.DB.prepare("UPDATE oidc_access_token SET revoked_at_ms=?")
          .bind(base + 1500)
          .run();
      } else {
        await env.DB.prepare(
          `UPDATE oidc_access_token SET ${condition === "client" ? "client_id" : "audience"}='other'`,
        ).run();
      }
      for (const req of [
        query(body.access_token),
        query(body.access_token, { bansho_activity: "passive" }),
      ]) {
        const res = await introspectOidcToken(req, introspection());
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ active: false });
      }
      expect(await touched()).toBe(base + 1000);
    },
  );
  it.each([-1, 0, 1])(
    "checks idle deadline without grace %i",
    async (offset) => {
      const { body } = await grant(),
        now = base + 1000 + 14400000 + offset,
        res = await introspectOidcToken(
          query(body.access_token),
          introspection(now),
        );
      expect(res.status).toBe(200);
      const data: unknown = await res.json();
      expect(data).toMatchObject({ active: offset < 0 });
      if (offset >= 0) {
        expect(data).toEqual({ active: false });
        expect(await touched()).toBe(base + 1000);
      }
    },
  );
  it("distinguishes absolute expiry from reverse-clock uncertainty", async () => {
    const { g, body } = await grant();
    const expired = await introspectOidcToken(
      query(body.access_token),
      introspection(g.parentCreated + 43200000),
    );
    expect(expired.status).toBe(200);
    expect(await expired.json()).toEqual({ active: false });
    const backwards = await introspectOidcToken(
      query(body.access_token),
      introspection(base + 999),
    );
    expect(backwards.status).toBe(503);
    expect(await backwards.json()).toEqual({
      error: "temporarily_unavailable",
    });
    expect(await touched()).toBe(base + 1000);
  });
  it("preserves subject on ID edit and refuses delete/ID reuse", async () => {
    const { body } = await grant();
    await env.DB.prepare(
      "UPDATE general_user SET user_id_normalised='renamed',display_name='new',version=version+1",
    ).run();
    const before = await introspectOidcToken(
      query(body.access_token),
      introspection(),
    );
    expect(before.status).toBe(200);
    expect(await before.json()).toMatchObject({ active: true, sub: userId });
    await env.DB.prepare("DELETE FROM general_user WHERE internal_id=?")
      .bind(userId)
      .run();
    await env.DB.prepare(
      "INSERT INTO general_user(internal_id,user_id_normalised,display_name,password_record,version,created_at_ms) VALUES (?, 'fixture-user', 'new', '{}', 1, 0)",
    )
      .bind(tokens.operationId())
      .run();
    const after = await introspectOidcToken(
      query(body.access_token),
      introspection(),
    );
    expect(after.status).toBe(200);
    expect(await after.json()).toEqual({ active: false });
  });
  it("does not cache an active response and agrees with UserInfo on revocation", async () => {
    const { body } = await grant(),
      same = introspection();
    expect(
      (await introspectOidcToken(query(body.access_token), same)).status,
    ).toBe(200);
    expect(
      (await getOidcUserInfo(bearer(body.access_token), info())).status,
    ).toBe(200);
    await env.DB.prepare("UPDATE oidc_access_token SET revoked_at_ms=?")
      .bind(base + 2000)
      .run();
    const res = await introspectOidcToken(query(body.access_token), same);
    expect(await res.json()).toEqual({ active: false });
    expect(
      (await getOidcUserInfo(bearer(body.access_token), info())).status,
    ).toBe(401);
  });
  it("does not expose names, login IDs, credentials or token values even with profile", async () => {
    const { body } = await grant(),
      res = await introspectOidcToken(
        query(body.access_token),
        introspection(),
      ),
      text = await res.text();
    for (const forbidden of [
      "fixture-user",
      "fictional",
      body.access_token,
      body.id_token,
      "username",
      "name",
      "password",
      "nonce",
      "session_id",
    ]) {
      expect(text).not.toContain(forbidden);
    }
  });
  it("ignores known/unknown hints and bounded unknown extensions", async () => {
    const { body } = await grant("openid");
    for (const hint of ["access_token", "refresh_token", "unknown", ""]) {
      const res = await introspectOidcToken(
        query(body.access_token, {
          token_type_hint: hint,
          custom: "<unknown>",
        }),
        introspection(),
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ active: true, scope: "openid" });
    }
  });
  it("short request cleanup leaves current tokens introspectable", async () => {
    const { body } = await grant();
    await new D1AuthStateUnitOfWork(env.DB, base + 600000).pruneExpired();
    const res = await introspectOidcToken(
      query(body.access_token),
      introspection(base + 600001),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ active: true });
  });
});
describe("authentication and confirmation failures", () => {
  it.each(["missing", "bearer", "wrong-client", "wrong-secret"])(
    "does not query token state with %s authentication",
    async (kind) => {
      const { body } = await grant();
      let reads = 0;
      const repository: OidcAccessTokenRepository = {
        verifyAccess: () => {
          reads++;
          return Promise.resolve({ kind: "unavailable" });
        },
      };
      const authorization =
        kind === "missing"
          ? null
          : kind === "bearer"
            ? "Bearer " + body.access_token
            : "Basic " +
              Buffer.from(
                (kind === "wrong-client" ? "other" : client.clientId) +
                  ":" +
                  (kind === "wrong-secret"
                    ? tokens.create().value
                    : secret.value),
              ).toString("base64");
      const res = await introspectOidcToken(
        query(body.access_token, {}, authorization),
        introspection(base + 2000, repository),
      );
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "invalid_client" });
      expect(res.headers.get("WWW-Authenticate")).toBe('Basic realm="Bansho"');
      expect(reads).toBe(0);
      expect(await touched()).toBe(base + 1000);
    },
  );
  it("DB errors remain 503 rather than a false inactive response", async () => {
    const { body } = await grant();
    await env.DB.prepare("DROP TABLE oidc_access_token").run();
    const res = await introspectOidcToken(
      query(body.access_token),
      introspection(),
    );
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "temporarily_unavailable" });
    expect(await touched()).toBe(base + 1000);
  });
  it("a refused update cannot become active through a second read", async () => {
    const { body } = await grant();
    await env.DB.prepare(
      "CREATE TRIGGER ignore_use BEFORE UPDATE OF last_used_at_ms ON general_session BEGIN SELECT RAISE(IGNORE); END",
    ).run();
    const res = await introspectOidcToken(
      query(body.access_token),
      introspection(),
    );
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "temporarily_unavailable" });
    expect(await touched()).toBe(base + 1000);
  });
  it("読取と利用更新の間に剥奪された場合は利用時刻を維持する", async () => {
    const { body } = await grant();
    const repo = new D1OidcAccessTokenRepository(
      env.DB,
      base + 2000,
      async (s) => {
        await env.DB.prepare("DELETE FROM app_grant").run();
        return s.first();
      },
    );
    const res = await introspectOidcToken(
      query(body.access_token),
      introspection(base + 2000, repo),
    );
    expect(await res.json()).toEqual({ active: false });
    expect(await touched()).toBe(base + 1000);
  });
  it("revocation between lookup and final update is inactive without use renewal", async () => {
    const { body } = await grant(),
      update = async (s: D1PreparedStatement): Promise<unknown> => {
        await env.DB.prepare("UPDATE oidc_access_token SET revoked_at_ms=?")
          .bind(base + 1500)
          .run();
        return s.first();
      };
    const res = await introspectOidcToken(
      query(body.access_token),
      introspection(
        base + 2000,
        new D1OidcAccessTokenRepository(env.DB, base + 2000, update),
      ),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ active: false });
    expect(await touched()).toBe(base + 1000);
  });
  it("response loss is unavailable and is never converted to permission", async () => {
    const { body } = await grant(),
      lost = async (s: D1PreparedStatement): Promise<unknown> => {
        await s.first();
        throw new Error("fictional lost response");
      };
    const res = await introspectOidcToken(
      query(body.access_token),
      introspection(
        base + 2000,
        new D1OidcAccessTokenRepository(env.DB, base + 2000, lost),
      ),
    );
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "temporarily_unavailable" });
  });
  it("missing openid scope is inactive rather than an authentication error", async () => {
    const { g, body } = await grant();
    const binding = await fixtureBinding();
    const repository: OidcAccessTokenRepository = {
      verifyAccess: () =>
        Promise.resolve({
          kind: "observed",
          now: base + 2000,
          verification: "refused",
          token: {
            hash: required(tokens.hash(body.access_token)),
            codeHash: required(tokens.hash(g.code)),
            sessionId: g.sessionId,
            clientId: client.clientId,
            registrationHash: binding.registrationHash,
            audience: client.resourceAudience,
            scope: "profile",
            createdAt: base + 1000,
            expiresAt: g.parentCreated + 43200000,
            revokedAt: null,
          },
          session: {
            id: g.sessionId,
            tokenHash: required(tokens.hash(g.parentToken)),
            generalUserId: userId,
            createdAt: g.parentCreated,
            absoluteExpiresAt: g.parentCreated + 43200000,
            lastUsedAt: base + 1000,
          },
          user: {
            id: userId,
            userId: "fixture-user",
            displayName: "fictional",
          },
        }),
    };
    const res = await introspectOidcToken(
      query(body.access_token),
      introspection(base + 2000, repository),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ active: false });
    expect(await touched()).toBe(base + 1000);
  });
  it("wrong issuer/configuration is 503 before state lookup", async () => {
    const { body } = await grant();
    let reads = 0;
    const repository: OidcAccessTokenRepository = {
      verifyAccess: () => {
        reads++;
        return Promise.resolve({ kind: "unavailable" });
      },
    };
    const req = query(body.access_token),
      res = await introspectOidcToken(
        new Request("https://other.example.invalid/oidc/introspect", {
          method: "POST",
          headers: req.headers,
          body: await req.arrayBuffer(),
        }),
        introspection(base + 2000, repository),
      );
    expect(res.status).toBe(503);
    expect(reads).toBe(0);
  });
});
describe("standard request shape", () => {
  it.each([undefined, "", "x".repeat(4097)])(
    "requires a bounded token field",
    async (token) => {
      const res = await introspectOidcToken(query(token), introspection());
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid_request" });
    },
  );
  it.each([
    "client_id",
    "client_secret",
    "client_assertion",
    "client_assertion_type",
  ])("refuses additional client authentication %s", async (key) => {
    const { body } = await grant(),
      res = await introspectOidcToken(
        query(body.access_token, { [key]: "duplicate" }),
        introspection(),
      );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_request" });
    expect(await touched()).toBe(base + 1000);
  });
  it("rejects duplicate known fields, malformed form and unsupported method", async () => {
    for (const text of [
      "token=x&token=y",
      "token=x&token_type_hint=a&token_type_hint=b",
      "token=%FF",
      "token=%",
      "token=" + "a".repeat(8193),
      Array.from({ length: 33 }, () => "x=1").join("&"),
    ]) {
      const req = new Request(origin + "/oidc/introspect", {
        method: "POST",
        headers: {
          Authorization: basic,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: text,
      });
      const res = await introspectOidcToken(req, introspection());
      expect(res.status).toBe(400);
    }
    const wrong = await introspectOidcToken(
      new Request(origin + "/oidc/introspect"),
      introspection(),
    );
    expect(wrong.status).toBe(405);
    expect(wrong.headers.get("Allow")).toBe("POST");
  });
  it("rejects UTF-8/body/query/ambiguous header errors without leaking token status", async () => {
    const { body } = await grant();
    for (const req of [
      new Request(origin + "/oidc/introspect", {
        method: "POST",
        headers: {
          Authorization: basic,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new Uint8Array([255]),
      }),
      new Request(origin + "/oidc/introspect?token=" + body.access_token, {
        method: "POST",
        headers: {
          Authorization: basic,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: "token=x",
      }),
      new Request(origin + "/oidc/introspect", {
        method: "POST",
        headers: {
          Authorization: basic + ", " + basic,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: "token=x",
      }),
      new Request(origin + "/oidc/introspect", {
        method: "POST",
        headers: { Authorization: basic, "Content-Type": "application/json" },
        body: '{"token":"x"}',
      }),
    ]) {
      expect((await introspectOidcToken(req, introspection())).status).toBe(
        400,
      );
    }
    expect(await touched()).toBe(base + 1000);
  });
});

async function fixtureBinding(): Promise<{
  clientId: string;
  registrationHash: string;
  audience: string;
}> {
  const settings = await provider.readRegistry(origin);
  if (settings.kind !== "ready") {
    throw new Error("Invalid fixture");
  }
  return required(settings.registry.bindings[0]);
}

it("isolates authenticated inspection and derives UserInfo only from the original bearer registration", async () => {
  const { body } = await grant();
  const key = tokens.create();
  const other = {
    clientId: "other",
    clientSecretHash: key.hash,
    displayName: "Other",
    resourceOrigin: "https://other.example.invalid",
    redirectUri: "https://other.example.invalid/oauth2/callback",
    resourceAudience: "other-resource",
  };
  const auth = "Basic " + Buffer.from("other:" + key.value).toString("base64");
  for (const clients of [
    [other],
    [other, { ...registration, clientSecretHash: tokens.create().hash }],
    [other, registration],
  ]) {
    const op = new OidcProviderService(
      new SecretOidcProviderSettings({
        PUBLIC_ORIGIN: origin,
        OIDC_ENABLED: "true",
        OIDC_CONFIG: JSON.stringify({ version: 2, clients }),
        OIDC_SIGNING_KEYS: signingKeys,
      }),
      "complete",
    );
    const service = new OidcAccessTokenService(
      new D1OidcAccessTokenRepository(env.DB, base + 2000),
      tokens,
    );
    const inspect = new IntrospectOidcTokenUseCase(
      op,
      new OidcClientAuthenticationService(cryptography),
      service,
    );
    expect(
      await (
        await introspectOidcToken(query(body.access_token, {}, auth), inspect)
      ).json(),
    ).toEqual({ active: false });
    expect(await touched()).toBe(base + 1000);
    const res = await getOidcUserInfo(
      bearer(body.access_token),
      new GetOidcUserInfoUseCase(op, service),
    );
    expect(res.status).toBe(clients.includes(registration) ? 200 : 401);
  }
});
