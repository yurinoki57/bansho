import resetMigration from "../migrations/0024_password_reset.sql?raw";
import emailMigration from "../migrations/0023_email.sql?raw";
import individualMigration from "../migrations/0018_individual_logout.sql?raw";
import standardLogoutMigration from "../migrations/0013_standard_logout_request.sql?raw";
import adminLogoutMigration from "../migrations/0012_admin_logout.sql?raw";
import logoutMigration from "../migrations/0011_general_logout.sql?raw";
import oidcTokenMigration from "../migrations/0009_oidc_token.sql?raw";
import loginReasonMigration from "../migrations/0010_general_login_reason.sql?raw";
import oidcAuthorizationMigration from "../migrations/0008_oidc_authorization.sql?raw";
import generalLoginMigration from "../migrations/0007_general_login.sql?raw";
import userMigration from "../migrations/0004_general_user.sql?raw";
import sessionSchema from "../migrations/0006_general_session.sql?raw";
import sharedMigration from "../migrations/0020_browser_login.sql?raw";
import rpMigration from "../migrations/0021_rp_session.sql?raw";
const browserMigration =
  sharedMigration + rpMigration + emailMigration + resetMigration;
const generalSessionMigration = sessionSchema + browserMigration;
import { z } from "zod";
import { beforeEach, expect, it, vi } from "vitest";
import { env, exports } from "cloudflare:workers";
import accountMigration from "../migrations/0001_admin_account.sql?raw";
import loginMigration from "../migrations/0002_admin_login.sql?raw";
import actionMigration from "../migrations/0003_admin_action_token.sql?raw";
import { CryptoAuthTokens } from "../src/adapter/outbound/crypto/auth-tokens";
import { D1AdminActionRepository } from "../src/adapter/outbound/d1/admin-action-repository";
import { D1AuthStateUnitOfWork } from "../src/adapter/outbound/d1/auth-state-unit-of-work";
import { PrepareAdminActionUseCase } from "../src/application/use_cases/admin-auth/prepare-admin-action";
import type { AdminActionCheckResult } from "../src/application/services/admin-action-service";
import { AdminActionService } from "../src/application/services/admin-action-service";
import { AdminActionToken } from "../src/domain/admin-action-token";
import { AdminSession } from "../src/domain/auth-state";
import { postAdminUser } from "../src/adapter/inbound/http/admin-users/post";
import { patchAdminUser } from "../src/adapter/inbound/http/admin-users/patch";
import { deleteAdminUser } from "../src/adapter/inbound/http/admin-users/delete";
import { CreateGeneralUserUseCase } from "../src/application/use_cases/general-users/create-general-user";
import { EditGeneralUserUseCase } from "../src/application/use_cases/general-users/edit-general-user";
import { DeleteGeneralUserUseCase } from "../src/application/use_cases/general-users/delete-general-user";
import type { HashPasswordResult } from "../src/application/ports/outbound/password-hasher";
import type { FindGeneralUserResult } from "../src/application/ports/outbound/general-user-repository";
const origin = "https://localhost:8787";
const tokens = new CryptoAuthTokens();
const id = "11111111-1111-4111-8111-111111111111";
const base = 100000000;
async function session(
  created = base,
  last = base,
): Promise<ReturnType<CryptoAuthTokens["create"]>> {
  const token = tokens.create();
  await env.DB.prepare("INSERT INTO admin_session VALUES (?, ?, ?, ?, ?)")
    .bind(token.hash, id, created, created + 43200000, last)
    .run();
  return token;
}
async function clock(): Promise<number> {
  const value: unknown = await env.DB.prepare(
    "SELECT CAST(unixepoch('subsec') * 1000 AS INTEGER) AS now",
  ).first("now");
  if (typeof value !== "number") {
    throw new Error("Fixture clock unavailable");
  }
  return value;
}
const cookie = (value: string): string =>
  `__Host-bansho_admin_session=${value}`;
const prepared = (time: number): PrepareAdminActionUseCase =>
  new PrepareAdminActionUseCase(
    new D1AdminActionRepository(env.DB, time),
    tokens,
  );
