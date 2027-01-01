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
import codeBindingMigration from "../migrations/0014_oidc_code_binding.sql?raw";
import standardLogoutMigration from "../migrations/0013_standard_logout_request.sql?raw";
import adminLogoutMigration from "../migrations/0012_admin_logout.sql?raw";
import logoutMigration from "../migrations/0011_general_logout.sql?raw";
import oidcTokenMigration from "../migrations/0009_oidc_token.sql?raw";
import loginReasonMigration from "../migrations/0010_general_login_reason.sql?raw";
import oidcAuthorizationMigration from "../migrations/0008_oidc_authorization.sql?raw";
import generalLoginMigration from "../migrations/0007_general_login.sql?raw";
import userMigration from "../migrations/0004_general_user.sql?raw";
import generalSessionMigration from "../migrations/0006_general_session.sql?raw";
import { authorizeAdminSession } from "../src/domain/admin-access-policy";
import type { VerifyAdminSessionResult } from "../src/application/ports/outbound/admin-session-repository";
import { beforeEach, describe, expect, it } from "vitest";
import { env, exports } from "cloudflare:workers";
import accountMigration from "../migrations/0001_admin_account.sql?raw";
import loginMigration from "../migrations/0002_admin_login.sql?raw";
import actionMigration from "../migrations/0003_admin_action_token.sql?raw";
import { CryptoAuthTokens } from "../src/adapter/outbound/crypto/auth-tokens";
import { CryptoPasswordHasher } from "../src/adapter/outbound/crypto/password-hasher";
import { D1AdminBootstrapRepository } from "../src/adapter/outbound/d1/admin-bootstrap-repository";
import { D1AuthStateUnitOfWork } from "../src/adapter/outbound/d1/auth-state-unit-of-work";
import { D1AdminSessionRepository } from "../src/adapter/outbound/d1/admin-session-repository";

const origin = "https://localhost:8787";
const tokens = new CryptoAuthTokens();
const adminId = "11111111-1111-4111-8111-111111111111";
async function now(): Promise<number> {
  const value: unknown = await env.DB.prepare(
    "SELECT CAST(unixepoch('subsec') * 1000 AS INTEGER) AS now",
  ).first("now");
  if (typeof value !== "number") {
    throw new Error("Fixture clock unavailable");
  }
  return value;
}
async function count(table: string): Promise<unknown> {
  return env.DB.prepare(`SELECT COUNT(*) AS count FROM ${table}`).first(
    "count",
  );
}
async function page(cookie?: string, suffix = ""): Promise<Response> {
  return exports.default.fetch(origin + "/admin/login" + suffix, {
    redirect: "manual",
    headers: cookie === undefined ? {} : { Cookie: cookie },
  });
}
async function initial(response: Response): Promise<{
  readonly requestId: string;
  readonly csrfToken: string;
  readonly cookie: string;
}> {
  const html = await response.text();
  const requestId = /data-request-id="([A-Za-z0-9_-]{43})"/u.exec(html)?.[1];
  const csrfToken = /data-csrf-token="([A-Za-z0-9_-]{43})"/u.exec(html)?.[1];
  const cookie = response.headers.get("Set-Cookie")?.split(";", 1)[0];
  if (!requestId || !csrfToken || !cookie) {
    throw new Error("Expected prepared login");
  }
  return { requestId, csrfToken, cookie };
}
async function account(): Promise<void> {
  const hashed = await new CryptoPasswordHasher().hash(
    "fictional-browser-password",
  );
  if (hashed.kind !== "hashed") {
    throw new Error("Fixture KDF unavailable");
  }
  expect(
    await new D1AdminBootstrapRepository(env.DB).saveOnce({
      internalId: adminId,
      operationId: tokens.operationId(),
      userIdNormalised: "fixture-admin",
      passwordRecord: hashed.record,
    }),
  ).toEqual({ kind: "created" });
}
beforeEach(async () => {
  for (const name of [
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
    "app_grant",
    "general_user",
    "admin_action_token",
    "auth_decision",
    "admin_login_limit",
    "admin_login_failure",
    "admin_login_request",
    "admin_session",
    "admin_account",
  ]) {
    await env.DB.prepare(`DROP TABLE IF EXISTS ${name}`).run();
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
    individualMigration +
    codeBindingMigration +
    accessMigration +
    grantMigration
  )
    .split(";")
    .filter((value) => value.trim())) {
    await env.DB.prepare(sql).run();
  }
});

