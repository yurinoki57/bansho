import { beforeEach, expect, it, vi } from "vitest";
import { env, exports } from "cloudflare:workers";
import { z } from "zod";
import accountMigration from "../migrations/0001_admin_account.sql?raw";
import loginMigration from "../migrations/0002_admin_login.sql?raw";
import actionMigration from "../migrations/0003_admin_action_token.sql?raw";
import userMigration from "../migrations/0004_general_user.sql?raw";
import mutationMigration from "../migrations/0005_admin_user_mutation_decision.sql?raw";
import { CryptoAuthTokens } from "../src/adapter/outbound/crypto/auth-tokens";
import { D1AdminActionRepository } from "../src/adapter/outbound/d1/admin-action-repository";
import { D1GeneralUserRepository } from "../src/adapter/outbound/d1/general-user-repository";
import { D1GeneralUserDeleteUnitOfWork } from "../src/adapter/outbound/d1/general-user-delete-unit-of-work";
import { D1GeneralUserEditUnitOfWork } from "../src/adapter/outbound/d1/general-user-edit-unit-of-work";
import { AdminActionService } from "../src/application/services/admin-action-service";
import { DeleteGeneralUserUseCase } from "../src/application/use_cases/general-users/delete-general-user";
import type { ConfirmGeneralUserDeleteInput } from "../src/application/ports/outbound/general-user-delete-unit-of-work";
import { GeneralUserId, DisplayName } from "../src/domain/general-user";
import { LoginId } from "../src/domain/credentials";
const origin = "https://localhost:8787";
const base = 100000000;
const adminId = "11111111-1111-4111-8111-111111111111";
const id = "22222222-2222-4222-8222-222222222222";
const tokens = new CryptoAuthTokens();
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
  await env.DB.prepare(
    "INSERT INTO general_user VALUES (?, 'fixture-admin', '架空の利用者', ?, 1, 123)",
  )
    .bind(id, '{"fictional":"unchanged-credential"}')
    .run();
}
function candidate(expectedVersion = 1): ConfirmGeneralUserDeleteInput {
  return {
    operationId: tokens.operationId(),
    sessionHash: owner.hash,
    actionHash: action.hash,
    id: required(GeneralUserId.restore(id)),
    expectedVersion,
  };
}
function application(time = base + 1): DeleteGeneralUserUseCase {
  return new DeleteGeneralUserUseCase(
    new AdminActionService(new D1AdminActionRepository(env.DB, time), tokens),
    new D1GeneralUserRepository(env.DB),
    tokens,
    new D1GeneralUserDeleteUnitOfWork(env.DB, time),
  );
}
async function row(): Promise<unknown> {
  return env.DB.prepare("SELECT * FROM general_user WHERE internal_id=?")
    .bind(id)
    .first();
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
async function remove(
  body: BodyInit = JSON.stringify({ expectedVersion: 1 }),
  headers: Record<string, string> = {},
  target = id,
): Promise<Response> {
  return exports.default.fetch(origin + "/api/admin/users/" + target, {
    method: "DELETE",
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
it("deletes the final general user, consumes proof, and keeps the administrator intact", async () => {
  const account = (await env.DB.prepare("SELECT * FROM admin_account").all())
    .results;
  expect(
    await application().execute({
      sessionToken: owner.value,
      csrfToken: action.value,
      id,
      expectedVersion: 1,
    }),
  ).toEqual({ kind: "deleted" });
  expect(await row()).toBeNull();
  expect(await count("general_user")).toBe(0);
  expect(await count("admin_action_token")).toBe(0);
  expect(await usage()).toBe(base + 1);
  expect(await count("admin_user_mutation_decision")).toBe(0);
  expect(
    (await env.DB.prepare("SELECT * FROM admin_account").all()).results,
  ).toEqual(account);
});
it.each([
  [1, 1],
  [1, 2],
  [2, 1],
  [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
])(
  "compares Domain and SQL deletion for stored=%i expected=%i",
  async (stored, expected) => {
    await env.DB.prepare("UPDATE general_user SET version=?")
      .bind(stored)
      .run();
    const found = await new D1GeneralUserRepository(env.DB).find(
      required(GeneralUserId.restore(id)),
    );
    if (found.kind !== "found") {
      throw new Error("Fixture missing");
    }
    const allowed = found.user.canDelete(expected);
    const result = await new D1GeneralUserDeleteUnitOfWork(
      env.DB,
      base + 1,
    ).confirm(candidate(expected));
    expect(result.kind).toBe(allowed ? "deleted" : "version-conflict");
    expect(await count("general_user")).toBe(allowed ? 0 : 1);
    expect(await count("admin_action_token")).toBe(allowed ? 0 : 1);
  },
);
it("does not reinterpret a missing target as success and does not delete a replacement with the same login ID", async () => {
  const input = candidate();
  await env.DB.prepare("DELETE FROM general_user").run();
  const replacement = tokens.operationId();
  await env.DB.prepare(
    "INSERT INTO general_user VALUES (?, 'fixture-admin', '新しい利用者', '{}', 1, 0)",
  )
    .bind(replacement)
    .run();
  expect(
    await new D1GeneralUserDeleteUnitOfWork(env.DB, base + 1).confirm(input),
  ).toEqual({ kind: "not-found" });
  expect(await count("general_user")).toBe(1);
  expect(
    await env.DB.prepare("SELECT internal_id FROM general_user").first(
      "internal_id",
    ),
  ).toBe(replacement);
  expect(await count("admin_action_token")).toBe(1);
  expect(await usage()).toBe(base);
});
it.each(["same-token", "separate-tokens"] as const)(
  "allows only one concurrent deletion with %s",
  async (mode) => {
    const unit = new D1GeneralUserDeleteUnitOfWork(env.DB, base + 1);
    const one = candidate();
    let two = candidate();
    if (mode === "separate-tokens") {
      const proof = tokens.create();
      await env.DB.prepare("INSERT INTO admin_action_token VALUES (?, ?, ?, ?)")
        .bind(proof.hash, owner.hash, base, base + 600000)
        .run();
      two = { ...two, actionHash: proof.hash };
    }
    const results = await Promise.all([unit.confirm(one), unit.confirm(two)]);
    expect(results.map((v) => v.kind).sort()).toEqual(
      mode === "same-token"
        ? ["deleted", "invalid-request"]
        : ["deleted", "not-found"],
    );
    expect(await count("admin_user_mutation_decision")).toBe(0);
  },
);
it("rejects deletion if a concurrent edit wins the shared version", async () => {
  const found = await new D1GeneralUserRepository(env.DB).find(
    required(GeneralUserId.restore(id)),
  );
  if (found.kind !== "found") {
    throw new Error("Fixture missing");
  }
  const change = found.user.edit(
    1,
    required(LoginId.create("changed-id")),
    required(DisplayName.create("変更した利用者")),
  );
  if (change.kind !== "changed") {
    throw new Error("Fixture edit missing");
  }
  const proof = tokens.create();
  await env.DB.prepare("INSERT INTO admin_action_token VALUES (?, ?, ?, ?)")
    .bind(proof.hash, owner.hash, base, base + 600000)
    .run();
  expect(
    (
      await new D1GeneralUserEditUnitOfWork(env.DB, base + 1).confirm({
        operationId: tokens.operationId(),
        sessionHash: owner.hash,
        actionHash: proof.hash,
        user: change.user,
        expectedVersion: 1,
      })
    ).kind,
  ).toBe("updated");
  expect(
    await new D1GeneralUserDeleteUnitOfWork(env.DB, base + 2).confirm(
      candidate(),
    ),
  ).toEqual({ kind: "version-conflict" });
  expect(await count("general_user")).toBe(1);
  expect(await count("admin_action_token")).toBe(1);
  expect(await usage()).toBe(base + 1);
});
it.each(["delete", "consume", "touch"] as const)(
  "rolls back deletion on %s failure",
  async (step) => {
    const before = await row();
    const target =
      step === "delete"
        ? "DELETE ON general_user"
        : step === "consume"
          ? "DELETE ON admin_action_token"
          : "UPDATE ON admin_session";
    await env.DB.prepare(
      `CREATE TRIGGER fictional_failure BEFORE ${target} BEGIN SELECT RAISE(ABORT,'fictional failure'); END`,
    ).run();
    expect(
      await new D1GeneralUserDeleteUnitOfWork(env.DB, base + 1).confirm(
        candidate(),
      ),
    ).toEqual({ kind: "result-unknown" });
    expect(await row()).toEqual(before);
    expect(await count("admin_action_token")).toBe(1);
    expect(await usage()).toBe(base);
    expect(await count("admin_user_mutation_decision")).toBe(0);
  },
);
it.each(["session", "csrf", "account"] as const)(
  "rejects changed %s at commit",
  async (changed) => {
    if (changed === "session") {
      await env.DB.prepare(
        "UPDATE admin_session SET created_at_ms=0,absolute_expires_at_ms=43200000,last_used_at_ms=0",
      ).run();
    }
    if (changed === "csrf") {
      await env.DB.prepare("DELETE FROM admin_action_token").run();
    }
    if (changed === "account") {
      await env.DB.prepare("DELETE FROM admin_account").run();
    }
    expect(
      (
        await new D1GeneralUserDeleteUnitOfWork(env.DB, base + 1).confirm(
          candidate(),
        )
      ).kind,
    ).toBe(
      changed === "session"
        ? "expired"
        : changed === "csrf"
          ? "invalid-request"
          : "not-authenticated",
    );
    expect(await count("general_user")).toBe(1);
    expect(await count("admin_user_mutation_decision")).toBe(0);
  },
);
it("does not retry a committed deletion after response loss", async () => {
  const real = new D1GeneralUserDeleteUnitOfWork(env.DB, base + 1);
  const confirm = vi.fn(
    async (
      input: ConfirmGeneralUserDeleteInput,
    ): Promise<{ readonly kind: "result-unknown" }> => {
      await real.confirm(input);
      return { kind: "result-unknown" };
    },
  );
  const useCase = new DeleteGeneralUserUseCase(
    new AdminActionService(
      new D1AdminActionRepository(env.DB, base + 1),
      tokens,
    ),
    new D1GeneralUserRepository(env.DB),
    tokens,
    { confirm },
  );
  expect(
    await useCase.execute({
      sessionToken: owner.value,
      csrfToken: action.value,
      id,
      expectedVersion: 1,
    }),
  ).toEqual({ kind: "result-unknown" });
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(await count("general_user")).toBe(0);
});
it("provides a 204 HTTP deletion and protects target/list rereads", async () => {
  await env.DB.prepare("DELETE FROM general_user").run();
  await env.DB.prepare("DELETE FROM admin_account").run();
  await fixture(await now());
  const response = await remove();
  expect(response.status).toBe(204);
  expect(await response.text()).toBe("");
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(response.headers.get("Set-Cookie")).toBeNull();
  const headers = { Cookie: `__Host-bansho_admin_session=${owner.value}` };
  expect(
    (
      await exports.default.fetch(origin + "/api/admin/users/" + id, {
        headers,
      })
    ).status,
  ).toBe(404);
  expect(
    await (
      await exports.default.fetch(origin + "/api/admin/users", { headers })
    ).json(),
  ).toEqual({ users: [] });
  expect(
    (await exports.default.fetch(origin + "/api/admin/session", { headers }))
      .status,
  ).toBe(200);
});
it("rejects malformed, unauthorized and stale HTTP deletes without changing data or proof", async () => {
  await env.DB.prepare("DELETE FROM general_user").run();
  await env.DB.prepare("DELETE FROM admin_account").run();
  await fixture(await now());
  const before = await row();
  const last = await usage();
  for (const body of [
    "{}",
    JSON.stringify({ expectedVersion: 0 }),
    JSON.stringify({ expectedVersion: 1, userId: "fixture-admin" }),
    JSON.stringify({ expectedVersion: 1.1 }),
  ]) {
    expect((await remove(body)).status).toBe(400);
  }
  expect((await remove(undefined, {}, "not-a-uuid")).status).toBe(400);
  expect((await remove(undefined, {}, adminId)).status).toBe(404);
  expect((await remove(JSON.stringify({ expectedVersion: 2 }))).status).toBe(
    409,
  );
  expect((await remove(undefined, { Origin: "null" })).status).toBe(403);
  expect((await remove(undefined, { "X-CSRF-Token": "" })).status).toBe(403);
  expect(
    (
      await remove(undefined, {
        Cookie: `__Host-bansho_user_session=${owner.value}`,
      })
    ).status,
  ).toBe(401);
  expect(
    (await remove(undefined, { "Content-Type": "text/plain" })).status,
  ).toBe(415);
  expect((await remove("x".repeat(4097))).status).toBe(413);
  expect((await remove(new Uint8Array([0xff, 0xfe]))).status).toBe(400);
  expect(await row()).toEqual(before);
  expect(await count("admin_action_token")).toBe(1);
  expect(await usage()).toBe(last);
});
it("connects token issuance, create, target read, edit and delete through the protected API", async () => {
  await env.DB.prepare("DELETE FROM general_user").run();
  await env.DB.prepare("DELETE FROM admin_account").run();
  await fixture(await now());
  await env.DB.prepare("DELETE FROM general_user").run();
  const headers = { Cookie: `__Host-bansho_admin_session=${owner.value}` };
  const getToken = async (): Promise<string> => {
    const response = await exports.default.fetch(
      origin + "/api/admin/action-token",
      { headers },
    );
    expect(response.status).toBe(200);
    const value: unknown = await response.json();
    return z
      .object({ csrfToken: z.string(), expiresAt: z.number() })
      .strict()
      .parse(value).csrfToken;
  };
  const create = await exports.default.fetch(origin + "/api/admin/users", {
    method: "POST",
    headers: {
      ...headers,
      Origin: origin,
      "Content-Type": "application/json",
      "X-CSRF-Token": await getToken(),
    },
    body: JSON.stringify({
      userId: "fixture-sequence",
      displayName: "架空の連続操作",
      password: "fictional-sequence-password",
    }),
  });
  expect(create.status).toBe(201);
  const body: unknown = await create.json();
  const created = z
    .object({
      user: z
        .object({
          id: z.string(),
          userId: z.string(),
          displayName: z.string(),
          version: z.number(),
        })
        .strict(),
    })
    .strict()
    .parse(body).user;
  const target = origin + "/api/admin/users/" + created.id;
  expect((await exports.default.fetch(target, { headers })).status).toBe(200);
  const edit = await exports.default.fetch(target, {
    method: "PATCH",
    headers: {
      ...headers,
      Origin: origin,
      "Content-Type": "application/json",
      "X-CSRF-Token": await getToken(),
    },
    body: JSON.stringify({
      userId: "fixture-sequence-edited",
      displayName: "変更後",
      expectedVersion: 1,
    }),
  });
  expect(edit.status).toBe(200);
  const deleted = await exports.default.fetch(target, {
    method: "DELETE",
    headers: {
      ...headers,
      Origin: origin,
      "Content-Type": "application/json",
      "X-CSRF-Token": await getToken(),
    },
    body: JSON.stringify({ expectedVersion: 2 }),
  });
  expect(deleted.status).toBe(204);
  expect(
    await (
      await exports.default.fetch(origin + "/api/admin/users", { headers })
    ).json(),
  ).toEqual({ users: [] });
  expect(await count("admin_user_mutation_decision")).toBe(0);
});
