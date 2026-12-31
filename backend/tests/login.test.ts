import { beforeEach, describe, expect, it, vi } from "vitest";
import { env, exports } from "cloudflare:workers";
import accountMigration from "../migrations/0001_admin_account.sql?raw";
import loginMigration from "../migrations/0002_admin_login.sql?raw";
import { CryptoAuthTokens } from "../src/adapter/outbound/crypto/auth-tokens";
import { CryptoPasswordHasher } from "../src/adapter/outbound/crypto/password-hasher";
import { CryptoPasswordVerifier } from "../src/adapter/outbound/crypto/password-verifier";
import { D1LoginUnitOfWork } from "../src/adapter/outbound/d1/login-unit-of-work";
import { D1AdminBootstrapRepository } from "../src/adapter/outbound/d1/admin-bootstrap-repository";
import { LoginAdminUseCase } from "../src/application/use_cases/admin-auth/login-admin";
import type { LoginUnitOfWork } from "../src/application/ports/outbound/login-unit-of-work";
import type { PasswordVerifier } from "../src/application/ports/outbound/password-verifier";
import type { ConfirmLoginInput } from "../src/application/ports/outbound/login-unit-of-work";
import type { LoginAdminInput } from "../src/application/ports/inbound/login-admin";

const origin = "https://localhost:8787";
const password = "fictional-login-password";
const tokens = new CryptoAuthTokens();

async function migrate(): Promise<void> {
  for (const name of [
    "auth_decision",
    "admin_login_limit",
    "admin_login_failure",
    "admin_login_request",
    "admin_session",
    "admin_account",
  ]) {
    await env.DB.prepare(`DROP TABLE IF EXISTS ${name}`).run();
  }
  for (const sql of (accountMigration + loginMigration)
    .split(";")
    .filter((value) => value.trim())) {
    await env.DB.prepare(sql).run();
  }
  const hashed = await new CryptoPasswordHasher().hash(password);
  if (hashed.kind !== "hashed") {
    throw new Error("Fixture KDF unavailable");
  }
  expect(
    await new D1AdminBootstrapRepository(env.DB).saveOnce({
      internalId: tokens.operationId(),
      operationId: tokens.operationId(),
      userIdNormalised: "fixture-admin",
      passwordRecord: hashed.record,
    }),
  ).toEqual({ kind: "created" });
}
async function pending(userId = "Fixture-ADMIN"): Promise<LoginAdminInput> {
  const request = tokens.create();
  const browser = tokens.create();
  const csrf = tokens.create();
  await env.DB.prepare(
    `INSERT INTO admin_login_request SELECT ?, ?, ?, now, now + 600000 FROM (SELECT CAST(unixepoch('subsec') * 1000 AS INTEGER) AS now)`,
  )
    .bind(request.hash, browser.hash, csrf.hash)
    .run();
  return {
    userId,
    password,
    requestId: request.value,
    csrfToken: csrf.value,
    browserToken: browser.value,
  };
}
function login(unitOfWork = new D1LoginUnitOfWork(env.DB)): LoginAdminUseCase {
  return new LoginAdminUseCase(
    unitOfWork,
    new CryptoPasswordVerifier(),
    tokens,
  );
}
async function confirmation(
  input: LoginAdminInput,
  matched: boolean,
): Promise<ConfirmLoginInput> {
  const requestHash = tokens.hash(input.requestId);
  const browserHash = tokens.hash(input.browserToken);
  const csrfHash = tokens.hash(input.csrfToken);
  if (!requestHash || !browserHash || !csrfHash) {
    throw new Error("Invalid fixture");
  }
  const proof = {
    requestHash,
    browserHash,
    csrfHash,
    userIdNormalised: input.userId.toLowerCase(),
  };
  const snapshot = await new D1LoginUnitOfWork(env.DB).inspect(proof);
  if (snapshot.kind !== "ready") {
    throw new Error("Fixture not ready");
  }
  return {
    proof,
    credential: snapshot.credential,
    matched,
    operationId: tokens.operationId(),
    sessionHash: tokens.create().hash,
  };
}
async function count(table: string): Promise<unknown> {
  return env.DB.prepare(`SELECT COUNT(*) AS count FROM ${table}`).first(
    "count",
  );
}
function post(
  input: LoginAdminInput,
  options: {
    readonly headers?: HeadersInit;
    readonly body?: string | Uint8Array;
    readonly url?: string;
    readonly method?: string;
  } = {},
): Promise<Response> {
  const headers = new Headers({
    Origin: origin,
    "Content-Type": "application/json",
    Cookie: `__Host-bansho_admin_login=${input.browserToken}`,
  });
  new Headers(options.headers).forEach((value, key) => {
    headers.set(key, value);
  });
  return exports.default.fetch(options.url ?? `${origin}/api/admin/login`, {
    method: options.method ?? "POST",
    headers,
    body:
      options.body ??
      JSON.stringify({
        userId: input.userId,
        password: input.password,
        requestId: input.requestId,
        csrfToken: input.csrfToken,
      }),
  });
}