describe("login page preparation", () => {
  it("persists independently random hashed proofs before exposing bootstrap values", async () => {
    const response = await page();
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Set-Cookie")).toMatch(
      /; Secure; HttpOnly; SameSite=Lax; Path=\/; Max-Age=600$/u,
    );
    const input = await initial(response);
    const browser = input.cookie.slice("__Host-bansho_admin_login=".length);
    expect(new Set([input.requestId, input.csrfToken, browser]).size).toBe(3);
    const row = await env.DB.prepare(
      "SELECT request_hash, browser_hash, csrf_hash, expires_at_ms - created_at_ms AS duration FROM admin_login_request",
    ).first();
    expect(row).toEqual({
      request_hash: tokens.hash(input.requestId),
      browser_hash: tokens.hash(browser),
      csrf_hash: tokens.hash(input.csrfToken),
      duration: 600000,
    });
    expect(JSON.stringify(row)).not.toContain(input.csrfToken);
  });
  it("reuses only a browser cookie with active requests and gives each tab independent proofs", async () => {
    const first = await initial(await page());
    const created = await env.DB.prepare(
      "SELECT created_at_ms FROM admin_login_request WHERE request_hash = ?",
    )
      .bind(tokens.hash(first.requestId))
      .first("created_at_ms");
    const second = await initial(await page(first.cookie));
    expect(second.cookie).toBe(first.cookie);
    expect(second.requestId).not.toBe(first.requestId);
    expect(second.csrfToken).not.toBe(first.csrfToken);
    expect(
      await env.DB.prepare(
        "SELECT created_at_ms FROM admin_login_request WHERE request_hash = ?",
      )
        .bind(tokens.hash(first.requestId))
        .first("created_at_ms"),
    ).toBe(created);
    await env.DB.prepare(
      "UPDATE admin_login_request SET created_at_ms = created_at_ms - 600001, expires_at_ms = expires_at_ms - 600001",
    ).run();
    expect((await initial(await page(first.cookie))).cookie).not.toBe(
      first.cookie,
    );
  });
  it("connects saved requests to login and supports independent successful tabs", async () => {
    await account();
    const first = await initial(await page());
    const second = await initial(await page(first.cookie));
    for (const input of [first, second]) {
      const response = await exports.default.fetch(
        origin + "/api/admin/login",
        {
          method: "POST",
          headers: {
            Origin: origin,
            "Content-Type": "application/json",
            Cookie: input.cookie,
          },
          body: JSON.stringify({
            userId: "Fixture-ADMIN",
            password: "fictional-browser-password",
            requestId: input.requestId,
            csrfToken: input.csrfToken,
          }),
        },
      );
      expect(response.status).toBe(200);
      expect(response.headers.get("Set-Cookie")).toContain(
        "__Host-bansho_admin_session=",
      );
    }
    expect(await count("admin_login_request")).toBe(0);
    expect(await count("admin_session")).toBe(2);
  });
  it("redirects a valid session without creating another request or extending its absolute expiry", async () => {
    await account();
    const token = tokens.create();
    const time = await now();
    await env.DB.prepare("INSERT INTO admin_session VALUES (?, ?, ?, ?, ?)")
      .bind(
        token.hash,
        adminId,
        time - 1000,
        time - 1000 + 43200000,
        time - 1000,
      )
      .run();
    const response = await page(`__Host-bansho_admin_session=${token.value}`);
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("/admin");
    expect(response.headers.get("Set-Cookie")).toBeNull();
    expect(await count("admin_login_request")).toBe(0);
    expect(
      await env.DB.prepare(
        "SELECT absolute_expires_at_ms FROM admin_session",
      ).first("absolute_expires_at_ms"),
    ).toBe(time - 1000 + 43200000);
  });
  it("emits no usable proof or cookie when saving fails", async () => {
    await env.DB.prepare("DROP TABLE admin_login_request").run();
    const response = await page();
    expect(response.status).toBe(503);
    expect(response.headers.get("Set-Cookie")).toBeNull();
    const body = await response.text();
    expect(body).not.toContain("data-csrf-token");
    expect(body).toContain('data-page="unavailable"');
  });
  it("rejects duplicate auth cookies, other hosts and wrong methods without issuing proofs", async () => {
    for (const cookie of [
      "__Host-bansho_admin_login=a; __Host-bansho_admin_login=b",
      "__Host-bansho_admin_session=a; __Host-bansho_admin_session=b",
    ]) {
      expect((await page(cookie)).status).toBe(403);
    }
    expect(
      (await exports.default.fetch("https://other.example/admin/login")).status,
    ).toBe(403);
    const response = await exports.default.fetch(origin + "/admin/login", {
      method: "POST",
    });
    expect(response.status).toBe(405);
    expect(response.headers.get("Allow")).toBe("GET");
    expect(await count("admin_login_request")).toBe(0);
  });
  it("uses only the fixed expiration reason and never reflects a query into HTML", async () => {
    expect(await (await page(undefined, "?reason=expired")).text()).toContain(
      'data-reason="expired"',
    );
    const response = await page(
      undefined,
      "?reason=%3Cscript%3E&return_to=https://other.example",
    );
    const body = await response.text();
    expect(body).toContain('data-reason=""');
    expect(body).not.toContain("other.example");
    expect(body).not.toContain("<script>");
  });
});

