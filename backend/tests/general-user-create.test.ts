import { beforeEach, expect, it, vi } from "vitest";
import { env, exports } from "cloudflare:workers";
import { z } from "zod";
import accountMigration from "../migrations/0001_admin_account.sql?raw";
import loginMigration from "../migrations/0002_admin_login.sql?raw";
import actionMigration from "../migrations/0003_admin_action_token.sql?raw";
import userMigration from "../migrations/0004_general_user.sql?raw";
import mutationMigration from "../migrations/0005_admin_user_mutation_decision.sql?raw";
import { CryptoAuthTokens } from "../src/adapter/outbound/crypto/auth-tokens";
import { CryptoPasswordHasher } from "../src/adapter/outbound/crypto/password-hasher";
import { CryptoPasswordVerifier } from "../src/adapter/outbound/crypto/password-verifier";
import { D1AdminActionRepository } from "../src/adapter/outbound/d1/admin-action-repository";
import { D1GeneralUserCreateUnitOfWork } from "../src/adapter/outbound/d1/general-user-create-unit-of-work";
import { AdminActionService } from "../src/application/services/admin-action-service";
import { CreateGeneralUserUseCase } from "../src/application/use_cases/general-users/create-general-user";
import type { ConfirmGeneralUserCreateInput } from "../src/application/ports/outbound/general-user-create-unit-of-work";
import type {
  PasswordHasher,
  HashPasswordResult,
} from "../src/application/ports/outbound/password-hasher";
import {
  DisplayName,
  GeneralUser,
  GeneralUserId,
} from "../src/domain/general-user";
import {
  InputPassword,
  LoginId,
  StoredCredential,
} from "../src/domain/credentials";
import { AdminActionToken } from "../src/domain/admin-action-token";
import { AdminSession } from "../src/domain/auth-state";
const origin = "https://localhost:8787";
const tokens = new CryptoAuthTokens();
const adminId = "11111111-1111-4111-8111-111111111111";
const base = 100000000;
const password = "fictional-general-user-password";
let owner: ReturnType<CryptoAuthTokens["create"]>;
let action: ReturnType<CryptoAuthTokens["create"]>;
function required<T>(value: T | undefined): T {
  if (value === undefined) {
    throw new Error("Invalid fixture");
  }
  return value;
}
async function fixture(now = base): Promise<void> {
  owner = tokens.create();
  action = tokens.create();
  await env.DB.prepare(
    "INSERT INTO admin_account VALUES (1, ?, 'fixture-admin', '{}', ?, 0)",
  )
    .bind(adminId, tokens.operationId())
    .run();
  await env.DB.prepare("INSERT INTO admin_session VALUES (?, ?, ?, ?, ?)")
    .bind(owner.hash, adminId, now, now + 43200000, now)
    .run();
  await env.DB.prepare("INSERT INTO admin_action_token VALUES (?, ?, ?, ?)")
    .bind(action.hash, owner.hash, now, now + 600000)
    .run();
}
function candidate(userId = "fixture-user"): ConfirmGeneralUserCreateInput {
  return {
    operationId: tokens.operationId(),
    sessionHash: owner.hash,
    actionHash: action.hash,
    user: GeneralUser.create(
      required(GeneralUserId.restore(tokens.operationId())),
      required(LoginId.create(userId)),
      required(DisplayName.create(" 架空の利用者 😀 ")),
      StoredCredential.restore('{"fictional":"opaque"}'),
    ),
  };
}
function application(
  now = base + 1,
  hasher: PasswordHasher = new CryptoPasswordHasher("test-light-v1"),
): CreateGeneralUserUseCase {
  return new CreateGeneralUserUseCase(
    new AdminActionService(new D1AdminActionRepository(env.DB, now), tokens),
    hasher,
    tokens,
    new D1GeneralUserCreateUnitOfWork(env.DB, now),
  );
}
async function count(table: string): Promise<unknown> {
  return env.DB.prepare(`SELECT COUNT(*) AS count FROM ${table}`).first(
    "count",
  );
}
async function usage(): Promise<unknown> {
  return env.DB.prepare("SELECT last_used_at_ms FROM admin_session").first(
    "last_used_at_ms",
  );
}
async function now(): Promise<number> {
  const value: unknown = await env.DB.prepare(
    "SELECT CAST(unixepoch('subsec') * 1000 AS INTEGER) AS now",
  ).first("now");
  if (typeof value !== "number") {
    throw new Error("No clock");
  }
  return value;
}
async function post(
  body: BodyInit = JSON.stringify({
    userId: "Fixture-User",
    displayName: " 架空の利用者 ",
    password,
  }),
  headers: Record<string, string> = {},
): Promise<Response> {
  return exports.default.fetch(origin + "/api/admin/users", {
    method: "POST",
    body,
    headers: {
      Origin: origin,
      Cookie: `__Host-bansho_admin_session=${owner.value}`,
      "X-CSRF-Token": action.value,
      "Content-Type": "application/json",
      ...headers,
    },
  });
}
beforeEach(async () => {
  for (const table of [
    "admin_user_mutation_decision",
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
  for (const sql of (
    accountMigration +
    loginMigration +
    actionMigration +
    userMigration +
    mutationMigration
  )
    .split(";")
    .filter((v) => v.trim())) {
    await env.DB.prepare(sql).run();
  }
  await fixture();
});
it.each(
  [
    "",
    " ",
    "a\n",
    "a\t",
    "a\u0000",
    "a\u2028",
    "a\u2029",
    "a\ud800",
    "x".repeat(101),
  ].map((value) => ({ name: JSON.stringify(value), value })),
)("rejects display name boundary $name", ({ value }) => {
  expect(DisplayName.create(value)).toBeUndefined();
});
it("preserves display name Unicode and interior spaces while trimming only edges", () => {
  expect(DisplayName.create("\u3000 e\u0301  😀 \u00a0")?.value).toBe(
    "e\u0301  😀",
  );
  expect(DisplayName.create("😀".repeat(100))?.value).toBe("😀".repeat(100));
  expect(InputPassword.create(password)?.reveal()).toBe(password);
  expect(GeneralUserId.restore("forged")).toBeUndefined();
});
it("creates one user with hashed credential, consumes one token and touches only successful usage", async () => {
  const result = await application().execute({
    sessionToken: owner.value,
    csrfToken: action.value,
    userId: "Fixture-ADMIN",
    displayName: " 架空の利用者 😀 ",
    password,
  });
  expect(result.kind).toBe("created");
  if (result.kind !== "created") {
    throw new Error("Fixture creation failed");
  }
  expect(result.user.userId).toBe("fixture-admin");
  expect(result.user.displayName).toBe("架空の利用者 😀");
  expect(result.user.version).toBe(1);
  expect(await count("general_user")).toBe(1);
  expect(await count("admin_action_token")).toBe(0);
  expect(await usage()).toBe(base + 1);
  expect(await count("admin_user_mutation_decision")).toBe(0);
  const record: unknown = await env.DB.prepare(
    "SELECT password_record FROM general_user",
  ).first("password_record");
  expect(typeof record).toBe("string");
  if (typeof record !== "string") {
    throw new Error("Fixture record missing");
  }
  expect(record).not.toContain(password);
  expect(JSON.stringify(result)).not.toContain(record);
  expect(
    await new CryptoPasswordVerifier("test-light-v1").verify(password, record),
  ).toEqual({ kind: "verified", matched: true });
  expect(
    await new CryptoPasswordVerifier("test-light-v1").verify(
      password + "x",
      record,
    ),
  ).toEqual({ kind: "verified", matched: false });
});
it("permits only one concurrent success per token and rejects parallel duplicate IDs with independent tokens", async () => {
  const unit = new D1GeneralUserCreateUnitOfWork(env.DB, base + 1);
  const results = await Promise.all([
    unit.confirm(candidate("fixture-one")),
    unit.confirm(candidate("fixture-two")),
  ]);
  expect(results.map((v) => v.kind).sort()).toEqual([
    "created",
    "invalid-request",
  ]);
  expect(await count("general_user")).toBe(1);
  expect(await count("admin_user_mutation_decision")).toBe(0);
  const second = tokens.create();
  const third = tokens.create();
  for (const token of [second, third]) {
    await env.DB.prepare("INSERT INTO admin_action_token VALUES (?, ?, ?, ?)")
      .bind(token.hash, owner.hash, base, base + 600000)
      .run();
  }
  const duplicates = await Promise.all([
    unit.confirm({ ...candidate("same-id"), actionHash: second.hash }),
    unit.confirm({ ...candidate("same-id"), actionHash: third.hash }),
  ]);
  expect(duplicates.map((v) => v.kind).sort()).toEqual([
    "created",
    "user-id-conflict",
  ]);
  expect(await count("general_user")).toBe(2);
  expect(await count("admin_action_token")).toBe(1);
});
it("does not consume tokens or touch usage for duplicate ID, invalid input or KDF failure", async () => {
  const input = {
    sessionToken: owner.value,
    csrfToken: action.value,
    userId: "fixture-user",
    displayName: "架空",
    password,
  };
  const hasher: PasswordHasher = {
    hash: vi.fn<PasswordHasher["hash"]>(() =>
      Promise.resolve({ kind: "unavailable" }),
    ),
  };
  expect(
    await application(base + 1, hasher).execute({
      ...input,
      displayName: "\n",
    }),
  ).toEqual({ kind: "invalid-input" });
  expect(hasher.hash).not.toHaveBeenCalled();
  expect(await application(base + 1, hasher).execute(input)).toEqual({
    kind: "unavailable",
  });
  await env.DB.prepare(
    "INSERT INTO general_user VALUES (?, 'fixture-user', '架空', '{}', 1, 0)",
  )
    .bind(tokens.operationId())
    .run();
  expect(
    await new D1GeneralUserCreateUnitOfWork(env.DB, base + 1).confirm(
      candidate(),
    ),
  ).toEqual({ kind: "user-id-conflict" });
  expect(await count("admin_action_token")).toBe(1);
  expect(await usage()).toBe(base);
});
it.each([
  "expired-session",
  "expired-action",
  "consumed-action",
  "deleted-account",
] as const)(
  "rechecks %s after KDF without partial user creation",
  async (changed) => {
    const hasher: PasswordHasher = {
      hash: async (): Promise<HashPasswordResult> => {
        if (changed === "expired-session") {
          await env.DB.prepare(
            "UPDATE admin_session SET created_at_ms=0,absolute_expires_at_ms=43200000,last_used_at_ms=0",
          ).run();
        }
        if (changed === "expired-action") {
          await env.DB.prepare(
            "UPDATE admin_action_token SET created_at_ms=0,expires_at_ms=600000",
          ).run();
        }
        if (changed === "consumed-action") {
          await env.DB.prepare("DELETE FROM admin_action_token").run();
        }
        if (changed === "deleted-account") {
          await env.DB.prepare("DELETE FROM admin_account").run();
        }
        return { kind: "hashed", record: '{"fictional":"opaque"}' };
      },
    };
    const result = await application(base + 1, hasher).execute({
      sessionToken: owner.value,
      csrfToken: action.value,
      userId: "fixture-user",
      displayName: "架空",
      password,
    });
    expect(result.kind).toBe(
      changed === "expired-session"
        ? "expired"
        : changed === "deleted-account"
          ? "not-authenticated"
          : "invalid-request",
    );
    expect(await count("general_user")).toBe(0);
    expect(await count("admin_user_mutation_decision")).toBe(0);
  },
);
it.each(["insert", "consume", "touch"] as const)(
  "rolls back all state and reports unknown on %s failure",
  async (step) => {
    const target =
      step === "insert"
        ? "INSERT ON general_user"
        : step === "consume"
          ? "DELETE ON admin_action_token"
          : "UPDATE ON admin_session";
    await env.DB.prepare(
      `CREATE TRIGGER fictional_failure BEFORE ${target} BEGIN SELECT RAISE(ABORT,'fictional failure'); END`,
    ).run();
    expect(
      await new D1GeneralUserCreateUnitOfWork(env.DB, base + 1).confirm(
        candidate(),
      ),
    ).toEqual({ kind: "result-unknown" });
    expect(await count("general_user")).toBe(0);
    expect(await count("admin_action_token")).toBe(1);
    expect(await usage()).toBe(base);
    expect(await count("admin_user_mutation_decision")).toBe(0);
  },
);
it.each([-1, 0, 599999, 600000, 3600000])(
  "compares Domain preflight and SQL final authorization at %i",
  async (offset) => {
    const state = {
      tokenHash: owner.hash,
      adminId,
      createdAt: base,
      absoluteExpiresAt: base + 43200000,
      lastUsedAt: base,
    };
    const tokenState = {
      tokenHash: action.hash,
      sessionHash: owner.hash,
      createdAt: base,
      expiresAt: base + 600000,
    };
    const sessionStatus = AdminSession.restore(state)?.status(
      base + offset,
      true,
    );
    const actionStatus = AdminActionToken.restore(tokenState)?.status(
      owner.hash,
      base + offset,
    );
    const expected =
      sessionStatus === "unavailable"
        ? "unavailable"
        : sessionStatus === "expired"
          ? "expired"
          : actionStatus === "valid"
            ? "created"
            : "invalid-request";
    const result = await new D1GeneralUserCreateUnitOfWork(
      env.DB,
      base + offset,
    ).confirm(candidate());
    expect(result.kind).toBe(expected);
    expect(await count("general_user")).toBe(expected === "created" ? 1 : 0);
    expect(await usage()).toBe(expected === "created" ? base + offset : base);
  },
);
it("does not retry a mutation when its response is lost after a successful commit", async () => {
  const real = new D1GeneralUserCreateUnitOfWork(env.DB, base + 1);
  let calls = 0;
  const useCase = new CreateGeneralUserUseCase(
    new AdminActionService(
      new D1AdminActionRepository(env.DB, base + 1),
      tokens,
    ),
    new CryptoPasswordHasher("test-light-v1"),
    tokens,
    {
      confirm: async (input): Promise<{ readonly kind: "result-unknown" }> => {
        calls++;
        await real.confirm(input);
        return { kind: "result-unknown" };
      },
    },
  );
  expect(
    await useCase.execute({
      sessionToken: owner.value,
      csrfToken: action.value,
      userId: "fixture-user",
      displayName: "架空",
      password,
    }),
  ).toEqual({ kind: "result-unknown" });
  expect(calls).toBe(1);
  expect(await count("general_user")).toBe(1);
  expect(await count("admin_action_token")).toBe(0);
});
it("uses the real HTTP boundary and exposes the new user through the protected list", async () => {
  await env.DB.prepare("DELETE FROM admin_account").run();
  await fixture(await now());
  const response = await post();
  expect(response.status).toBe(201);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  const body: unknown = await response.json();
  const parsed = z
    .object({
      user: z
        .object({
          id: z.string(),
          userId: z.literal("fixture-user"),
          displayName: z.literal("架空の利用者"),
          version: z.literal(1),
        })
        .strict(),
    })
    .strict()
    .safeParse(body);
  expect(parsed.success).toBe(true);
  const list = await exports.default.fetch(origin + "/api/admin/users", {
    headers: { Cookie: `__Host-bansho_admin_session=${owner.value}` },
  });
  expect(await list.json()).toEqual({
    users: parsed.success ? [parsed.data.user] : [],
  });
  expect((await post()).status).toBe(403);
});
it("rejects HTTP input and source boundaries without consuming proof or touching usage", async () => {
  await env.DB.prepare("DELETE FROM admin_account").run();
  await fixture(await now());
  const before = await usage();
  for (const [body, headers, status] of [
    ["{}", {}, 400],
    ['{"userId":"valid","displayName":"a","password":"short"}', {}, 400],
    [
      JSON.stringify({
        userId: "valid-id",
        displayName: "架空",
        password,
        kind: "admin",
      }),
      {},
      400,
    ],
    [
      '{"userId":{},"displayName":"a","password":"fictional-password"}',
      {},
      400,
    ],
    ["x".repeat(4097), {}, 413],
    ["{}", { "Content-Type": "text/plain" }, 415],
    ["{}", { Origin: "null" }, 403],
    ["{}", { "Sec-Fetch-Site": "cross-site" }, 403],
  ] as const) {
    expect((await post(body, headers)).status).toBe(status);
  }
  const valid = JSON.stringify({
    userId: "fixture-user",
    displayName: "架空",
    password,
  });
  for (const headers of [
    { "X-CSRF-Token": "" },
    { "X-CSRF-Token": tokens.create().value },
    { Cookie: `__Host-bansho_user_session=${owner.value}` },
  ]) {
    expect([401, 403]).toContain((await post(valid, headers)).status);
  }
  expect((await post(new Uint8Array([0xff, 0xfe]))).status).toBe(400);
  expect(await count("general_user")).toBe(0);
  expect(await count("admin_action_token")).toBe(1);
  expect(await usage()).toBe(before);
});
it("uses the same last duplicate JSON key as the validated input", async () => {
  await env.DB.prepare("DELETE FROM admin_account").run();
  await fixture(await now());
  const response = await post(
    `{"userId":"bad id","userId":"fixture-user","displayName":"架空","password":${JSON.stringify(password)}}`,
  );
  expect(response.status).toBe(201);
});