beforeEach(migrate);

describe("login persistence and credentials", () => {
  it("issues a fresh session only after persistence and consumes exactly its request", async () => {
    const input = await pending();
    const other = await pending();
    const response = await post(input);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ next: "/admin" });
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const cookie = response.headers.get("Set-Cookie");
    expect(cookie).toMatch(
      /^__Host-bansho_admin_session=[A-Za-z0-9_-]{43}; Secure; HttpOnly; SameSite=Lax; Path=\/; Max-Age=43200$/u,
    );
    expect(cookie).not.toContain(input.browserToken);
    const row = await env.DB.prepare(
      "SELECT token_hash, absolute_expires_at_ms - created_at_ms AS duration, last_used_at_ms - created_at_ms AS idle FROM admin_session",
    ).first();
    expect(row).toEqual({
      token_hash: tokens.hash(
        cookie?.split(";")[0]?.slice("__Host-bansho_admin_session=".length) ??
          "",
      ),
      duration: 43200000,
      idle: 0,
    });
    expect(await count("auth_decision")).toBe(0);
    expect(await post(input).then((value) => value.status)).toBe(403);
    expect((await login().execute(other)).kind).toBe("authenticated");
    expect(await count("admin_session")).toBe(2);
  });
  it("uses the same rejection for nonexistent ID and mismatching password", async () => {
    const existing = await pending();
    const missing = await pending("Missing-Admin");
    for (const input of [existing, missing]) {
      const response = await post({
        ...input,
        password: "fictional-wrong-password",
      });
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({
        error: { code: "INVALID_CREDENTIALS" },
      });
      expect(response.headers.get("Set-Cookie")).toBeNull();
    }
    expect(await count("admin_session")).toBe(0);
    expect(await count("admin_login_request")).toBe(2);
    expect(await count("admin_login_failure")).toBe(2);
  });
  it("blocks the fifth failure, preserves its deadline, and resets failures on later success", async () => {
    const input = await pending();
    for (let index = 0; index < 4; index++) {
      expect(
        (
          await login().execute({
            ...input,
            password: "fictional-wrong-password",
          })
        ).kind,
      ).toBe("invalid-credentials");
    }
    const fifth = await post({
      ...input,
      password: "fictional-wrong-password",
    });
    expect(fifth.status).toBe(429);
    expect(fifth.headers.get("Retry-After")).toBe("300");
    const blocked = await env.DB.prepare(
      "SELECT blocked_until_ms FROM admin_login_limit",
    ).first();
    expect((await login().execute(input)).kind).toBe("limited");
    expect(
      await env.DB.prepare(
        "SELECT blocked_until_ms FROM admin_login_limit",
      ).first(),
    ).toEqual(blocked);
    expect(await count("admin_login_failure")).toBe(5);
    await env.DB.prepare(
      "UPDATE admin_login_limit SET blocked_until_ms = 0",
    ).run();
    expect((await login().execute(input)).kind).toBe("authenticated");
    expect(await count("admin_login_failure")).toBe(0);
    expect(await count("admin_login_limit")).toBe(0);
  });
  it("serialises concurrent successes for the same request", async () => {
    const input = await pending();
    const first = await confirmation(input, true);
    const second = {
      ...first,
      operationId: tokens.operationId(),
      sessionHash: tokens.create().hash,
    };
    const unit = new D1LoginUnitOfWork(env.DB);
    const results = await Promise.all([
      unit.confirm(first),
      unit.confirm(second),
    ]);
    expect(results.map((value) => value.kind).sort()).toEqual([
      "confirmed",
      "invalid-request",
    ]);
    expect(await count("admin_session")).toBe(1);
    expect(await count("auth_decision")).toBe(0);
  });
  it("rechecks the latest failure count and limit across distinct concurrent requests", async () => {
    const inputs = await Promise.all(
      Array.from({ length: 6 }, () => pending("missing-admin")),
    );
    const confirmations = await Promise.all(
      inputs.map((input) => confirmation(input, false)),
    );
    const unit = new D1LoginUnitOfWork(env.DB);
    const results = await Promise.all(
      confirmations.map((input) => unit.confirm(input)),
    );
    expect(
      results.filter((value) => value.kind === "invalid-credentials"),
    ).toHaveLength(4);
    expect(results.filter((value) => value.kind === "limited")).toHaveLength(2);
    expect(await count("admin_login_failure")).toBe(5);
    expect(await count("admin_session")).toBe(0);
  });
  it("rechecks credential identity and request validity after KDF", async () => {
    const input = await pending();
    const prepared = await confirmation(input, true);
    await env.DB.prepare("UPDATE admin_account SET password_record = ?")
      .bind('{"changed":true}')
      .run();
    expect(await new D1LoginUnitOfWork(env.DB).confirm(prepared)).toEqual({
      kind: "unavailable",
    });
    expect(await count("admin_login_failure")).toBe(0);
    await env.DB.prepare("DELETE FROM admin_login_request").run();
    expect(
      await new D1LoginUnitOfWork(env.DB).confirm({
        ...prepared,
        operationId: tokens.operationId(),
      }),
    ).toEqual({ kind: "invalid-request" });
  });
  it("rolls back all state on session INSERT failure", async () => {
    const input = await pending();
    await env.DB.prepare(
      "CREATE TRIGGER reject_session BEFORE INSERT ON admin_session BEGIN SELECT RAISE(ABORT, 'fixture storage failure'); END",
    ).run();
    expect((await login().execute(input)).kind).toBe("unavailable");
    expect(await count("admin_session")).toBe(0);
    expect(await count("auth_decision")).toBe(0);
    expect(await count("admin_login_request")).toBe(1);
  });
  it("does not issue a token or repeat the batch when a committed response is lost", async () => {
    const input = await pending();
    const batch = vi.fn(async (statements: D1PreparedStatement[]) => {
      await env.DB.batch(statements);
      throw new Error("fixture response loss");
    });
    expect(
      await login(new D1LoginUnitOfWork(env.DB, batch)).execute(input),
    ).toEqual({ kind: "unavailable" });
    expect(batch).toHaveBeenCalledOnce();
    expect(await count("admin_session")).toBe(1);
    expect(await count("admin_login_request")).toBe(0);
  });
  it("rejects malformed stored KDF parameters without executing attacker-chosen work", async () => {
    await env.DB.prepare("UPDATE admin_account SET password_record = ?")
      .bind('{"version":1,"algorithm":"scrypt","N":1073741824}')
      .run();
    const response = await post(await pending());
    expect(response.status).toBe(503);
    expect(await response.text()).toBe('{"error":{"code":"AUTH_UNAVAILABLE"}}');
    expect(await count("admin_login_failure")).toBe(0);
  });
  it("returns unavailable on KDF contention without queuing", async () => {
    const hasher = new CryptoPasswordHasher();
    const pendingHash = hasher.hash(password);
    expect(
      await new CryptoPasswordVerifier().verify(password, undefined),
    ).toEqual({ kind: "unavailable" });
    await pendingHash;
  });
});