describe("scheduled state pruning", () => {
  it("deletes expired state at the boundary while retaining active rows and the account", async () => {
    await account();
    const time = 100000000;
    const active = tokens.create();
    const expired = tokens.create();
    await env.DB.prepare("INSERT INTO admin_session VALUES (?, ?, ?, ?, ?)")
      .bind(
        active.hash,
        adminId,
        time - 10000,
        time - 10000 + 43200000,
        time - 100,
      )
      .run();
    await env.DB.prepare("INSERT INTO admin_session VALUES (?, ?, ?, ?, ?)")
      .bind(
        expired.hash,
        adminId,
        time - 3600000,
        time - 3600000 + 43200000,
        time - 3600000,
      )
      .run();
    for (const offset of [0, 1]) {
      await env.DB.prepare(
        "INSERT INTO admin_login_request VALUES (?, ?, ?, ?, ?)",
      )
        .bind(
          tokens.create().hash,
          tokens.create().hash,
          tokens.create().hash,
          time + offset - 600000,
          time + offset,
        )
        .run();
      await env.DB.prepare("INSERT INTO admin_login_failure VALUES (?, ?, ?)")
        .bind(
          tokens.operationId(),
          `fixture-${String(offset)}`,
          time - 300000 + offset,
        )
        .run();
      await env.DB.prepare("INSERT INTO admin_login_limit VALUES (?, ?)")
        .bind(`fixture-${String(offset)}`, time + offset)
        .run();
    }
    expect(
      await new D1AuthStateUnitOfWork(env.DB, time).pruneExpired(),
    ).toEqual({ kind: "completed" });
    for (const table of [
      "admin_account",
      "admin_session",
      "admin_login_request",
      "admin_login_failure",
      "admin_login_limit",
    ]) {
      expect(await count(table)).toBe(1);
    }
    expect(
      await new D1AdminSessionRepository(env.DB, time)
        .verifyAndTouch(active.hash)
        .then(sessionResult),
    ).toEqual({ kind: "active" });
  });
  it("does not delete a session renewed before pruning and rolls back a partial cleanup failure", async () => {
    await account();
    const time = 100000000;
    const token = tokens.create();
    await env.DB.prepare("INSERT INTO admin_session VALUES (?, ?, ?, ?, ?)")
      .bind(
        token.hash,
        adminId,
        time - 3600000,
        time - 3600000 + 43200000,
        time - 3600000 + 1,
      )
      .run();
    expect(
      await new D1AdminSessionRepository(env.DB, time)
        .verifyAndTouch(token.hash)
        .then(sessionResult),
    ).toEqual({ kind: "active" });
    expect(
      await new D1AuthStateUnitOfWork(env.DB, time + 1).pruneExpired(),
    ).toEqual({ kind: "completed" });
    expect(await count("admin_session")).toBe(1);
    await env.DB.prepare("DROP TABLE admin_login_request").run();
    expect(
      await new D1AuthStateUnitOfWork(env.DB, time + 3600000).pruneExpired(),
    ).toEqual({ kind: "unavailable" });
    expect(await count("admin_session")).toBe(1);
  });
});

function sessionResult(result: VerifyAdminSessionResult): {
  readonly kind: string;
} {
  return {
    kind:
      result.kind === "observed"
        ? authorizeAdminSession(
            result.session,
            result.now,
            result.accountExists,
            result.applied,
          )
        : result.kind,
  };
}