const check = (time: number): AdminActionService =>
  new AdminActionService(new D1AdminActionRepository(env.DB, time), tokens);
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
    generalSessionMigration +
    generalLoginMigration +
    oidcAuthorizationMigration +
    oidcTokenMigration +
    loginReasonMigration +
    logoutMigration +
    adminLogoutMigration +
    standardLogoutMigration +
    individualMigration
  )
    .split(";")
    .filter((v) => v.trim())) {
    await env.DB.prepare(sql).run();
  }
  await env.DB.prepare(
    "INSERT INTO admin_account VALUES (1, ?, 'fixture-admin', '{}', ?, 0)",
  )
    .bind(id, tokens.operationId())
    .run();
});
it("issues independent hashed-only tokens and keeps the absolute session deadline", async () => {
  const owner = await session();
  const first = await prepared(base + 10).execute({
    sessionToken: owner.value,
  });
  const second = await prepared(base + 20).execute({
    sessionToken: owner.value,
  });
  expect(first.kind).toBe("prepared");
  expect(second.kind).toBe("prepared");
  if (first.kind !== "prepared" || second.kind !== "prepared") {
    throw new Error("Fixture issuance failed");
  }
  expect(first.csrfToken).not.toBe(second.csrfToken);
  expect(first.expiresAt).toBe(base + 600010);
  const rows = (await env.DB.prepare("SELECT * FROM admin_action_token").all())
    .results;
  expect(rows).toHaveLength(2);
  expect(JSON.stringify(rows)).not.toContain(first.csrfToken);
  for (const value of [first.csrfToken, second.csrfToken]) {
    expect(
      (
        await check(base + 20).check({
          sessionToken: owner.value,
          csrfToken: value,
        })
      ).kind,
    ).toBe("authorized");
  }
  expect(
    await env.DB.prepare(
      "SELECT absolute_expires_at_ms FROM admin_session",
    ).first("absolute_expires_at_ms"),
  ).toBe(base + 43200000);
});
it.each([599999, 600000, 600001])(
  "compares Domain and D1 token expiry without consuming or touching at %i",
  async (offset) => {
    const owner = await session();
    const result = await prepared(base).execute({ sessionToken: owner.value });
    if (result.kind !== "prepared") {
      throw new Error("Fixture issuance failed");
    }
    const model = AdminActionToken.restore({
      tokenHash: tokens.hash(result.csrfToken) ?? "",
      sessionHash: owner.hash,
      createdAt: base,
      expiresAt: base + 600000,
    });
    const status = model?.status(owner.hash, base + offset);
    expect(
      (
        await check(base + offset).check({
          sessionToken: owner.value,
          csrfToken: result.csrfToken,
        })
      ).kind,
    ).toBe(status === "valid" ? "authorized" : "invalid-request");
    expect(
      await env.DB.prepare("SELECT last_used_at_ms FROM admin_session").first(
        "last_used_at_ms",
      ),
    ).toBe(base);
    expect(
      await env.DB.prepare(
        "SELECT COUNT(*) AS count FROM admin_action_token",
      ).first("count"),
    ).toBe(1);
  },
);
it.each([
  [-1, "unavailable"],
  [3599999, "prepared"],
  [3600000, "expired"],
  [3600001, "expired"],
] as const)(
  "matches Domain session validity on issuance at %i",
  async (offset, kind) => {
    const owner = await session();
    const model = AdminSession.restore({
      tokenHash: owner.hash,
      adminId: id,
      createdAt: base,
      absoluteExpiresAt: base + 43200000,
      lastUsedAt: base,
    });
    expect(model?.status(base + offset, true)).toBe(
      kind === "prepared" ? "active" : kind,
    );
    expect(
      (await prepared(base + offset).execute({ sessionToken: owner.value }))
        .kind,
    ).toBe(kind);
    expect(
      await env.DB.prepare(
        "SELECT COUNT(*) AS count FROM admin_action_token",
      ).first("count"),
    ).toBe(kind === "prepared" ? 1 : 0);
    expect(
      await env.DB.prepare("SELECT last_used_at_ms FROM admin_session").first(
        "last_used_at_ms",
      ),
    ).toBe(kind === "prepared" ? base + offset : base);
  },
);
it("rejects cross-session, absent, prelogin, malformed and consumed proofs without touching usage", async () => {
  const owner = await session();
  const other = await session();
  const issued = await prepared(base).execute({ sessionToken: owner.value });
  if (issued.kind !== "prepared") {
    throw new Error("Fixture issuance failed");
  }
  const prelogin = tokens.create();
  await env.DB.prepare("INSERT INTO admin_login_request VALUES (?, ?, ?, ?, ?)")
    .bind(
      tokens.create().hash,
      tokens.create().hash,
      prelogin.hash,
      base,
      base + 600000,
    )
    .run();
  for (const [sessionToken, csrfToken, kind] of [
    [other.value, issued.csrfToken, "invalid-request"],
    [owner.value, undefined, "invalid-request"],
    [owner.value, prelogin.value, "invalid-request"],
    [owner.value, "A".repeat(42) + "B", "invalid-request"],
    [undefined, issued.csrfToken, "not-authenticated"],
    [tokens.create().value, issued.csrfToken, "not-authenticated"],
  ] as const) {
    expect(
      (await check(base + 100).check({ sessionToken, csrfToken })).kind,
    ).toBe(kind);
  }
  await env.DB.prepare("DELETE FROM admin_action_token").run();
  expect(
    (
      await check(base + 100).check({
        sessionToken: owner.value,
        csrfToken: issued.csrfToken,
      })
    ).kind,
  ).toBe("invalid-request");
  expect(
    (
      await env.DB.prepare("SELECT last_used_at_ms FROM admin_session").all()
    ).results.every((v) => v.last_used_at_ms === base),
  ).toBe(true);
});
it("rolls back token creation on touch failure, fails closed on missing storage, and cascades deletion", async () => {
  const owner = await session();
  await env.DB.prepare(
    "CREATE TRIGGER touch_failure BEFORE UPDATE ON admin_session BEGIN SELECT RAISE(ABORT, 'fictional failure'); END",
  ).run();
  expect(
    (await prepared(base + 1).execute({ sessionToken: owner.value })).kind,
  ).toBe("unavailable");
  expect(
    await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM admin_action_token",
    ).first("count"),
  ).toBe(0);
  await env.DB.prepare("DROP TRIGGER touch_failure").run();
  expect(
    (await prepared(base + 1).execute({ sessionToken: owner.value })).kind,
  ).toBe("prepared");
  await env.DB.prepare("DELETE FROM admin_account").run();
  expect(
    await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM admin_action_token",
    ).first("count"),
  ).toBe(0);
  expect(
    (
      await check(base + 2).check({
        sessionToken: owner.value,
        csrfToken: tokens.create().value,
      })
    ).kind,
  ).toBe("not-authenticated");
  await env.DB.prepare("DROP TABLE admin_action_token").run();
  expect(
    (await prepared(base + 3).execute({ sessionToken: owner.value })).kind,
  ).toBe("unavailable");
});
it("prunes expired tokens and session-dependent tokens without deleting accounts", async () => {
  const owner = await session();
  await prepared(base).execute({ sessionToken: owner.value });
  await prepared(base + 1).execute({ sessionToken: owner.value });
  expect(
    await new D1AuthStateUnitOfWork(env.DB, base + 600000).pruneExpired(),
  ).toEqual({ kind: "completed" });
  expect(
    await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM admin_action_token",
    ).first("count"),
  ).toBe(1);
  expect(
    await new D1AuthStateUnitOfWork(env.DB, base + 3600001).pruneExpired(),
  ).toEqual({ kind: "completed" });
  expect(
    await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM admin_action_token",
    ).first("count"),
  ).toBe(0);
  expect(
    await env.DB.prepare("SELECT COUNT(*) AS count FROM admin_account").first(
      "count",
    ),
  ).toBe(1);
});
it("protects the real issuance endpoint and passes only the minimal response", async () => {
  const owner = await session((await clock()) - 1000, (await clock()) - 500);
  const response = await exports.default.fetch(
    origin + "/api/admin/action-token",
    {
      headers: { Cookie: cookie(owner.value), "Sec-Fetch-Site": "same-origin" },
    },
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(response.headers.get("Set-Cookie")).toBeNull();
  const value: unknown = await response.json();
  expect(
    z
      .object({
        csrfToken: z.string().regex(/^[A-Za-z0-9_-]{43}$/u),
        expiresAt: z.number().int().positive(),
      })
      .strict()
      .safeParse(value).success,
  ).toBe(true);
  for (const headers of [
    {},
    { Cookie: "__Host-bansho_user_session=fictional" },
    { Cookie: cookie("forged") },
  ]) {
    expect(
      (
        await exports.default.fetch(origin + "/api/admin/action-token", {
          headers,
        })
      ).status,
    ).toBe(401);
  }
  for (const headers of [
    { Cookie: cookie(owner.value), "Sec-Fetch-Site": "cross-site" },
    { Cookie: cookie(owner.value) + "; " + cookie(owner.value) },
  ]) {
    expect(
      (
        await exports.default.fetch(origin + "/api/admin/action-token", {
          headers,
        })
      ).status,
    ).toBe(403);
  }
  expect(
    (
      await exports.default.fetch(
        "https://other.example/api/admin/action-token",
        { headers: { Cookie: cookie(owner.value) } },
      )
    ).status,
  ).toBe(403);
  expect(
    (
      await exports.default.fetch(origin + "/api/admin/action-token", {
        method: "POST",
      })
    ).status,
  ).toBe(405);
  expect(
    (
      await exports.default.fetch(origin + "/api/admin/action-token/", {
        headers: { Cookie: cookie(owner.value) },
      })
    ).status,
  ).toBe(404);
});
it.each(["POST", "PATCH", "DELETE"] as const)(
  "connects the real %s adapter through its UseCase to read-only preflight",
  async (method) => {
    const owner = await session();
    const issued = await prepared(base).execute({ sessionToken: owner.value });
    if (issued.kind !== "prepared") {
      throw new Error("Fixture issuance failed");
    }
    const repository = new D1AdminActionRepository(env.DB, base + 100);
    const observe = vi.spyOn(repository, "observe");
    const service = new AdminActionService(repository, tokens);
    const preflight = vi.spyOn(service, "check");
    // 事前確認後の境界で止め、Serviceが利用更新・消費を行わないことを測る。
    const hash = vi.fn((): Promise<HashPasswordResult> =>
      Promise.resolve({ kind: "unavailable" }),
    );
    const find = vi.fn((): Promise<FindGeneralUserResult> =>
      Promise.resolve({ kind: "not-found" }),
    );
    const confirm = vi.fn();
    const create = new CreateGeneralUserUseCase(service, { hash }, tokens, {
      confirm,
    });
    const edit = new EditGeneralUserUseCase(service, { find }, tokens, {
      confirm,
    });
    const remove = new DeleteGeneralUserUseCase(service, { find }, tokens, {
      confirm,
    });
    const headers = {
      Origin: origin,
      Cookie: cookie(owner.value),
      "X-CSRF-Token": issued.csrfToken,
      "Sec-Fetch-Site": "same-origin",
      "Content-Type": "application/json",
    };
    const run = (
      changes: Record<string, string> = {},
      omitOrigin = false,
    ): Promise<Response> => {
      const request = new Request(
        origin + "/api/admin/users" + (method === "POST" ? "" : "/" + id),
        {
          method,
          headers: { ...headers, ...changes },
          body: JSON.stringify(
            method === "POST"
              ? {
                  userId: "fixture-user",
                  displayName: "架空の利用者",
                  password: "fictional-password",
                }
              : method === "PATCH"
                ? {
                    userId: "fixture-user",
                    displayName: "架空の利用者",
                    expectedVersion: 1,
                  }
                : { expectedVersion: 1 },
          ),
        },
      );
      if (omitOrigin) {
        request.headers.delete("Origin");
      }
      switch (method) {
        case "POST":
          return postAdminUser(request, origin, create);
        case "PATCH":
          return patchAdminUser(request, origin, id, edit);
        case "DELETE":
          return deleteAdminUser(request, origin, id, remove);
      }
    };
    expect((await run()).status).toBe(method === "POST" ? 503 : 404);
    expect(preflight).toHaveBeenCalledExactlyOnceWith({
      sessionToken: owner.value,
      csrfToken: issued.csrfToken,
    });
    expect(observe).toHaveBeenCalledExactlyOnceWith(
      owner.hash,
      tokens.hash(issued.csrfToken),
    );
    expect(hash).toHaveBeenCalledTimes(method === "POST" ? 1 : 0);
    expect(find).toHaveBeenCalledTimes(method === "POST" ? 0 : 1);
    vi.clearAllMocks();
    for (const changes of [
      { Origin: "null" },
      { Origin: "https://other.example" },
      { Origin: origin + "?x=1" },
      { "Sec-Fetch-Site": "same-site" },
      { Cookie: cookie(owner.value) + "; " + cookie(owner.value) },
    ]) {
      expect((await run(changes)).status).toBe(403);
    }
    expect((await run({}, true)).status).toBe(403);
    expect(preflight).not.toHaveBeenCalled();
    expect((await run({ "X-CSRF-Token": "" })).status).toBe(403);
    expect(preflight).toHaveBeenCalledExactlyOnceWith({
      sessionToken: owner.value,
      csrfToken: "",
    });
    expect(observe).not.toHaveBeenCalled();
    expect(hash).not.toHaveBeenCalled();
    expect(find).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
    expect(
      await env.DB.prepare("SELECT last_used_at_ms FROM admin_session").first(
        "last_used_at_ms",
      ),
    ).toBe(base);
    expect(
      await env.DB.prepare("SELECT COUNT(*) FROM admin_action_token").first(
        "COUNT(*)",
      ),
    ).toBe(1);
  },
);

it("rejects absolute expiry, backwards token time and storage failure during update preflight", async () => {
  const owner = await session(base, base + 43199999);
  const issued = await prepared(base + 43199999).execute({
    sessionToken: owner.value,
  });
  if (issued.kind !== "prepared") {
    throw new Error("Fixture issuance failed");
  }
  expect(
    (
      await check(base + 43200000).check({
        sessionToken: owner.value,
        csrfToken: issued.csrfToken,
      })
    ).kind,
  ).toBe("expired");
  expect(
    (
      await check(base + 43199998).check({
        sessionToken: owner.value,
        csrfToken: issued.csrfToken,
      })
    ).kind,
  ).toBe("unavailable");
  await env.DB.prepare("DROP TABLE admin_action_token").run();
  expect(
    (
      await check(base + 43199999).check({
        sessionToken: owner.value,
        csrfToken: issued.csrfToken,
      })
    ).kind,
  ).toBe("unavailable");
});
it("rejects malformed Domain token state and nonmatching session binding", () => {
  const state = {
    tokenHash: "a".repeat(64),
    sessionHash: "b".repeat(64),
    createdAt: base,
    expiresAt: base + 600000,
  };
  expect(
    AdminActionToken.restore({ ...state, expiresAt: base + 1 }),
  ).toBeUndefined();
  expect(
    AdminActionToken.restore({ ...state, tokenHash: "forged" }),
  ).toBeUndefined();
  expect(AdminActionToken.restore(state)?.status("c".repeat(64), base)).toBe(
    "invalid",
  );
  expect(
    AdminActionToken.restore(state)?.status(state.sessionHash, base - 1),
  ).toBe("unavailable");
});

it.each([
  "not-authenticated",
  "expired",
  "invalid-request",
  "unavailable",
] as const)(
  "preserves %s from preflight without KDF, target lookup or mutation",
  async (kind) => {
    const check = vi.fn((): Promise<AdminActionCheckResult> =>
      Promise.resolve({ kind }),
    );
    const hash = vi.fn();
    const find = vi.fn();
    const confirm = vi.fn();
    const input = {
      sessionToken: "fictional-session",
      csrfToken: "fictional-action",
      id,
      expectedVersion: 1,
      userId: "fixture-user",
      displayName: "架空の利用者",
      password: "fictional-password",
    };
    const create = new CreateGeneralUserUseCase({ check }, { hash }, tokens, {
      confirm,
    });
    const edit = new EditGeneralUserUseCase({ check }, { find }, tokens, {
      confirm,
    });
    const remove = new DeleteGeneralUserUseCase({ check }, { find }, tokens, {
      confirm,
    });
    expect(await create.execute(input)).toEqual({ kind });
    expect(await edit.execute(input)).toEqual({ kind });
    expect(await remove.execute(input)).toEqual({ kind });
    expect(check).toHaveBeenCalledTimes(3);
    expect(check).toHaveBeenCalledWith({
      sessionToken: input.sessionToken,
      csrfToken: input.csrfToken,
    });
    expect(hash).not.toHaveBeenCalled();
    expect(find).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
  },
);
