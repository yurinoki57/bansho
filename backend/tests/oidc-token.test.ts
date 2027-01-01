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
import { createPublicKey, verify as verifySignature } from "node:crypto";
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
  OidcAuthorizationCode,
  OidcAccessToken,
  inspectOidcCodeGrant,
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
import { readOidcBasic } from "../src/adapter/inbound/http/oidc/client-basic";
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
async function count(table: string): Promise<number> {
  return required(
    (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<number>(
      "n",
    )) ?? undefined,
  );
}
async function consumed(g: Grant): Promise<unknown> {
  return env.DB.prepare(
    "SELECT consumed_at_ms FROM oidc_authorization_code WHERE code_hash=?",
  )
    .bind(tokens.hash(g.code))
    .first("consumed_at_ms");
}
describe("standard token exchange", () => {
  it("issues standard tokens and validates JWT with JOSE and independent native RSA", async () => {
    const g = await issued(),
      res = await response(g);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("Pragma")).toBe("no-cache");
    const value: unknown = await res.json(),
      body = tokenBody.parse(value);
    expect(body.access_token).toHaveLength(43);
    expect(body.expires_in).toBe(43198);
    const { payload, protectedHeader } = await jwtVerify(
      body.id_token,
      await importJWK(publicJwk, "RS256"),
      {
        algorithms: ["RS256"],
        issuer: origin,
        audience: client.clientId,
        currentDate: new Date(base + 1000),
        clockTolerance: 0,
      },
    );
    expect(payload).toEqual({
      iss: origin,
      sub: userId,
      aud: client.clientId,
      iat: 100001,
      exp: 100301,
      auth_time: 99999,
      nonce: "fixture-nonce",
      sid: g.sessionId,
    });
    expect(protectedHeader.alg).toBe("RS256");
    expect(protectedHeader.kid).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    const parts = body.id_token.split(".");
    expect(
      verifySignature(
        "RSA-SHA256",
        Buffer.from(required(parts[0]) + "." + required(parts[1])),
        createPublicKey({
          key: {
            kty: required(publicJwk.kty),
            n: required(publicJwk.n),
            e: required(publicJwk.e),
          },
          format: "jwk",
        }),
        Buffer.from(required(parts[2]), "base64url"),
      ),
    ).toBe(true);
    const row = await env.DB.prepare("SELECT * FROM oidc_access_token").first();
    expect(row).toMatchObject({
      token_hash: tokens.hash(body.access_token),
      code_hash: tokens.hash(g.code),
      session_id: g.sessionId,
      client_id: client.clientId,
      audience: client.resourceAudience,
      scope: "openid profile",
      created_at_ms: base + 1000,
      expires_at_ms: g.parentCreated + 43200000,
      revoked_at_ms: null,
    });
    expect(JSON.stringify(row)).not.toContain(body.access_token);
    expect(JSON.stringify(row)).not.toContain(body.id_token);
    expect(await consumed(g)).toBe(base + 1000);
    expect(
      await env.DB.prepare(
        "SELECT created_at_ms FROM general_session WHERE internal_id=?",
      )
        .bind(g.sessionId)
        .first("created_at_ms"),
    ).toBe(g.parentCreated);
  });
  it("supports openid-only and absent nonce without inventing identity claims", async () => {
    const g = await issued({ scope: "openid", nonce: undefined });
    await env.DB.prepare("UPDATE oidc_authorization_code SET nonce=NULL").run();
    const res = await response(g);
    expect(res.status).toBe(200);
    const body = tokenBody.parse(await res.json());
    expect(body.scope).toBe("openid");
    const checked = await jwtVerify(
      body.id_token,
      await importJWK(publicJwk, "RS256"),
      {
        issuer: origin,
        audience: client.clientId,
        currentDate: new Date(base + 1000),
      },
    );
    expect(checked.payload.nonce).toBeUndefined();
    expect(checked.payload.email).toBeUndefined();
  });
  it("clamps JWT and Access Token expiry to parent without renewing auth time", async () => {
    const g = await issued({}, base - 43200000 + 10000, base - 1);
    const res = await response(g);
    expect(res.status).toBe(200);
    const body = tokenBody.parse(await res.json());
    expect(body.expires_in).toBe(9);
    const checked = await jwtVerify(
      body.id_token,
      await importJWK(publicJwk, "RS256"),
      {
        issuer: origin,
        audience: client.clientId,
        currentDate: new Date(base + 1000),
      },
    );
    expect(checked.payload.exp).toBe((base + 10000) / 1000);
    expect(checked.payload.auth_time).toBe(Math.floor(g.parentCreated / 1000));
  });
  it.each([
    ["code", undefined, "invalid_request"],
    ["redirect_uri", undefined, "invalid_request"],
    ["code_verifier", undefined, "invalid_request"],
    ["grant_type", "refresh_token", "unsupported_grant_type"],
    ["code", tokens.create().value, "invalid_grant"],
    ["code", "not-a-code", "invalid_grant"],
    ["redirect_uri", client.redirectUri + "/", "invalid_grant"],
    ["code_verifier", "x".repeat(42), "invalid_grant"],
    ["code_verifier", "x".repeat(129), "invalid_grant"],
    ["code_verifier", "x".repeat(42) + "+", "invalid_grant"],
    ["code_verifier", tokens.create().value, "invalid_grant"],
  ])("rejects %s without consuming code", async (key, value, error) => {
    const g = await issued(),
      res = await response(g, { [key]: value });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error });
    expect(await consumed(g)).toBeNull();
    expect(await count("oidc_access_token")).toBe(0);
  });
  it.each(["wrong-client", "wrong-secret"])(
    "rejects %s before code exchange",
    async (kind) => {
      const g = await issued(),
        basic =
          "Basic " +
          Buffer.from(
            (kind === "wrong-client" ? "other" : client.clientId) +
              ":" +
              (kind === "wrong-secret" ? tokens.create().value : secret.value),
          ).toString("base64"),
        res = await exchangeOidcCode(request(g, {}, basic), usecase());
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "invalid_client" });
      expect(res.headers.get("WWW-Authenticate")).toBe('Basic realm="Bansho"');
      expect(await consumed(g)).toBeNull();
    },
  );
  it("does not use administrator cookie or JWT as grant/access identity", async () => {
    const g = await issued(),
      req = request(g);
    req.headers.delete("Authorization");
    req.headers.set(
      "Cookie",
      "__Host-bansho_admin_session=" + tokens.create().value,
    );
    expect((await exchangeOidcCode(req, usecase())).status).toBe(401);
    expect(await consumed(g)).toBeNull();
  });
  it.each([-1, 0, 1])(
    "rejects code at/after its deadline %i",
    async (offset) => {
      const g = await issued(),
        res = await response(g, {}, usecase(base + 60000 + offset));
      expect(res.status).toBe(offset < 0 ? 200 : 400);
    },
  );
  it("requires one full remaining second and refuses clock reversal", async () => {
    const g = await issued({}, base - 43200000 + 500, base - 1);
    expect((await response(g, {}, usecase(base + 100))).status).toBe(400);
    const h = await issued();
    expect((await response(h, {}, usecase(base - 1))).status).toBe(503);
  });
  it("rejects deleted/recreated users and keeps immutable subject on ordinary edits", async () => {
    const g = await issued();
    await env.DB.prepare(
      "UPDATE general_user SET user_id_normalised='renamed',display_name='renamed' WHERE internal_id=?",
    )
      .bind(userId)
      .run();
    expect((await response(g)).status).toBe(200);
    await env.DB.prepare("DELETE FROM general_user WHERE internal_id=?")
      .bind(userId)
      .run();
    await env.DB.prepare(
      "INSERT INTO general_user(internal_id,user_id_normalised,display_name,password_record,version,created_at_ms) VALUES (?, 'fixture-user', 'new', '{}', 1, 0)",
    )
      .bind(tokens.operationId())
      .run();
    expect((await response(g)).status).toBe(400);
    expect(await count("oidc_access_token")).toBe(0);
  });
});
describe("exchange transaction and replay", () => {
  it("only a correct replay revokes the associated Access Token, including after code TTL", async () => {
    const g = await issued();
    expect((await response(g)).status).toBe(200);
    for (const fields of [
      { code_verifier: tokens.create().value },
      { redirect_uri: client.redirectUri + "/" },
    ]) {
      expect((await response(g, fields)).status).toBe(400);
      expect(
        await env.DB.prepare(
          "SELECT revoked_at_ms FROM oidc_access_token",
        ).first("revoked_at_ms"),
      ).toBeNull();
    }
    const replay = await response(g, {}, usecase(base + 61000));
    expect(replay.status).toBe(400);
    expect(await replay.json()).toEqual({ error: "invalid_grant" });
    expect(
      await env.DB.prepare("SELECT revoked_at_ms FROM oidc_access_token").first(
        "revoked_at_ms",
      ),
    ).toBe(base + 61000);
    expect(await count("oidc_access_token")).toBe(1);
  });
  it("parallel legitimate exchanges issue once and the replay revokes that token", async () => {
    const g = await issued(),
      results = await Promise.all([response(g), response(g)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
    expect(await count("oidc_access_token")).toBe(1);
    expect(
      await env.DB.prepare("SELECT revoked_at_ms FROM oidc_access_token").first(
        "revoked_at_ms",
      ),
    ).toBe(base + 1000);
  });
  it("signature failure leaves code and parent unchanged", async () => {
    const g = await issued(),
      failed: OidcIdTokenSigner = {
        sign: () => Promise.resolve({ kind: "unavailable" }),
      };
    expect(
      (await response(g, {}, usecase(base + 1000, undefined, failed))).status,
    ).toBe(503);
    expect(await consumed(g)).toBeNull();
    expect(await count("oidc_access_token")).toBe(0);
    expect(
      await env.DB.prepare("SELECT last_used_at_ms FROM general_session").first(
        "last_used_at_ms",
      ),
    ).toBe(base);
  });
  it.each([
    [4999, 200],
    [5000, 200],
    [5001, 503],
    [-1, 503],
  ])("rechecks observation-to-commit interval %i", async (delay, status) => {
    const g = await issued(),
      read = new D1OidcTokenUnitOfWork(env.DB, undefined, base + 1000),
      commit = new D1OidcTokenUnitOfWork(
        env.DB,
        undefined,
        base + 1000 + delay,
      ),
      port: OidcTokenUnitOfWork = {
        inspect: (h) => read.inspect(h),
        confirm: (i) => commit.confirm(i),
      };
    expect((await response(g, {}, usecase(base + 1000, port))).status).toBe(
      status,
    );
    expect(await count("oidc_access_token")).toBe(status === 200 ? 1 : 0);
  });
  it("署名中に許可が変われば発行もコード消費も行わない", async () => {
    const g = await issued(),
      unit = new D1OidcTokenUnitOfWork(env.DB, undefined, base + 1000);
    const port: OidcTokenUnitOfWork = {
      inspect: (h) => unit.inspect(h),
      confirm: async (i) => {
        await env.DB.prepare("UPDATE app_grant SET grant_id=?")
          .bind(crypto.randomUUID())
          .run();
        return unit.confirm(i);
      },
    };
    const res = await response(g, {}, usecase(base + 1000, port));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: "invalid_grant" });
    expect(await consumed(g)).toBeNull();
    expect(await count("oidc_access_token")).toBe(0);
  });
  it("expiry during signing denies the grant at commit", async () => {
    const g = await issued({}, base - 43200000 + 3000, base - 1),
      read = new D1OidcTokenUnitOfWork(env.DB, undefined, base + 1000),
      commit = new D1OidcTokenUnitOfWork(env.DB, undefined, base + 3000),
      port: OidcTokenUnitOfWork = {
        inspect: (h) => read.inspect(h),
        confirm: (i) => commit.confirm(i),
      };
    expect((await response(g, {}, usecase(base + 1000, port))).status).toBe(
      400,
    );
    expect(await consumed(g)).toBeNull();
  });
  it.each([
    ["oidc_access_token", "INSERT"],
    ["oidc_authorization_code", "UPDATE"],
    ["general_session", "UPDATE"],
  ])("rolls back ignored %s %s", async (table, operation) => {
    const g = await issued();
    await env.DB.prepare(
      `CREATE TRIGGER ignore_token BEFORE ${operation} ON ${table} BEGIN SELECT RAISE(IGNORE); END`,
    ).run();
    const res = await response(g);
    expect(res.status).toBe(503);
    expect(res.headers.has("Set-Cookie")).toBe(false);
    expect(await consumed(g)).toBeNull();
    expect(await count("oidc_access_token")).toBe(0);
    expect(
      await env.DB.prepare("SELECT last_used_at_ms FROM general_session").first(
        "last_used_at_ms",
      ),
    ).toBe(base);
  });
  it("failed replay revocation returns unavailable and does not claim success", async () => {
    const g = await issued();
    await response(g);
    await env.DB.prepare(
      "CREATE TRIGGER ignore_revoke BEFORE UPDATE OF revoked_at_ms ON oidc_access_token BEGIN SELECT RAISE(IGNORE); END",
    ).run();
    expect((await response(g)).status).toBe(503);
    expect(
      await env.DB.prepare("SELECT revoked_at_ms FROM oidc_access_token").first(
        "revoked_at_ms",
      ),
    ).toBeNull();
  });
  it("commit response loss exposes no token and a new exchange is treated as replay", async () => {
    const g = await issued(),
      lost = async (s: D1PreparedStatement[]): Promise<readonly D1Result[]> => {
        await env.DB.batch(s);
        throw new Error("fictional lost response");
      };
    const res = await response(
      g,
      {},
      usecase(
        base + 1000,
        new D1OidcTokenUnitOfWork(env.DB, lost, base + 1000),
      ),
    );
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "temporarily_unavailable" });
    expect(await count("oidc_access_token")).toBe(1);
    expect((await response(g)).status).toBe(400);
    expect(await count("oidc_access_token")).toBe(1);
    expect(
      await env.DB.prepare("SELECT revoked_at_ms FROM oidc_access_token").first(
        "revoked_at_ms",
      ),
    ).toBe(base + 1000);
  });
  it.each(["delete", "code-change"])(
    "revalidates %s after signing",
    async (action) => {
      const g = await issued(),
        wrapped: OidcIdTokenSigner = {
          sign: async (i) => {
            const signed = await signer.sign(i);
            if (action === "delete") {
              await env.DB.prepare(
                "DELETE FROM general_user WHERE internal_id=?",
              )
                .bind(userId)
                .run();
            } else {
              await env.DB.prepare(
                "UPDATE oidc_authorization_code SET nonce='changed'",
              ).run();
            }
            return signed;
          },
        };
      expect(
        (await response(g, {}, usecase(base + 1000, undefined, wrapped)))
          .status,
      ).toBe(action === "delete" ? 400 : 503);
      expect(await count("oidc_access_token")).toBe(0);
    },
  );
  it("short request cleanup preserves tokens and replay binding until parent expiry", async () => {
    const g = await issued();
    await response(g);
    expect(
      await new D1AuthStateUnitOfWork(env.DB, base + 600000).pruneExpired(),
    ).toEqual({ kind: "completed" });
    expect(await count("oidc_authorization_request")).toBe(0);
    expect(await count("oidc_authorization_code")).toBe(1);
    expect(await count("oidc_access_token")).toBe(1);
    expect(
      await new D1AuthStateUnitOfWork(
        env.DB,
        g.parentCreated + 43200000,
      ).pruneExpired(),
    ).toEqual({ kind: "completed" });
    expect(await count("oidc_authorization_code")).toBe(0);
    expect(await count("oidc_access_token")).toBe(0);
  });
});
describe("HTTP and cryptographic boundary", () => {
  it("decodes form-encoded Basic components and rejects ambiguous/noncanonical values", () => {
    const basic = (v: string): string =>
      "Basic " + Buffer.from(v).toString("base64");
    expect(readOidcBasic(basic("a%2Bb:secret%3A%2B+space"))).toEqual({
      clientId: "a+b",
      secret: "secret:+ space",
    });
    for (const v of [
      null,
      "Bearer abc",
      basic("missing-colon"),
      "Basic !!!",
      basic("x:%FF"),
      basic("x:%"),
      "Basic " + Buffer.from("x:yy").toString("base64").replace(/=+$/u, ""),
    ]) {
      expect(readOidcBasic(v)).toBeUndefined();
    }
  });
  it("matches client secret in constant-size hashes and PKCE RFC7636 vector", () => {
    expect(cryptography.verifyClientSecret(secret.value, secret.hash)).toBe(
      true,
    );
    expect(
      cryptography.verifyClientSecret(tokens.create().value, secret.hash),
    ).toBe(false);
    expect(cryptography.verifyClientSecret("invalid", secret.hash)).toBe(false);
    expect(
      cryptography.challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
    ).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  });
  it.each([
    "client_id",
    "client_secret",
    "client_assertion",
    "client_assertion_type",
  ])("refuses extra authentication %s", async (key) => {
    const g = await issued(),
      res = await response(g, { [key]: "duplicate" });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_request" });
    expect(await consumed(g)).toBeNull();
  });
  it("rejects duplicate/malformed fields, query credentials and wrong method/type", async () => {
    const g = await issued(),
      original = request(g),
      body = new TextDecoder().decode(await original.arrayBuffer());
    for (const [suffix, text, headers] of [
      [
        "",
        body + "&code=duplicate",
        { "Content-Type": "application/x-www-form-urlencoded" },
      ],
      [
        "",
        body + "&x=%FF",
        { "Content-Type": "application/x-www-form-urlencoded" },
      ],
      [
        "?code=x",
        body,
        { "Content-Type": "application/x-www-form-urlencoded" },
      ],
      ["", body, { "Content-Type": "application/json" }],
    ] as const) {
      const req = new Request(origin + "/oidc/token" + suffix, {
        method: "POST",
        headers: {
          Authorization: required(
            original.headers.get("Authorization") ?? undefined,
          ),
          ...headers,
        },
        body: text,
      });
      expect((await exchangeOidcCode(req, usecase())).status).toBe(400);
    }
    expect(
      (await exchangeOidcCode(new Request(origin + "/oidc/token"), usecase()))
        .status,
    ).toBe(405);
    expect(await consumed(g)).toBeNull();
  });
  it("ignores unknown extensions and never reflects them", async () => {
    const g = await issued(),
      res = await response(g, { custom: "<unknown>" });
    expect(res.status).toBe(200);
    expect(await res.text()).not.toContain("<unknown>");
  });
});
it("Domain code/parent and stored Access Token agree on validity and expiry", async () => {
  const g = await issued(),
    snapshot = await new D1OidcTokenUnitOfWork(
      env.DB,
      undefined,
      base + 1000,
    ).inspect(required(tokens.hash(g.code)));
  if (snapshot.kind !== "observed" || !snapshot.code || !snapshot.session) {
    throw new Error("No snapshot");
  }
  const code = required(OidcAuthorizationCode.restore({ ...snapshot.code })),
    parent = required(GeneralSession.restore({ ...snapshot.session }));
  expect(
    inspectOidcCodeGrant(
      code,
      parent,
      {
        clientId: client.clientId,
        redirectUri: client.redirectUri,
        challenge: cryptography.challenge(g.verifier),
      },
      snapshot.now,
    ),
  ).toBe("ready");
  const res = await response(g),
    body = tokenBody.parse(await res.json());
  const token = required(
    OidcAccessToken.restore({
      hash: required(tokens.hash(body.access_token)),
      codeHash: required(tokens.hash(g.code)),
      sessionId: g.sessionId,
      clientId: client.clientId,
      audience: client.resourceAudience,
      scope: body.scope,
      createdAt: base + 1000,
      expiresAt: g.parentCreated + 43200000,
      revokedAt: null,
    }),
  );
  const touched = required(
    GeneralSession.restore({ ...parent.state, lastUsedAt: base + 1000 }),
  );
  expect(token.status(touched, base + 1000)).toBe("active");
  expect(token.status(touched, token.state.expiresAt)).toBe("invalid");
});

