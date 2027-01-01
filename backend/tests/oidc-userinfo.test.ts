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
import {
  OidcAccessToken,
  authorizeOidcAccessToken,
} from "../src/domain/oidc-token";
import { GeneralSession } from "../src/domain/general-session";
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
async function count(table: string): Promise<number> {
  return required(
    (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<number>(
      "n",
    )) ?? undefined,
  );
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
describe("current UserInfo", () => {
  it("returns the ID Token subject and only permitted current profile claims", async () => {
    const { body } = await grant(),
      res = await getOidcUserInfo(bearer(body.access_token), info());
    expect(res.status).toBe(200);
    const claims: unknown = await res.json();
    expect(claims).toEqual({
      sub: userId,
      name: "fictional",
      preferred_username: "fixture-user",
    });
    const verified = await jwtVerify(
      body.id_token,
      await importJWK(publicJwk, "RS256"),
      {
        issuer: origin,
        audience: client.clientId,
        currentDate: new Date(base + 2000),
      },
    );
    expect((claims as { sub: string }).sub).toBe(verified.payload.sub);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("Pragma")).toBe("no-cache");
    expect(await touched()).toBe(base + 2000);
  });
  it("openid-only omits profile/email and supports an empty POST", async () => {
    const { body } = await grant("openid"),
      res = await getOidcUserInfo(bearer(body.access_token, "POST"), info());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sub: userId });
  });
  it("keeps sub on ID/name edits and uses current attributes", async () => {
    const { body } = await grant();
    await env.DB.prepare(
      "UPDATE general_user SET user_id_normalised='renamed-user',display_name='変更後',version=version+1 WHERE internal_id=?",
    )
      .bind(userId)
      .run();
    const res = await getOidcUserInfo(bearer(body.access_token), info());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      sub: userId,
      name: "変更後",
      preferred_username: "renamed-user",
    });
  });
  it("refuses deletion and ID reuse without reattaching an old token", async () => {
    const { body } = await grant();
    await env.DB.prepare("DELETE FROM general_user WHERE internal_id=?")
      .bind(userId)
      .run();
    await env.DB.prepare(
      "INSERT INTO general_user(internal_id,user_id_normalised,display_name,password_record,version,created_at_ms) VALUES (?, 'fixture-user', 'new', '{}', 1, 0)",
    )
      .bind(tokens.operationId())
      .run();
    const res = await getOidcUserInfo(bearer(body.access_token), info());
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "invalid_token" });
    expect(await count("oidc_access_token")).toBe(0);
  });
  it.each(["revoked", "client", "audience"])(
    "refuses %s without touching the parent",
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
      const res = await getOidcUserInfo(bearer(body.access_token), info());
      expect(res.status).toBe(401);
      expect(await touched()).toBe(base + 1000);
    },
  );
  it.each([-1, 0, 1])("has no idle grace at %i", async (offset) => {
    const { body } = await grant(),
      res = await getOidcUserInfo(
        bearer(body.access_token),
        info(base + 1000 + 14400000 + offset),
      );
    expect(res.status).toBe(offset < 0 ? 200 : 401);
    expect(await touched()).toBe(
      offset < 0 ? base + 1000 + 14400000 + offset : base + 1000,
    );
  });
  it("refuses absolute expiry and clock reversal", async () => {
    const { g, body } = await grant();
    expect(
      (
        await getOidcUserInfo(
          bearer(body.access_token),
          info(g.parentCreated + 43200000),
        )
      ).status,
    ).toBe(401);
    expect(
      (await getOidcUserInfo(bearer(body.access_token), info(base + 999)))
        .status,
    ).toBe(503);
    expect(await touched()).toBe(base + 1000);
  });
  it("does not cache a previously active result", async () => {
    const { body } = await grant(),
      same = info();
    expect(
      (await getOidcUserInfo(bearer(body.access_token), same)).status,
    ).toBe(200);
    await env.DB.prepare("UPDATE oidc_access_token SET revoked_at_ms=?")
      .bind(base + 2000)
      .run();
    expect(
      (await getOidcUserInfo(bearer(body.access_token), same)).status,
    ).toBe(401);
  });
  it("survives short request cleanup while the token and parent remain valid", async () => {
    const { body } = await grant();
    await new D1AuthStateUnitOfWork(env.DB, base + 600000).pruneExpired();
    expect(await count("oidc_authorization_request")).toBe(0);
    expect(
      (await getOidcUserInfo(bearer(body.access_token), info(base + 600001)))
        .status,
    ).toBe(200);
  });
  it("queries the production SQLite clock", async () => {
    const now = Date.now(),
      token = tokens.create(),
      session = tokens.create(),
      id = tokens.operationId();
    await env.DB.prepare(
      "INSERT INTO general_session(internal_id,token_hash,general_user_id,created_at_ms,absolute_expires_at_ms,last_used_at_ms) VALUES(?,?,?,?,?,?)",
    )
      .bind(
        id,
        session.hash,
        userId,
        now - 1000,
        now - 1000 + 43200000,
        now - 1000,
      )
      .run();
    await env.DB.prepare(
      "INSERT INTO oidc_access_token VALUES(?,?,?,?,?,?,?, ?,NULL,?,(SELECT grant_id FROM app_grant WHERE client_id='fixture-client'))",
    )
      .bind(
        token.hash,
        tokens.create().hash,
        id,
        client.clientId,
        client.resourceAudience,
        "openid profile",
        now - 500,
        now - 1000 + 43200000,
        (await fixtureBinding()).registrationHash,
      )
      .run();
    const res = await getOidcUserInfo(
      bearer(token.value),
      info(now, new D1OidcAccessTokenRepository(env.DB)),
    );
    expect(res.status).toBe(200);
    expect(await touched()).toBeGreaterThanOrEqual(now);
  });
});
describe("confirmation and faults", () => {
  it("refuses an ignored update even when the subsequent read appears active", async () => {
    const { body } = await grant();
    await env.DB.prepare(
      "CREATE TRIGGER ignore_use BEFORE UPDATE OF last_used_at_ms ON general_session BEGIN SELECT RAISE(IGNORE); END",
    ).run();
    expect(
      (await getOidcUserInfo(bearer(body.access_token), info())).status,
    ).toBe(503);
    expect(await touched()).toBe(base + 1000);
  });
  it.each(["revoke", "delete", "edit"])(
    "rechecks %s immediately before use update",
    async (action) => {
      const { body } = await grant();
      const update = async (s: D1PreparedStatement): Promise<unknown> => {
        if (action === "revoke") {
          await env.DB.prepare("UPDATE oidc_access_token SET revoked_at_ms=?")
            .bind(base + 1500)
            .run();
        } else if (action === "delete") {
          await env.DB.prepare("DELETE FROM general_user WHERE internal_id=?")
            .bind(userId)
            .run();
        } else {
          await env.DB.prepare(
            "UPDATE general_user SET display_name='new',version=version+1 WHERE internal_id=?",
          )
            .bind(userId)
            .run();
        }
        return s.first();
      };
      const res = await getOidcUserInfo(
        bearer(body.access_token),
        info(
          base + 2000,
          new D1OidcAccessTokenRepository(env.DB, base + 2000, update),
        ),
      );
      expect(res.status).toBe(action === "edit" ? 503 : 401);
      if (action !== "delete") {
        expect(await touched()).toBe(base + 1000);
      }
      if (action === "edit") {
        expect(
          (await getOidcUserInfo(bearer(body.access_token), info())).status,
        ).toBe(200);
      }
    },
  );
  it("does not update on malformed stored display data", async () => {
    const { body } = await grant();
    await env.DB.prepare("UPDATE general_user SET display_name=?")
      .bind("bad\u0001name")
      .run();
    expect(
      (await getOidcUserInfo(bearer(body.access_token), info())).status,
    ).toBe(503);
    expect(await touched()).toBe(base + 1000);
  });
  it("DB failure is unavailable rather than invalid_token", async () => {
    const { body } = await grant();
    await env.DB.prepare("DROP TABLE oidc_access_token").run();
    const res = await getOidcUserInfo(bearer(body.access_token), info());
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "temporarily_unavailable" });
    expect(await touched()).toBe(base + 1000);
  });
  it("update response loss is not permission and is never retried as success", async () => {
    const { body } = await grant();
    let calls = 0;
    const lost = async (s: D1PreparedStatement): Promise<unknown> => {
      calls++;
      await s.first();
      throw new Error("fictional response lost");
    };
    const res = await getOidcUserInfo(
      bearer(body.access_token),
      info(
        base + 2000,
        new D1OidcAccessTokenRepository(env.DB, base + 2000, lost),
      ),
    );
    expect(res.status).toBe(503);
    expect(calls).toBe(1);
    expect(await touched()).toBe(base + 2000);
  });
  it.each([
    ["profile", 403],
    ["openid email", 401],
  ])("checks scope %s without updating use", async (scope, status) => {
    const { g, body } = await grant();
    const binding = await fixtureBinding();
    const fake: OidcAccessTokenRepository = {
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
            scope,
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
    const res = await getOidcUserInfo(
      bearer(body.access_token),
      info(base + 2000, fake),
    );
    expect(res.status).toBe(status);
    expect(await touched()).toBe(base + 1000);
  });
  it("refuses settings/origin before storage", async () => {
    const { body } = await grant();
    let reads = 0;
    const fake: OidcAccessTokenRepository = {
      verifyAccess: () => {
        reads++;
        return Promise.resolve({ kind: "unavailable" });
      },
    };
    const res = await getOidcUserInfo(
      new Request("https://other.example.invalid/oidc/userinfo", {
        headers: { Authorization: "Bearer " + body.access_token },
      }),
      info(base + 2000, fake),
    );
    expect(res.status).toBe(503);
    expect(reads).toBe(0);
  });
});
describe("HTTP trust boundary", () => {
  it("refuses ID Token, parent token, administrator Cookie and unknown Bearer", async () => {
    const { g, body } = await grant();
    for (const value of [
      body.id_token,
      g.parentToken,
      tokens.create().value,
      "invalid",
    ]) {
      expect((await getOidcUserInfo(bearer(value), info())).status).toBe(401);
    }
    const res = await getOidcUserInfo(
      new Request(origin + "/oidc/userinfo", {
        headers: {
          Cookie: "__Host-bansho_admin_session=" + tokens.create().value,
        },
      }),
      info(),
    );
    expect(res.status).toBe(401);
    expect(res.headers.get("WWW-Authenticate")).toContain(
      'error="invalid_token"',
    );
    expect(await touched()).toBe(base + 1000);
  });
  it("does not accept token in query/body or ambiguous Authorization", async () => {
    const { body } = await grant();
    for (const req of [
      new Request(origin + "/oidc/userinfo?access_token=" + body.access_token),
      bearer(body.access_token, "POST", "access_token=" + body.access_token),
      new Request(origin + "/oidc/userinfo", {
        headers: {
          Authorization:
            "Bearer " + body.access_token + ", Bearer " + body.access_token,
        },
      }),
    ]) {
      expect((await getOidcUserInfo(req, info())).status).toBe(
        req.url.includes("?") || req.method === "POST" ? 400 : 401,
      );
    }
    expect(await touched()).toBe(base + 1000);
  });
  it("checks allowed methods and never exposes internal fields", async () => {
    const { body } = await grant(),
      wrong = await getOidcUserInfo(bearer(body.access_token, "PUT"), info());
    expect(wrong.status).toBe(405);
    expect(wrong.headers.get("Allow")).toBe("GET, POST");
    const res = await getOidcUserInfo(bearer(body.access_token), info()),
      text = await res.text();
    for (const secret of [
      body.access_token,
      body.id_token,
      "email",
      "password",
      "scope",
      "session_id",
      "client_secret",
    ]) {
      expect(text).not.toContain(secret);
    }
  });
});
it("Domain and successful SQL agree while failed updates cannot become active", async () => {
  const { g, body } = await grant(),
    repository = new D1OidcAccessTokenRepository(env.DB, base + 2000),
    observed = await repository.verifyAccess(
      required(tokens.hash(body.access_token)),
      [await fixtureBinding()],
      "interactive",
    );
  if (observed.kind !== "observed" || !observed.session) {
    throw new Error("No observation");
  }
  const token = required(OidcAccessToken.restore({ ...observed.token })),
    parent = required(GeneralSession.restore({ ...observed.session })),
    expected = { clientId: client.clientId, audience: client.resourceAudience };
  expect(
    authorizeOidcAccessToken(
      token,
      parent,
      true,
      expected,
      observed.now,
      observed.verification === "updated",
    ),
  ).toBe("active");
  expect(
    authorizeOidcAccessToken(
      token,
      parent,
      true,
      expected,
      observed.now,
      false,
    ),
  ).toBe("unavailable");
  expect(token.state.codeHash).toBe(tokens.hash(g.code));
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
