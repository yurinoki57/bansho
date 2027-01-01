import { authorizeAdminSession } from "../src/domain/admin-access-policy";
import type { VerifyAdminSessionResult } from "../src/application/ports/outbound/admin-session-repository";
import { readPublicOrigin } from "../src/di/http-settings";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { env, exports } from "cloudflare:workers";
import accountMigration from "../migrations/0001_admin_account.sql?raw";
import loginMigration from "../migrations/0002_admin_login.sql?raw";
import { CryptoAuthTokens } from "../src/adapter/outbound/crypto/auth-tokens";
import { D1AdminSessionRepository } from "../src/adapter/outbound/d1/admin-session-repository";
import { AdminSessionService } from "../src/application/services/admin-session-service";
import type { AdminSessionRepository } from "../src/application/ports/outbound/admin-session-repository";

const origin = "https://localhost:8787";
const tokens = new CryptoAuthTokens();
const adminId = "11111111-1111-4111-8111-111111111111";
const base = 100000000;
async function addSession(
  created: number,
  lastUsed: number,
): Promise<{ readonly value: string; readonly hash: string }> {
  const token = tokens.create();
  await env.DB.prepare("INSERT INTO admin_session VALUES (?, ?, ?, ?, ?)")
    .bind(token.hash, adminId, created, created + 43200000, lastUsed)
    .run();
  return token;
}
async function currentSession(): Promise<{
  readonly value: string;
  readonly hash: string;
}> {
  const now: unknown = await env.DB.prepare(
    "SELECT CAST(unixepoch('subsec') * 1000 AS INTEGER) AS now",
  ).first("now");
  if (typeof now !== "number") {
    throw new Error("Fixture clock unavailable");
  }
  return addSession(now - 10000, now - 5000);
}
function request(
  path: string,
  cookie?: string,
  method = "GET",
): Promise<Response> {
  return exports.default.fetch(origin + path, {
    method,
    redirect: "manual",
    headers: cookie === undefined ? {} : { Cookie: cookie },
  });
}
function cookie(value: string): string {
  return `__Host-bansho_admin_session=${value}`;
}

beforeEach(async () => {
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
  await env.DB.prepare(
    "INSERT INTO admin_account VALUES (1, ?, 'fixture-admin', '{}', ?, 0)",
  )
    .bind(adminId, tokens.operationId())
    .run();
});

