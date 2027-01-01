import { describe, expect, it } from "vitest";
import {
  LoginId,
  InputPassword,
  AdminAccountId,
  AdminAccount,
  StoredCredential,
} from "./credentials";
import {
  AUTH_POLICY,
  AdminLoginRequest,
  AdminSession,
  LoginAttemptLimit,
  TokenHash,
} from "./auth-state";
import { prepareLogin, decideLogin } from "./admin-login-policy";
import { authorizeAdminSession } from "./admin-access-policy";
const hash = "a".repeat(64);
const proof = {
  requestHash: hash,
  browserHash: "b".repeat(64),
  csrfHash: "c".repeat(64),
};
const state = { ...proof, createdAt: 1000000, expiresAt: 1600000 };
function defined<T>(value: T | undefined): T {
  if (value === undefined) {
    throw new Error("Invalid fixture");
  }
  return value;
}
function account(record = "opaque credential"): AdminAccount {
  return new AdminAccount(
    defined(AdminAccountId.restore("11111111-1111-4111-8111-111111111111")),
    defined(LoginId.create("Fixture-admin")),
    StoredCredential.restore(record),
  );
}
const session = {
  tokenHash: hash,
  adminId: account().id.value,
  createdAt: 1000000,
  absoluteExpiresAt: 44200000,
  lastUsedAt: 1000000,
};
it("constructs normalized LoginId and preserves password codepoints without normalization", () => {
  expect(LoginId.create("Fixture_ADMIN")?.value).toBe("fixture_admin");
  for (const input of ["ab", "a".repeat(65), "admin ", "管理者", "admin\n"]) {
    expect(LoginId.create(input)).toBeUndefined();
  }
  for (const input of [" ".repeat(15), "😀".repeat(128), "e\u0301".repeat(8)]) {
    expect(InputPassword.create(input)?.reveal()).toBe(input);
  }
  for (const input of [
    "x".repeat(14),
    "😀".repeat(129),
    "x".repeat(15) + "\ud800",
    "x".repeat(15) + "\n",
  ]) {
    expect(InputPassword.create(input)).toBeUndefined();
  }
  expect(
    JSON.stringify(InputPassword.create("fictional-password")),
  ).not.toContain("fictional-password");
  expect(TokenHash.restore("not-a-hash")).toBeUndefined();
  expect(AdminAccountId.restore("not-an-id")).toBeUndefined();
});
it("compares opaque credential identity without parsing, normalizing or exposing it", () => {
  expect(account().sameCredential(account())).toBe(true);
  expect(account().sameCredential(account("changed"))).toBe(false);
  expect(account().sameCredential(undefined)).toBe(false);
  expect(JSON.stringify(account())).not.toContain("opaque credential");
});
it.each([
  [999999, "unavailable"],
  [1599999, "valid"],
  [1600000, "expired"],
  [1600001, "expired"],
] as const)("checks request boundary at %i", (now, status) => {
  const request = defined(AdminLoginRequest.restore(state));
  expect(request.status(now)).toBe(status);
  expect(request.matches(proof)).toBe(true);
  expect(request.matches({ ...proof, csrfHash: hash })).toBe(false);
  expect(
    AdminLoginRequest.restore({ ...state, expiresAt: state.expiresAt + 1 }),
  ).toBeUndefined();
});
it.each([
  [999999, "unavailable"],
  [4599999, "active"],
  [4600000, "expired"],
  [4600001, "expired"],
] as const)(
  "checks session idle boundary and immutable touch at %i",
  (now, status) => {
    const model = defined(AdminSession.restore(session));
    expect(model.status(now, true)).toBe(status);
    const touched = model.touch(now, true);
    expect(touched?.state.lastUsedAt).toBe(
      status === "active" ? now : undefined,
    );
    expect(model.state.lastUsedAt).toBe(session.lastUsedAt);
    expect(touched?.state.absoluteExpiresAt).toBe(
      status === "active" ? session.absoluteExpiresAt : undefined,
    );
  },
);
it.each([-1, 0, 1])("checks absolute deadline offset %i", (offset) => {
  const model = defined(
    AdminSession.restore({
      ...session,
      lastUsedAt: session.absoluteExpiresAt - 1000,
    }),
  );
  expect(model.status(session.absoluteExpiresAt + offset, true)).toBe(
    offset < 0 ? "active" : "expired",
  );
});
it("does not authorize a refusal read, removed owner, clock reversal or invalid persisted invariant", () => {
  expect(authorizeAdminSession(session, 1000001, true, false)).toBe(
    "unavailable",
  );
  expect(authorizeAdminSession(session, 1000001, false, true)).toBe("missing");
  expect(
    authorizeAdminSession(
      { ...session, lastUsedAt: 1000002 },
      1000001,
      true,
      true,
    ),
  ).toBe("unavailable");
  expect(
    AdminSession.restore({ ...session, absoluteExpiresAt: 1 }),
  ).toBeUndefined();
  expect(
    AdminSession.restore({ ...session, lastUsedAt: session.absoluteExpiresAt }),
  ).toBeUndefined();
});
describe("ID-scoped attempt window and transitions", () => {
  it("counts only the open-left, closed-right window and excludes future timestamps", () => {
    const limit = defined(
      LoginAttemptLimit.restore([700000, 700001, 1000000, 1000001], 0),
    );
    expect(limit.failureCount(1000000)).toBe(2);
  });
  it("blocks the fifth failure, never extends a live block and resets on success", () => {
    let limit = defined(LoginAttemptLimit.restore([], 0));
    for (let i = 0; i < 4; i++) {
      limit = limit.fail(1000000 + i);
      expect(limit.isBlocked(1000000 + i)).toBe(false);
    }
    limit = limit.fail(1000004);
    expect(limit.blockedUntil).toBe(1300004);
    expect(limit.fail(1001000)).toBe(limit);
    expect(limit.retryAfter(1000005)).toBe(300);
    expect(limit.isBlocked(1300004)).toBe(false);
    expect(limit.failureCount(1300004)).toBe(0);
    expect(limit.reset().failureCount(1000004)).toBe(0);
    expect(limit.reset().blockedUntil).toBe(0);
  });
});
it("evaluates request and block before credential identity, requires an account and resets on success", () => {
  const context = {
    proof,
    request: defined(AdminLoginRequest.restore(state)),
    limit: defined(LoginAttemptLimit.restore([1000000], 0)),
    now: 1000001,
  };
  expect(
    prepareLogin({ ...context, proof: { ...proof, csrfHash: hash } }),
  ).toEqual({ kind: "invalid-request" });
  expect(prepareLogin({ ...context, request: undefined })).toEqual({
    kind: "invalid-request",
  });
  expect(decideLogin(context, account(), account("changed"), true)).toEqual({
    kind: "unavailable",
  });
  expect(decideLogin(context, undefined, undefined, true).kind).toBe(
    "invalid-credentials",
  );
  const success = decideLogin(context, account(), account(), true);
  expect(success.kind).toBe("success");
  if (success.kind === "success") {
    expect(success.limit.blockedUntil).toBe(0);
    expect(success.limit.failureCount(context.now)).toBe(0);
  }
  expect(
    decideLogin(
      { ...context, limit: defined(LoginAttemptLimit.restore([], 1000002)) },
      account(),
      undefined,
      true,
    ).kind,
  ).toBe("limited");
  expect(AUTH_POLICY.failureThreshold).toBe(5);
});
