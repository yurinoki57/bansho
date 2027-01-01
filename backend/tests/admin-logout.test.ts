import resetMigration from "../migrations/0024_password_reset.sql?raw";
import emailMigration from "../migrations/0023_email.sql?raw";
import individualMigration from "../migrations/0018_individual_logout.sql?raw";
import m13 from "../migrations/0013_standard_logout_request.sql?raw";
import { beforeEach, describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { z } from "zod";
import worker from "../src/index";
import { CryptoAuthTokens } from "../src/adapter/outbound/crypto/auth-tokens";
import { D1AdminLogoutUnitOfWork } from "../src/adapter/outbound/d1/admin-logout-unit-of-work";
import { D1AdminSessionRepository } from "../src/adapter/outbound/d1/admin-session-repository";
import { D1AuthStateUnitOfWork } from "../src/adapter/outbound/d1/auth-state-unit-of-work";
import { D1GeneralUserDeleteUnitOfWork } from "../src/adapter/outbound/d1/general-user-delete-unit-of-work";
import { AdminSessionService } from "../src/application/services/admin-session-service";
import { AdminLogoutService } from "../src/application/services/admin-logout-service";
import { PrepareAdminLogoutUseCase } from "../src/application/use_cases/admin-auth/prepare-admin-logout";
import { EndAdminLogoutUseCase } from "../src/application/use_cases/admin-auth/end-admin-logout";
import { CheckAdminLogoutUseCase } from "../src/application/use_cases/admin-auth/check-admin-logout";
import { CancelAdminLogoutUseCase } from "../src/application/use_cases/admin-auth/cancel-admin-logout";
import type { PrepareAdminLogoutResult } from "../src/application/ports/inbound/prepare-admin-logout";
import { AdminLogout } from "../src/domain/admin-logout";
import { GeneralUserId } from "../src/domain/general-user";
import { getAdminLogout } from "../src/adapter/inbound/http/admin-logout/get";
import { postAdminLogout } from "../src/adapter/inbound/http/admin-logout/post";
import { checkAdminLogout } from "../src/adapter/inbound/http/admin-logout/status";
import m1 from "../migrations/0001_admin_account.sql?raw";
import m2 from "../migrations/0002_admin_login.sql?raw";
import m3 from "../migrations/0003_admin_action_token.sql?raw";
import m4 from "../migrations/0004_general_user.sql?raw";
import m5 from "../migrations/0005_admin_user_mutation_decision.sql?raw";
import sessionSchema from "../migrations/0006_general_session.sql?raw";
import sharedMigration from "../migrations/0020_browser_login.sql?raw";
import rpMigration from "../migrations/0021_rp_session.sql?raw";
const browserMigration =
  sharedMigration + rpMigration + emailMigration + resetMigration;
const m6 = sessionSchema + browserMigration;
import m7 from "../migrations/0007_general_login.sql?raw";
import m8 from "../migrations/0008_oidc_authorization.sql?raw";
import m9 from "../migrations/0009_oidc_token.sql?raw";
import m10 from "../migrations/0010_general_login_reason.sql?raw";
import m11 from "../migrations/0011_general_logout.sql?raw";
import m12 from "../migrations/0012_admin_logout.sql?raw";
const migrations = [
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
  m12,
  m13,
  individualMigration,
];
const tokens = new CryptoAuthTokens(),
  session = tokens.create(),
  other = tokens.create(),
  general = tokens.create(),
  action = tokens.create(),
  otherAction = tokens.create();
const origin = "https://localhost:8787",
  adminId = "11111111-1111-4111-8111-111111111111",
  userId = "22222222-2222-4222-8222-222222222222";
let base = 0;
type Prepared = Extract<PrepareAdminLogoutResult, { kind: "prepared" }>;
interface Operations {
  readonly storage: D1AdminLogoutUnitOfWork;
  readonly prepare: PrepareAdminLogoutUseCase;
  readonly end: EndAdminLogoutUseCase;
  readonly check: CheckAdminLogoutUseCase;
  readonly cancel: CancelAdminLogoutUseCase;
}
function operations(
  time = base,
  batch?: (s: D1PreparedStatement[]) => Promise<readonly D1Result[]>,
): Operations {
  const storage = new D1AdminLogoutUnitOfWork(env.DB, time, batch),
    service = new AdminLogoutService(storage, tokens);
  return {
    storage,
    prepare: new PrepareAdminLogoutUseCase(
      new AdminSessionService(
        new D1AdminSessionRepository(env.DB, time),
        tokens,
      ),
      service,
    ),
    end: new EndAdminLogoutUseCase(service),
    check: new CheckAdminLogoutUseCase(service),
    cancel: new CancelAdminLogoutUseCase(service),
  };
}
async function prepared(): Promise<Prepared> {
  const result = await operations().prepare.execute({
    sessionToken: session.value,
  });
  if (result.kind !== "prepared") {
    throw new Error("Failed fictional preparation: " + result.kind);
  }
  return result;
}
function ending(p: Prepared): Parameters<EndAdminLogoutUseCase["execute"]>[0] {
  return {
    operationId: p.operationId,
    browserProof: p.browserProof,
    csrfToken: p.csrfToken,
    sessionToken: session.value,
  };
}
async function count(table: string): Promise<number> {
  return z
    .number()
    .parse(
      await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first("n"),
    );
}
function request(
  p: Prepared,
  patch: {
    readonly method?: string;
    readonly headers?: HeadersInit;
    readonly body?: string;
  } = {},
): Request {
  const method = patch.method ?? "POST",
    headers = new Headers({
      Origin: origin,
      "Content-Type": "application/json",
      Cookie: `__Host-bansho_admin_session=${session.value}; __Host-bansho_admin_logout_${p.operationId}=${p.browserProof}`,
    });
  new Headers(patch.headers).forEach((v, k) => {
    headers.set(k, v);
  });
  return new Request(origin + "/api/admin/logout", {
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
    "general_user",
    "admin_account",
  ]) {
    await env.DB.prepare(`DROP TABLE IF EXISTS ${table}`).run();
  }
  for (const sql of migrations) {
    for (const part of sql.split(";").filter((v) => v.trim())) {
      await env.DB.prepare(part).run();
    }
  }
  base = z
    .number()
    .int()
    .parse(
      await env.DB.prepare(
        "SELECT CAST(unixepoch('subsec')*1000 AS INTEGER) AS now",
      ).first("now"),
    );
  await env.DB.prepare(
    "INSERT INTO admin_account VALUES (1,?,'fixture-admin','{}',?,0)",
  )
    .bind(adminId, tokens.operationId())
    .run();
  for (const hash of [session.hash, other.hash]) {
    await env.DB.prepare("INSERT INTO admin_session VALUES (?,?,?,?,?)")
      .bind(hash, adminId, base, base + 43200000, base)
      .run();
  }
  for (const [proof, parent] of [
    [action.hash, session.hash],
    [otherAction.hash, other.hash],
  ]) {
    await env.DB.prepare("INSERT INTO admin_action_token VALUES (?,?,?,?)")
      .bind(proof, parent, base, base + 600000)
      .run();
  }
  await env.DB.prepare(
    "INSERT INTO general_user VALUES (?,'fixture-user','架空ユーザー','{}',1,0)",
  )
    .bind(userId)
    .run();
  await env.DB.prepare(
    "INSERT INTO general_session(internal_id,token_hash,general_user_id,created_at_ms,absolute_expires_at_ms,last_used_at_ms) VALUES (?,?,?,?,?,?)",
  )
    .bind(
      tokens.operationId(),
      general.hash,
      userId,
      base,
      base + 43200000,
      base,
    )
    .run();
});
describe("independent admin logout", () => {
  it("prepares without ending anything, with an independent CSRF and hashed proof", async () => {
    const p = await prepared();
    expect(p.userId).toBe("fixture-admin");
    expect(p.csrfToken).not.toBe(action.value);
    expect(await count("admin_session")).toBe(2);
    expect(await count("general_session")).toBe(1);
    const raw = JSON.stringify(
      (await env.DB.prepare("SELECT * FROM admin_logout_operation").all())
        .results,
    );
    for (const v of [session.value, p.browserProof, p.csrfToken]) {
      expect(raw).not.toContain(v);
    }
  });
  it("ends one admin session and its action tokens, preserving other logins and accounts", async () => {
    const p = await prepared();
    expect(await operations().end.execute(ending(p))).toEqual({
      kind: "ended",
      clearSessionCookie: true,
      next: "/admin/login",
    });
    expect(await count("admin_session")).toBe(1);
    expect(await count("admin_action_token")).toBe(1);
    expect(await count("general_session")).toBe(1);
    expect(await count("admin_account")).toBe(1);
    expect(await count("general_user")).toBe(1);
    expect(await operations().check.execute(ending(p))).toEqual({
      kind: "observed",
      status: "ended",
    });
  });
  it("does not accept a general session as an admin login", async () => {
    expect(
      await operations().prepare.execute({ sessionToken: general.value }),
    ).toEqual({ kind: "not-authenticated" });
    expect(await count("admin_logout_operation")).toBe(0);
  });
  it("distinguishes expired login from unknown or absent login during preparation", async () => {
    expect(
      (
        await operations(base + 3600000).prepare.execute({
          sessionToken: session.value,
        })
      ).kind,
    ).toBe("expired");
    expect(
      (
        await operations().prepare.execute({
          sessionToken: tokens.create().value,
        })
      ).kind,
    ).toBe("not-authenticated");
    expect(
      (await operations().prepare.execute({ sessionToken: undefined })).kind,
    ).toBe("not-authenticated");
  });
  it("rejects a new or other admin login as the target of an old page", async () => {
    const p = await prepared();
    expect(
      await operations().end.execute({
        ...ending(p),
        sessionToken: other.value,
      }),
    ).toEqual({ kind: "target-changed" });
    expect(await count("admin_session")).toBe(2);
  });
  it("does not end an existing parent when its cookie is absent", async () => {
    const p = await prepared();
    expect(
      (
        await operations().end.execute({
          ...ending(p),
          sessionToken: undefined,
        })
      ).kind,
    ).toBe("invalid-request");
  });
  it("can confirm the same ended operation without the deleted session cookie", async () => {
    const p = await prepared();
    await operations().end.execute(ending(p));
    expect(
      await operations().end.execute({ ...ending(p), sessionToken: undefined }),
    ).toEqual({
      kind: "ended",
      clearSessionCookie: false,
      next: "/admin/login",
    });
  });
  it("does not clear a later login when retrying an already ended operation", async () => {
    const p = await prepared();
    await operations().end.execute(ending(p));
    expect(
      (
        await operations().end.execute({
          ...ending(p),
          sessionToken: other.value,
        })
      ).kind,
    ).toBe("target-changed");
    expect(await count("admin_session")).toBe(1);
  });
  it.each(["browserProof", "csrfToken"] as const)(
    "refuses an unrelated %s",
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
      expect(await count("admin_session")).toBe(2);
    },
  );
  it("cannot substitute a CRUD action token for logout CSRF", async () => {
    const p = await prepared();
    expect(
      (
        await operations().end.execute({
          ...ending(p),
          csrfToken: action.value,
        })
      ).kind,
    ).toBe("invalid-request");
  });
  it("cancels only an unexecuted operation and maintains the login", async () => {
    const p = await prepared();
    expect(await operations().cancel.execute(ending(p))).toEqual({
      kind: "cancelled",
    });
    expect((await operations().end.execute(ending(p))).kind).toBe(
      "invalid-request",
    );
    expect(await count("admin_session")).toBe(2);
  });
  it.each([600000, 600001])(
    "refuses execution at the request boundary %i",
    async (delta) => {
      const p = await prepared();
      expect((await operations(base + delta).end.execute(ending(p))).kind).toBe(
        "expired-request",
      );
      expect(await count("admin_session")).toBe(2);
    },
  );
  it("keeps a result beyond execution expiry, but not beyond retention", async () => {
    const p = await prepared();
    await operations().end.execute(ending(p));
    expect(
      (await operations(base + 600000).check.execute(ending(p))).kind,
    ).toBe("observed");
    expect(
      (await operations(base + 86400000).check.execute(ending(p))).kind,
    ).toBe("expired-request");
  });
  it("does not end under clock regression", async () => {
    const p = await prepared();
    expect((await operations(base - 1).end.execute(ending(p))).kind).toBe(
      "unavailable",
    );
    expect(await count("admin_session")).toBe(2);
  });
  it("handles concurrent same-target operations without recreating a parent", async () => {
    const a = await prepared(),
      b = await prepared();
    expect(
      (
        await Promise.all([
          operations().end.execute(ending(a)),
          operations().end.execute(ending(b)),
        ])
      ).map((v) => v.kind),
    ).toEqual(["ended", "ended"]);
    expect(await count("admin_session")).toBe(1);
  });
  it("does not recreate a parent when usage update races logout", async () => {
    const p = await prepared();
    await Promise.all([
      operations().end.execute(ending(p)),
      new D1AdminSessionRepository(env.DB, base).verifyAndTouch(session.hash),
    ]);
    expect(
      (
        await new D1AdminSessionRepository(env.DB, base).verifyAndTouch(
          session.hash,
        )
      ).kind,
    ).toBe("missing");
  });
  it.each([
    "CREATE TRIGGER reject_end BEFORE DELETE ON admin_session BEGIN SELECT RAISE(ABORT,'fictional failure'); END",
    "CREATE TRIGGER reject_end BEFORE UPDATE OF ended_at_ms ON admin_logout_operation BEGIN SELECT RAISE(ABORT,'fictional failure'); END",
  ])("rolls back deletion and results on a storage failure %#", async (sql) => {
    const p = await prepared();
    await env.DB.prepare(sql).run();
    expect((await operations().end.execute(ending(p))).kind).toBe(
      "unavailable",
    );
    expect(await count("admin_session")).toBe(2);
    expect(await count("admin_action_token")).toBe(2);
    expect(await count("admin_logout_decision")).toBe(0);
    expect(await operations().check.execute(ending(p))).toEqual({
      kind: "observed",
      status: "prepared",
    });
  });
  it("does not resend after losing a committed batch response; result query resolves it", async () => {
    const p = await prepared();
    let calls = 0;
    const lost = operations(base, async (statements) => {
      calls++;
      await env.DB.batch(statements);
      throw new Error("fictional loss");
    });
    const response = await postAdminLogout(request(p), origin, lost.end);
    expect(response.status).toBe(503);
    expect(response.headers.get("Set-Cookie")).toBeNull();
    expect(calls).toBe(1);
    expect(await operations().check.execute(ending(p))).toEqual({
      kind: "observed",
      status: "ended",
    });
  });
  it("keeps receipts until retention cleanup and never restores sessions", async () => {
    const p = await prepared();
    await operations().end.execute(ending(p));
    expect(
      (await new D1AuthStateUnitOfWork(env.DB, base + 600000).pruneExpired())
        .kind,
    ).toBe("completed");
    expect(await count("admin_logout_operation")).toBe(1);
    await new D1AuthStateUnitOfWork(env.DB, base + 86400000).pruneExpired();
    expect(await count("admin_logout_operation")).toBe(0);
  });
});
describe("current admin access after logout", () => {
  function live(path: string, method = "GET", body?: unknown): Request {
    return new Request(origin + path, {
      method,
      headers: {
        Cookie: "__Host-bansho_admin_session=" + session.value,
        Origin: origin,
        "Content-Type": "application/json",
        "X-CSRF-Token": action.value,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }
  it("denies HTML, state/list/detail APIs and CRUD with the old admin proof, independent of OIDC", async () => {
    const runtime = { ...env, OIDC_ENABLED: "false" };
    expect(
      (await worker.fetch(live("/api/admin/session"), runtime)).status,
    ).toBe(200);
    base = z
      .number()
      .int()
      .parse(
        await env.DB.prepare(
          "SELECT CAST(unixepoch('subsec')*1000 AS INTEGER) AS now",
        ).first("now"),
      );
    const p = await prepared();
    await operations().end.execute(ending(p));
    const page = await worker.fetch(live("/admin"), runtime);
    expect(page.status).toBe(302);
    expect(page.headers.get("Location")).toBe("/admin/login");
    for (const path of [
      "/api/admin/session",
      "/api/admin/users",
      "/api/admin/users/" + userId,
    ]) {
      expect((await worker.fetch(live(path), runtime)).status).toBe(401);
    }
    for (const req of [
      live("/api/admin/users", "POST", {
        userId: "another-user",
        displayName: "架空",
        password: "fictional-password-only",
      }),
      live("/api/admin/users/" + userId, "PATCH", {
        userId: "changed-user",
        displayName: "変更",
        expectedVersion: 1,
      }),
      live("/api/admin/users/" + userId, "DELETE", { expectedVersion: 1 }),
    ]) {
      expect((await worker.fetch(req, runtime)).status).toBe(401);
    }
    expect(await count("general_user")).toBe(1);
    expect(await count("general_session")).toBe(1);
  });
  it("rechecks authorization at a mutation's commit after logout won", async () => {
    const p = await prepared();
    await operations().end.execute(ending(p));
    const id = GeneralUserId.restore(userId);
    if (!id) {
      throw new Error("Invalid fixture");
    }
    expect(
      (
        await new D1GeneralUserDeleteUnitOfWork(env.DB, base).confirm({
          operationId: tokens.operationId(),
          sessionHash: session.hash,
          actionHash: action.hash,
          id,
          expectedVersion: 1,
        })
      ).kind,
    ).toBe("not-authenticated");
    expect(await count("general_user")).toBe(1);
  });
  it("permits a mutation that committed before logout, then ends the admin parent", async () => {
    const p = await prepared(),
      id = GeneralUserId.restore(userId);
    if (!id) {
      throw new Error("Invalid fixture");
    }
    expect(
      (
        await new D1GeneralUserDeleteUnitOfWork(env.DB, base).confirm({
          operationId: tokens.operationId(),
          sessionHash: session.hash,
          actionHash: action.hash,
          id,
          expectedVersion: 1,
        })
      ).kind,
    ).toBe("deleted");
    expect((await operations().end.execute(ending(p))).kind).toBe("ended");
    expect(await count("admin_session")).toBe(1);
  });
});
describe("admin-only HTTP proofs", () => {
  it("emits only the target admin session deletion on success", async () => {
    const p = await prepared(),
      response = await postAdminLogout(request(p), origin, operations().end);
    expect(response.status).toBe(200);
    expect(response.headers.get("Set-Cookie")).toMatch(
      /^__Host-bansho_admin_session=;/u,
    );
    expect(response.headers.get("Set-Cookie")).not.toContain("user_session");
    expect(await response.json()).toEqual({
      status: "ended",
      next: "/admin/login",
    });
  });
  it("uses a separate HttpOnly receipt cookie during preparation and does not end on GET", async () => {
    const response = await getAdminLogout(
      new Request(origin + "/admin/logout", {
        headers: {
          Cookie: "__Host-bansho_admin_session=" + session.value,
          "Sec-Fetch-Site": "none",
        },
      }),
      origin,
      operations().prepare,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("Set-Cookie")).toMatch(
      /^__Host-bansho_admin_logout_/u,
    );
    expect(response.headers.get("Set-Cookie")).toContain("HttpOnly");
    expect(await count("admin_session")).toBe(2);
  });
  it.each([
    { Origin: "https://evil.example" },
    { "Sec-Fetch-Site": "cross-site" },
    { Cookie: "__Host-bansho_admin_session=a; __Host-bansho_admin_session=b" },
  ])("refuses a foreign/ambiguous source %#", async (headers) => {
    const p = await prepared();
    expect(
      (await postAdminLogout(request(p, { headers }), origin, operations().end))
        .status,
    ).toBe(403);
    expect(await count("admin_session")).toBe(2);
  });
  it("rejects duplicated receipt cookies and a general-only receipt", async () => {
    const p = await prepared();
    for (const cookie of [
      `__Host-bansho_admin_logout_${p.operationId}=${p.browserProof}; __Host-bansho_admin_logout_${p.operationId}=duplicate`,
      `__Host-bansho_user_logout_${p.operationId}=${p.browserProof}`,
    ]) {
      const response = await postAdminLogout(
        request(p, { headers: { Cookie: cookie } }),
        origin,
        operations().end,
      );
      expect(response.status).toBeGreaterThanOrEqual(400);
      expect(await count("admin_session")).toBe(2);
    }
  });
  it.each(["GET", "DELETE"])("never ends from %s", async (method) => {
    const p = await prepared();
    expect(
      (await postAdminLogout(request(p, { method }), origin, operations().end))
        .status,
    ).toBe(405);
    expect(await count("admin_session")).toBe(2);
  });
  it.each(['{"operationId":"a","operationId":"b"}', '{"other":1}', "{broken"])(
    "rejects malformed/duplicate/unknown input %s",
    async (body) => {
      const p = await prepared();
      expect(
        (await postAdminLogout(request(p, { body }), origin, operations().end))
          .status,
      ).toBe(400);
    },
  );
  it("checks byte limits and media type", async () => {
    const p = await prepared();
    expect(
      (
        await postAdminLogout(
          request(p, { body: "a".repeat(8193) }),
          origin,
          operations().end,
        )
      ).status,
    ).toBe(413);
    expect(
      (
        await postAdminLogout(
          request(p, { headers: { "Content-Type": "text/plain" } }),
          origin,
          operations().end,
        )
      ).status,
    ).toBe(415);
  });
  it("queries a result with receipt proof after the admin cookie is gone", async () => {
    const p = await prepared();
    await operations().end.execute(ending(p));
    const response = await checkAdminLogout(
      request(p, {
        headers: {
          Cookie: `__Host-bansho_admin_logout_${p.operationId}=${p.browserProof}`,
        },
      }),
      origin,
      operations().check,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ended" });
  });
  it("serves approved confirmation and ends only its target through the real Worker without OIDC", async () => {
    const response = await worker.fetch(
      new Request(origin + "/admin/logout", {
        headers: { Cookie: "__Host-bansho_admin_session=" + session.value },
      }),
      env,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("text/html");
    const html = await response.text();
    expect(html).toContain('data-page="admin-logout"');
    const id = /data-operation-id="([^"]+)"/u.exec(html)?.[1],
      csrf = /data-csrf-token="([^"]+)"/u.exec(html)?.[1];
    expect(id).toBeTruthy();
    expect(csrf).toBeTruthy();
    const proof = z
      .string()
      .parse(response.headers.get("Set-Cookie")?.split(";", 1)[0]);
    expect(html).not.toContain(session.value);
    expect(html).not.toContain(proof.split("=")[1]);
    const ended = await worker.fetch(
      new Request(origin + "/api/admin/logout", {
        method: "POST",
        headers: {
          Origin: origin,
          "Content-Type": "application/json",
          Cookie: "__Host-bansho_admin_session=" + session.value + "; " + proof,
        },
        body: JSON.stringify({ operationId: id, csrfToken: csrf }),
      }),
      env,
    );
    expect(ended.status).toBe(200);
    expect(ended.headers.get("Set-Cookie")).toContain(
      "__Host-bansho_admin_logout_notice=1",
    );
    expect(await count("admin_session")).toBe(1);
    expect(await count("general_session")).toBe(1);
    const login = await worker.fetch(
      new Request(origin + "/admin/login", {
        headers: { Cookie: "__Host-bansho_admin_logout_notice=1" },
      }),
      env,
    );
    expect(await login.text()).toContain('data-reason="logged-out"');
    expect(login.headers.get("Set-Cookie")).toContain(
      "__Host-bansho_admin_logout_notice=;",
    );
  });
});
describe("admin Domain and D1 parity", () => {
  it.each([
    [0, "target", "valid"],
    [-1, "target", "valid"],
    [600000, "target", "valid"],
    [0, "other", "valid"],
    [0, "missing", "valid"],
    [0, "target", "wrong"],
  ] as const)(
    "compares offset %i, target %s, proof %s",
    async (delta, target, proof) => {
      const p = await prepared(),
        storage = operations(base + delta).storage,
        observed = await storage.find(p.operationId);
      if (observed.kind !== "observed") {
        throw new Error("Missing fixture");
      }
      const model = AdminLogout.restore(observed.operation),
        browserHash = tokens.hash(p.browserProof),
        csrfHash =
          proof === "valid" ? tokens.hash(p.csrfToken) : tokens.create().hash;
      if (!model || !browserHash || !csrfHash) {
        throw new Error("Invalid fixture");
      }
      const currentHash =
          target === "target"
            ? session.hash
            : target === "other"
              ? other.hash
              : undefined,
        decision = model.status(
          {
            browserHash,
            csrfHash,
            currentHash,
            now: base + delta,
            targetExists: observed.targetExists,
          },
          true,
        );
      expect(
        (
          await storage.end({
            id: p.operationId,
            browserHash,
            csrfHash,
            currentHash,
            decisionId: tokens.operationId(),
          })
        ).kind,
      ).toBe(decision === "prepared" ? "ended" : decision);
    },
  );
});
