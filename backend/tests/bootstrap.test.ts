import { beforeEach, describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import migration from "../migrations/0001_admin_account.sql?raw";
import { isValidPassword, normaliseUserId } from "../src/domain/credentials";
import type { PasswordRecord } from "../src/adapter/outbound/crypto/password-record";
import { CreateAdminUseCase } from "../src/application/use_cases/admin-auth/create-admin";
import type { PasswordHasher } from "../src/application/ports/outbound/password-hasher";
import type {
  AdminBootstrapRepository,
  NewAdminAccount,
} from "../src/application/ports/outbound/admin-bootstrap-repository";
import { D1AdminBootstrapRepository } from "../src/adapter/outbound/d1/admin-bootstrap-repository";
import { saveAdminOnce } from "../src/adapter/outbound/d1/bootstrap-sql";
import { RestAdminBootstrapRepository } from "../src/adapter/outbound/d1/rest-admin-bootstrap-repository";
import { CryptoPasswordHasher } from "../src/adapter/outbound/crypto/password-hasher";
import { parseOptions } from "../src/adapter/inbound/cli/options";

const internalId = "11111111-1111-4111-8111-111111111111";
const operationId = "22222222-2222-4222-8222-222222222222";
const record = JSON.stringify({
  version: 1,
  algorithm: "scrypt",
  N: 32768,
  r: 8,
  p: 3,
  salt: "A".repeat(22),
  derivedKey: "A".repeat(43),
} satisfies PasswordRecord);
const account: NewAdminAccount = {
  internalId,
  userIdNormalised: "fixture-admin",
  passwordRecord: record,
  operationId,
};

function fakeHasher(): PasswordHasher {
  return {
    hash: vi
      .fn<PasswordHasher["hash"]>()
      .mockResolvedValue({ kind: "hashed", record }),
  };
}

function uuidSequence(): () => string {
  let count = 0;
  return () => (count++ === 0 ? internalId : operationId);
}

describe("credential input rules", () => {
  it("normalises ASCII IDs and rejects whitespace and out-of-range values", () => {
    expect(normaliseUserId("Fixture-ADMIN_1")).toBe("fixture-admin_1");
    for (const value of [
      "ab",
      "a".repeat(65),
      " admin",
      "admin ",
      "admin.name",
      "管理者",
      "adm\nin",
      "admin\n",
    ]) {
      expect(normaliseUserId(value)).toBeUndefined();
    }
    expect(normaliseUserId("a".repeat(3))).toBeDefined();
    expect(normaliseUserId("a".repeat(64))).toBeDefined();
  });
  it("counts codepoints, preserves spaces, and rejects controls and lone surrogates", () => {
    for (const value of [
      "a".repeat(15),
      "a".repeat(128),
      "😀".repeat(15),
      " ".repeat(15),
      " 日本語の検証用パスワードです ",
    ]) {
      expect(isValidPassword(value)).toBe(true);
    }
    for (const value of [
      "a".repeat(14),
      "a".repeat(129),
      "x".repeat(15) + "\n",
      "x".repeat(15) + "\t",
      "x".repeat(15) + "\u0000",
      "x".repeat(15) + "\ud800",
    ]) {
      expect(isValidPassword(value)).toBe(false);
    }
  });
});

describe("create admin use case", () => {
  it("saves only a normalised ID and hashed credential with fresh identifiers", async () => {
    const repository: AdminBootstrapRepository = {
      saveOnce: vi
        .fn<AdminBootstrapRepository["saveOnce"]>()
        .mockResolvedValue({ kind: "created" }),
    };
    const result = await new CreateAdminUseCase(
      repository,
      fakeHasher(),
      uuidSequence(),
    ).execute({ userId: "Fixture-ADMIN", password: "fictional-test-password" });
    expect(result).toEqual({ kind: "created" });
    expect(repository.saveOnce).toHaveBeenCalledExactlyOnceWith(account);
    expect(
      JSON.stringify(vi.mocked(repository.saveOnce).mock.calls),
    ).not.toContain("fictional-test-password");
  });
  it("does not hash or write invalid input", async () => {
    const hasher = fakeHasher();
    const repository: AdminBootstrapRepository = { saveOnce: vi.fn() };
    const useCase = new CreateAdminUseCase(repository, hasher, uuidSequence());
    expect(
      await useCase.execute({
        userId: "bad id",
        password: "fictional-test-password",
      }),
    ).toEqual({ kind: "invalid-input", field: "userId" });
    expect(
      await useCase.execute({ userId: "fixture", password: "short" }),
    ).toEqual({ kind: "invalid-input", field: "password" });
    expect(hasher.hash).not.toHaveBeenCalled();
    expect(repository.saveOnce).not.toHaveBeenCalled();
  });
  it("does not save when the KDF is unavailable", async () => {
    const repository: AdminBootstrapRepository = { saveOnce: vi.fn() };
    const hasher: PasswordHasher = {
      hash: () => Promise.resolve({ kind: "unavailable" }),
    };
    expect(
      await new CreateAdminUseCase(repository, hasher, uuidSequence()).execute({
        userId: "fixture",
        password: "fictional-test-password",
      }),
    ).toEqual({ kind: "unavailable" });
    expect(repository.saveOnce).not.toHaveBeenCalled();
  });
  it.each(["already-exists", "unavailable"] as const)(
    "preserves %s from the persistence boundary",
    async (kind) => {
      const repository: AdminBootstrapRepository = {
        saveOnce: () => Promise.resolve({ kind }),
      };
      expect(
        await new CreateAdminUseCase(
          repository,
          fakeHasher(),
          uuidSequence(),
        ).execute({ userId: "fixture", password: "fictional-test-password" }),
      ).toEqual({ kind });
    },
  );
});

describe("D1 bootstrap persistence", () => {
  beforeEach(async () => {
    await env.DB.prepare("DROP TABLE IF EXISTS admin_account").run();
    await env.DB.prepare(migration).run();
  });
  it("creates one account and never overwrites it on a repeated or concurrent create", async () => {
    const repository = new D1AdminBootstrapRepository(env.DB);
    const results = await Promise.all([
      repository.saveOnce(account),
      repository.saveOnce({
        ...account,
        internalId: "33333333-3333-4333-8333-333333333333",
        operationId: "44444444-4444-4444-8444-444444444444",
      }),
    ]);
    expect(results.map((value) => value.kind).sort()).toEqual([
      "already-exists",
      "created",
    ]);
    expect(
      await env.DB.prepare("SELECT COUNT(*) AS count FROM admin_account").first(
        "count",
      ),
    ).toBe(1);
    const existing = await env.DB.prepare(
      "SELECT internal_id, password_record FROM admin_account",
    ).first();
    expect(
      await repository.saveOnce({
        ...account,
        internalId: "55555555-5555-4555-8555-555555555555",
      }),
    ).toEqual({ kind: "already-exists" });
    expect(
      await env.DB.prepare(
        "SELECT internal_id, password_record FROM admin_account",
      ).first(),
    ).toEqual(existing);
  });
  it("recognises its committed operation after a response loss without reinserting", async () => {
    let inserts = 0;
    const result = await saveAdminOnce(async (sql, parameters) => {
      const response = await env.DB.prepare(sql)
        .bind(...parameters)
        .all();
      if (sql.startsWith("INSERT")) {
        inserts++;
        throw new Error("Simulated response loss");
      }
      return { changes: response.meta.changes, rows: response.results };
    }, account);
    expect(result).toEqual({ kind: "created" });
    expect(inserts).toBe(1);
  });
  it("does not invent success when storage and result lookup are unavailable", async () => {
    await env.DB.prepare("DROP TABLE admin_account").run();
    expect(
      await new D1AdminBootstrapRepository(env.DB).saveOnce(account),
    ).toEqual({ kind: "unavailable" });
  });
});

it("sends only a password record and bound parameters through the remote adapter", async () => {
  let body = "";
  const request: typeof fetch = vi
    .fn<typeof fetch>()
    .mockImplementation((_url, options) => {
      if (typeof options?.body !== "string") {
        throw new Error("Expected JSON body");
      }
      body = options.body;
      return Promise.resolve(
        Response.json({
          success: true,
          result: [{ success: true, results: [], meta: { changes: 1 } }],
        }),
      );
    });
  const repository = new RestAdminBootstrapRepository(
    {
      accountId: "a".repeat(32),
      databaseId: internalId,
      apiToken: "fictional-api-credential",
    },
    request,
  );
  expect(await repository.saveOnce(account)).toEqual({ kind: "created" });
  expect(body).toContain("params");
  expect(body).toContain("scrypt");
  expect(body).not.toContain("fictional-api-credential");
  expect(request).toHaveBeenCalledOnce();
});

it("hashes with a fresh salt and does not retain the plaintext in its output", async () => {
  const hasher = new CryptoPasswordHasher();
  const first = await hasher.hash("fictional-test-password");
  const second = await hasher.hash("fictional-test-password");
  expect(first.kind).toBe("hashed");
  expect(second.kind).toBe("hashed");
  if (first.kind !== "hashed" || second.kind !== "hashed") {
    throw new Error("KDF unavailable");
  }
  const a: unknown = JSON.parse(first.record);
  const b: unknown = JSON.parse(second.record);
  if (
    !a ||
    typeof a !== "object" ||
    !("salt" in a) ||
    typeof a.salt !== "string" ||
    !("derivedKey" in a) ||
    typeof a.derivedKey !== "string"
  ) {
    throw new Error("Invalid record");
  }
  if (
    !b ||
    typeof b !== "object" ||
    !("salt" in b) ||
    typeof b.salt !== "string"
  ) {
    throw new Error("Invalid second record");
  }
  expect(a.salt).not.toBe(b.salt);
  expect(Buffer.from(a.salt, "base64url").byteLength).toBe(16);
  expect(Buffer.from(a.derivedKey, "base64url").byteLength).toBe(32);
  expect(JSON.stringify(first)).not.toContain("fictional-test-password");
});

it("requires an explicit target and never accepts a password argument", () => {
  expect(parseOptions([], "/fixture")).toBeUndefined();
  expect(parseOptions(["--local"], "/fixture")).toEqual({
    kind: "local",
    persistTo: "/fixture/.wrangler/state",
  });
  expect(
    parseOptions(
      ["--local", "--password", "fictional-test-password"],
      "/fixture",
    ),
  ).toBeUndefined();
  expect(parseOptions(["--remote"], "/fixture")).toBeUndefined();
});
