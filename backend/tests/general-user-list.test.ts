import { beforeEach, expect, it, vi } from "vitest";
import { env, exports } from "cloudflare:workers";
import accountMigration from "../migrations/0001_admin_account.sql?raw";
import loginMigration from "../migrations/0002_admin_login.sql?raw";
import actionMigration from "../migrations/0003_admin_action_token.sql?raw";
import userMigration from "../migrations/0004_general_user.sql?raw";
import { CryptoAuthTokens } from "../src/adapter/outbound/crypto/auth-tokens";
import { D1GeneralUserQueries } from "../src/adapter/outbound/d1/general-user-queries";
import { ListGeneralUsersUseCase } from "../src/application/use_cases/general-users/list-general-users";
import type { GeneralUserQueries } from "../src/application/ports/outbound/general-user-queries";
const origin = "https://localhost:8787";
const tokens = new CryptoAuthTokens();
const id = "11111111-1111-4111-8111-111111111111";
async function apply(source: string): Promise<void> {
  for (const sql of source.split(";").filter((s) => s.trim())) {
    await env.DB.prepare(sql).run();
  }
}
async function accountAndSession(): Promise<
  ReturnType<CryptoAuthTokens["create"]>
> {
  await env.DB.prepare(
    "INSERT INTO admin_account VALUES (1, ?, 'fixture-admin', '{}', ?, 0)",
  )
    .bind(id, tokens.operationId())
    .run();
  const token = tokens.create();
  await env.DB.prepare(
    "INSERT INTO admin_session SELECT ?, ?, now, now + 43200000, now FROM (SELECT CAST(unixepoch('subsec') * 1000 AS INTEGER) AS now)",
  )
    .bind(token.hash, id)
    .run();
  return token;
}
async function addUser(
  userId: string,
  displayName = "架空の利用者",
): Promise<string> {
  const userInternalId = tokens.operationId();
  await env.DB.prepare("INSERT INTO general_user VALUES (?, ?, ?, ?, 1, 0)")
    .bind(
      userInternalId,
      userId,
      displayName,
      '{"fictional":"credential-must-not-be-returned"}',
    )
    .run();
  return userInternalId;
}
async function list(
  token?: string,
  headers: Record<string, string> = {},
): Promise<Response> {
  return exports.default.fetch(origin + "/api/admin/users", {
    headers: {
      ...(token === undefined
        ? {}
        : { Cookie: `__Host-bansho_admin_session=${token}` }),
      ...headers,
    },
  });
}
beforeEach(async () => {
  for (const table of [
    "general_user",
    "admin_action_token",
    "auth_decision",
    "admin_login_limit",
    "admin_login_failure",
    "admin_login_request",
    "admin_session",
    "admin_account",
  ]) {
    await env.DB.prepare(`DROP TABLE IF EXISTS ${table}`).run();
  }
  await apply(accountMigration + loginMigration + actionMigration);
});
it("migrates an empty DB and an existing account/session without changing existing authentication", async () => {
  await apply(userMigration);
  expect(
    await env.DB.prepare("SELECT COUNT(*) AS count FROM general_user").first(
      "count",
    ),
  ).toBe(0);
  await env.DB.prepare("DROP TABLE general_user").run();
  const token = await accountAndSession();
  const account = (await env.DB.prepare("SELECT * FROM admin_account").all())
    .results;
  const session = (await env.DB.prepare("SELECT * FROM admin_session").all())
    .results;
  await apply(userMigration);
  expect(
    (await env.DB.prepare("SELECT * FROM admin_account").all()).results,
  ).toEqual(account);
  expect(
    (await env.DB.prepare("SELECT * FROM admin_session").all()).results,
  ).toEqual(session);
  const response = await list(token.value);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ users: [] });
  expect(
    (
      await exports.default.fetch(origin + "/api/admin/session", {
        headers: { Cookie: `__Host-bansho_admin_session=${token.value}` },
      })
    ).status,
  ).toBe(200);
});
it("returns only general-user public fields in ASCII ID order, including zero and Unicode display names", async () => {
  await apply(userMigration);
  const token = await accountAndSession();
  expect(await (await list(token.value)).json()).toEqual({ users: [] });
  const ids = new Map<string, string>();
  for (const userId of [
    "z-fixture",
    "fixture-admin",
    "_fixture",
    "0-fixture",
    "-fixture",
  ]) {
    ids.set(userId, await addUser(userId, "😀".repeat(100)));
  }
  const response = await list(token.value);
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(response.headers.get("Set-Cookie")).toBeNull();
  const text = await response.text();
  expect(JSON.parse(text)).toEqual({
    users: [
      "-fixture",
      "0-fixture",
      "_fixture",
      "fixture-admin",
      "z-fixture",
    ].map((userId) => ({
      id: ids.get(userId),
      userId,
      displayName: "😀".repeat(100),
      version: 1,
    })),
  });
  for (const secret of [
    "password_record",
    "credential-must-not-be-returned",
    token.hash,
    token.value,
  ]) {
    expect(text).not.toContain(secret);
  }
});
it("enforces identity, ID, version and JSON constraints independently of admin account IDs", async () => {
  await apply(userMigration);
  await accountAndSession();
  await addUser("fixture-admin");
  await expect(addUser("fixture-admin")).rejects.toThrow();
  await expect(addUser("Uppercase")).rejects.toThrow();
  await expect(addUser("xy")).rejects.toThrow();
  await expect(addUser("valid-id", "")).rejects.toThrow();
  await expect(addUser("valid-id", "x".repeat(101))).rejects.toThrow();
  for (const [field, value] of [
    ["version", 0],
    ["version", 9007199254740992],
    ["internal_id", "forged"],
    ["password_record", "invalid-json"],
  ] as const) {
    await expect(
      env.DB.prepare(`UPDATE general_user SET ${field} = ?`).bind(value).run(),
    ).rejects.toThrow();
  }
});
it("rejects missing, general, duplicate, expired and cross-origin credentials without a list", async () => {
  await apply(userMigration);
  const token = await accountAndSession();
  await addUser("fixture-user");
  for (const value of [undefined, "forged", tokens.create().value]) {
    const response = await list(value);
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      error: { code: "NOT_AUTHENTICATED" },
    });
  }
  expect(
    (
      await list(undefined, {
        Cookie: `__Host-bansho_user_session=${token.value}; kind=admin`,
      })
    ).status,
  ).toBe(401);
  expect(
    (
      await list(token.value, {
        Cookie: `__Host-bansho_admin_session=${token.value}; __Host-bansho_admin_session=${token.value}`,
      })
    ).status,
  ).toBe(403);
  expect(
    (await list(token.value, { "Sec-Fetch-Site": "cross-site" })).status,
  ).toBe(403);
  expect(
    (await exports.default.fetch("https://other.example/api/admin/users"))
      .status,
  ).toBe(403);
  await env.DB.prepare(
    "UPDATE admin_session SET created_at_ms=0,absolute_expires_at_ms=43200000,last_used_at_ms=0",
  ).run();
  const expired = await list(token.value);
  expect(expired.status).toBe(401);
  expect(await expired.json()).toEqual({ error: { code: "SESSION_EXPIRED" } });
});
it("does not treat missing storage as an empty list or expose SQL errors", async () => {
  const token = await accountAndSession();
  const response = await list(token.value);
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({
    error: { code: "AUTH_UNAVAILABLE" },
  });
  expect(await new D1GeneralUserQueries(env.DB).list()).toEqual({
    kind: "unavailable",
  });
});
it("does not call list storage before successful authentication", async () => {
  for (const kind of ["not-authenticated", "expired", "unavailable"] as const) {
    const queries: GeneralUserQueries = { list: vi.fn(), find: vi.fn() };
    const useCase = new ListGeneralUsersUseCase(
      {
        check: (): Promise<{ readonly kind: typeof kind }> =>
          Promise.resolve({ kind }),
      },
      queries,
    );
    expect(await useCase.execute({ sessionToken: undefined })).toEqual({
      kind,
    });
    expect(queries.list).not.toHaveBeenCalled();
  }
});
it("keeps exact path/method handling and does not expose incomplete operations", async () => {
  await apply(userMigration);
  const token = await accountAndSession();
  for (const method of ["PATCH", "DELETE"]) {
    const response = await exports.default.fetch(origin + "/api/admin/users", {
      method,
    });
    expect(response.status).toBe(405);
    expect(response.headers.get("Allow")).toBe("GET, POST");
  }
  for (const path of ["/api/admin/users/"]) {
    expect(
      (
        await exports.default.fetch(origin + path, {
          headers: { Cookie: `__Host-bansho_admin_session=${token.value}` },
        })
      ).status,
    ).toBe(404);
  }
});
