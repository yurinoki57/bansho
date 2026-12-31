import type { VerifyAdminSessionResult } from "../src/application/ports/outbound/admin-session-repository";
import { expect, it, vi } from "vitest";
import { LoginAdminUseCase } from "../src/application/use_cases/admin-auth/login-admin";
import { AdminSessionService } from "../src/application/services/admin-session-service";
import type {
  LoginUnitOfWork,
  LoginSnapshot,
  ConfirmLoginResult,
} from "../src/application/ports/outbound/login-unit-of-work";
import type { AuthTokens } from "../src/application/ports/outbound/auth-tokens";
import type { PasswordVerifier } from "../src/application/ports/outbound/password-verifier";
const id = "11111111-1111-4111-8111-111111111111";
const proof = {
  requestHash: "a".repeat(64),
  browserHash: "b".repeat(64),
  csrfHash: "c".repeat(64),
};
const input = {
  userId: "Fixture-ADMIN",
  password: " fictional-password ",
  requestId: "request",
  browserToken: "browser",
  csrfToken: "csrf",
};
const tokens: AuthTokens = {
  hash: (v) =>
    v === "request"
      ? proof.requestHash
      : v === "browser"
        ? proof.browserHash
        : v === "csrf"
          ? proof.csrfHash
          : undefined,
  create: () => ({ value: "fictional-new-session", hash: "d".repeat(64) }),
  operationId: () => id,
};
const snapshot: LoginSnapshot = {
  kind: "ready",
  now: 1000000,
  request: { ...proof, createdAt: 999999, expiresAt: 1599999 },
  failedAt: [],
  blockedUntil: 0,
  credential: { internalId: id, record: '{ "opaque": true }' },
};
it.each([
  "confirmed",
  "invalid-request",
  "invalid-credentials",
  "limited",
  "unavailable",
] as const)(
  "keeps orchestration order and only returns a secret after %s",
  async (kind) => {
    const events: string[] = [];
    const result: ConfirmLoginResult =
      kind === "limited" ? { kind, retryAfter: 30 } : { kind };
    const unit: LoginUnitOfWork = {
      inspect: vi.fn(() => {
        events.push("inspect");
        return Promise.resolve(snapshot);
      }),
      confirm: vi.fn<LoginUnitOfWork["confirm"]>(() => {
        events.push("confirm");
        return Promise.resolve(result);
      }),
    };
    const verifier: PasswordVerifier = {
      verify: vi.fn<PasswordVerifier["verify"]>(() => {
        events.push("verify");
        return Promise.resolve({ kind: "verified", matched: true });
      }),
    };
    const actual = await new LoginAdminUseCase(unit, verifier, tokens).execute(
      input,
    );
    expect(events).toEqual(["inspect", "verify", "confirm"]);
    expect(unit.inspect).toHaveBeenCalledExactlyOnceWith({
      ...proof,
      userIdNormalised: "fixture-admin",
    });
    expect(verifier.verify).toHaveBeenCalledExactlyOnceWith(
      input.password,
      snapshot.credential?.record,
    );
    expect(actual.kind).toBe(kind === "confirmed" ? "authenticated" : kind);
    expect("sessionToken" in actual).toBe(kind === "confirmed");
    if (kind !== "confirmed") {
      expect(JSON.stringify(actual)).not.toContain("fictional-new-session");
    }
  },
);
it.each([
  {
    label: "expired",
    change: { request: { ...proof, createdAt: 0, expiresAt: 600000 } },
    expected: "invalid-request",
  },
  {
    label: "mismatched request",
    change: {
      request: {
        ...proof,
        csrfHash: proof.requestHash,
        createdAt: 999999,
        expiresAt: 1599999,
      },
    },
    expected: "invalid-request",
  },
  {
    label: "future request",
    change: { request: { ...proof, createdAt: 1000001, expiresAt: 1600001 } },
    expected: "unavailable",
  },
  { label: "blocked", change: { blockedUntil: 1000001 }, expected: "limited" },
])("does not call KDF or confirm for $label", async ({ change, expected }) => {
  const unit: LoginUnitOfWork = {
    inspect: () => Promise.resolve({ ...snapshot, ...change }),
    confirm: vi.fn(),
  };
  const verifier: PasswordVerifier = { verify: vi.fn() };
  expect(
    (await new LoginAdminUseCase(unit, verifier, tokens).execute(input)).kind,
  ).toBe(expected);
  expect(unit.confirm).not.toHaveBeenCalled();
  expect(verifier.verify).not.toHaveBeenCalled();
});
it("validates input even without HTTP and does not acquire state for invalid values", async () => {
  const unit: LoginUnitOfWork = { inspect: vi.fn(), confirm: vi.fn() };
  const verifier: PasswordVerifier = { verify: vi.fn() };
  expect(
    await new LoginAdminUseCase(unit, verifier, tokens).execute({
      ...input,
      password: "short",
    }),
  ).toEqual({ kind: "invalid-input" });
  expect(unit.inspect).not.toHaveBeenCalled();
  expect(verifier.verify).not.toHaveBeenCalled();
});
it("sends failed credentials to atomic confirmation instead of returning before failure accounting", async () => {
  const unit: LoginUnitOfWork = {
    inspect: () => Promise.resolve(snapshot),
    confirm: vi.fn<LoginUnitOfWork["confirm"]>(() =>
      Promise.resolve({ kind: "invalid-credentials" }),
    ),
  };
  const verifier: PasswordVerifier = {
    verify: () => Promise.resolve({ kind: "verified", matched: false }),
  };
  expect(
    await new LoginAdminUseCase(unit, verifier, tokens).execute(input),
  ).toEqual({ kind: "invalid-credentials" });
  expect(unit.confirm).toHaveBeenCalledExactlyOnceWith({
    proof: { ...proof, userIdNormalised: "fixture-admin" },
    credential: snapshot.credential,
    matched: false,
    operationId: id,
    sessionHash: "d".repeat(64),
  });
});
it("does not authorize an apparently valid session from a refusal-only observation", async () => {
  const session = {
    tokenHash: proof.requestHash,
    adminId: id,
    createdAt: 0,
    absoluteExpiresAt: 43200000,
    lastUsedAt: 10,
  };
  const hashTokens: AuthTokens = {
    ...tokens,
    hash: (): string => proof.requestHash,
  };
  const check = new AdminSessionService(
    {
      verifyAndTouch: (): Promise<VerifyAdminSessionResult> =>
        Promise.resolve({
          kind: "observed",
          applied: false,
          session,
          now: 20,
          accountExists: true,
        }),
    },
    hashTokens,
  );
  expect(await check.check({ token: "fictional" })).toEqual({
    kind: "unavailable",
  });
});