describe("database-authoritative session verification", () => {
  it.each([
    [3599999, "active"],
    [3600000, "expired"],
    [3600001, "expired"],
  ] as const)("checks idle expiration at offset %i", async (offset, kind) => {
    const token = await addSession(base, base);
    expect(
      await new D1AdminSessionRepository(env.DB, base + offset)
        .verifyAndTouch(token.hash)
        .then(sessionResult),
    ).toEqual({ kind });
    expect(
      await env.DB.prepare("SELECT last_used_at_ms FROM admin_session").first(
        "last_used_at_ms",
      ),
    ).toBe(kind === "active" ? base + offset : base);
  });
  it.each([
    [43199999, "active"],
    [43200000, "expired"],
    [43200001, "expired"],
  ] as const)(
    "checks absolute expiration at offset %i without extending it",
    async (offset, kind) => {
      const token = await addSession(base, base + 42000000);
      expect(
        await new D1AdminSessionRepository(env.DB, base + offset)
          .verifyAndTouch(token.hash)
          .then(sessionResult),
      ).toEqual({ kind });
      expect(
        await env.DB.prepare(
          "SELECT absolute_expires_at_ms FROM admin_session",
        ).first("absolute_expires_at_ms"),
      ).toBe(base + 43200000);
      expect(
        await env.DB.prepare("SELECT last_used_at_ms FROM admin_session").first(
          "last_used_at_ms",
        ),
      ).toBe(kind === "active" ? base + offset : base + 42000000);
    },
  );
  it("does not revive an expired session by touching it", async () => {
    const token = await addSession(base, base);
    const repository = new D1AdminSessionRepository(env.DB, base + 3600001);
    expect(
      await repository.verifyAndTouch(token.hash).then(sessionResult),
    ).toEqual({
      kind: "expired",
    });
    expect(
      await repository.verifyAndTouch(token.hash).then(sessionResult),
    ).toEqual({
      kind: "expired",
    });
    expect(
      await env.DB.prepare("SELECT last_used_at_ms FROM admin_session").first(
        "last_used_at_ms",
      ),
    ).toBe(base);
  });
  it.each([base - 1, base + 999])(
    "fails closed when time precedes creation or last usage: %i",
    async (now) => {
      const token = await addSession(base, base + 1000);
      expect(
        await new D1AdminSessionRepository(env.DB, now)
          .verifyAndTouch(token.hash)
          .then(sessionResult),
      ).toEqual({ kind: "unavailable" });
      expect(
        await env.DB.prepare("SELECT last_used_at_ms FROM admin_session").first(
          "last_used_at_ms",
        ),
      ).toBe(base + 1000);
    },
  );
  it("requires the owning admin account and enforces its foreign key", async () => {
    const token = await currentSession();
    await env.DB.prepare("DELETE FROM admin_account").run();
    expect(
      await new D1AdminSessionRepository(env.DB)
        .verifyAndTouch(token.hash)
        .then(sessionResult),
    ).toEqual({ kind: "missing" });
    await expect(addSession(base, base)).rejects.toThrow();
  });
  it("handles concurrent verification without moving usage backwards", async () => {
    const token = await addSession(base, base);
    const results = await Promise.all([
      new D1AdminSessionRepository(env.DB, base + 2000)
        .verifyAndTouch(token.hash)
        .then(sessionResult),
      new D1AdminSessionRepository(env.DB, base + 1000)
        .verifyAndTouch(token.hash)
        .then(sessionResult),
    ]);
    expect(results[0]).toEqual({ kind: "active" });
    expect(["active", "unavailable"]).toContain(results[1].kind);
    expect(
      await env.DB.prepare("SELECT last_used_at_ms FROM admin_session").first(
        "last_used_at_ms",
      ),
    ).toBe(base + 2000);
  });
});

