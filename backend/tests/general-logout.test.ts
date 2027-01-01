import resetMigration from "../migrations/0024_password_reset.sql?raw";
import emailMigration from "../migrations/0023_email.sql?raw";
import m17 from "../migrations/0017_app_access.sql?raw";
import appMigration from "../migrations/0019_app_authorization.sql?raw";
import sharedMigration from "../migrations/0020_browser_login.sql?raw";
import rpMigration from "../migrations/0021_rp_session.sql?raw";
const browserMigration =
  sharedMigration + rpMigration + emailMigration + resetMigration;
const m19 = appMigration + browserMigration;
import individualMigration from "../migrations/0018_individual_logout.sql?raw";
import m16 from "../migrations/0016_logout_binding.sql?raw";
import m14 from "../migrations/0014_oidc_code_binding.sql?raw";
import m15 from "../migrations/0015_oidc_access_binding.sql?raw";
import { createHash as registrationDigest } from "node:crypto";
import standardLogoutMigration from "../migrations/0013_standard_logout_request.sql?raw";
import adminLogoutMigration from "../migrations/0012_admin_logout.sql?raw";
import type { LoadOidcProviderSettingsResult } from "../src/application/ports/outbound/oidc-provider-settings";
import { ExchangeOidcCodeUseCase } from "../src/application/use_cases/oidc/exchange-oidc-code";
import type { OidcTokenUnitOfWork } from "../src/application/ports/outbound/oidc-token-unit-of-work";
import type { PrepareGeneralLogoutResult } from "../src/application/ports/inbound/prepare-general-logout";
import { beforeEach, beforeAll, describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import {
  generateKeyPair,
  exportJWK,
  SignJWT,
  calculateJwkThumbprint,
} from "jose";
import { z } from "zod";
import { CryptoAuthTokens } from "../src/adapter/outbound/crypto/auth-tokens";
import { CryptoLogoutCryptography } from "../src/adapter/outbound/crypto/logout-cryptography";
import { CryptoOidcTokenCryptography } from "../src/adapter/outbound/crypto/oidc-token-cryptography";
import { D1GeneralLogoutUnitOfWork } from "../src/adapter/outbound/d1/general-logout-unit-of-work";
import { D1GeneralSessionRepository } from "../src/adapter/outbound/d1/general-session-repository";
import { D1OidcTokenUnitOfWork } from "../src/adapter/outbound/d1/oidc-token-unit-of-work";
import { D1OidcAccessTokenRepository } from "../src/adapter/outbound/d1/oidc-access-token-repository";
import { D1AuthStateUnitOfWork } from "../src/adapter/outbound/d1/auth-state-unit-of-work";
import { OidcProviderService } from "../src/application/services/oidc-provider-service";
import { OidcClientAuthenticationService } from "../src/application/services/oidc-client-authentication-service";
import { OidcAccessTokenService } from "../src/application/services/oidc-access-token-service";
import { GeneralLogoutService } from "../src/application/services/general-logout-service";
import { PrepareGeneralLogoutUseCase } from "../src/application/use_cases/general-auth/prepare-general-logout";
import { EndGeneralLogoutUseCase } from "../src/application/use_cases/general-auth/end-general-logout";
import { CheckGeneralLogoutUseCase } from "../src/application/use_cases/general-auth/check-general-logout";
import { CancelGeneralLogoutUseCase } from "../src/application/use_cases/general-auth/cancel-general-logout";
import { PrepareRpLogoutUseCase } from "../src/application/use_cases/oidc/prepare-rp-logout";
import { CheckRpLogoutUseCase } from "../src/application/use_cases/oidc/check-rp-logout";
import { CompleteRpLogoutUseCase } from "../src/application/use_cases/oidc/complete-rp-logout";
import { IntrospectOidcTokenUseCase } from "../src/application/use_cases/oidc/introspect-oidc-token";
import { GetOidcUserInfoUseCase } from "../src/application/use_cases/oidc/get-oidc-userinfo";
import {
  OidcIssuer,
  OidcClientRegistration,
  OidcClientRegistry,
} from "../src/domain/oidc-registration";
import { GeneralLogout } from "../src/domain/general-logout";
import { postGeneralLogout } from "../src/adapter/inbound/http/user-logout/post";
import { checkGeneralLogout } from "../src/adapter/inbound/http/user-logout/status";
import { prepareRpLogout } from "../src/adapter/inbound/http/oidc/logout-requests";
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
import m11 from "../migrations/0011_general_logout.sql?raw";
const migrations = [
  standardLogoutMigration,
  individualMigration,
  adminLogoutMigration,
  m1,
  m2,
  m3,
  m4,
  m5,
  m6,
  m7,
  m8,
  m9,
  m10,
  m11,
  m14,
  m15,
  m16,
  m17,
  m19,
];
const now = 100_000_000,
  origin = "https://localhost:8787",
  resource = "https://app.example.invalid",
  userId = "22222222-2222-4222-8222-222222222222";
const tokens = new CryptoAuthTokens(),
  crypto = new CryptoLogoutCryptography(),
  secret = tokens.create(),
  session = tokens.create(),
  other = tokens.create(),
  access = tokens.create(),
  code = tokens.create();
const sessionId = "33333333-3333-4333-8333-333333333333",
  otherId = "44444444-4444-4444-8444-444444444444";
const registration = {
  clientId: "fixture-client",
  clientSecretHash: secret.hash,
  resourceAudience: "fixture-resource",
  displayName: "架空アプリ",
  resourceOrigin: resource,
  redirectUri: resource + "/oauth2/callback",
  postLogoutRedirectUris: [resource + "/bansho/logout/callback"],
};
function required<T>(v: T | undefined): T {
  if (v === undefined) {
    throw new Error("Invalid fictional fixture");
  }
  return v;
}
const issuer = required(OidcIssuer.create(origin)),
  client = required(OidcClientRegistration.create(issuer, registration));
let signHint: (claims: Record<string, unknown>) => Promise<string>,
  publicKey: {
    kty: "RSA";
    n: string;
    e: string;
    kid: string;
    alg: "RS256";
    use: "sig";
  };
beforeAll(async () => {
  const keys = await generateKeyPair("RS256", { extractable: true }),
    jwk = await exportJWK(keys.publicKey);
  signHint = (claims: Record<string, unknown>): Promise<string> =>
    new SignJWT({
      iss: origin,
      sub: userId,
      aud: client.clientId,
      iat: Math.floor(now / 1000) - 600,
      exp: Math.floor(now / 1000) - 300,
      sid: sessionId,
      ...claims,
    })
      .setProtectedHeader({ alg: "RS256", kid: publicKey.kid })
      .sign(keys.privateKey);
  publicKey = {
    kty: "RSA",
    n: required(jwk.n),
    e: required(jwk.e),
    kid: await calculateJwkThumbprint(jwk),
    alg: "RS256",
    use: "sig",
  };
});
function provider(
  registrations: readonly OidcClientRegistration[] = [client],
): OidcProviderService {
  return new OidcProviderService(
    {
      load: (): Promise<LoadOidcProviderSettingsResult> =>
        Promise.resolve({
          kind: "configured",
          issuer,
          registry: required(
            OidcClientRegistry.create(issuer, registrations, true, (value) =>
              registrationDigest("sha256").update(value).digest("hex"),
            ),
          ),
          publicKeys: [publicKey],
        }),
    },
    "complete",
  );
}
const clients = new OidcClientAuthenticationService(
  new CryptoOidcTokenCryptography(),
);
function operations(
  time = now,
  batch?: (s: D1PreparedStatement[]) => Promise<readonly D1Result[]>,
): {
  readonly store: D1GeneralLogoutUnitOfWork;
  readonly prepare: PrepareGeneralLogoutUseCase;
  readonly end: EndGeneralLogoutUseCase;
  readonly check: CheckGeneralLogoutUseCase;
  readonly cancel: CancelGeneralLogoutUseCase;
  readonly prepareRp: PrepareRpLogoutUseCase;
  readonly checkRp: CheckRpLogoutUseCase;
  readonly completeRp: CompleteRpLogoutUseCase;
} {
  const store = new D1GeneralLogoutUnitOfWork(env.DB, time, batch),
    s = new GeneralLogoutService(
      store,
      tokens,
      crypto,
      provider(),
      clients,
      true,
    );
  return {
    store,
    prepare: new PrepareGeneralLogoutUseCase(s),
    end: new EndGeneralLogoutUseCase(s),
    check: new CheckGeneralLogoutUseCase(s),
    cancel: new CancelGeneralLogoutUseCase(s),
    prepareRp: new PrepareRpLogoutUseCase(s),
    checkRp: new CheckRpLogoutUseCase(s),
    completeRp: new CompleteRpLogoutUseCase(s),
  };
}
async function count(table: string): Promise<number> {
  return z
    .number()
    .parse(
      await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first("n"),
    );
}
async function prepared(
  ops = operations(),
): Promise<Extract<PrepareGeneralLogoutResult, { kind: "prepared" }>> {
  const p = await ops.prepare.execute({
    requestOrigin: origin,
    sessionToken: session.value,
    parameters: {
      clientId: undefined,
      redirectUri: undefined,
      state: undefined,
      hint: undefined,
    },
    browserProofs: {},
  });
  if (p.kind !== "prepared") {
    throw new Error("Failed fictional preparation: " + p.kind);
  }
  return p;
}
function ending(
  p: Awaited<ReturnType<typeof prepared>>,
): Parameters<EndGeneralLogoutUseCase["execute"]>[0] {
  return {
    requestOrigin: origin,
    operationId: p.operationId,
    browserProof: p.browserProof,
    csrfToken: p.csrfToken,
    sessionToken: session.value,
    state: p.state,
  };
}
function request(
  p: Awaited<ReturnType<typeof prepared>>,
  patch: { method?: string; headers?: HeadersInit; body?: string } = {},
): Request {
  const headers = new Headers({
    Origin: origin,
    "Content-Type": "application/json",
    Cookie: `__Host-bansho_user_session=${session.value}; __Host-bansho_user_logout_${p.operationId}=${p.browserProof}`,
  });
  new Headers(patch.headers).forEach((v, k) => {
    headers.set(k, v);
  });
  const method = patch.method ?? "POST";
  return new Request(origin + "/api/user/logout", {
    method,
    headers,
    ...(method === "POST"
      ? {
          body:
            patch.body ??
            JSON.stringify({
              operationId: p.operationId,
              csrfToken: p.csrfToken,
            }),
        }
      : {}),
  });
}
beforeEach(async () => {
  const tables = [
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
  ];
  for (const t of tables) {
    await env.DB.prepare(`DROP TABLE IF EXISTS ${t}`).run();
  }
  for (const sql of migrations) {
    for (const part of sql.split(";").filter((s) => s.trim())) {
      await env.DB.prepare(part).run();
    }
  }
  await env.DB.prepare(
    "INSERT INTO general_user(internal_id,user_id_normalised,display_name,password_record,version,created_at_ms) VALUES (?, 'fixture-user','架空ユーザー','{}',1,0)",
  )
    .bind(userId)
    .run();
  for (const [id, hash] of [
    [sessionId, session.hash],
    [otherId, other.hash],
  ]) {
    await env.DB.prepare(
      "INSERT INTO general_session(internal_id,token_hash,general_user_id,created_at_ms,absolute_expires_at_ms,last_used_at_ms) VALUES (?,?,?,?,?,?)",
    )
      .bind(id, hash, userId, now, now + 43200000, now)
      .run();
  }
  await env.DB.prepare(
    "INSERT INTO admin_account VALUES (1,'11111111-1111-4111-8111-111111111111','fixture-admin','{}','55555555-5555-4555-8555-555555555555',0)",
  ).run();
  await env.DB.prepare(
    "INSERT INTO admin_session VALUES (?,'11111111-1111-4111-8111-111111111111',?,?,?)",
  )
    .bind(tokens.create().hash, now, now + 43200000, now)
    .run();
  const current = await provider().readRegistry(origin);
  if (current.kind !== "ready") {
    throw new Error("Invalid fixture");
  }
  const binding = required(current.registry.bindings[0]);
  const grantId = tokens.operationId();
  await env.DB.prepare("INSERT INTO app_grant VALUES(?,?,?)")
    .bind(userId, client.clientId, grantId)
    .run();
  await env.DB.prepare(
    "INSERT INTO oidc_authorization_code VALUES (?,?,?,?,'openid profile',NULL,?,?,?, ?,?,NULL,?,?,?)",
  )
    .bind(
      code.hash,
      tokens.operationId(),
      client.clientId,
      client.redirectUri,
      tokens.create().value,
      sessionId,
      now,
      now + 60000,
      now + 43200000,
      binding.registrationHash,
      binding.audience,
      grantId,
    )
    .run();
  await env.DB.prepare(
    "INSERT INTO oidc_access_token VALUES (?,?,?,?,?,'openid profile',?,?,NULL,?,?)",
  )
    .bind(
      access.hash,
      code.hash,
      sessionId,
      client.clientId,
      client.resourceAudience,
      now,
      now + 43200000,
      binding.registrationHash,
      grantId,
    )
    .run();
});
describe("targeted general logout and current authorization", () => {
  it("preparation leaves both sections and both general sessions unchanged, and stores only hashes", async () => {
    const p = await prepared();
    expect(await count("general_session")).toBe(2);
    expect(await count("admin_session")).toBe(1);
    const rows = JSON.stringify(
      (await env.DB.prepare("SELECT * FROM general_logout_operation").all())
        .results,
    );
    for (const value of [session.value, p.browserProof, p.csrfToken]) {
      expect(rows).not.toContain(value);
    }
  });
  it("atomically ends only the target, removes related codes and tokens, and retains an independently queryable result", async () => {
    const p = await prepared(),
      ops = operations();
    expect(await ops.end.execute(ending(p))).toEqual({
      kind: "ended",
      clearSessionCookie: true,
      next: null,
    });
    expect(await count("general_session")).toBe(1);
    expect(await count("admin_session")).toBe(1);
    expect(await count("oidc_authorization_code")).toBe(0);
    expect(await count("oidc_access_token")).toBe(0);
    expect(await ops.check.execute(ending(p))).toEqual({
      kind: "observed",
      status: "ended",
      next: null,
    });
    expect(
      (
        await new D1GeneralSessionRepository(env.DB, now + 1).verifyAndTouch(
          other.hash,
        )
      ).kind,
    ).toBe("observed");
    const inspected = await new D1OidcTokenUnitOfWork(
      env.DB,
      undefined,
      now + 1,
    ).inspect(code.hash);
    expect(inspected.kind).toBe("observed");
    if (inspected.kind === "observed") {
      expect(inspected.code).toBeUndefined();
    }
    const service = new OidcAccessTokenService(
      new D1OidcAccessTokenRepository(env.DB, now + 1),
      tokens,
    );
    expect(
      await new GetOidcUserInfoUseCase(provider(), service).execute({
        requestOrigin: origin,
        token: access.value,
      }),
    ).toEqual({ kind: "invalid-token" });
    expect(
      await new IntrospectOidcTokenUseCase(
        provider(),
        clients,
        service,
      ).execute({
        activity: "interactive",
        requestOrigin: origin,
        clientId: client.clientId,
        clientSecret: secret.value,
        token: access.value,
      }),
    ).toEqual({ kind: "inactive" });
  });
  it("rejects a later login's cookie without deleting either target", async () => {
    const p = await prepared();
    expect(
      await operations().end.execute({
        ...ending(p),
        sessionToken: other.value,
      }),
    ).toEqual({ kind: "target-changed" });
    expect(await count("general_session")).toBe(2);
  });
  it("does not accept missing session cookie while the prepared target still exists", async () => {
    const p = await prepared();
    expect(
      await operations().end.execute({ ...ending(p), sessionToken: undefined }),
    ).toEqual({ kind: "invalid-request" });
    expect(await count("general_session")).toBe(2);
  });
  it("keeps an unrelated login when the target has independently disappeared", async () => {
    const p = await prepared();
    await env.DB.prepare("DELETE FROM general_session WHERE token_hash=?")
      .bind(session.hash)
      .run();
    expect(
      (
        await operations().end.execute({
          ...ending(p),
          sessionToken: undefined,
        })
      ).kind,
    ).toBe("ended");
    expect(await count("general_session")).toBe(1);
  });
  it("supports cancellation without ending the parent and never revives an ended operation", async () => {
    const p = await prepared();
    expect(await operations().cancel.execute(ending(p))).toEqual({
      kind: "cancelled",
    });
    expect((await operations().end.execute(ending(p))).kind).toBe(
      "invalid-request",
    );
    expect(await count("general_session")).toBe(2);
  });
  it("can execute two preparations for the same target concurrently, with one target deletion and both results retained", async () => {
    const a = await prepared(),
      b = await prepared();
    const results = await Promise.all([
      operations().end.execute(ending(a)),
      operations().end.execute(ending(b)),
    ]);
    expect(results.map((v) => v.kind)).toEqual(["ended", "ended"]);
    expect(await count("general_session")).toBe(1);
  });
  it("is idempotent for a repeated operation after its session cookie is removed", async () => {
    const p = await prepared();
    await operations().end.execute(ending(p));
    expect(
      await operations().end.execute({ ...ending(p), sessionToken: undefined }),
    ).toEqual({ kind: "ended", clearSessionCookie: false, next: null });
  });
  it("does not clear a new login even on a retry of an ended operation", async () => {
    const p = await prepared();
    await operations().end.execute(ending(p));
    expect(
      await operations().end.execute({
        ...ending(p),
        sessionToken: other.value,
      }),
    ).toEqual({ kind: "target-changed" });
  });
  it.each(["browserProof", "csrfToken"] as const)(
    "rejects another operation's %s",
    async (field) => {
      const p = await prepared();
      expect(
        (
          await operations().end.execute({
            ...ending(p),
            [field]: tokens.create().value,
          })
        ).kind,
      ).toBe("invalid-request");
      expect(await count("general_session")).toBe(2);
    },
  );
  it.each([600000, 600001])(
    "rejects execution at/after the ten minute boundary %i",
    async (delta) => {
      const p = await prepared();
      expect((await operations(now + delta).end.execute(ending(p))).kind).toBe(
        "expired-request",
      );
      expect(await count("general_session")).toBe(2);
    },
  );
  it("allows retained result checks beyond execution deadline, and rejects at retention boundary", async () => {
    const p = await prepared();
    await operations().end.execute(ending(p));
    expect((await operations(now + 600000).check.execute(ending(p))).kind).toBe(
      "observed",
    );
    expect(
      (await operations(now + 86400000).check.execute(ending(p))).kind,
    ).toBe("expired-request");
  });
  it("does not end a target on clock regression", async () => {
    const p = await prepared();
    expect((await operations(now - 1).end.execute(ending(p))).kind).toBe(
      "unavailable",
    );
    expect(await count("general_session")).toBe(2);
  });
  it("rolls the entire batch back if deleting the parent fails", async () => {
    const p = await prepared();
    await env.DB.prepare(
      "CREATE TRIGGER reject_logout BEFORE DELETE ON general_session BEGIN SELECT RAISE(ABORT,'fictional failure'); END",
    ).run();
    expect((await operations().end.execute(ending(p))).kind).toBe(
      "unavailable",
    );
    expect(await count("general_session")).toBe(2);
    expect(await count("oidc_access_token")).toBe(1);
    expect(await count("general_logout_decision")).toBe(0);
    const result = await operations().check.execute(ending(p));
    expect(result).toEqual({
      kind: "observed",
      status: "prepared",
      next: null,
    });
  });
  it("does not claim failure or retry after a committed batch loses its response", async () => {
    const p = await prepared();
    let calls = 0;
    const lost = operations(now, async (statements) => {
      calls++;
      await env.DB.batch(statements);
      throw new Error("fictional response loss");
    });
    expect((await lost.end.execute(ending(p))).kind).toBe("unavailable");
    expect(calls).toBe(1);
    expect(await count("general_session")).toBe(1);
    expect(await operations().check.execute(ending(p))).toEqual({
      kind: "observed",
      status: "ended",
      next: null,
    });
  });
  it("fails closed on an unavailable database", async () => {
    const p = await prepared();
    const failing = new Proxy(env.DB, {
      get(): never {
        throw new Error("fictional failure");
      },
    });
    const s = new GeneralLogoutService(
      new D1GeneralLogoutUnitOfWork(failing),
      tokens,
      crypto,
      provider(),
      clients,
      true,
    );
    expect((await new EndGeneralLogoutUseCase(s).execute(ending(p))).kind).toBe(
      "unavailable",
    );
  });
  it("prunes receipts only at the retention boundary, without reviving authentication", async () => {
    const p = await prepared();
    await operations().end.execute(ending(p));
    expect(
      await new D1AuthStateUnitOfWork(env.DB, now + 600000).pruneExpired(),
    ).toEqual({ kind: "completed" });
    expect(await count("general_logout_operation")).toBe(1);
    await new D1AuthStateUnitOfWork(env.DB, now + 86400000).pruneExpired();
    expect(await count("general_logout_operation")).toBe(0);
  });
});
describe("first party RP proof and standard parameters", () => {
  it("lets a proven cancelled RP operation release its browser guard without ending or reviving a session", async () => {
    const ops = operations();
    const rp = await ops.prepareRp.execute({
      requestOrigin: origin,
      clientId: client.clientId,
      clientSecret: secret.value,
      accessToken: access.value,
    });
    expect(rp.kind).toBe("prepared");
    if (rp.kind !== "prepared") {
      return;
    }
    const p = await ops.prepare.execute({
      requestOrigin: origin,
      sessionToken: session.value,
      parameters: {
        clientId: client.clientId,
        redirectUri: resource + "/bansho/logout/callback",
        state: rp.state,
        hint: undefined,
      },
      browserProofs: {},
    });
    expect(p.kind).toBe("prepared");
    if (p.kind !== "prepared") {
      return;
    }
    expect(await operations(now + 100).cancel.execute(ending(p))).toEqual({
      kind: "cancelled",
    });
    const input = {
      requestOrigin: origin,
      clientId: client.clientId,
      clientSecret: secret.value,
      operationId: rp.operationId,
      browserProof: rp.browserProof,
      state: rp.state,
      accessToken: access.value,
    };
    expect(await operations(now + 100).checkRp.execute(input)).toMatchObject({
      kind: "observed",
      status: "cancelled",
      targetMatches: true,
    });
    expect((await operations(now + 50).checkRp.execute(input)).kind).toBe(
      "unavailable",
    );
    expect(await count("general_session")).toBe(2);
  });
  it("binds a client-authenticated RP request to its OP target and separates public state from proof", async () => {
    const ops = operations(),
      rp = await ops.prepareRp.execute({
        requestOrigin: origin,
        clientId: client.clientId,
        clientSecret: secret.value,
        accessToken: access.value,
      });
    expect(rp.kind).toBe("prepared");
    if (rp.kind !== "prepared") {
      return;
    }
    expect(rp.next).not.toContain(rp.browserProof);
    expect(rp.next).not.toContain(access.value);
    const url = new URL(rp.next);
    const p = await ops.prepare.execute({
      requestOrigin: origin,
      sessionToken: session.value,
      parameters: {
        clientId: url.searchParams.get("client_id") ?? undefined,
        redirectUri:
          url.searchParams.get("post_logout_redirect_uri") ?? undefined,
        state: rp.state,
        hint: undefined,
      },
      browserProofs: {},
    });
    expect(p.kind).toBe("prepared");
    if (p.kind !== "prepared") {
      return;
    }
    const rpInput = {
      requestOrigin: origin,
      clientId: client.clientId,
      clientSecret: secret.value,
      operationId: rp.operationId,
      browserProof: rp.browserProof,
      state: rp.state,
      accessToken: access.value,
    };
    expect((await ops.completeRp.execute(rpInput)).kind).toBe(
      "invalid-request",
    );
    await ops.end.execute(ending(p));
    expect(await ops.checkRp.execute(rpInput)).toMatchObject({
      kind: "observed",
      status: "ended",
      targetMatches: true,
    });
    expect(
      await ops.checkRp.execute({
        ...rpInput,
        accessToken: tokens.create().value,
      }),
    ).toMatchObject({ kind: "observed", targetMatches: false });
    expect(
      (
        await ops.checkRp.execute({
          ...rpInput,
          browserProof: tokens.create().value,
        })
      ).kind,
    ).toBe("invalid-request");
    expect(
      (await ops.checkRp.execute({ ...rpInput, state: tokens.create().value }))
        .kind,
    ).toBe("invalid-request");
    expect(await ops.completeRp.execute(rpInput)).toEqual({ kind: "complete" });
    expect(await ops.completeRp.execute(rpInput)).toEqual({ kind: "complete" });
  });
  it("rejects wrong client authentication before preparing an operation", async () => {
    expect(
      (
        await operations().prepareRp.execute({
          requestOrigin: origin,
          clientId: client.clientId,
          clientSecret: tokens.create().value,
          accessToken: access.value,
        })
      ).kind,
    ).toBe("invalid-client");
    expect(await count("general_logout_operation")).toBe(0);
  });
  it.each([
    "https://evil.example/logout",
    resource + "/bansho/logout/callback?next=evil",
  ])("never redirects to an unregistered URI %s", async (uri) => {
    expect(
      (
        await operations().prepare.execute({
          requestOrigin: origin,
          sessionToken: session.value,
          parameters: {
            clientId: client.clientId,
            redirectUri: uri,
            state: undefined,
            hint: undefined,
          },
          browserProofs: {},
        })
      ).kind,
    ).toBe("invalid-request");
  });
  it("does not turn a query state into a result-checking capability", async () => {
    const p = await prepared();
    expect(
      (
        await operations().check.execute({
          ...ending(p),
          browserProof: tokens.create().value,
        })
      ).kind,
    ).toBe("invalid-request");
  });
  it("validates signed hints even after exp, but rejects altered signature, wrong issuer/audience and another sid", async () => {
    const make = signHint;
    const valid = await make({});
    expect(
      (
        await crypto.verifyHint({
          token: valid,
          issuer: origin,
          clientId: client.clientId,
          keys: [publicKey],
        })
      ).kind,
    ).toBe("verified");
    for (const token of [
      valid.slice(0, -4) + "AAAA",
      await make({ iss: "https://other.example" }),
      await make({ aud: "other" }),
    ]) {
      expect(
        (
          await crypto.verifyHint({
            token,
            issuer: origin,
            clientId: client.clientId,
            keys: [publicKey],
          })
        ).kind,
      ).toBe("invalid");
    }
    expect(
      (
        await operations().prepare.execute({
          requestOrigin: origin,
          sessionToken: session.value,
          parameters: {
            clientId: client.clientId,
            redirectUri: undefined,
            state: undefined,
            hint: await make({ sid: otherId }),
          },
          browserProofs: {},
        })
      ).kind,
    ).toBe("target-changed");
  });
  it("keeps old registration valid and rejects unsafe additional logout destinations", () => {
    const old = { ...registration, postLogoutRedirectUris: undefined };
    expect(
      OidcClientRegistration.create(issuer, old)?.postLogoutRedirectUris,
    ).toEqual([]);
    expect(
      OidcClientRegistration.create(issuer, {
        ...old,
        postLogoutRedirectUris: ["https://evil.example"],
      }),
    ).toBeUndefined();
  });
});
describe("HTTP protection and response claims", () => {
  it("clears only the target general session cookie after a committed end", async () => {
    const p = await prepared(),
      response = await postGeneralLogout(request(p), origin, operations().end);
    expect(response.status).toBe(200);
    expect(response.headers.get("Set-Cookie")).toMatch(
      /^__Host-bansho_user_session=;/u,
    );
    expect(response.headers.get("Set-Cookie")).not.toContain("admin");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });
  it.each([
    { Origin: "https://evil.example" },
    { "Sec-Fetch-Site": "cross-site" },
    {
      Cookie:
        "__Host-bansho_user_session=forged; __Host-bansho_user_session=duplicate",
    },
  ])("rejects an untrusted source/ambiguous cookie %#", async (headers) => {
    const p = await prepared();
    expect(
      (
        await postGeneralLogout(
          request(p, { headers }),
          origin,
          operations().end,
        )
      ).status,
    ).toBe(403);
    expect(await count("general_session")).toBe(2);
  });
  it.each(["GET", "PUT", "DELETE"])("does not end on %s", async (method) => {
    const p = await prepared();
    expect(
      (
        await postGeneralLogout(
          request(p, { method }),
          origin,
          operations().end,
        )
      ).status,
    ).toBe(405);
    expect(await count("general_session")).toBe(2);
  });
  it.each([
    '{"operationId":"x","operationId":"y"}',
    '{"unexpected":true}',
    "{broken",
  ])("rejects strict JSON %s", async (body) => {
    const p = await prepared();
    expect(
      (await postGeneralLogout(request(p, { body }), origin, operations().end))
        .status,
    ).toBe(400);
  });
  it("enforces body size and Content-Type without touching sessions", async () => {
    const p = await prepared();
    expect(
      (
        await postGeneralLogout(
          request(p, { body: "a".repeat(8193) }),
          origin,
          operations().end,
        )
      ).status,
    ).toBe(413);
    expect(
      (
        await postGeneralLogout(
          request(p, { headers: { "Content-Type": "text/plain" } }),
          origin,
          operations().end,
        )
      ).status,
    ).toBe(415);
    expect(await count("general_session")).toBe(2);
  });
  it("reports unavailable without deleting cookie after lost commit response; same proof can recover the result", async () => {
    const p = await prepared(),
      ops = operations(now, async (st) => {
        await env.DB.batch(st);
        throw new Error("fictional loss");
      });
    const response = await postGeneralLogout(request(p), origin, ops.end);
    expect(response.status).toBe(503);
    expect(response.headers.get("Set-Cookie")).toBeNull();
    const status = await checkGeneralLogout(
      request(p),
      origin,
      operations().check,
    );
    expect(status.status).toBe(200);
    expect(await status.json()).toMatchObject({ status: "ended" });
  });
  it("requires Basic client auth even when presented a browser cookie", async () => {
    const p = await prepared();
    const response = await prepareRpLogout(
      request(p, { body: JSON.stringify({ accessToken: access.value }) }),
      operations().prepareRp,
    );
    expect(response.status).toBe(401);
    expect(response.headers.get("WWW-Authenticate")).toContain("Basic");
  });
  it("rejects a restored operation with malformed times or mismatched target shape", async () => {
    const p = await prepared(),
      v = await operations().store.find(p.operationId);
    if (v.kind !== "observed") {
      throw new Error("Missing fixture");
    }
    expect(
      GeneralLogout.restore({
        ...v.operation,
        expiresAt: v.operation.createdAt,
      }),
    ).toBeUndefined();
    expect(
      GeneralLogout.restore({ ...v.operation, targetHash: null }),
    ).toBeUndefined();
  });
});

describe("logout racing token exchange and touch", () => {
  it("rejects a code exchange when logout commits between inspection and exchange confirmation", async () => {
    const p = await prepared(),
      verifier = tokens.create().value;
    await env.DB.prepare("DELETE FROM oidc_access_token").run();
    await env.DB.prepare(
      "UPDATE oidc_authorization_code SET challenge=? WHERE code_hash=?",
    )
      .bind(new CryptoOidcTokenCryptography().challenge(verifier), code.hash)
      .run();
    const storage = new D1OidcTokenUnitOfWork(env.DB, undefined, now + 1);
    const racing: OidcTokenUnitOfWork = {
      inspect: (v) => storage.inspect(v),
      confirm: async (v) => {
        await operations(now + 1).end.execute(ending(p));
        return storage.confirm(v);
      },
    };
    const result = await new ExchangeOidcCodeUseCase(
      provider(),
      racing,
      tokens,
      new CryptoOidcTokenCryptography(),
      {
        sign: (): Promise<{
          readonly kind: "signed";
          readonly token: string;
        }> =>
          Promise.resolve({
            kind: "signed",
            token: "fictional-signature-not-returned",
          }),
      },
    ).execute({
      requestOrigin: origin,
      clientId: client.clientId,
      clientSecret: secret.value,
      grantType: "authorization_code",
      code: code.value,
      redirectUri: client.redirectUri,
      verifier,
    });
    expect(result).toEqual({ kind: "error", error: "invalid_grant" });
    expect(await count("oidc_access_token")).toBe(0);
  });
  it("removes a token whose exchange committed first", async () => {
    const p = await prepared(),
      verifier = tokens.create().value;
    await env.DB.prepare("DELETE FROM oidc_access_token").run();
    await env.DB.prepare(
      "UPDATE oidc_authorization_code SET challenge=? WHERE code_hash=?",
    )
      .bind(new CryptoOidcTokenCryptography().challenge(verifier), code.hash)
      .run();
    const result = await new ExchangeOidcCodeUseCase(
      provider(),
      new D1OidcTokenUnitOfWork(env.DB, undefined, now + 1),
      tokens,
      new CryptoOidcTokenCryptography(),
      {
        sign: (): Promise<{
          readonly kind: "signed";
          readonly token: string;
        }> =>
          Promise.resolve({
            kind: "signed",
            token: "fictional-signature-for-storage-ordering-only",
          }),
      },
    ).execute({
      requestOrigin: origin,
      clientId: client.clientId,
      clientSecret: secret.value,
      grantType: "authorization_code",
      code: code.value,
      redirectUri: client.redirectUri,
      verifier,
    });
    expect(result.kind).toBe("tokens");
    expect(await count("oidc_access_token")).toBe(1);
    expect((await operations(now + 1).end.execute(ending(p))).kind).toBe(
      "ended",
    );
    expect(await count("oidc_access_token")).toBe(0);
  });
  it("never recreates the deleted parent by racing a usage update", async () => {
    const p = await prepared();
    const [ended] = await Promise.all([
      operations(now + 1).end.execute(ending(p)),
      new D1GeneralSessionRepository(env.DB, now + 1).verifyAndTouch(
        session.hash,
      ),
    ]);
    expect(ended.kind).toBe("ended");
    expect(
      (
        await new D1GeneralSessionRepository(env.DB, now + 2).verifyAndTouch(
          session.hash,
        )
      ).kind,
    ).toBe("missing");
  });
});

describe("Domain and fixed-batch decision parity", () => {
  it.each([
    [now - 1, "target", "valid"],
    [now, "target", "valid"],
    [now + 600000, "target", "valid"],
    [now, "other", "valid"],
    [now, "missing", "valid"],
    [now, "target", "wrong"],
  ] as const)(
    "compares the same time %i, target %s and proof %s",
    async (time, target, proof) => {
      const p = await prepared(),
        store = operations(time).store,
        observed = await store.find(p.operationId);
      if (observed.kind !== "observed") {
        throw new Error("Missing fictional operation");
      }
      const model = required(GeneralLogout.restore(observed.operation));
      const browserHash = required(tokens.hash(p.browserProof)),
        csrfHash =
          proof === "valid"
            ? required(tokens.hash(p.csrfToken))
            : tokens.create().hash;
      const currentHash =
        target === "target"
          ? session.hash
          : target === "other"
            ? other.hash
            : undefined;
      const decision = model.status(
        {
          browserHash,
          csrfHash,
          currentHash,
          now: time,
          targetExists: observed.targetExists,
        },
        true,
      );
      const saved = await store.end({
        id: p.operationId,
        browserHash,
        csrfHash,
        currentHash,
        decisionId: tokens.operationId(),
      });
      expect(saved.kind).toBe(decision === "prepared" ? "ended" : decision);
    },
  );
});

it("does not use a prepared redirect after the current client registration changes", async () => {
  const p = await operations().prepare.execute({
    requestOrigin: origin,
    sessionToken: session.value,
    parameters: {
      clientId: client.clientId,
      redirectUri: registration.postLogoutRedirectUris[0],
      state: undefined,
      hint: undefined,
    },
    browserProofs: {},
  });
  if (p.kind !== "prepared") {
    throw new Error("Missing fixture");
  }
  const changed = required(
    OidcClientRegistration.create(issuer, {
      ...registration,
      resourceOrigin: "https://new.example.invalid",
      redirectUri: "https://new.example.invalid/oauth2/callback",
      postLogoutRedirectUris: [
        "https://new.example.invalid/bansho/logout/callback",
      ],
    }),
  );
  const nextProvider = new OidcProviderService(
    {
      load: (): Promise<LoadOidcProviderSettingsResult> =>
        Promise.resolve({
          kind: "configured",
          issuer,
          registry: required(
            OidcClientRegistry.create(issuer, [changed], true, (value) =>
              registrationDigest("sha256").update(value).digest("hex"),
            ),
          ),
          publicKeys: [publicKey],
        }),
    },
    "complete",
  );
  const service = new GeneralLogoutService(
    operations().store,
    tokens,
    crypto,
    nextProvider,
    clients,
    true,
  );
  expect(
    (await new EndGeneralLogoutUseCase(service).execute(ending(p))).kind,
  ).toBe("invalid-request");
  expect(await count("general_session")).toBe(2);
});

it("rejects mixed RP proofs, access tokens, hints and callbacks without ending either session", async () => {
  const otherSecret = tokens.create(),
    secondOrigin = "https://another.example.invalid",
    uri = secondOrigin + "/bansho/logout/callback";
  const second = required(
    OidcClientRegistration.create(issuer, {
      clientId: "second",
      clientSecretHash: otherSecret.hash,
      displayName: "Other",
      resourceOrigin: secondOrigin,
      resourceAudience: "other-resource",
      redirectUri: secondOrigin + "/oauth2/callback",
      postLogoutRedirectUris: [uri],
    }),
  );
  const service = new GeneralLogoutService(
    operations().store,
    tokens,
    crypto,
    provider([second, client]),
    clients,
    true,
  );
  const prepare = new PrepareRpLogoutUseCase(service);
  const otherAuth = {
    requestOrigin: origin,
    clientId: second.clientId,
    clientSecret: otherSecret.value,
    accessToken: access.value,
  };
  expect(await prepare.execute(otherAuth)).toEqual({ kind: "invalid-request" });
  const rp = await prepare.execute({
    ...otherAuth,
    clientId: client.clientId,
    clientSecret: secret.value,
  });
  if (rp.kind !== "prepared") {
    throw new Error("Expected RP preparation");
  }
  const foreign = {
    ...otherAuth,
    operationId: rp.operationId,
    state: rp.state,
    browserProof: rp.browserProof,
  };
  expect(await new CheckRpLogoutUseCase(service).execute(foreign)).toEqual({
    kind: "invalid-request",
  });
  expect(await new CompleteRpLogoutUseCase(service).execute(foreign)).toEqual({
    kind: "invalid-request",
  });
  const input = {
    requestOrigin: origin,
    sessionToken: session.value,
    browserProofs: {},
  };
  const hint = await signHint({ aud: "second" });
  for (const parameters of [
    {
      clientId: client.clientId,
      redirectUri: uri,
      hint: undefined,
      state: undefined,
    },
    {
      clientId: client.clientId,
      redirectUri: undefined,
      hint,
      state: undefined,
    },
    {
      clientId: undefined,
      redirectUri: uri,
      hint: await signHint({ aud: ["second", client.clientId], azp: "second" }),
      state: undefined,
    },
    {
      clientId: second.clientId,
      redirectUri: uri,
      hint: undefined,
      state: rp.state,
    },
  ]) {
    expect((await service.prepare({ ...input, parameters })).kind).not.toBe(
      "prepared",
    );
  }
  expect(
    await service.prepare({
      ...input,
      parameters: {
        clientId: undefined,
        redirectUri: uri,
        state: undefined,
        hint,
      },
    }),
  ).toMatchObject({
    kind: "prepared",
    displayName: "Other",
    resourceOrigin: secondOrigin,
  });
  expect(await count("general_session")).toBe(2);
});
