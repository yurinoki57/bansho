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
import type { VerifyGeneralSessionResult } from "../src/application/ports/outbound/general-session-repository";
import { beforeEach, describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { z } from "zod";
import accountMigration from "../migrations/0001_admin_account.sql?raw";
import loginMigration from "../migrations/0002_admin_login.sql?raw";
import actionMigration from "../migrations/0003_admin_action_token.sql?raw";
import userMigration from "../migrations/0004_general_user.sql?raw";
import mutationMigration from "../migrations/0005_admin_user_mutation_decision.sql?raw";
import sessionSchema from "../migrations/0006_general_session.sql?raw";
import sharedMigration from "../migrations/0020_browser_login.sql?raw";
import rpMigration from "../migrations/0021_rp_session.sql?raw";
const browserMigration =
  sharedMigration + rpMigration + emailMigration + resetMigration;
const sessionMigration = sessionSchema + browserMigration;
import {
  GeneralSession,
  GeneralSessionId,
  GENERAL_SESSION_POLICY,
} from "../src/domain/general-session";
import { GeneralUserId } from "../src/domain/general-user";
import { TokenHash } from "../src/domain/auth-state";
import { GeneralSessionService } from "../src/application/services/general-session-service";
import { AdminSessionService } from "../src/application/services/admin-session-service";
import { D1GeneralSessionRepository } from "../src/adapter/outbound/d1/general-session-repository";
import { D1AdminSessionRepository } from "../src/adapter/outbound/d1/admin-session-repository";
import { D1AuthStateUnitOfWork } from "../src/adapter/outbound/d1/auth-state-unit-of-work";
import { D1GeneralUserDeleteUnitOfWork } from "../src/adapter/outbound/d1/general-user-delete-unit-of-work";
import { CryptoAuthTokens } from "../src/adapter/outbound/crypto/auth-tokens";
const tokens = new CryptoAuthTokens();
const base = 100_000_000;
const userId = "22222222-2222-4222-8222-222222222222";
const adminId = "11111111-1111-4111-8111-111111111111";
function required<T>(value: T | undefined): T {
  if (value === undefined) {
    throw new Error("Missing fictional fixture");
  }
  return value;
}
function service(now: number | null = base): GeneralSessionService {
  return new GeneralSessionService(
    new D1GeneralSessionRepository(env.DB, now),
    tokens,
  );
}
async function addUser(id = userId, loginId = "fixture-user"): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO general_user VALUES (?, ?, 'fictional', '{}', 1, 0)",
  )
    .bind(id, loginId)
    .run();
}
async function session(
  created = base,
  last = created,
): Promise<{ readonly token: string; readonly model: GeneralSession }> {
  const prepared = service(created).prepare(
    required(GeneralUserId.restore(userId)),
  );
  if (prepared.kind !== "prepared") {
    throw new Error("Unable to prepare fixture");
  }
  const first = required(
    GeneralSession.create(prepared.id, prepared.user, prepared.hash, created),
  );
  const model = required(
    GeneralSession.restore({ ...first.state, lastUsedAt: last }),
  );
  const state = model.state;
  await env.DB.prepare(
    "INSERT INTO general_session(internal_id,token_hash,general_user_id,created_at_ms,absolute_expires_at_ms,last_used_at_ms) VALUES (?, ?, ?, ?, ?, ?)",
  )
    .bind(
      state.id,
      state.tokenHash,
      state.generalUserId,
      state.createdAt,
      state.absoluteExpiresAt,
      state.lastUsedAt,
    )
    .run();
  return { token: prepared.token, model };
}
async function adminProof(): Promise<{
  readonly sessionHash: string;
  readonly actionHash: string;
}> {
  await env.DB.prepare(
    "INSERT INTO admin_account VALUES (1, ?, 'fixture-admin', '{}', ?, 0)",
  )
    .bind(adminId, tokens.operationId())
    .run();
  const admin = tokens.create(),
    action = tokens.create();
  await env.DB.prepare("INSERT INTO admin_session VALUES (?, ?, ?, ?, ?)")
    .bind(admin.hash, adminId, base, base + 43200000, base)
    .run();
  await env.DB.prepare("INSERT INTO admin_action_token VALUES (?, ?, ?, ?)")
    .bind(action.hash, admin.hash, base, base + 600000)
    .run();
  return { sessionHash: admin.hash, actionHash: action.hash };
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
  for (const sql of (
    accountMigration +
    loginMigration +
    actionMigration +
    userMigration +
    mutationMigration +
    sessionMigration +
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
    .filter((s) => s.trim())) {
    await env.DB.prepare(sql).run();
  }
  await addUser();
});
describe("general session identity and issuance candidate", () => {
  it("creates distinct random candidates, stores only the hash and preserves the internal identities", async () => {
    const first = service().prepare(required(GeneralUserId.restore(userId)));
    const second = service().prepare(required(GeneralUserId.restore(userId)));
    expect(first.kind).toBe("prepared");
    expect(second.kind).toBe("prepared");
    if (first.kind === "prepared" && second.kind === "prepared") {
      expect(first.id.value).not.toBe(second.id.value);
      expect(first.token).not.toBe(second.token);
      expect(tokens.hash(first.token)).toBe(first.hash.value);
      expect(
        await env.DB.prepare(
          "SELECT COUNT(*) AS count FROM general_session",
        ).first("count"),
      ).toBe(0);
    }
    const issued = await session();
    expect(issued.model.state.generalUserId).toBe(userId);
    const rows = await env.DB.prepare("SELECT * FROM general_session").all();
    expect(JSON.stringify(rows.results)).not.toContain(issued.token);
    expect(issued.model.state.tokenHash).toBe(tokens.hash(issued.token));
    expect(Object.isFrozen(issued.model.state)).toBe(true);
  });
  it.each([
    { id: "not-a-uuid" },
    { generalUserId: "admin" },
    { tokenHash: "not-a-hash" },
    { createdAt: -1 },
    { createdAt: 1.5 },
    { absoluteExpiresAt: base + 43200001 },
    { lastUsedAt: base - 1 },
    { lastUsedAt: base + 43200000 },
    { lastUsedAt: Number.NaN },
  ])("rejects malformed session state %#", (patch) => {
    expect(
      GeneralSession.restore({
        id: "33333333-3333-4333-8333-333333333333",
        tokenHash: "a".repeat(64),
        generalUserId: userId,
        createdAt: base,
        absoluteExpiresAt: base + 43200000,
        lastUsedAt: base,
        ...patch,
      }),
    ).toBeUndefined();
  });
  it("rejects a creation time that would overflow the absolute deadline", () => {
    expect(
      GeneralSession.create(
        required(GeneralSessionId.restore(tokens.operationId())),
        required(GeneralUserId.restore(userId)),
        required(TokenHash.restore("a".repeat(64))),
        Number.MAX_SAFE_INTEGER,
      ),
    ).toBeUndefined();
  });
  it("does not treat random, malformed or absent tokens as sessions", async () => {
    for (const value of [
      undefined,
      "forged",
      tokens.create().value,
      "header.payload.signature",
    ]) {
      expect(await service().check(value)).toEqual({
        kind: "not-authenticated",
      });
    }
  });
});
describe("DB and Domain parity for current state", () => {
  it.each([
    [base, base, base, "active"],
    [base, base, base + 14399999, "active"],
    [base, base, base + 14400000, "expired"],
    [base, base, base + 14400001, "expired"],
    [base, base + 42000000, base + 43199999, "active"],
    [base, base + 42000000, base + 43200000, "expired"],
    [base, base + 42000000, base + 43200001, "expired"],
    [base, base, base - 1, "unavailable"],
    [base, base + 1000, base + 999, "unavailable"],
  ] as const)(
    "compares created %i / last %i / now %i with the model",
    async (created, last, now, expected) => {
      const issued = await session(created, last);
      expect(issued.model.status(now, true)).toBe(expected);
      const result = await service(now).check(issued.token);
      expect(result.kind).toBe(
        expected === "active" ? "authenticated" : expected,
      );
      expect(
        await env.DB.prepare(
          "SELECT last_used_at_ms FROM general_session",
        ).first("last_used_at_ms"),
      ).toBe(expected === "active" ? now : last);
      expect(
        await env.DB.prepare(
          "SELECT absolute_expires_at_ms FROM general_session",
        ).first("absolute_expires_at_ms"),
      ).toBe(created + GENERAL_SESSION_POLICY.lifetime);
    },
  );
  it("never revives an expired session on repeated checks", async () => {
    const issued = await session();
    expect(await service(base + 14400000).check(issued.token)).toEqual({
      kind: "expired",
    });
    expect(await service(base + 14400001).check(issued.token)).toEqual({
      kind: "expired",
    });
    expect(
      await env.DB.prepare("SELECT last_used_at_ms FROM general_session").first(
        "last_used_at_ms",
      ),
    ).toBe(base);
  });
  it("uses the SQLite production clock when no override is supplied", async () => {
    const now = z
      .number()
      .int()
      .parse(
        await env.DB.prepare(
          "SELECT CAST(unixepoch('subsec') * 1000 AS INTEGER) AS now",
        ).first("now"),
      );
    const issued = await session(now - 1000);
    expect((await service(null).check(issued.token)).kind).toBe(
      "authenticated",
    );
  });
  it("rejects an active-looking observation if its atomic update was not applied", async () => {
    const issued = await session();
    const fake = new GeneralSessionService(
      {
        verifyAndTouch: (): Promise<VerifyGeneralSessionResult> =>
          Promise.resolve({
            kind: "observed",
            applied: false,
            now: base,
            userExists: true,
            session: { ...issued.model.state },
          }),
      },
      tokens,
    );
    expect(await fake.check(issued.token)).toEqual({ kind: "unavailable" });
  });
  it("rejects an observed session with a missing user", async () => {
    const issued = await session();
    const fake = new GeneralSessionService(
      {
        verifyAndTouch: (): Promise<VerifyGeneralSessionResult> =>
          Promise.resolve({
            kind: "observed",
            applied: false,
            now: base,
            userExists: false,
            session: { ...issued.model.state },
          }),
      },
      tokens,
    );
    expect(await fake.check(issued.token)).toEqual({
      kind: "not-authenticated",
    });
  });
  it("rejects an observation for a different token even if storage marks it applied", async () => {
    const issued = await session();
    const fake = new GeneralSessionService(
      {
        verifyAndTouch: (): Promise<VerifyGeneralSessionResult> =>
          Promise.resolve({
            kind: "observed",
            applied: true,
            now: base,
            userExists: true,
            session: { ...issued.model.state, tokenHash: tokens.create().hash },
          }),
      },
      tokens,
    );
    expect(await fake.check(issued.token)).toEqual({ kind: "unavailable" });
  });
  it("fails closed on database errors without updating last usage", async () => {
    const issued = await session();
    await env.DB.prepare(
      "CREATE TRIGGER session_failure BEFORE UPDATE ON general_session BEGIN SELECT RAISE(ABORT, 'fictional failure'); END",
    ).run();
    expect(await service(base + 1).check(issued.token)).toEqual({
      kind: "unavailable",
    });
    expect(
      await env.DB.prepare("SELECT last_used_at_ms FROM general_session").first(
        "last_used_at_ms",
      ),
    ).toBe(base);
  });
  it("fails closed if the persistence boundary itself is unavailable", async () => {
    const issued = await session();
    const failed = new Proxy(env.DB, {
      get(): never {
        throw new Error("fictional storage failure");
      },
    });
    expect(
      await new GeneralSessionService(
        new D1GeneralSessionRepository(failed),
        tokens,
      ).check(issued.token),
    ).toEqual({ kind: "unavailable" });
  });
});
describe("general and admin identity boundaries", () => {
  it("preserves a session across ID/display edits by using the internal UUID", async () => {
    const issued = await session();
    await env.DB.prepare(
      "UPDATE general_user SET user_id_normalised='edited-user',display_name='edited',version=version+1 WHERE internal_id=?",
    )
      .bind(userId)
      .run();
    const result = await service(base + 1).check(issued.token);
    expect(result.kind).toBe("authenticated");
    if (result.kind === "authenticated") {
      expect(result.generalUserId).toBe(userId);
      expect(result.sessionId).toBe(issued.model.state.id);
    }
  });
  it("cascades the existing admin deletion and rejects an old token after external ID reuse", async () => {
    const issued = await session(),
      proof = await adminProof();
    expect(
      await new D1GeneralUserDeleteUnitOfWork(env.DB, base + 1).confirm({
        ...proof,
        operationId: tokens.operationId(),
        id: required(GeneralUserId.restore(userId)),
        expectedVersion: 1,
      }),
    ).toEqual({ kind: "deleted" });
    expect(
      await env.DB.prepare(
        "SELECT COUNT(*) AS count FROM general_session",
      ).first("count"),
    ).toBe(0);
    await addUser("44444444-4444-4444-8444-444444444444");
    expect(await service(base + 2).check(issued.token)).toEqual({
      kind: "not-authenticated",
    });
    expect(
      await env.DB.prepare("SELECT COUNT(*) AS count FROM admin_account").first(
        "count",
      ),
    ).toBe(1);
  });
  it("rolls back both the user and session if a cascade fails during deletion", async () => {
    await session();
    const proof = await adminProof();
    await env.DB.prepare(
      "CREATE TRIGGER session_delete_failure BEFORE DELETE ON general_session BEGIN SELECT RAISE(ABORT, 'fictional failure'); END",
    ).run();
    expect(
      await new D1GeneralUserDeleteUnitOfWork(env.DB, base + 1).confirm({
        ...proof,
        operationId: tokens.operationId(),
        id: required(GeneralUserId.restore(userId)),
        expectedVersion: 1,
      }),
    ).toEqual({ kind: "result-unknown" });
    expect(
      await env.DB.prepare("SELECT COUNT(*) AS count FROM general_user").first(
        "count",
      ),
    ).toBe(1);
    expect(
      await env.DB.prepare(
        "SELECT COUNT(*) AS count FROM general_session",
      ).first("count"),
    ).toBe(1);
    expect(
      await env.DB.prepare(
        "SELECT COUNT(*) AS count FROM admin_action_token",
      ).first("count"),
    ).toBe(1);
  });
  it("does not accept an admin token for a general session or the reverse", async () => {
    const issued = await session();
    await adminProof();
    const admin = tokens.create();
    await env.DB.prepare("INSERT INTO admin_session VALUES (?, ?, ?, ?, ?)")
      .bind(admin.hash, adminId, base, base + 43200000, base)
      .run();
    expect(await service().check(admin.value)).toEqual({
      kind: "not-authenticated",
    });
    expect(
      await new AdminSessionService(
        new D1AdminSessionRepository(env.DB, base),
        tokens,
      ).check({ token: issued.token }),
    ).toEqual({ kind: "not-authenticated" });
  });
});
describe("expiry cleanup and storage invariants", () => {
  it("purges idle/absolute-expired sessions while preserving live sessions and the user", async () => {
    await session();
    await session(base - 43200000, base - 1);
    const live = await session(base + 2000);
    expect(
      await new D1AuthStateUnitOfWork(env.DB, base + 14400000).pruneExpired(),
    ).toEqual({ kind: "completed" });
    const remaining = await env.DB.prepare(
      "SELECT internal_id FROM general_session",
    ).all();
    expect(remaining.results).toEqual([{ internal_id: live.model.state.id }]);
    expect(
      await env.DB.prepare("SELECT COUNT(*) AS count FROM general_user").first(
        "count",
      ),
    ).toBe(1);
  });
  it("rolls back general cleanup when a later admin deletion fails", async () => {
    await session();
    await env.DB.prepare(
      "INSERT INTO admin_login_limit VALUES ('fictional', 0)",
    ).run();
    await env.DB.prepare(
      "CREATE TRIGGER prune_failure BEFORE DELETE ON admin_login_limit BEGIN SELECT RAISE(ABORT, 'fictional failure'); END",
    ).run();
    expect(
      await new D1AuthStateUnitOfWork(env.DB, base + 14400000).pruneExpired(),
    ).toEqual({ kind: "unavailable" });
    expect(
      await env.DB.prepare(
        "SELECT COUNT(*) AS count FROM general_session",
      ).first("count"),
    ).toBe(1);
  });
  it("enforces foreign keys, immutable deadline shape and hashed-only storage", async () => {
    for (const [id, hash, user, created, absolute, last] of [
      [tokens.operationId(), "raw-token", userId, base, base + 43200000, base],
      [
        tokens.operationId(),
        "a".repeat(64),
        "55555555-5555-4555-8555-555555555555",
        base,
        base + 43200000,
        base,
      ],
      [
        tokens.operationId(),
        "a".repeat(64),
        userId,
        base,
        base + 43200001,
        base,
      ],
      [
        tokens.operationId(),
        "a".repeat(64),
        userId,
        base,
        base + 43200000,
        base - 1,
      ],
      [
        tokens.operationId(),
        "a".repeat(64),
        userId,
        base,
        base + 43200000,
        base + 43200000,
      ],
    ] as const) {
      await expect(
        env.DB.prepare(
          "INSERT INTO general_session(internal_id,token_hash,general_user_id,created_at_ms,absolute_expires_at_ms,last_used_at_ms) VALUES (?, ?, ?, ?, ?, ?)",
        )
          .bind(id, hash, user, created, absolute, last)
          .run(),
      ).rejects.toThrow();
    }
  });
});