describe("HTTP request boundary", () => {
  it.each([
    [{ Origin: "https://other.example" }, 403],
    [{ Origin: "null" }, 403],
    [{ Origin: "" }, 403],
    [{ Origin: `${origin}, ${origin}` }, 403],
    [{ "Sec-Fetch-Site": "cross-site" }, 403],
    [{ "Content-Type": "text/plain" }, 415],
    [{ "Content-Type": "application/json; charset=latin1" }, 415],
    [{ Cookie: "" }, 403],
    [
      {
        Cookie:
          "__Host-bansho_admin_session=fictional; __Host-bansho_admin_session=fictional",
      },
      403,
    ],
    [
      {
        Cookie:
          "__Host-bansho_admin_login=fictional; __Host-bansho_admin_login=fictional",
      },
      403,
    ],
  ] as const)("rejects invalid request headers %j", async (headers, status) => {
    const response = await post(await pending(), { headers });
    expect(response.status).toBe(status);
    expect(response.headers.get("Set-Cookie")).toBeNull();
    expect(await count("admin_session")).toBe(0);
    expect(await count("admin_login_failure")).toBe(0);
  });
  it("rejects unknown fields, invalid JSON, invalid UTF-8 and actual body overflow", async () => {
    const input = await pending();
    for (const body of [
      '{"userId":',
      JSON.stringify({ ...input, next: "/elsewhere" }),
      new Uint8Array([0xff]),
    ]) {
      const response = await post(input, { body });
      expect(response.status).toBe(400);
      expect(response.headers.get("Set-Cookie")).toBeNull();
    }
    expect((await post(input, { body: " ".repeat(4097) })).status).toBe(413);
    expect(await count("admin_login_failure")).toBe(0);
  });
  it("returns field errors and validates all request tokens canonically", async () => {
    const input = await pending();
    const response = await post({ ...input, userId: "", password: "short" });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: {
        code: "INVALID_INPUT",
        fields: { userId: "required", password: "format" },
      },
    });
    for (const field of ["requestId", "csrfToken", "browserToken"] as const) {
      expect(
        (await post({ ...input, [field]: input[field] + "=" })).status,
      ).toBe(403);
    }
    expect(await count("admin_login_failure")).toBe(0);
  });
  it("does not accept another browser, expired request, or a backwards clock", async () => {
    const input = await pending();
    expect(
      (await post({ ...input, browserToken: tokens.create().value })).status,
    ).toBe(403);
    await env.DB.prepare(
      "UPDATE admin_login_request SET created_at_ms = created_at_ms - 600001, expires_at_ms = expires_at_ms - 600001",
    ).run();
    expect((await post(input)).status).toBe(403);
    await env.DB.prepare(
      "UPDATE admin_login_request SET created_at_ms = created_at_ms + 1200000, expires_at_ms = expires_at_ms + 1200000",
    ).run();
    expect((await post(input)).status).toBe(503);
  });
  it("parses duplicate JSON fields once and uses the final value", async () => {
    const input = await pending();
    const body =
      JSON.stringify({
        userId: input.userId,
        password: input.password,
        requestId: input.requestId,
        csrfToken: input.csrfToken,
      }).slice(0, -1) + ',"password":"fictional-wrong-password"}';
    expect((await post(input, { body })).status).toBe(401);
  });
  it("uses exact routing and never authenticates through another method or host", async () => {
    const input = await pending();
    expect((await post(input, { method: "PUT" })).status).toBe(405);
    const response = await exports.default.fetch(`${origin}/api/admin/login`, {
      method: "GET",
    });
    expect(response.status).toBe(405);
    expect(response.headers.get("Allow")).toBe("POST");
    expect(
      (await post(input, { method: "OPTIONS" })).headers.get(
        "Access-Control-Allow-Origin",
      ),
    ).toBeNull();
    expect(
      (await post(input, { url: `${origin}/api/admin/login/extra` })).status,
    ).toBe(404);
    expect(
      (await post(input, { url: "https://other.example/api/admin/login" }))
        .status,
    ).toBe(403);
  });
});

