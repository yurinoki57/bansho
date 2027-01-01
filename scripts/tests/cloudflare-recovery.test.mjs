import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { maintenanceBatch, clearAuthState } from "../cloudflare/recovery.mjs";
import { ROOT } from "../cloudflare/wrangler.mjs";
const config = {
  environment: "verification",
  accountId: "a".repeat(32),
  accountSubdomain: "example-account",
  workerName: "example-worker",
  databaseName: "example-db",
  databaseId: "11111111-1111-4111-8111-111111111111",
  publicOrigin: "https://example-worker.example-account.workers.dev",
  entryEnabled: false,
  mode: "maintenance",
};
const versionId = "22222222-2222-4222-8222-222222222222";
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
const environment = {
  CLOUDFLARE_ACCOUNT_ID: config.accountId,
  CLOUDFLARE_API_TOKEN: "cfat_" + "fictional_".repeat(4),
};
async function fixture({
  atomic = true,
  empty = false,
  unknownClear = false,
} = {}) {
  let schema;
  const database = new DatabaseSync(":memory:");
  try {
    for (const name of [
      "0001_admin_account.sql",
      "0002_admin_login.sql",
      "0003_admin_action_token.sql",
      "0004_general_user.sql",
      "0005_admin_user_mutation_decision.sql",
      "0006_general_session.sql",
      "0007_general_login.sql",
      "0008_oidc_authorization.sql",
      "0009_oidc_token.sql",
      "0010_general_login_reason.sql",
      "0011_general_logout.sql",
      "0012_admin_logout.sql",
      "0013_standard_logout_request.sql",
      "0014_oidc_code_binding.sql",
      "0015_oidc_access_binding.sql",
      "0016_logout_binding.sql",
      "0017_app_access.sql",
      "0018_individual_logout.sql",
      "0019_app_authorization.sql",
      "0020_browser_login.sql",
      "0021_rp_session.sql",
      "0022_app_registry.sql",
      "0023_email.sql",
      "0024_password_reset.sql",
    ]) {
      database.exec(
        await readFile(resolve(ROOT, "backend/migrations", name), "utf8"),
      );
    }
    schema = database
      .prepare(
        "SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'",
      )
      .all();
  } finally {
    database.close();
  }
  const values = Object.fromEntries(
    TABLES.map((name) => [name, empty ? [] : [{ fictional: name }]]),
  );
  const batches = [];
  const run = async (args) => {
    if (args[1] === "list") {
      return JSON.stringify([
        {
          name: config.databaseName,
          uuid: config.databaseId,
          version: "production",
        },
      ]);
    }
    if (args[1] === "info") {
      return JSON.stringify({
        name: config.databaseName,
        uuid: config.databaseId,
      });
    }
    const sql = args[args.indexOf("--command") + 1];
    let rows;
    if (sql.includes("SELECT name FROM sqlite_master")) {
      rows = [{ name: "d1_migrations" }];
    } else if (sql.includes("SELECT name FROM d1_migrations")) {
      rows = [
        { name: "0001_admin_account.sql" },
        { name: "0002_admin_login.sql" },
        { name: "0003_admin_action_token.sql" },
        { name: "0004_general_user.sql" },
        { name: "0005_admin_user_mutation_decision.sql" },
        { name: "0006_general_session.sql" },
        { name: "0007_general_login.sql" },
        { name: "0008_oidc_authorization.sql" },
        { name: "0009_oidc_token.sql" },
        { name: "0010_general_login_reason.sql" },
        { name: "0011_general_logout.sql" },
        { name: "0012_admin_logout.sql" },
        { name: "0013_standard_logout_request.sql" },
        { name: "0014_oidc_code_binding.sql" },
        { name: "0015_oidc_access_binding.sql" },
        { name: "0016_logout_binding.sql" },
        { name: "0017_app_access.sql" },
        { name: "0018_individual_logout.sql" },
        { name: "0019_app_authorization.sql" },
        { name: "0020_browser_login.sql" },
        { name: "0021_rp_session.sql" },
        { name: "0022_app_registry.sql" },
        { name: "0023_email.sql" },
        { name: "0024_password_reset.sql" },
      ];
    } else if (sql.includes("SELECT type, name, sql")) {
      rows = schema;
    } else if (
      sql.includes("FROM admin_account") ||
      sql.includes("FROM general_user")
    ) {
      rows = [{ fictionalAccount: "unchanged" }];
    } else {
      const table = TABLES.find((name) => sql.includes(`FROM ${name}`));
      if (!table) {
        throw new Error("Unexpected query");
      }
      rows = sql.includes("COUNT(*)")
        ? [{ count: values[table].length }]
        : values[table];
    }
    return JSON.stringify([{ success: true, results: rows }]);
  };
  const get = async (path) => {
    if (path === "subdomain") {
      return { subdomain: config.accountSubdomain };
    }
    if (path.endsWith("/deployments")) {
      return {
        deployments: [
          {
            id: versionId,
            versions: [{ version_id: versionId, percentage: 100 }],
          },
        ],
      };
    }
    if (path.includes("/versions/")) {
      return {
        id: versionId,
        resources: {
          bindings: [
            { name: "DB", type: "d1", id: config.databaseId },
            { name: "ASSETS", type: "assets" },
            {
              name: "PUBLIC_ORIGIN",
              type: "plain_text",
              text: config.publicOrigin,
            },
            { name: "OPERATING_MODE", type: "plain_text", text: "maintenance" },
          ],
          script_runtime: {
            compatibility_date: "2026-11-30",
            compatibility_flags: ["nodejs_compat"],
          },
        },
      };
    }
    if (path.endsWith("/subdomain")) {
      return { enabled: false, previews_enabled: false };
    }
    if (path.endsWith("/schedules")) {
      return { schedules: [] };
    }
    if (path.endsWith("/script-settings")) {
      return {
        observability: { enabled: false },
        logpush: false,
        tail_consumers: [],
      };
    }
    throw new Error("Unexpected API read");
  };
  const batch = async (sql) => {
    batches.push(sql);
    if (sql.length === 2) {
      if (!atomic) {
        values[TABLES.find((name) => sql[0] === `DELETE FROM ${name}`)] = [];
      }
      return { kind: "probe-rejected" };
    }
    if (unknownClear) {
      return { kind: "unconfirmed" };
    }
    for (const name of TABLES) {
      values[name] = [];
    }
    return { kind: "confirmed" };
  };
  return { run, get, batch, batches, values };
}
test("maintenance REST batch is sent once to the exact account and DB with no raw data logging", async () => {
  let calls = 0;
  const batch = maintenanceBatch(config, environment, async (url, options) => {
    calls++;
    assert.equal(
      url,
      `https://api.cloudflare.com/client/v4/accounts/${config.accountId}/d1/database/${config.databaseId}/query`,
    );
    assert.equal(options.redirect, "error");
    assert.deepEqual(JSON.parse(options.body), {
      batch: [{ sql: "DELETE FROM admin_session", params: [] }],
    });
    return Response.json({
      success: true,
      result: [{ success: true, results: [] }],
    });
  });
  assert.deepEqual(await batch(["DELETE FROM admin_session"]), {
    kind: "confirmed",
  });
  assert.equal(calls, 1);
});
test("only the expected runtime singleton failure confirms a rejected probe; unavailable results are not retried", async () => {
  const expected = maintenanceBatch(config, environment, async () =>
    Response.json(
      {
        success: false,
        errors: [
          { message: "UNIQUE constraint failed: admin_account.singleton_slot" },
        ],
      },
      { status: 400 },
    ),
  );
  assert.deepEqual(await expected(["probe"]), { kind: "probe-rejected" });
  for (const result of [
    async () => {
      throw new Error("Lost response");
    },
    async () =>
      Response.json(
        { success: false, errors: [{ message: "not authorized" }] },
        { status: 403 },
      ),
    async () => Response.json({ success: true, result: [] }),
  ]) {
    let calls = 0;
    const batch = maintenanceBatch(config, environment, (...args) => {
      calls++;
      return result(...args);
    });
    assert.deepEqual(await batch(["probe"]), { kind: "unconfirmed" });
    assert.equal(calls, 1);
  }
});
test("an expected stopped version and operator writer confirmation are required before changes", async () => {
  for (const [settings, options] of [
    [
      { ...config, entryEnabled: true },
      { expectedVersion: versionId, writersStopped: true },
    ],
    [config, { expectedVersion: versionId, writersStopped: false }],
    [config, { expectedVersion: config.databaseId, writersStopped: true }],
  ]) {
    const f = await fixture();
    await assert.rejects(
      clearAuthState(settings, f.run, f.get, f.batch, options),
    );
    assert.equal(f.batches.length, 0);
  }
});
test("clear probes rollback first and only then deletes the twenty-two derived tables", async () => {
  const f = await fixture();
  const stages = [];
  const result = await clearAuthState(config, f.run, f.get, f.batch, {
    expectedVersion: versionId,
    writersStopped: true,
    record: async (stage) => {
      stages.push(stage);
    },
  });
  assert.deepEqual(result, {
    cleared: true,
    alreadyEmpty: false,
    atomicityVerified: true,
    accountUnchanged: true,
  });
  assert.deepEqual(stages, [
    "probe-attempted",
    "probe-confirmed",
    "purge-attempted",
    "purge-confirmed",
  ]);
  assert.equal(f.batches.length, 2);
  assert.ok(
    f.batches[0][1].startsWith(
      "INSERT INTO admin_account SELECT * FROM admin_account",
    ),
  );
  assert.deepEqual(
    f.batches[1],
    TABLES.map((name) => `DELETE FROM ${name}`),
  );
});
test("a non-atomic probe blocks the purge rather than claiming a successful recovery", async () => {
  const f = await fixture({ atomic: false });
  await assert.rejects(
    clearAuthState(config, f.run, f.get, f.batch, {
      expectedVersion: versionId,
      writersStopped: true,
    }),
  );
  assert.equal(f.batches.length, 1);
});
test("a lost purge response remains unconfirmed and is never automatically resent", async () => {
  const f = await fixture({ unknownClear: true });
  await assert.rejects(
    clearAuthState(config, f.run, f.get, f.batch, {
      expectedVersion: versionId,
      writersStopped: true,
    }),
  );
  assert.equal(f.batches.length, 2);
});
test("already empty state needs no mutation and is not represented as an atomicity measurement", async () => {
  const f = await fixture({ empty: true });
  const result = await clearAuthState(config, f.run, f.get, f.batch, {
    expectedVersion: versionId,
    writersStopped: true,
  });
  assert.equal(result.alreadyEmpty, true);
  assert.equal(result.atomicityVerified, false);
  assert.equal(f.batches.length, 0);
});

test("account verification checks both account kinds without selecting credentials", async () => {
  for (const changedTable of [null, "admin_account", "general_user"]) {
    const f = await fixture();
    const reads = { admin_account: 0, general_user: 0 };
    const run = async (args) => {
      const sql = args[args.indexOf("--command") + 1] ?? "";
      const table = ["admin_account", "general_user"].find(
        (name) => sql.startsWith("SELECT") && sql.includes(`FROM ${name}`),
      );
      if (table) {
        reads[table]++;
        assert.ok(!sql.includes("*"));
        assert.ok(!sql.includes("password_record"));
        if (changedTable === table && reads[table] === 2) {
          return JSON.stringify([
            { success: true, results: [{ fictionalAccount: "changed" }] },
          ]);
        }
      }
      return f.run(args);
    };
    const operation = clearAuthState(config, run, f.get, f.batch, {
      expectedVersion: versionId,
      writersStopped: true,
    });
    if (changedTable) {
      await assert.rejects(operation, /アカウント/);
    } else {
      assert.equal((await operation).accountUnchanged, true);
    }
    assert.equal(reads.admin_account, 2);
    assert.equal(reads.general_user, changedTable === "admin_account" ? 1 : 2);
  }
});
