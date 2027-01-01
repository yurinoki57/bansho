import { z } from "zod";
import { expect, it } from "vitest";
import { env } from "cloudflare:workers";
import worker from "../src/index";
import { readPasswordHashProfile } from "../src/di/password-settings";
import { CryptoPasswordHasher } from "../src/adapter/outbound/crypto/password-hasher";
import { CryptoPasswordVerifier } from "../src/adapter/outbound/crypto/password-verifier";
import { CreateAdminUseCase } from "../src/application/use_cases/admin-auth/create-admin";
import { D1AdminBootstrapRepository } from "../src/adapter/outbound/d1/admin-bootstrap-repository";
import { createPrepareAdminLogin } from "../src/di/prepare-admin-login";
import { randomUUID } from "node:crypto";
import accountMigration from "../migrations/0001_admin_account.sql?raw";
import loginMigration from "../migrations/0002_admin_login.sql?raw";

it("defaults to standard and rejects unknown names and non-loopback light settings", () => {
  expect(readPasswordHashProfile(undefined, { kind: "remote" })).toBe(
    "standard-v1",
  );
  expect(readPasswordHashProfile("standard-v1", { kind: "remote" })).toBe(
    "standard-v1",
  );
  for (const value of ["test-light-v1", "", "unknown", { N: 1024 }]) {
    expect(readPasswordHashProfile(value, { kind: "remote" })).toBeUndefined();
  }
  for (const origin of [
    "https://localhost:8787",
    "https://127.0.0.1:8787",
    "https://[::1]:8787",
  ]) {
    expect(
      readPasswordHashProfile("test-light-v1", {
        kind: "local",
        publicOrigin: origin,
        requestOrigin: origin,
      }),
    ).toBe("test-light-v1");
  }
  for (const origin of [
    "https://example.workers.dev",
    "https://localhost.example",
    "http://localhost:8787",
    "https://localhost:8787/path",
    undefined,
  ]) {
    expect(
      readPasswordHashProfile("test-light-v1", {
        kind: "local",
        publicOrigin: origin,
      }),
    ).toBeUndefined();
  }
  expect(
    readPasswordHashProfile("test-light-v1", {
      kind: "local",
      publicOrigin: "https://localhost:8787",
      requestOrigin: "https://example.workers.dev",
    }),
  ).toBeUndefined();
});

it.each(["standard-v1", "test-light-v1"] as const)(
  "creates and verifies only the selected preset %s",
  async (profile) => {
    const password = "fictional-preset-password";
    const hashed = await new CryptoPasswordHasher(profile).hash(password);
    if (hashed.kind !== "hashed") {
      throw new Error("KDF unavailable");
    }
    expect(z.object({ N: z.number() }).parse(JSON.parse(hashed.record)).N).toBe(
      profile === "standard-v1" ? 32768 : 1024,
    );
    expect(z.object({ p: z.number() }).parse(JSON.parse(hashed.record)).p).toBe(
      profile === "standard-v1" ? 3 : 1,
    );
    const record = hashed.record;
    expect(
      await new CryptoPasswordVerifier(profile).verify(password, record),
    ).toEqual({ kind: "verified", matched: true });
    expect(
      await new CryptoPasswordVerifier(profile).verify(
        "wrong-fictional-password",
        record,
      ),
    ).toEqual({ kind: "verified", matched: false });
    expect(
      await new CryptoPasswordVerifier(profile).verify(password, undefined),
    ).toEqual({ kind: "verified", matched: false });
    const other = profile === "standard-v1" ? "test-light-v1" : "standard-v1";
    expect(
      await new CryptoPasswordVerifier(other).verify(password, record),
    ).toEqual({ kind: "unavailable" });
    expect(
      await new CryptoPasswordVerifier(profile).verify(
        password,
        JSON.stringify({
          ...z.record(z.string(), z.unknown()).parse(JSON.parse(hashed.record)),
          N: 1073741824,
        }),
      ),
    ).toEqual({ kind: "unavailable" });
  },
);