it("does not commit when the password verifier is unavailable", async () => {
  const input = await pending();
  const inspect = vi
    .fn<LoginUnitOfWork["inspect"]>()
    .mockImplementation((proof) =>
      Promise.resolve({
        kind: "ready",
        credential: undefined,
        now: 100,
        request: { ...proof, createdAt: 0, expiresAt: 600000 },
        failedAt: [],
        blockedUntil: 0,
      }),
    );
  const confirm = vi.fn<LoginUnitOfWork["confirm"]>();
  const verifier: PasswordVerifier = {
    verify: () => Promise.resolve({ kind: "unavailable" }),
  };
  expect(
    await new LoginAdminUseCase({ inspect, confirm }, verifier, tokens).execute(
      input,
    ),
  ).toEqual({ kind: "unavailable" });
  expect(confirm).not.toHaveBeenCalled();
});

it("does not authenticate a nonexistent account even if a verifier reports a match", async () => {
  const input = await pending("missing-admin");
  const verifier: PasswordVerifier = {
    verify: () => Promise.resolve({ kind: "verified", matched: true }),
  };
  expect(
    await new LoginAdminUseCase(
      new D1LoginUnitOfWork(env.DB),
      verifier,
      tokens,
    ).execute(input),
  ).toEqual({ kind: "invalid-credentials" });
  expect(await count("admin_session")).toBe(0);
});

it("returns a stable unavailable response when D1 cannot be queried", async () => {
  const input = await pending();
  await env.DB.prepare("DROP TABLE admin_login_request").run();
  const response = await post(input);
  expect(response.status).toBe(503);
  expect(response.headers.get("Set-Cookie")).toBeNull();
  expect(await response.json()).toEqual({
    error: { code: "AUTH_UNAVAILABLE" },
  });
});
