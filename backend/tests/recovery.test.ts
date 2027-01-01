import resetMigration from "../migrations/0024_password_reset.sql?raw";
import sharedMigration from "../migrations/0020_browser_login.sql?raw";
import rpMigration from "../migrations/0021_rp_session.sql?raw";
const browserMigration = sharedMigration + rpMigration;
import standardLogoutMigration from "../migrations/0013_standard_logout_request.sql?raw";
import adminLogoutMigration from "../migrations/0012_admin_logout.sql?raw";
import logoutMigration from "../migrations/0011_general_logout.sql?raw";
import oidcTokenMigration from "../migrations/0009_oidc_token.sql?raw";
import loginReasonMigration from "../migrations/0010_general_login_reason.sql?raw";
import oidcAuthorizationMigration from "../migrations/0008_oidc_authorization.sql?raw";
import generalLoginMigration from "../migrations/0007_general_login.sql?raw";
import generalSessionMigration from "../migrations/0006_general_session.sql?raw";
import { beforeEach, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import accountMigration from "../migrations/0001_admin_account.sql?raw";
import loginMigration from "../migrations/0002_admin_login.sql?raw";
import mutationMigration from "../migrations/0005_admin_user_mutation_decision.sql?raw";
import userMigration from "../migrations/0004_general_user.sql?raw";
import actionMigration from "../migrations/0003_admin_action_token.sql?raw";
import clearSql from "../../scripts/cloudflare/recovery.sql?raw";
import probeSql from "../../scripts/cloudflare/recovery-probe.sql?raw";
const TABLES = [
  "password_reset",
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
  "browser_login",
  "admin_user_mutation_decision",
  "admin_action_token",
  "admin_session",
  "admin_login_request",
  "admin_login_failure",
  "admin_login_limit",
  "auth_decision",
];
async function counts(): Promise<unknown[]> {
  return Promise.all(
    TABLES.map((name) =>
      env.DB.prepare(`SELECT COUNT(*) AS count FROM ${name}`).first("count"),
    ),
  );
}
beforeEach(async () => {
  for (const table of [...TABLES, "general_user", "admin_account"]) {
    await env.DB.prepare(`DROP TABLE IF EXISTS ${table}`).run();
  }
  for (const sql of (
    accountMigration +
    loginMigration +
    actionMigration +
    userMigration +
    mutationMigration +
    generalSessionMigration +
    browserMigration +
    generalLoginMigration +
    oidcAuthorizationMigration +
    oidcTokenMigration +
    loginReasonMigration +
    logoutMigration +
    adminLogoutMigration +
    standardLogoutMigration +
    resetMigration
  )
    .split(";")
    .filter((sql) => sql.trim())) {
    await env.DB.prepare(sql).run();
  }
  await env.DB.prepare(
    "INSERT INTO password_reset(token_hash,source,created_ms,expires_ms,confirmed) VALUES ('fixture-reset','fixture-ip',0,300000,1)",
  ).run();
  await env.DB.prepare(
    "INSERT INTO standard_logout_request VALUES ('fixture-stage','fixture-hash','fixture-sealed',0,600000)",
  ).run();
  await env.DB.prepare(
    "INSERT INTO admin_logout_operation(operation_id,target_hash,admin_id,browser_hash,csrf_hash,created_at_ms,expires_at_ms,retain_until_ms) VALUES ('99999999-9999-4999-8999-999999999999',?1,'11111111-1111-4111-8111-111111111111',?1,?1,0,600000,86400000)",
  )
    .bind("a".repeat(64))
    .run();
  await env.DB.prepare(
    "INSERT INTO admin_logout_decision(decision_id,operation_id,outcome,now_ms) VALUES ('fixture-admin-logout','99999999-9999-4999-8999-999999999999','invalid-request',0)",
  ).run();
  await env.DB.prepare(
    "INSERT INTO general_logout_operation(operation_id,created_at_ms,expires_at_ms,retain_until_ms) VALUES ('88888888-8888-4888-8888-888888888888',0,600000,86400000)",
  ).run();
  await env.DB.prepare(
    "INSERT INTO general_logout_decision(decision_id,operation_id,outcome,now_ms) VALUES ('fixture-logout','88888888-8888-4888-8888-888888888888','invalid-request',0)",
  ).run();
  await env.DB.prepare(
    "INSERT INTO admin_user_mutation_decision VALUES ('fixture-mutation','create','SUCCESS','fixture-target',0)",
  ).run();
  await env.DB.prepare("INSERT INTO general_user VALUES (?, ?, ?, ?, 1, 0)")
    .bind(
      "22222222-2222-4222-8222-222222222222",
      "fixture-user",
      "架空利用者",
      '{"fictional":true}',
    )
    .run();
  await env.DB.prepare(
    "INSERT INTO browser_login VALUES ('fixture','fixture','22222222-2222-4222-8222-222222222222',0,0,0)",
  ).run();
  await env.DB.prepare(
    "INSERT INTO rp_session VALUES ('fixture','rp','hash',0,0,60000,NULL)",
  ).run();
  await env.DB.prepare(
    "INSERT INTO general_session(internal_id,token_hash,general_user_id,created_at_ms,absolute_expires_at_ms,last_used_at_ms) VALUES (?, ?, ?, 0, 43200000, 0)",
  )
    .bind(
      "33333333-3333-4333-8333-333333333333",
      "2".repeat(64),
      "22222222-2222-4222-8222-222222222222",
    )
    .run();
  await env.DB.prepare(
    "INSERT INTO general_login_request VALUES (?, ?, ?, ?, 600000, 0, 600000, NULL, NULL, NULL)",
  )
    .bind(
      "3".repeat(64),
      "4".repeat(64),
      "5".repeat(64),
      "66666666-6666-4666-8666-666666666666",
    )
    .run();
  await env.DB.prepare(
    "INSERT INTO general_login_failure VALUES ('fixture-general-decision','fixture-user',0)",
  ).run();
  await env.DB.prepare(
    "INSERT INTO general_login_limit VALUES ('fixture-user',1000)",
  ).run();
  await env.DB.prepare(
    "INSERT INTO general_login_decision VALUES ('fixture-general-decision','INVALID_CREDENTIALS','fixture-user',?,?,1,?,NULL,NULL,0,0)",
  )
    .bind(
      "3".repeat(64),
      "66666666-6666-4666-8666-666666666666",
      "22222222-2222-4222-8222-222222222222",
    )
    .run();
  await env.DB.prepare(
    "INSERT INTO oidc_authorization_request(internal_id,parameters_json,browser_hash,created_at_ms,expires_at_ms,login_request_hash,session_id,code_hash) VALUES (?, '{}', ?, 0, 600000, ?, ?, ?)",
  )
    .bind(
      "77777777-7777-4777-8777-777777777777",
      "4".repeat(64),
      "3".repeat(64),
      "33333333-3333-4333-8333-333333333333",
      "9".repeat(64),
    )
    .run();
  await env.DB.prepare(
    "INSERT INTO oidc_authorization_code VALUES (?, ?, 'fixture-client', 'https://app.invalid/oauth2/callback', 'openid', NULL, ?, ?, 0, 60000, 43200000, NULL)",
  )
    .bind(
      "9".repeat(64),
      "77777777-7777-4777-8777-777777777777",
      "A".repeat(43),
      "33333333-3333-4333-8333-333333333333",
    )
    .run();
  await env.DB.prepare(
    "INSERT INTO oidc_authorization_decision VALUES ('fixture-authorization','CODE',?,?,?,0,60000,1)",
  )
    .bind(
      "77777777-7777-4777-8777-777777777777",
      "4".repeat(64),
      "33333333-3333-4333-8333-333333333333",
    )
    .run();
  await env.DB.prepare(
    "UPDATE oidc_authorization_code SET consumed_at_ms=0",
  ).run();
  await env.DB.prepare(
    "INSERT INTO oidc_access_token VALUES (?, ?, ?, 'fixture-client', 'fixture-resource', 'openid', 0, 43200000, NULL)",
  )
    .bind(
      "a".repeat(64),
      "9".repeat(64),
      "33333333-3333-4333-8333-333333333333",
    )
    .run();
  await env.DB.prepare(
    "INSERT INTO oidc_token_decision VALUES ('fixture-token','SUCCESS',?,?,?,?,'fixture-client','fixture-resource','openid',0,43200000,1)",
  )
    .bind(
      "9".repeat(64),
      "a".repeat(64),
      "33333333-3333-4333-8333-333333333333",
      "22222222-2222-4222-8222-222222222222",
    )
    .run();
  await env.DB.prepare("INSERT INTO admin_account VALUES (1, ?, ?, ?, ?, 0)")
    .bind(
      "fixture-admin-id",
      "fixture-admin",
      '{"fictional":true}',
      "fixture-bootstrap",
    )
    .run();
  await env.DB.prepare(
    "INSERT INTO admin_session VALUES (?, ?, 0, 43200000, 0)",
  )
    .bind("a".repeat(64), "fixture-admin-id")
    .run();
  await env.DB.prepare(
    "INSERT INTO admin_action_token VALUES (?, ?, 0, 600000)",
  )
    .bind("1".repeat(64), "a".repeat(64))
    .run();
  await env.DB.prepare(
    "INSERT INTO admin_login_request VALUES (?, ?, ?, 0, 600000)",
  )
    .bind("b".repeat(64), "c".repeat(64), "d".repeat(64))
    .run();
  await env.DB.prepare(
    "INSERT INTO admin_login_failure VALUES ('fixture-operation', 'fixture-admin', 0)",
  ).run();
  await env.DB.prepare(
    "INSERT INTO admin_login_limit VALUES ('fixture-admin', 1000)",
  ).run();
  await env.DB.prepare(
    "INSERT INTO auth_decision VALUES ('fixture-decision', 'SUCCESS', 'fixture-admin', ?, 0, 'fixture-admin-id', ?, 0, 0)",
  )
    .bind("e".repeat(64), "f".repeat(64))
    .run();
});
it("rolls back an earlier session deletion on a runtime constraint failure, then clears all derived state while preserving the account", async () => {
  const general = (await env.DB.prepare("SELECT * FROM general_user").all())
    .results;
  const account = await env.DB.prepare("SELECT * FROM admin_account").all();
  await expect(
    env.DB.batch([
      env.DB.prepare("DELETE FROM admin_session"),
      env.DB.prepare(probeSql),
    ]),
  ).rejects.toThrow();
  expect(await counts()).toEqual(
    Array.from({ length: TABLES.length }, () => 1),
  );
  await env.DB.batch(
    clearSql
      .split(";")
      .filter((sql) => sql.trim())
      .map((sql) => env.DB.prepare(sql)),
  );
  expect(await counts()).toEqual(
    Array.from({ length: TABLES.length }, () => 0),
  );
  expect(
    (await env.DB.prepare("SELECT * FROM general_user").all()).results,
  ).toEqual(general);
  expect(
    (await env.DB.prepare("SELECT * FROM admin_account").all()).results,
  ).toEqual(account.results);
});
it("leaves every derived table intact when a later deletion fails", async () => {
  await env.DB.prepare(
    "CREATE TRIGGER recovery_failure BEFORE DELETE ON admin_login_limit BEGIN SELECT RAISE(ABORT, 'fictional storage failure'); END",
  ).run();
  await expect(
    env.DB.batch(
      clearSql
        .split(";")
        .filter((sql) => sql.trim())
        .map((sql) => env.DB.prepare(sql)),
    ),
  ).rejects.toThrow();
  expect(await counts()).toEqual(
    Array.from({ length: TABLES.length }, () => 1),
  );
  expect(
    await env.DB.prepare("SELECT COUNT(*) AS count FROM admin_account").first(
      "count",
    ),
  ).toBe(1);
});
