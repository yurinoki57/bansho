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
import { beforeEach, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import accountMigration from "../migrations/0001_admin_account.sql?raw";
import loginMigration from "../migrations/0002_admin_login.sql?raw";
import actionMigration from "../migrations/0003_admin_action_token.sql?raw";
import {
  AdminAccount,
  AdminAccountId,
  LoginId,
  StoredCredential,
} from "../src/domain/credentials";
import {
  AdminLoginRequest,
  AdminSession,
  LoginAttemptLimit,
  AUTH_POLICY,
} from "../src/domain/auth-state";
import { decideLogin } from "../src/domain/admin-login-policy";
import { D1LoginUnitOfWork } from "../src/adapter/outbound/d1/login-unit-of-work";
import { D1AdminSessionRepository } from "../src/adapter/outbound/d1/admin-session-repository";
import { D1AuthStateUnitOfWork } from "../src/adapter/outbound/d1/auth-state-unit-of-work";
const now = 10000000;
const id = "11111111-1111-4111-8111-111111111111";
const operationId = "22222222-2222-4222-8222-222222222222";
const proof = {
  userIdNormalised: "fixture-admin",
  requestHash: "a".repeat(64),
  browserHash: "b".repeat(64),
  csrfHash: "c".repeat(64),
};
const sessionHash = "d".repeat(64);
function defined<T>(v: T | undefined): T {
  if (v === undefined) {
    throw new Error("Invalid fixture");
  }
  return v;
}
function account(record: string): AdminAccount {
  return new AdminAccount(
    defined(AdminAccountId.restore(id)),
    defined(LoginId.create(proof.userIdNormalised)),
    StoredCredential.restore(record),
  );
}
async function count(table: string): Promise<unknown> {
  return env.DB.prepare(`SELECT COUNT(*) AS count FROM ${table}`).first(
    "count",
  );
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
    "general_user",
    "admin_action_token",
    "auth_decision",
    "admin_session",
    "admin_login_request",
    "admin_login_failure",
    "admin_login_limit",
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
});
const cases = [
  { name: "success" },
  { name: "wrong password", matched: false },
  { name: "nonexistent matching dummy", exists: false },
  { name: "changed credential", record: '{"changed":true}' },
  { name: "deleted credential", exists: false, expected: true },
  { name: "account appeared", expected: false },
  { name: "expired request", created: now - 600000 },
  { name: "just before request deadline", created: now - 599999 },
  { name: "after request deadline", created: now - 600001 },
  { name: "backwards clock", created: now + 1 },
  { name: "consumed request", request: false },
  { name: "active block", blocked: now + 1 },
  { name: "block boundary", blocked: now },
  { name: "fourth failure", matched: false, failures: 3 },
  { name: "fifth failure", matched: false, failures: 4 },
  {
    name: "old failure excluded",
    matched: false,
    failures: 3,
    extra: now - 300000,
  },
  {
    name: "left-open boundary included",
    matched: false,
    failures: 3,
    extra: now - 299999,
  },
  {
    name: "future failure excluded",
    matched: false,
    failures: 3,
    extra: now + 1,
  },
  {
    name: "right-closed boundary included",
    matched: false,
    failures: 3,
    extra: now,
  },
  {
    name: "block precedes identity change",
    blocked: now + 1,
    record: '{"changed":true}',
  },
  { name: "request precedes block", request: false, blocked: now + 1 },
];
it.each(cases)(
  "matches pure Domain decision and persisted effects: $name",
  async (c) => {
    const {
      exists = true,
      expected = exists,
      record = "{}",
      matched = true,
      created = now - 1,
      request = true,
      blocked = 0,
      failures = 0,
      extra,
    } = c;
    if (exists) {
      await env.DB.prepare(
        "INSERT INTO admin_account VALUES(1,?,'fixture-admin',?,?,0)",
      )
        .bind(id, record, operationId)
        .run();
    }
    if (request) {
      await env.DB.prepare("INSERT INTO admin_login_request VALUES(?,?,?,?,?)")
        .bind(
          proof.requestHash,
          proof.browserHash,
          proof.csrfHash,
          created,
          created + 600000,
        )
        .run();
    }
    const failedAt = Array.from({ length: failures }, (_, i) => now - 10 - i);
    if (extra !== undefined) {
      failedAt.push(extra);
    }
    for (const [i, t] of failedAt.entries()) {
      await env.DB.prepare("INSERT INTO admin_login_failure VALUES(?,?,?)")
        .bind(`fixture-${String(i)}`, proof.userIdNormalised, t)
        .run();
    }
    await env.DB.prepare("INSERT INTO admin_login_limit VALUES(?,?)")
      .bind(proof.userIdNormalised, blocked)
      .run();
    const context = {
      proof,
      now,
      request: request
        ? defined(
            AdminLoginRequest.restore({
              ...proof,
              createdAt: created,
              expiresAt: created + 600000,
            }),
          )
        : undefined,
      limit: defined(LoginAttemptLimit.restore(failedAt, blocked)),
    };
    const decision = decideLogin(
      context,
      expected ? account("{}") : undefined,
      exists ? account(record) : undefined,
      matched,
    );
    const result = await new D1LoginUnitOfWork(env.DB, undefined, now).confirm({
      proof,
      credential: expected ? { internalId: id, record: "{}" } : undefined,
      matched,
      operationId,
      sessionHash,
    });
    const kind = decision.kind === "success" ? "confirmed" : decision.kind;
    expect(result.kind).toBe(kind);
    if (result.kind === "limited" && decision.kind === "limited") {
      expect(result.retryAfter).toBe(decision.retryAfter);
    }
    const success = decision.kind === "success";
    const counted = "countFailure" in decision && decision.countFailure;
    expect(await count("admin_session")).toBe(success ? 1 : 0);
    expect(await count("admin_login_request")).toBe(
      request && !success ? 1 : 0,
    );
    expect(await count("admin_login_failure")).toBe(
      success ? 0 : failedAt.length + (counted ? 1 : 0),
    );
    const limit = await env.DB.prepare(
      "SELECT blocked_until_ms FROM admin_login_limit",
    ).first("blocked_until_ms");
    expect(limit).toBe(
      success
        ? null
        : decision.kind === "limited" && counted
          ? decision.limit.blockedUntil
          : blocked,
    );
    expect(await count("auth_decision")).toBe(0);
    if (success) {
      const row = await env.DB.prepare(
        "SELECT created_at_ms,absolute_expires_at_ms,last_used_at_ms FROM admin_session",
      ).first();
      expect(row).toEqual({
        created_at_ms: now,
        absolute_expires_at_ms: now + AUTH_POLICY.sessionLifetime,
        last_used_at_ms: now,
      });
    }
  },
);
it.each([-1, 0, 1])(
  "matches session SQL, Domain touch and cleanup at idle offset %i",
  async (offset) => {
    await env.DB.prepare(
      "INSERT INTO admin_account VALUES(1,?,'fixture-admin','{}',?,0)",
    )
      .bind(id, operationId)
      .run();
    const createdAt = now - AUTH_POLICY.sessionIdle - offset;
    const state = {
      tokenHash: sessionHash,
      adminId: id,
      createdAt,
      lastUsedAt: createdAt,
      absoluteExpiresAt: createdAt + AUTH_POLICY.sessionLifetime,
    };
    await env.DB.prepare("INSERT INTO admin_session VALUES(?,?,?,?,?)")
      .bind(sessionHash, id, createdAt, state.absoluteExpiresAt, createdAt)
      .run();
    const model = defined(AdminSession.restore(state));
    const touch = model.touch(now, true);
    const result = await new D1AdminSessionRepository(
      env.DB,
      now,
    ).verifyAndTouch(sessionHash);
    expect(result.kind).toBe("observed");
    if (result.kind !== "observed") {
      throw new Error("Expected observation");
    }
    expect(result.applied).toBe(touch !== undefined);
    expect(result.session.lastUsedAt).toBe(
      touch?.state.lastUsedAt ?? createdAt,
    );
    await new D1AuthStateUnitOfWork(env.DB, now).pruneExpired();
    expect(await count("admin_session")).toBe(model.expired(now) ? 0 : 1);
  },
);