it("runs authorization and exchange with the production SQLite clock", async () => {
  const now = Date.now(),
    parent = tokens.create(),
    id = tokens.operationId(),
    verifier = tokens.create().value;
  await env.DB.prepare(
    "INSERT INTO general_session(internal_id,token_hash,general_user_id,created_at_ms,absolute_expires_at_ms,last_used_at_ms) VALUES(?,?,?,?,?,?)",
  )
    .bind(
      id,
      parent.hash,
      userId,
      now - 1000,
      now - 1000 + 43200000,
      now - 1000,
    )
    .run();
  const result = await new AuthorizeOidcUseCase(
    provider,
    new D1OidcAuthorizationUnitOfWork(env.DB),
    tokens,
  ).execute({
    requestOrigin: origin,
    entries: Object.entries({
      client_id: client.clientId,
      redirect_uri: client.redirectUri,
      response_type: "code",
      scope: "openid",
      code_challenge: cryptography.challenge(verifier),
      code_challenge_method: "S256",
    }),
    browserToken: undefined,
    sessionToken: parent.value,
  });
  if (result.kind !== "response" || !result.code) {
    throw new Error("No real-clock code");
  }
  const res = await response(
    {
      code: result.code,
      verifier,
      sessionId: id,
      parentToken: parent.value,
      parentCreated: now - 1000,
    },
    {},
    usecase(now, new D1OidcTokenUnitOfWork(env.DB)),
  );
  expect(res.status).toBe(200);
  const body = tokenBody.parse(await res.json());
  expect(body.expires_in).toBeLessThanOrEqual(43199);
  expect(body.expires_in).toBeGreaterThan(43180);
  await jwtVerify(body.id_token, await importJWK(publicJwk, "RS256"), {
    issuer: origin,
    audience: client.clientId,
  });
});
it("an invalid client cannot revoke an already issued token", async () => {
  const g = await issued();
  expect((await response(g)).status).toBe(200);
  const bad =
    "Basic " + Buffer.from("other:" + secret.value).toString("base64");
  expect((await exchangeOidcCode(request(g, {}, bad), usecase())).status).toBe(
    401,
  );
  expect(
    await env.DB.prepare("SELECT revoked_at_ms FROM oidc_access_token").first(
      "revoked_at_ms",
    ),
  ).toBeNull();
});
it("rejects ambiguous authorization, invalid UTF-8 and an oversized form", async () => {
  const g = await issued();
  for (const [authorization, body] of [
    [
      required(request(g).headers.get("Authorization") ?? undefined) +
        ", Basic eDp5",
      "grant_type=authorization_code",
    ],
    [
      required(request(g).headers.get("Authorization") ?? undefined),
      new Uint8Array([255]),
    ],
    [
      required(request(g).headers.get("Authorization") ?? undefined),
      "x=" + "a".repeat(8192),
    ],
  ] as const) {
    const req = new Request(origin + "/oidc/token", {
      method: "POST",
      headers: {
        Authorization: authorization,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body,
    });
    expect((await exchangeOidcCode(req, usecase())).status).toBe(400);
  }
  expect(await consumed(g)).toBeNull();
});

it("rejects cross-RP exchange without consuming a valid grant", async () => {
  const other = tokens.create();
  const second = {
    clientId: "second",
    clientSecretHash: other.hash,
    displayName: "Second",
    resourceOrigin: "https://other.example.invalid",
    redirectUri: "https://other.example.invalid/oauth2/callback",
    resourceAudience: "second-resource",
  };
  const multiple = new OidcProviderService(
    new SecretOidcProviderSettings({
      PUBLIC_ORIGIN: origin,
      OIDC_ENABLED: "true",
      OIDC_CONFIG: JSON.stringify({
        version: 2,
        clients: [second, registration],
      }),
      OIDC_SIGNING_KEYS: signingKeys,
    }),
    "complete",
  );
  const exchange = new ExchangeOidcCodeUseCase(
    multiple,
    new D1OidcTokenUnitOfWork(env.DB, undefined, base + 1000),
    tokens,
    cryptography,
    signer,
  );
  const g = await issued();
  for (const [id, key, expected] of [
    [second.clientId, other.value, "invalid_grant"],
    [client.clientId, other.value, "invalid_client"],
    [second.clientId, secret.value, "invalid_client"],
  ] as const) {
    const res = await exchangeOidcCode(
      request(
        g,
        { redirect_uri: second.redirectUri },
        "Basic " + Buffer.from(id + ":" + key).toString("base64"),
      ),
      exchange,
    );
    expect(await res.json()).toEqual({ error: expected });
  }
  expect(await consumed(g)).toBeNull();
  expect((await response(g, {}, exchange)).status).toBe(200);
  expect(
    await env.DB.prepare(
      "SELECT a.audience,a.registration_hash=c.registration_hash AS matched FROM oidc_access_token a JOIN oidc_authorization_code c USING(code_hash)",
    ).first(),
  ).toEqual({ audience: client.resourceAudience, matched: 1 });
});
it("requires the original audience and registration for exchange", async () => {
  for (const change of ["audience='changed'", "registration_hash=NULL"]) {
    const g = await issued();
    await env.DB.prepare("UPDATE oidc_authorization_code SET " + change).run();
    expect(await (await response(g)).json()).toEqual({
      error: "invalid_grant",
    });
    expect(await consumed(g)).toBeNull();
  }
});