it("rejects invalid runtime presets before touching DB or assets, even with a spoofed local Origin", async () => {
  let touched = false;
  const blocked = new Proxy(env.DB, {
    get(): never {
      touched = true;
      throw new Error("DB must remain untouched");
    },
  });
  for (const [profile, origin, requestOrigin] of [
    ["unknown", "https://localhost:8787", "https://localhost:8787"],
    [
      "test-light-v1",
      "https://example.workers.dev",
      "https://example.workers.dev",
    ],
    ["test-light-v1", "https://localhost:8787", "https://example.workers.dev"],
  ] as const) {
    const bindings = {
      ...env,
      PASSWORD_HASH_PROFILE: profile,
      PUBLIC_ORIGIN: origin,
      DB: blocked,
      ASSETS: new Proxy(env.ASSETS, {
        get(): never {
          touched = true;
          throw new Error("Assets must remain untouched");
        },
      }),
    };
    for (const path of [
      "/admin",
      "/admin/login",
      "/api/admin/login",
      "/api/admin/session",
      "/assets/admin.js",
    ]) {
      const response = await worker.fetch(
        new Request(requestOrigin + path),
        bindings,
      );
      expect(response.status).toBe(503);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      expect(response.headers.get("Set-Cookie")).toBeNull();
    }
  }
  for (const profile of ["unknown", "test-light-v1"]) {
    await worker.scheduled(
      { cron: "0 3 * * *", scheduledTime: 0, noRetry(): void {} },
      {
        ...env,
        PUBLIC_ORIGIN: "https://example.workers.dev",
        PASSWORD_HASH_PROFILE: profile,
        DB: blocked,
      },
    );
  }
  expect(touched).toBe(false);
});

it("uses the local light preset through account creation, HTTP login and an unchanged existing account", async () => {
  for (const sql of (accountMigration + loginMigration)
    .split(";")
    .filter((s) => s.trim())) {
    await env.DB.prepare(sql).run();
  }
  const create = new CreateAdminUseCase(
    new D1AdminBootstrapRepository(env.DB),
    new CryptoPasswordHasher("test-light-v1"),
    randomUUID,
  );
  const credentials = {
    userId: "fixture-light-admin",
    password: "fictional-preset-password",
  };
  expect(await create.execute(credentials)).toEqual({ kind: "created" });
  const before = await env.DB.prepare(
    "SELECT password_record FROM admin_account",
  ).first<string>("password_record");
  const request = async (profile: string): Promise<Response> => {
    const prepared = await createPrepareAdminLogin(env.DB).execute({
      sessionToken: undefined,
      browserToken: undefined,
      expiredReason: false,
    });
    if (prepared.kind !== "ready") {
      throw new Error("Request unavailable");
    }
    return worker.fetch(
      new Request("https://localhost:8787/api/admin/login", {
        method: "POST",
        headers: {
          Origin: "https://localhost:8787",
          "Content-Type": "application/json",
          Cookie: "__Host-bansho_admin_login=" + prepared.browserToken,
        },
        body: JSON.stringify({
          ...credentials,
          requestId: prepared.requestId,
          csrfToken: prepared.csrfToken,
        }),
      }),
      { ...env, PASSWORD_HASH_PROFILE: profile },
    );
  };
  expect((await request("standard-v1")).status).toBe(503);
  expect(
    await env.DB.prepare(
      "SELECT password_record FROM admin_account",
    ).first<string>("password_record"),
  ).toBe(before);
  const success = await request("test-light-v1");
  expect(success.status).toBe(200);
  expect(await success.json()).toEqual({ next: "/admin" });
  expect(await create.execute(credentials)).toEqual({ kind: "already-exists" });
  expect(
    await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM admin_account",
    ).first<number>("count"),
  ).toBe(1);
});