describe("shared HTML/API access boundary", () => {
  it("accepts persisted valid state on direct access and reaccess without renewing its cookie or absolute deadline", async () => {
    const token = await currentSession();
    const deadline = await env.DB.prepare(
      "SELECT absolute_expires_at_ms FROM admin_session",
    ).first("absolute_expires_at_ms");
    const nonces = new Set<string>();
    for (let index = 0; index < 2; index++) {
      const html = await request("/admin", cookie(token.value));
      expect(html.status).toBe(200);
      const body = await html.text();
      expect(body).toContain('data-page="admin"');
      const nonce = body.match(
        /<script nonce="([0-9a-f]{32})" type="module" src="\/assets\/admin.js">/u,
      )?.[1];
      if (!nonce) {
        throw new Error("missing style nonce");
      }
      expect(nonces.has(nonce)).toBe(false);
      nonces.add(nonce);
      expect(html.headers.get("Content-Security-Policy")).toContain(
        `script-src 'self'; style-src 'self' 'nonce-${nonce}';`,
      );
      expect(html.headers.get("Cache-Control")).toBe("no-store");
      expect(html.headers.get("Set-Cookie")).toBeNull();
      expect(html.headers.get("Content-Security-Policy")).toContain(
        "frame-ancestors 'none'",
      );
      expect(html.headers.get("Content-Security-Policy")).not.toContain(
        "unsafe-inline",
      );
      expect(html.headers.get("Referrer-Policy")).toBe("no-referrer");
      const api = await request("/api/admin/session", cookie(token.value));
      expect(api.status).toBe(200);
      expect(await api.json()).toEqual({ authenticated: true, kind: "admin" });
      expect(api.headers.get("Set-Cookie")).toBeNull();
    }
    expect(
      await env.DB.prepare(
        "SELECT absolute_expires_at_ms FROM admin_session",
      ).first("absolute_expires_at_ms"),
    ).toBe(deadline);
  });
  it.each([
    undefined,
    "__Host-bansho_user_session=fictional-general-session; kind=admin",
    "__Host-bansho_admin_session=forged",
    cookie("A".repeat(42) + "B"),
    `${cookie("A".repeat(43))}; ${cookie("B".repeat(43))}`,
  ])(
    "rejects missing, general, forged, noncanonical or duplicated state: %s",
    async (value) => {
      const html = await request("/admin", value);
      expect(html.status).toBe(302);
      expect(html.headers.get("Location")).toBe("/admin/login");
      expect(await html.text()).not.toContain('data-page="admin"');
      const api = await request("/api/admin/session", value);
      expect(api.status).toBe(401);
      expect(api.headers.get("Location")).toBeNull();
      expect(await api.json()).toEqual({
        error: { code: "NOT_AUTHENTICATED" },
      });
    },
  );
  it("rejects a well-formed token that has no persisted admin session", async () => {
    expect(
      (await request("/api/admin/session", cookie(tokens.create().value)))
        .status,
    ).toBe(401);
  });
  it("distinguishes a known expiration from an absent cookie", async () => {
    const token = await addSession(base, base);
    const html = await request("/admin", cookie(token.value));
    expect(html.status).toBe(302);
    expect(html.headers.get("Location")).toBe("/admin/login?reason=expired");
    const api = await request("/api/admin/session", cookie(token.value));
    expect(api.status).toBe(401);
    expect(await api.json()).toEqual({ error: { code: "SESSION_EXPIRED" } });
  });
  it("does not replace a storage failure with permission or forced login", async () => {
    const token = await currentSession();
    await env.DB.prepare("DROP TABLE admin_session").run();
    const html = await request("/admin", cookie(token.value));
    expect(html.status).toBe(503);
    expect(html.headers.get("Location")).toBeNull();
    const body = await html.text();
    expect(body).toContain('data-page="unavailable"');
    expect(body).not.toContain('data-page="admin"');
    const api = await request("/api/admin/session", cookie(token.value));
    expect(api.status).toBe(503);
    expect(await api.json()).toEqual({ error: { code: "AUTH_UNAVAILABLE" } });
  });
  it("never accepts a changed host, a different method or an HTML alias", async () => {
    const token = await currentSession();
    for (const path of ["/admin", "/api/admin/session"]) {
      expect(
        (
          await exports.default.fetch(`https://other.example${path}`, {
            headers: { Cookie: cookie(token.value) },
          })
        ).status,
      ).toBe(403);
      const response = await request(path, cookie(token.value), "POST");
      expect(response.status).toBe(405);
      expect(response.headers.get("Allow")).toBe("GET");
    }
    for (const path of [
      "/admin/",
      "/admin/index.html",
      "/index.html",
      "/assets/index.html",
      "/docs/mocks/admin-users.html",
      "/assets/../admin.html",
    ]) {
      expect((await request(path)).status).toBe(404);
    }
    const script = await request("/assets/admin.js");
    expect(script.status).toBe(200);
    expect(script.headers.get("Cache-Control")).toBe("no-cache");
    expect(script.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect((await request("/assets/missing.js")).status).toBe(404);
  });
});

it("does not query storage for an absent or malformed token", async () => {
  const repository: AdminSessionRepository = { verifyAndTouch: vi.fn() };
  const check = new AdminSessionService(repository, tokens);
  expect(await check.check({ token: undefined })).toEqual({
    kind: "not-authenticated",
  });
  expect(await check.check({ token: "forged" })).toEqual({
    kind: "not-authenticated",
  });
  expect(repository.verifyAndTouch).not.toHaveBeenCalled();
});

it("requires an HTTPS canonical origin in startup settings", () => {
  expect(readPublicOrigin(origin)).toBe(origin);
  for (const value of [
    undefined,
    "",
    "http://localhost:8787",
    origin + "/",
    origin + "/path",
    "https://user:password@example.com",
    "https://example.com?query=1",
  ]) {
    expect(readPublicOrigin(value)).toBeUndefined();
  }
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
