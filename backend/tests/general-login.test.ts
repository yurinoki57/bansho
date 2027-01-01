import accessMigration from "../migrations/0017_app_access.sql?raw";
import appMigration from "../migrations/0019_app_authorization.sql?raw";
import sharedMigration from "../migrations/0020_browser_login.sql?raw";
import rpMigration from "../migrations/0021_rp_session.sql?raw";
const browserMigration = sharedMigration + rpMigration;
const grantMigration = appMigration + browserMigration;
import oidcTokenMigration from "../migrations/0009_oidc_token.sql?raw";
import loginReasonMigration from "../migrations/0010_general_login_reason.sql?raw";
import oidcAuthorizationMigration from "../migrations/0008_oidc_authorization.sql?raw";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { z } from "zod";
import m1 from "../migrations/0001_admin_account.sql?raw";
import m2 from "../migrations/0002_admin_login.sql?raw";
import m3 from "../migrations/0003_admin_action_token.sql?raw";
import m4 from "../migrations/0004_general_user.sql?raw";
import m5 from "../migrations/0005_admin_user_mutation_decision.sql?raw";
import m6 from "../migrations/0006_general_session.sql?raw";
import m7 from "../migrations/0007_general_login.sql?raw";
import { CryptoAuthTokens } from "../src/adapter/outbound/crypto/auth-tokens";
import { CryptoPasswordHasher } from "../src/adapter/outbound/crypto/password-hasher";
import { CryptoPasswordVerifier } from "../src/adapter/outbound/crypto/password-verifier";
import { GeneralSessionService } from "../src/application/services/general-session-service";
import { GeneralLoginPreparationService } from "../src/application/services/general-login-preparation-service";
import { D1GeneralSessionRepository } from "../src/adapter/outbound/d1/general-session-repository";
import { D1GeneralLoginUnitOfWork } from "../src/adapter/outbound/d1/general-login-unit-of-work";
import { LoginGeneralUserUseCase } from "../src/application/use_cases/general-auth/login-general-user";
import { postGeneralLogin } from "../src/adapter/inbound/http/user-login/post";
import {
  GeneralLoginRequest,
  GeneralLoginLimit,
  GeneralLoginCredential,
  decideGeneralLogin,
  GENERAL_LOGIN_POLICY,
} from "../src/domain/general-login";
import { GeneralUserId } from "../src/domain/general-user";
import { StoredCredential } from "../src/domain/credentials";
import type {
  PasswordVerifier,
  VerifyPasswordResult,
} from "../src/application/ports/outbound/password-verifier";
import type { LoginGeneralUserInput } from "../src/application/ports/inbound/login-general-user";
import type {
  GeneralLoginUnitOfWork,
  ConfirmGeneralLoginInput,
  GeneralLoginStorageProof,
} from "../src/application/ports/outbound/general-login-unit-of-work";
const origin = "https://localhost:8787",
  password = "fictional-general-password",
  userId = "22222222-2222-4222-8222-222222222222",
  base = 100_000_000;
