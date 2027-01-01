import { expect, it, vi } from "vitest";
import { CheckAdminSessionUseCase } from "../src/application/use_cases/admin-auth/check-admin-session";
import { GetGeneralUserUseCase } from "../src/application/use_cases/general-users/get-general-user";
import { PrepareAdminLoginUseCase } from "../src/application/use_cases/admin-auth/prepare-admin-login";
import type { AdminSessionCheckResult } from "../src/application/services/admin-session-service";
import type { GeneralUserQueries } from "../src/application/ports/outbound/general-user-queries";
import type { AdminLoginRequestRepository } from "../src/application/ports/outbound/admin-login-request-repository";
import { CryptoAuthTokens } from "../src/adapter/outbound/crypto/auth-tokens";

it.each([
  "authenticated",
  "not-authenticated",
  "expired",
  "unavailable",
] as const)(
  "preserves %s across the public session check boundary",
  async (kind) => {
    const check = vi.fn((): Promise<AdminSessionCheckResult> =>
      Promise.resolve({ kind }),
    );
    const result = await new CheckAdminSessionUseCase({ check }).execute({
      token: "fictional",
    });
    expect(result).toEqual({ kind });
    expect(check).toHaveBeenCalledExactlyOnceWith({ token: "fictional" });
  },
);

it.each(["not-authenticated", "expired", "unavailable"] as const)(
  "does not fetch a user when the session service returns %s",
  async (kind) => {
    const queries: GeneralUserQueries = { list: vi.fn(), find: vi.fn() };
    const check = vi.fn((): Promise<AdminSessionCheckResult> =>
      Promise.resolve({ kind }),
    );
    const result = await new GetGeneralUserUseCase({ check }, queries).execute({
      sessionToken: "fictional",
      id: "11111111-1111-4111-8111-111111111111",
    });
    expect(result).toEqual({ kind });
    expect(check).toHaveBeenCalledExactlyOnceWith({ token: "fictional" });
    expect(queries.find).not.toHaveBeenCalled();
  },
);

it.each([
  ["authenticated", "redirect"],
  ["unavailable", "unavailable"],
] as const)("does not issue login state for %s", async (kind, expected) => {
  const repository: AdminLoginRequestRepository = { save: vi.fn() };
  const tokens = new CryptoAuthTokens();
  const create = vi.spyOn(tokens, "create");
  const check = vi.fn((): Promise<AdminSessionCheckResult> =>
    Promise.resolve({ kind }),
  );
  const result = await new PrepareAdminLoginUseCase(
    { check },
    repository,
    tokens,
  ).execute({
    sessionToken: "fictional",
    browserToken: undefined,
    expiredReason: false,
  });
  expect(result).toEqual({ kind: expected });
  expect(check).toHaveBeenCalledExactlyOnceWith({ token: "fictional" });
  expect(repository.save).not.toHaveBeenCalled();
  expect(create).not.toHaveBeenCalled();
});
