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
import { D1GeneralUserEditUnitOfWork } from "../src/adapter/outbound/d1/general-user-edit-unit-of-work";
import { AdminActionService } from "../src/application/services/admin-action-service";
import { EditGeneralUserUseCase } from "../src/application/use_cases/general-users/edit-general-user";
import type { ConfirmGeneralUserEditInput } from "../src/application/ports/outbound/general-user-edit-unit-of-work";
import {
  GeneralUser,
  GeneralUserId,
  DisplayName,
  isUserVersion,
} from "../src/domain/general-user";
import { LoginId, StoredCredential } from "../src/domain/credentials";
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
    "INSERT INTO general_user VALUES (?, 'fixture-user', '架空の利用者', ?, 1, 123)",
  )
    .bind(id, '{"fictional":"unchanged-credential"}')
    .run();
}
async function candidate(
  userId = "changed-user",
  displayName = "変更した表示名",
): Promise<ConfirmGeneralUserEditInput> {
  const result = await new D1GeneralUserRepository(env.DB).find(
    required(GeneralUserId.restore(id)),
  );
  if (result.kind !== "found") {
    throw new Error("No fixture user");
  }
  const change = result.user.edit(
    result.user.version,
    required(LoginId.create(userId)),
    required(DisplayName.create(displayName)),
  );
  if (change.kind !== "changed") {
    throw new Error("No fixture change");
  }
  return {
    operationId: tokens.operationId(),
    sessionHash: owner.hash,
    actionHash: action.hash,
    expectedVersion: result.user.version,
    user: change.user,
  };
}
function application(time = base + 1): EditGeneralUserUseCase {
  return new EditGeneralUserUseCase(
    new AdminActionService(new D1AdminActionRepository(env.DB, time), tokens),
    new D1GeneralUserRepository(env.DB),
    tokens,
    new D1GeneralUserEditUnitOfWork(env.DB, time),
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
async function patch(
  body: BodyInit = JSON.stringify({
    userId: "Changed-User",
    displayName: " 変更した表示名 ",
    expectedVersion: 1,
  }),
  headers: Record<string, string> = {},
  target = id,
): Promise<Response> {
  return exports.default.fetch(origin + "/api/admin/users/" + target, {
    method: "PATCH",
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
it.each([
  ["Changed-ID", "架空の利用者"],
  ["fixture-user", "変更した表示名"],
  ["Changed-ID", "変更した表示名"],
  ["FIXTURE-USER", "架空の利用者"],
])(
  "edits ID/name or saves unchanged values while preserving identity and credential: %s",
  async (userId, displayName) => {
    const before = await row();
    const result = await application().execute({
      sessionToken: owner.value,
      csrfToken: action.value,
      id,
      userId,
      displayName,
      expectedVersion: 1,
    });
    expect(result.kind).toBe("updated");
    const parsed = z
      .object({
        internal_id: z.string(),
        password_record: z.string(),
        created_at_ms: z.number(),
        user_id_normalised: z.string(),
        display_name: z.string(),
        version: z.number(),
      })
      .strict()
      .parse(await before);
    expect(await row()).toEqual({
      ...parsed,
      user_id_normalised: userId.toLowerCase(),
      display_name: displayName,
      version: 2,
    });
    expect(await count("admin_action_token")).toBe(0);
    expect(await usage()).toBe(base + 1);
    expect(await count("admin_user_mutation_decision")).toBe(0);
  },
);
it("restores and edits Domain state with explicit version conflict and overflow outcomes", () => {
  const user = required(
    GeneralUser.restore(
      required(GeneralUserId.restore(id)),
      required(LoginId.create("fixture-user")),
      required(DisplayName.create("架空")),
      StoredCredential.restore("opaque"),
      1,
    ),
  );
  expect(user.edit(2, user.loginId, user.displayName)).toEqual({
    kind: "conflict",
  });
  const change = user.edit(1, user.loginId, user.displayName);
  expect(change.kind).toBe("changed");
  if (change.kind === "changed") {
    expect(change.user.id).toBe(user.id);
    expect(change.user.credential).toBe(user.credential);
    expect(change.user.version).toBe(2);
    expect(user.version).toBe(1);
  }
  const maximum = required(
    GeneralUser.restore(
      user.id,
      user.loginId,
      user.displayName,
      user.credential,
      Number.MAX_SAFE_INTEGER,
    ),
  );
  expect(maximum.edit(maximum.version, user.loginId, user.displayName)).toEqual(
    { kind: "unavailable" },
  );
  for (const version of [0, -1, 1.1, Number.MAX_SAFE_INTEGER + 1]) {
    expect(isUserVersion(version)).toBe(false);
    expect(
      GeneralUser.restore(
        user.id,
        user.loginId,
        user.displayName,
        user.credential,
        version,
      ),
    ).toBeUndefined();
  }
});
it("rejects other-account ID duplicates without touching proof or session", async () => {
  await env.DB.prepare(
    "INSERT INTO general_user VALUES (?, 'other-user', '他の利用者', '{}', 1, 0)",
  )
    .bind(tokens.operationId())
    .run();
  const before = await row();
  const result = await new D1GeneralUserEditUnitOfWork(
    env.DB,
    base + 1,
  ).confirm(await candidate("other-user"));
  expect(result).toEqual({ kind: "user-id-conflict" });
  expect(await row()).toEqual(before);
  expect(await count("admin_action_token")).toBe(1);
  expect(await usage()).toBe(base);
});
it("allows only one parallel edit of a version and leaves the losing token reusable", async () => {
  const second = tokens.create();
  await env.DB.prepare("INSERT INTO admin_action_token VALUES (?, ?, ?, ?)")
    .bind(second.hash, owner.hash, base, base + 600000)
    .run();
  const one = await candidate("first-user");
  const two = { ...(await candidate("second-user")), actionHash: second.hash };
  const unit = new D1GeneralUserEditUnitOfWork(env.DB, base + 1);
  const results = await Promise.all([unit.confirm(one), unit.confirm(two)]);
  expect(results.map((v) => v.kind).sort()).toEqual([
    "updated",
    "version-conflict",
  ]);
  expect(await count("admin_action_token")).toBe(1);
  expect(await count("admin_user_mutation_decision")).toBe(0);
});
it.each(["version", "disappeared", "session", "csrf", "account"] as const)(
  "rechecks %s between model retrieval and DB commit",
  async (changed) => {
    const input = await candidate();
    if (changed === "version") {
      await env.DB.prepare("UPDATE general_user SET version=2").run();
    }
    if (changed === "disappeared") {
      await env.DB.prepare("DELETE FROM general_user").run();
    }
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
    const before = await row();
    const result = await new D1GeneralUserEditUnitOfWork(
      env.DB,
      base + 1,
    ).confirm(input);
    expect(result.kind).toBe(
      changed === "version"
        ? "version-conflict"
        : changed === "disappeared"
          ? "not-found"
          : changed === "session"
            ? "expired"
            : changed === "csrf"
              ? "invalid-request"
              : "not-authenticated",
    );
    expect(await row()).toEqual(before);
    expect(await count("admin_user_mutation_decision")).toBe(0);
  },
);
it.each(["user", "consume", "touch"] as const)(
  "rolls back all edit state on %s failure and does not claim a known rejection",
  async (step) => {
    const before = await row();
    const target =
      step === "user"
        ? "UPDATE ON general_user"
        : step === "consume"
          ? "DELETE ON admin_action_token"
          : "UPDATE ON admin_session";
    await env.DB.prepare(
      `CREATE TRIGGER fictional_failure BEFORE ${target} BEGIN SELECT RAISE(ABORT,'fictional failure'); END`,
    ).run();
    expect(
      await new D1GeneralUserEditUnitOfWork(env.DB, base + 1).confirm(
        await candidate(),
      ),
    ).toEqual({ kind: "result-unknown" });
    expect(await row()).toEqual(before);
    expect(await count("admin_action_token")).toBe(1);
    expect(await usage()).toBe(base);
    expect(await count("admin_user_mutation_decision")).toBe(0);
  },
);
it("returns unavailable without a write when a stored version cannot advance", async () => {
  await env.DB.prepare("UPDATE general_user SET version=?")
    .bind(Number.MAX_SAFE_INTEGER)
    .run();
  expect(
    await application().execute({
      sessionToken: owner.value,
      csrfToken: action.value,
      id,
      userId: "changed-id",
      displayName: "架空",
      expectedVersion: Number.MAX_SAFE_INTEGER,
    }),
  ).toEqual({ kind: "unavailable" });
  expect(await count("admin_action_token")).toBe(1);
  expect(await usage()).toBe(base);
});
it("never retries after an edit commits but its result is lost", async () => {
  const real = new D1GeneralUserEditUnitOfWork(env.DB, base + 1);
  const confirm = vi.fn(
    async (
      input: ConfirmGeneralUserEditInput,
    ): Promise<{ readonly kind: "result-unknown" }> => {
      await real.confirm(input);
      return { kind: "result-unknown" };
    },
  );
  const useCase = new EditGeneralUserUseCase(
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
      userId: "changed-id",
      displayName: "架空",
      expectedVersion: 1,
    }),
  ).toEqual({ kind: "result-unknown" });
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(await count("admin_action_token")).toBe(0);
});
it("gets current public fields and edits through exact protected HTTP endpoints", async () => {
  await env.DB.prepare("DELETE FROM general_user").run();
  await env.DB.prepare("DELETE FROM admin_account").run();
  await fixture(await now());
  const headers = { Cookie: `__Host-bansho_admin_session=${owner.value}` };
  const get = await exports.default.fetch(origin + "/api/admin/users/" + id, {
    headers,
  });
  expect(get.status).toBe(200);
  expect(await get.json()).toEqual({
    user: {
      id,
      userId: "fixture-user",
      displayName: "架空の利用者",
      version: 1,
    },
  });
  expect(get.headers.get("Cache-Control")).toBe("no-store");
  const result = await patch();
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual({
    user: {
      id,
      userId: "changed-user",
      displayName: "変更した表示名",
      version: 2,
    },
  });
  expect(
    (
      await exports.default.fetch(origin + "/api/admin/users/" + id, {
        headers,
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await exports.default.fetch(
        origin + "/api/admin/users/" + tokens.operationId(),
        { headers },
      )
    ).status,
  ).toBe(404);
  expect(
    (
      await exports.default.fetch(origin + "/api/admin/users/not-a-uuid", {
        headers,
      })
    ).status,
  ).toBe(400);
  expect(
    (await exports.default.fetch(origin + "/api/admin/users/" + id)).status,
  ).toBe(401);
  expect(
    (
      await exports.default.fetch(origin + "/api/admin/users/" + id, {
        headers: { Cookie: `__Host-bansho_user_session=${owner.value}` },
      })
    ).status,
  ).toBe(401);
  expect(
    (
      await exports.default.fetch(origin + "/api/admin/users/" + id, {
        headers: { ...headers, "Sec-Fetch-Site": "cross-site" },
      })
    ).status,
  ).toBe(403);
  expect(
    (
      await exports.default.fetch(origin + "/api/admin/users/" + id + "/", {
        headers,
      })
    ).status,
  ).toBe(404);
  const method = await exports.default.fetch(
    origin + "/api/admin/users/" + id,
    { method: "POST" },
  );
  expect(method.status).toBe(405);
  expect(method.headers.get("Allow")).toBe("GET, PATCH, DELETE");
});
it("refuses invalid HTTP input, password changes, stale versions and missing targets without consuming proof", async () => {
  await env.DB.prepare("DELETE FROM general_user").run();
  await env.DB.prepare("DELETE FROM admin_account").run();
  await fixture(await now());
  const before = await usage();
  for (const input of [
    { userId: "bad id", displayName: "架空", expectedVersion: 1 },
    { userId: "valid-id", displayName: "\n", expectedVersion: 1 },
    { userId: "valid-id", displayName: "架空", expectedVersion: 0 },
    {
      userId: "valid-id",
      displayName: "架空",
      expectedVersion: 1,
      password: "forbidden-change",
    },
  ]) {
    expect((await patch(JSON.stringify(input))).status).toBe(400);
  }
  expect(
    (
      await patch(
        JSON.stringify({
          userId: "changed-id",
          displayName: "架空",
          expectedVersion: 2,
        }),
      )
    ).status,
  ).toBe(409);
  expect((await patch(undefined, {}, tokens.operationId())).status).toBe(404);
  expect((await patch(undefined, { "X-CSRF-Token": "" })).status).toBe(403);
  expect((await patch(undefined, { Origin: "null" })).status).toBe(403);
  expect(
    (
      await patch(undefined, {
        Cookie: `__Host-bansho_user_session=${owner.value}`,
      })
    ).status,
  ).toBe(401);
  expect(await count("admin_action_token")).toBe(1);
  expect(await usage()).toBe(before);
});

it.each([
  [1, 1],
  [1, 2],
  [2, 1],
  [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
])(
  "compares Domain and DB edit decision for stored=%i expected=%i",
  async (stored, expected) => {
    const input = await candidate();
    await env.DB.prepare("UPDATE general_user SET version=?")
      .bind(stored)
      .run();
    const current = required(
      GeneralUser.restore(
        input.user.id,
        input.user.loginId,
        input.user.displayName,
        input.user.credential,
        stored,
      ),
    );
    const change = current.edit(
      expected,
      input.user.loginId,
      input.user.displayName,
    );
    const candidateUser = change.kind === "changed" ? change.user : input.user;
    const result = await new D1GeneralUserEditUnitOfWork(
      env.DB,
      base + 1,
    ).confirm({ ...input, expectedVersion: expected, user: candidateUser });
    expect(result.kind).toBe(
      change.kind === "changed"
        ? "updated"
        : change.kind === "conflict"
          ? "version-conflict"
          : "unavailable",
    );
    expect(await count("admin_action_token")).toBe(
      change.kind === "changed" ? 0 : 1,
    );
  },
);