const tokens = new CryptoAuthTokens();
let record: string;
function required<T>(value: T | undefined): T {
  if (value === undefined) {
    throw new Error("Invalid fictional fixture");
  }
  return value;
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
});
const fast: PasswordVerifier = {
  verify: (
    value: string,
    stored: string | undefined,
  ): Promise<VerifyPasswordResult> =>
    Promise.resolve({
      kind: "verified",
      matched: value === password && stored === record,
    }),
};
function login(
  now = base,
  verifier: PasswordVerifier = fast,
  batch?: (statements: D1PreparedStatement[]) => Promise<readonly D1Result[]>,
): LoginGeneralUserUseCase {
  return new LoginGeneralUserUseCase(
    new D1GeneralLoginUnitOfWork(env.DB, batch, now),
    verifier,
    tokens,
    new GeneralSessionService(
      new D1GeneralSessionRepository(env.DB, now),
      tokens,
    ),
  );
}
async function pending(
  name = "Fixture-USER",
  created = base,
  authorizationExpires = created + 600000,
): Promise<LoginGeneralUserInput> {
  const draft = new GeneralLoginPreparationService(tokens).prepare();
  await env.DB.prepare(
    "INSERT INTO general_login_request VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL)",
  )
    .bind(
      draft.request.hash,
      draft.browser.hash,
      draft.csrf.hash,
      tokens.operationId(),
      authorizationExpires,
      created,
      Math.min(created + 600000, authorizationExpires),
    )
    .run();
  return {
    userId: name,
    password,
    requestId: draft.request.value,
    csrfToken: draft.csrf.value,
    browserToken: draft.browser.value,
  };
}
function proof(input: LoginGeneralUserInput): GeneralLoginStorageProof {
  return {
    requestHash: required(tokens.hash(input.requestId)),
    browserHash: required(tokens.hash(input.browserToken)),
    csrfHash: required(tokens.hash(input.csrfToken)),
    userIdNormalised: input.userId.toLowerCase(),
  };
}
async function confirmation(
  input: LoginGeneralUserInput,
  matched = true,
  now = base,
): Promise<ConfirmGeneralLoginInput> {
  const snapshot = await new D1GeneralLoginUnitOfWork(
    env.DB,
    undefined,
    now,
  ).inspect(proof(input));
  if (snapshot.kind !== "ready") {
    throw new Error("Fixture snapshot unavailable");
  }
  const session = tokens.create();
  return {
    proof: proof(input),
    credential: snapshot.credential,
    matched,
    operationId: tokens.operationId(),
    session: { id: tokens.operationId(), tokenHash: session.hash },
  };
}
async function count(table: string): Promise<unknown> {
  return env.DB.prepare(`SELECT COUNT(*) AS count FROM ${table}`).first(
    "count",
  );
}
async function post(
  input: LoginGeneralUserInput,
  options: {
    readonly headers?: HeadersInit;
    readonly body?: string | Uint8Array;
    readonly method?: string;
    readonly url?: string;
  } = {},
): Promise<Response> {
  const headers = new Headers({
    Origin: origin,
    "Content-Type": "application/json",
    Cookie: `__Host-bansho_user_prelogin=${input.browserToken}`,
  });
  new Headers(options.headers).forEach((value, key) => {
    headers.set(key, value);
  });
  return postGeneralLogin(
    new Request(options.url ?? origin + "/api/user/login", {
      method: options.method ?? "POST",
      headers,
      ...(options.method === "GET"
        ? {}
        : {
            body:
              options.body ??
              JSON.stringify({
                userId: input.userId,
                password: input.password,
                requestId: input.requestId,
                csrfToken: input.csrfToken,
              }),
          }),
    }),
    origin,
    login(),
  );
}
describe("general login transaction", () => {
  it("verifies real scrypt, consumes once and creates only a hashed general session", async () => {
    const input = await pending();
    const result = await login(base, new CryptoPasswordVerifier()).execute(
      input,
    );
    expect(result.kind).toBe("authenticated");
    expect(await count("general_session")).toBe(1);
    expect(await count("admin_session")).toBe(0);
    if (result.kind === "authenticated") {
      const session = await env.DB.prepare(
        "SELECT * FROM general_session",
      ).first();
      expect(JSON.stringify(session)).not.toContain(result.sessionToken);
      expect(
        await new GeneralSessionService(
          new D1GeneralSessionRepository(env.DB, base + 1),
          tokens,
        ).check(result.sessionToken),
      ).toMatchObject({ kind: "authenticated", generalUserId: userId });
    }
    expect(await login().execute(input)).toEqual({ kind: "invalid-request" });
    expect(await count("general_session")).toBe(1);
    expect(await count("general_login_decision")).toBe(0);
  });
  it("uses the production SQLite clock and standard KDF without an override", async () => {
    const now = z
      .number()
      .int()
      .parse(
        await env.DB.prepare(
          "SELECT CAST(unixepoch('subsec')*1000 AS INTEGER) AS now",
        ).first("now"),
      );
    const input = await pending("fixture-user", now);
    const actual = new LoginGeneralUserUseCase(
      new D1GeneralLoginUnitOfWork(env.DB),
      new CryptoPasswordVerifier(),
      tokens,
      new GeneralSessionService(new D1GeneralSessionRepository(env.DB), tokens),
    );
    expect((await actual.execute(input)).kind).toBe("authenticated");
    const created = z
      .number()
      .int()
      .parse(
        await env.DB.prepare("SELECT created_at_ms FROM general_session").first(
          "created_at_ms",
        ),
      );
    expect(created).toBeGreaterThanOrEqual(now);
  });
  it("returns a general Cookie and a fixed continue URL without issuing an authorization code", async () => {
    const input = await pending();
    const response = await post(input);
    expect(response.status).toBe(200);
    expect(response.headers.get("Set-Cookie")).toMatch(
      /^__Host-bansho_user_session=[A-Za-z0-9_-]{43}; Secure; HttpOnly; SameSite=Lax; Path=\/; Max-Age=31536000$/u,
    );
    expect(response.headers.get("Set-Cookie")).not.toContain("admin");
    const result = z
      .object({ next: z.string() })
      .strict()
      .parse(await response.json());
    expect(result.next).toMatch(/^\/oidc\/continue\?request=[0-9a-f-]{36}$/u);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });
  it("rejects nonexistent identities with the same credential failure and dummy verifier input", async () => {
    let checked = false;
    const verifier: PasswordVerifier = {
      verify: (
        value: string,
        stored: string | undefined,
      ): Promise<VerifyPasswordResult> => {
        checked = true;
        expect(value).toBe(password);
        expect(stored).toBeUndefined();
        return Promise.resolve({ kind: "verified", matched: true });
      },
    };
    const input = await pending("unknown-user");
    expect(await login(base, verifier).execute(input)).toEqual({
      kind: "invalid-credentials",
    });
    expect(checked).toBe(true);
    expect(await count("general_session")).toBe(0);
    expect(await count("general_login_failure")).toBe(1);
    const real = await pending("other-unknown");
    expect(
      await login(base, new CryptoPasswordVerifier()).execute(real),
    ).toEqual({ kind: "invalid-credentials" });
  });
  it("locks on the fifth failure and never extends the lock or runs KDF while blocked", async () => {
    for (let i = 0; i < 5; i++) {
      const input = await pending();
      const result = await login().execute({
        ...input,
        password: "wrong-fictional-password",
      });
      expect(result.kind).toBe(i === 4 ? "limited" : "invalid-credentials");
    }
    const until = await env.DB.prepare(
      "SELECT blocked_until_ms FROM general_login_limit",
    ).first("blocked_until_ms");
    expect(until).toBe(base + 300000);
    const noKdf: PasswordVerifier = {
      verify: (): Promise<VerifyPasswordResult> => {
        throw new Error("Must not run blocked KDF");
      },
    };
    expect(await login(base + 1000, noKdf).execute(await pending())).toEqual({
      kind: "limited",
      retryAfter: 299,
    });
    expect(await count("general_login_failure")).toBe(5);
    expect(
      await env.DB.prepare(
        "SELECT blocked_until_ms FROM general_login_limit",
      ).first("blocked_until_ms"),
    ).toBe(until);
    expect(
      (
        await login(base + 300000).execute(
          await pending("fixture-user", base + 300000),
        )
      ).kind,
    ).toBe("authenticated");
    expect(await count("general_login_failure")).toBe(0);
    expect(await count("general_login_limit")).toBe(0);
  });
  it("uses the same lock semantics for nonexistent IDs and separates admin counters", async () => {
    for (let i = 0; i < 5; i++) {
      expect((await login().execute(await pending("unknown-user"))).kind).toBe(
        i === 4 ? "limited" : "invalid-credentials",
      );
    }
    expect(await count("general_login_failure")).toBe(5);
    expect(await count("admin_login_failure")).toBe(0);
    expect(await count("admin_login_limit")).toBe(0);
  });
  it.each([599999, 600000, 600001])(
    "checks the request deadline at offset %i",
    async (offset) => {
      const input = await pending();
      const result = await login(base + offset).execute(input);
      expect(result.kind).toBe(
        offset < 600000 ? "authenticated" : "expired-request",
      );
    },
  );
  it("does not disclose expiry to a different browser/CSRF or consumed request", async () => {
    const input = await pending();
    for (const field of ["browserToken", "csrfToken"] as const) {
      expect(
        await login(base + 600000).execute({
          ...input,
          [field]: tokens.create().value,
        }),
      ).toEqual({ kind: "invalid-request" });
    }
    const original = login(base);
    expect((await original.execute(input)).kind).toBe("authenticated");
    expect(await login(base + 600000).execute(input)).toEqual({
      kind: "invalid-request",
    });
  });
  it("detects expiry after credential verification in the final D1 transaction", async () => {
    const input = await pending();
    const early = new D1GeneralLoginUnitOfWork(env.DB, undefined, base),
      late = new D1GeneralLoginUnitOfWork(env.DB, undefined, base + 600000);
    const usecase = new LoginGeneralUserUseCase(
      {
        inspect: (proof): ReturnType<GeneralLoginUnitOfWork["inspect"]> =>
          early.inspect(proof),
        confirm: (value): ReturnType<GeneralLoginUnitOfWork["confirm"]> =>
          late.confirm(value),
      },
      new CryptoPasswordVerifier(),
      tokens,
      new GeneralSessionService(new D1GeneralSessionRepository(env.DB), tokens),
    );
    expect(await usecase.execute(input)).toEqual({ kind: "expired-request" });
    expect(await count("general_session")).toBe(0);
    expect(await count("general_login_failure")).toBe(0);
  });
  it("uses the authorization request's earlier deadline", async () => {
    const input = await pending("fixture-user", base, base + 1000);
    expect(await login(base + 1000).execute(input)).toEqual({
      kind: "expired-request",
    });
    expect(await count("general_login_failure")).toBe(0);
  });
  it.each(["consumed_at_ms", "revoked_at_ms"] as const)(
    "rejects a %s request before KDF",
    async (field) => {
      const input = await pending();
      await env.DB.prepare(
        `UPDATE general_login_request SET ${field}=? WHERE request_hash=?`,
      )
        .bind(base, proof(input).requestHash)
        .run();
      const noKdf: PasswordVerifier = {
        verify: (): Promise<VerifyPasswordResult> => {
          throw new Error("Must not run invalid-request KDF");
        },
      };
      expect(await login(base, noKdf).execute(input)).toEqual({
        kind: "invalid-request",
      });
      expect(await count("general_login_failure")).toBe(0);
    },
  );
  it.each(["requestId", "csrfToken", "browserToken"] as const)(
    "rejects a different %s without counting a failure",
    async (field) => {
      const input = await pending();
      expect(
        await login().execute({ ...input, [field]: tokens.create().value }),
      ).toEqual({ kind: "invalid-request" });
      expect(await count("general_login_failure")).toBe(0);
    },
  );
  it("fails closed on time reversal in the request or failure state", async () => {
    const input = await pending();
    expect(await login(base - 1).execute(input)).toEqual({
      kind: "unavailable",
    });
    await env.DB.prepare(
      "INSERT INTO general_login_failure VALUES ('future','fixture-user',?)",
    )
      .bind(base + 1)
      .run();
    expect(await login().execute(input)).toEqual({ kind: "unavailable" });
    expect(await count("general_session")).toBe(0);
  });
  it.each([
    "DELETE FROM general_user",
    "UPDATE general_user SET password_record='{}'",
    "UPDATE general_user SET user_id_normalised='edited-user'",
  ])("rechecks identity after KDF: %s", async (sql) => {
    const input = await pending();
    const changed: PasswordVerifier = {
      verify: async (): Promise<VerifyPasswordResult> => {
        await env.DB.prepare(sql).run();
        return { kind: "verified", matched: true };
      },
    };
    expect(await login(base, changed).execute(input)).toEqual({
      kind: "unavailable",
    });
    expect(await count("general_session")).toBe(0);
    expect(await count("general_login_failure")).toBe(0);
  });
  it("detects an account appearing after a dummy verification", async () => {
    const input = await pending("new-user");
    const changed: PasswordVerifier = {
      verify: async (): Promise<VerifyPasswordResult> => {
        await env.DB.prepare(
          "INSERT INTO general_user(internal_id,user_id_normalised,display_name,password_record,version,created_at_ms) VALUES (?, 'new-user', 'fictional', ?, 1, 0)",
        )
          .bind(tokens.operationId(), record)
          .run();
        return { kind: "verified", matched: false };
      },
    };
    expect(await login(base, changed).execute(input)).toEqual({
      kind: "unavailable",
    });
    expect(await count("general_login_failure")).toBe(0);
  });
  it("停止中の認証を拒否し、停止と解除を挟んだ古い確認でも親を発行しない", async () => {
    const input = await pending();
    const unit = new D1GeneralLoginUnitOfWork(env.DB, undefined, base);
    const stale = await confirmation(input);
    await env.DB.prepare(
      "UPDATE general_user SET suspended=1,version=version+1",
    ).run();
    expect((await login(base).execute(input)).kind).toBe("invalid-credentials");
    await env.DB.prepare(
      "UPDATE general_user SET suspended=0,version=version+1",
    ).run();
    expect((await unit.confirm(stale)).kind).toBe("unavailable");
    expect(await count("general_session")).toBe(0);
  });
  it("allows one successful confirmation for parallel submissions", async () => {
    const input = await pending();
    const a = await confirmation(input),
      b = await confirmation(input);
    const unit = new D1GeneralLoginUnitOfWork(env.DB, undefined, base);
    const results = await Promise.all([unit.confirm(a), unit.confirm(b)]);
    expect(results.map((result) => result.kind).sort()).toEqual([
      "confirmed",
      "invalid-request",
    ]);
    expect(await count("general_session")).toBe(1);
  });
  it("serializes parallel failures without extending the fifth-attempt lock", async () => {
    const input = await pending();
    const inputs: ConfirmGeneralLoginInput[] = [];
    for (let i = 0; i < 6; i++) {
      inputs.push(await confirmation(input, false));
    }
    const unit = new D1GeneralLoginUnitOfWork(env.DB, undefined, base);
    const results = await Promise.all(
      inputs.map((value) => unit.confirm(value)),
    );
    expect(
      results.filter((value) => value.kind === "invalid-credentials"),
    ).toHaveLength(4);
    expect(results.filter((value) => value.kind === "limited")).toHaveLength(2);
    expect(await count("general_login_failure")).toBe(5);
    expect(
      await env.DB.prepare(
        "SELECT blocked_until_ms FROM general_login_limit",
      ).first("blocked_until_ms"),
    ).toBe(base + 300000);
  });
  it.each([
    "CREATE TRIGGER ignore_request BEFORE UPDATE ON general_login_request BEGIN SELECT RAISE(IGNORE); END",
    "CREATE TRIGGER ignore_session BEFORE INSERT ON general_session BEGIN SELECT RAISE(IGNORE); END",
    "CREATE TRIGGER ignore_reset BEFORE DELETE ON general_login_failure BEGIN SELECT RAISE(IGNORE); END",
    "CREATE TRIGGER ignore_limit_reset BEFORE DELETE ON general_login_limit BEGIN SELECT RAISE(IGNORE); END",
  ])("rolls back a zero-row critical write: %s", async (sql) => {
    const input = await pending();
    await env.DB.prepare(
      "INSERT INTO general_login_failure VALUES ('prior','fixture-user',?)",
    )
      .bind(base - 1)
      .run();
    await env.DB.prepare(
      "INSERT INTO general_login_limit VALUES ('fixture-user',?)",
    )
      .bind(base - 1)
      .run();
    await env.DB.prepare(sql).run();
    const response = await post(input);
    expect(response.status).toBe(503);
    expect(response.headers.get("Set-Cookie")).toBeNull();
    expect(await count("general_login_failure")).toBe(1);
    expect(await count("general_login_limit")).toBe(1);
    expect(await count("general_session")).toBe(0);
    expect(
      await env.DB.prepare(
        "SELECT consumed_at_ms FROM general_login_request",
      ).first("consumed_at_ms"),
    ).toBeNull();
  });
  it("cannot suppress failure counting with an ignored insert", async () => {
    const input = await pending();
    await env.DB.prepare(
      "CREATE TRIGGER ignore_failure BEFORE INSERT ON general_login_failure BEGIN SELECT RAISE(IGNORE); END",
    ).run();
    expect(
      await login().execute({ ...input, password: "wrong-fictional-password" }),
    ).toEqual({ kind: "unavailable" });
    expect(await count("general_login_failure")).toBe(0);
  });
  it("rolls back the fifth failure if its lock cannot be persisted", async () => {
    const input = await pending();
    for (let i = 0; i < 4; i++) {
      await env.DB.prepare(
        "INSERT INTO general_login_failure VALUES (?, 'fixture-user', ?)",
      )
        .bind(tokens.operationId(), base - 1)
        .run();
    }
    await env.DB.prepare(
      "CREATE TRIGGER ignore_lock BEFORE INSERT ON general_login_limit BEGIN SELECT RAISE(IGNORE); END",
    ).run();
    expect(
      await login().execute({ ...input, password: "wrong-fictional-password" }),
    ).toEqual({ kind: "unavailable" });
    expect(await count("general_login_failure")).toBe(4);
    expect(await count("general_login_limit")).toBe(0);
  });
  it("never retries a successful batch with a lost response or returns its Cookie", async () => {
    const input = await pending();
    let batches = 0;
    const lost = login(
      base,
      fast,
      async (statements): Promise<readonly D1Result[]> => {
        batches++;
        await env.DB.batch(statements);
        throw new Error("fictional response loss");
      },
    );
    expect(await lost.execute(input)).toEqual({ kind: "unavailable" });
    expect(batches).toBe(1);
    expect(await count("general_session")).toBe(1);
    expect(await login().execute(input)).toEqual({ kind: "invalid-request" });
    expect(await count("general_session")).toBe(1);
  });
  it("does not count input, KDF or storage failures", async () => {
    const input = await pending();
    expect(await login().execute({ ...input, password: "short" })).toEqual({
      kind: "invalid-input",
    });
    const failed: PasswordVerifier = {
      verify: (): Promise<VerifyPasswordResult> =>
        Promise.resolve({ kind: "unavailable" }),
    };
    expect(await login(base, failed).execute(input)).toEqual({
      kind: "unavailable",
    });
    expect(await count("general_login_failure")).toBe(0);
    await env.DB.prepare("DROP TABLE general_login_decision").run();
    expect(await login().execute(input)).toEqual({ kind: "unavailable" });
    expect(await count("general_session")).toBe(0);
    expect(await count("general_login_failure")).toBe(0);
  });
});
describe("HTTP boundary", () => {
  it.each([
    { Origin: "https://other.example.test" },
    { Origin: origin + "/" },
    { Origin: "null" },
    { "Sec-Fetch-Site": "cross-site" },
    { Cookie: "__Host-bansho_admin_login=fictional" },
    { Cookie: "__Host-bansho_user_prelogin=x; __Host-bansho_user_prelogin=y" },
    {
      Cookie:
        "__Host-bansho_user_prelogin=x; __Host-bansho_user_session=a; __Host-bansho_user_session=b",
    },
  ])("rejects origin or Cookie mismatch %#", async (headers) => {
    expect((await post(await pending(), { headers })).status).toBe(403);
    expect(await count("general_login_failure")).toBe(0);
  });
  it.each([
    "{}",
    "[]",
    "null",
    '{"userId":1}',
    '{"userId":"first","userId":"last"}',
  ])("rejects malformed/unknown/duplicate JSON %#", async (body) => {
    expect((await post(await pending(), { body })).status).toBe(400);
    expect(await count("general_login_failure")).toBe(0);
  });
  it("rejects unexpected fields, escaped duplicate keys, invalid UTF-8 and oversized bodies", async () => {
    const input = await pending(),
      value = {
        userId: input.userId,
        password: input.password,
        requestId: input.requestId,
        csrfToken: input.csrfToken,
      };
    expect(
      (
        await post(input, {
          body: JSON.stringify({
            ...value,
            next: "https://unknown.example.test",
          }),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await post(input, {
          body: '{"\\u0075serId":"other",' + JSON.stringify(value).slice(1),
        })
      ).status,
    ).toBe(400);
    expect((await post(input, { body: new Uint8Array([0xff]) })).status).toBe(
      400,
    );
    expect((await post(input, { body: " ".repeat(16385) })).status).toBe(413);
    expect(
      (await post(input, { headers: { "Content-Type": "text/plain" } })).status,
    ).toBe(415);
    expect((await post(input, { method: "GET" })).status).toBe(405);
    expect(await count("general_login_failure")).toBe(0);
  });
  it("preserves password whitespace and Unicode without normalization", async () => {
    const exact = "  Fictional-ぱすわーど😀  ";
    const hashed = await new CryptoPasswordHasher().hash(exact);
    if (hashed.kind !== "hashed") {
      throw new Error("Fixture KDF unavailable");
    }
    await env.DB.prepare("UPDATE general_user SET password_record=?")
      .bind(hashed.record)
      .run();
    const input = await pending();
    expect(
      (
        await login(base, new CryptoPasswordVerifier()).execute({
          ...input,
          password: exact,
        })
      ).kind,
    ).toBe("authenticated");
    const other = await pending();
    expect(
      await login(base, new CryptoPasswordVerifier()).execute({
        ...other,
        password: exact.trim(),
      }),
    ).toEqual({ kind: "invalid-credentials" });
  });
});
describe("Domain/SQL decisions", () => {
  it("refuses a blocking deadline that cannot be represented safely", () => {
    const now = Number.MAX_SAFE_INTEGER - 1;
    const input = {
      requestHash: "a".repeat(64),
      browserHash: "b".repeat(64),
      csrfHash: "c".repeat(64),
    };
    const request = required(
      GeneralLoginRequest.restore({
        ...input,
        authorizationRequestId: tokens.operationId(),
        authorizationExpiresAt: Number.MAX_SAFE_INTEGER,
        createdAt: now - 100,
        expiresAt: Number.MAX_SAFE_INTEGER,
        consumedAt: null,
        revokedAt: null,
      }),
    );
    const limit = required(
      GeneralLoginLimit.restore([now - 1, now - 2, now - 3, now - 4], 0),
    );
    const user = new GeneralLoginCredential(
      required(GeneralUserId.restore(userId)),
      StoredCredential.restore(record),
    );
    expect(
      decideGeneralLogin(
        { request, proof: input, limit, now },
        user,
        user,
        false,
      ),
    ).toEqual({ kind: "unavailable" });
  });

  it.each([0, 1, 3, 4])(
    "matches failed-attempt counting with %i earlier failures",
    async (failures) => {
      const input = await pending(),
        storage = proof(input);
      for (let i = 0; i < failures; i++) {
        await env.DB.prepare(
          "INSERT INTO general_login_failure VALUES (?, 'fixture-user', ?)",
        )
          .bind(tokens.operationId(), base - i)
          .run();
      }
      const unit = new D1GeneralLoginUnitOfWork(env.DB, undefined, base),
        snapshot = await unit.inspect(storage);
      if (snapshot.kind !== "ready") {
        throw new Error("Missing fixture snapshot");
      }
      const user = new GeneralLoginCredential(
        required(GeneralUserId.restore(userId)),
        StoredCredential.restore(record),
      );
      const model = decideGeneralLogin(
        {
          request: GeneralLoginRequest.restore(required(snapshot.request)),
          proof: storage,
          limit: required(
            GeneralLoginLimit.restore(snapshot.failedAt, snapshot.blockedUntil),
          ),
          now: base,
        },
        user,
        user,
        false,
      );
      const result = await unit.confirm(await confirmation(input, false));
      expect(result.kind).toBe(model.kind);
      expect(await count("general_login_failure")).toBe(failures + 1);
      expect(GENERAL_LOGIN_POLICY.failureThreshold).toBe(5);
    },
  );
});
