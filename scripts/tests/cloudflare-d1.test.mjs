import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import {
  mkdtemp,
  writeFile,
  chmod,
  symlink,
  rm,
  readFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  validateConfig,
  readConfig,
  checkAccount,
  writePrivateJson,
  requirePrivatePath,
} from "../cloudflare/config.mjs";
import {
  childEnvironment,
  databaseWranglerConfig,
  ROOT,
} from "../cloudflare/wrangler.mjs";
import {
  inspect,
  create,
  migrate,
  query,
  validateMigrationNames,
  verifySchema,
} from "../cloudflare/d1.mjs";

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
const environment = {
  CLOUDFLARE_ACCOUNT_ID: config.accountId,
  CLOUDFLARE_API_TOKEN: "cfat_" + "fictional_".repeat(4),
};
const names = [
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
];
async function schema(count) {
  const database = new DatabaseSync(":memory:");
  try {
    for (const name of names.slice(0, count)) {
      database.exec(
        await readFile(resolve(ROOT, "backend/migrations", name), "utf8"),
      );
    }
    return database
      .prepare(
        "SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'",
      )
      .all();
  } finally {
    database.close();
  }
}

async function fixture({
  applied = 0,
  list,
  detail,
  rows,
  failApply = false,
  accountCount = 0,
} = {}) {
  let count = applied;
  const calls = [];
  const run = async (args) => {
    calls.push(args);
    if (args[1] === "list") {
      return JSON.stringify(
        list ?? [
          {
            name: config.databaseName,
            uuid: config.databaseId,
            version: "production",
          },
        ],
      );
    }
    if (args[1] === "info") {
      return JSON.stringify(
        detail ?? {
          name: config.databaseName,
          uuid: config.databaseId,
        },
      );
    }
    if (args[1] === "execute") {
      const sql = args[args.indexOf("--command") + 1];
      if (sql.startsWith("SELECT type, name, sql")) {
        assert.ok(
          sql.includes(
            "NOT (type = 'table' AND name IN ('_cf_METADATA', '_cf_KV'))",
          ),
        );
      }
      const result = sql.includes("SELECT name FROM sqlite_master")
        ? count
          ? [{ name: "d1_migrations" }]
          : []
        : sql.includes("SELECT name FROM d1_migrations")
          ? names.slice(0, count).map((name) => ({ name }))
          : sql.includes("COUNT(*) AS count FROM admin_account")
            ? [{ count: accountCount }]
            : (rows ?? (await schema(count)));
      return JSON.stringify([{ success: true, results: result }]);
    }
    if (args[1] === "migrations" && args[2] === "apply") {
      if (failApply) {
        throw new Error("Simulated response loss");
      }
      count = names.length;
    }
    return "";
  };
  return { run, calls };
}

test("rejects unknown fields, wrong environment and every noncanonical Origin", () => {
  assert.equal(validateConfig(config).environment, "verification");
  for (const change of [
    { token: "fictional" },
    { environment: "production" },
    { accountId: [config.accountId] },
    { databaseId: "local" },
    { workerName: "--config" },
    { entryEnabled: "false" },
    { publicOrigin: config.publicOrigin + "/" },
    { publicOrigin: config.publicOrigin + ":443" },
    { publicOrigin: "https://other.example.workers.dev" },
    { mode: "unknown" },
  ]) {
    assert.throws(() => validateConfig({ ...config, ...change }));
  }
});
test("rejects account mismatch and drops unrelated secrets before starting Wrangler", () => {
  assert.throws(() =>
    checkAccount(config, {
      ...environment,
      CLOUDFLARE_ACCOUNT_ID: "b".repeat(32),
    }),
  );
  assert.throws(() =>
    checkAccount(config, {
      ...environment,
      CLOUDFLARE_API_TOKEN: "legacy-oauth",
    }),
  );
  const child = childEnvironment(config, {
    ...environment,
    PATH: "/fixture",
    UNRELATED_SECRET: "fixture",
    CLOUDFLARE_API_KEY: "old",
    NODE_OPTIONS: "--require malicious",
  });
  assert.equal(child.CLOUDFLARE_ACCOUNT_ID, config.accountId);
  assert.equal(child.NODE_OPTIONS, undefined);
  assert.equal(child.UNRELATED_SECRET, undefined);
  assert.equal(child.CLOUDFLARE_API_KEY, undefined);
  const generated = databaseWranglerConfig(config);
  assert.equal(generated.d1_databases[0].database_id, config.databaseId);
  assert.equal(generated.workers_dev, false);
  assert.equal(generated.preview_urls, false);
  assert.ok(
    !JSON.stringify(generated).includes(environment.CLOUDFLARE_API_TOKEN),
  );
});
test("protected input rejects permissions and symlinks; private output never overwrites", async () => {
  const directory = await mkdtemp(join(tmpdir(), "bansho-config-test-"));
  try {
    const path = join(directory, "config.json");
    await writePrivateJson(path, config);
    assert.deepEqual(await readConfig(path), config);
    await assert.rejects(writePrivateJson(path, { replaced: true }));
    await chmod(path, 0o644);
    await assert.rejects(readConfig(path));
    await chmod(path, 0o600);
    const link = join(directory, "link.json");
    await symlink(path, link);
    await assert.rejects(readConfig(link));
    await writeFile(path, JSON.stringify({ ...config, token: "unwanted" }));
    await assert.rejects(readConfig(path));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
test("inspect accepts the real info shape without version and distinguishes schemas read-only", async () => {
  for (const count of [0, 1, 2, 3, 4, 5, 6, 7]) {
    const f = await fixture({ applied: count });
    assert.deepEqual(await inspect(config, f.run), {
      applied: count,
      pending: names.length - count,
    });
    assert.ok(
      f.calls.every((args) => !["create", "migrations"].includes(args[1])),
    );
    assert.ok(
      f.calls
        .filter((args) => args[1] === "execute")
        .every(
          (args) =>
            args.includes("--remote") &&
            args[args.indexOf("--command") + 1].startsWith("SELECT "),
        ),
    );
  }
});
test("mismatched, ambiguous and unsupported databases cannot begin migration", async () => {
  for (const options of [
    { list: [] },
    { detail: { name: config.databaseName, uuid: "other" } },
    { list: [{ name: config.databaseName, uuid: config.databaseId }] },
    { list: [{ name: "other", uuid: config.databaseId }] },
    {
      list: [
        {
          name: config.databaseName,
          uuid: config.databaseId,
          version: "production",
        },
        { name: config.databaseName, uuid: "other" },
      ],
    },
    {
      list: [
        {
          name: config.databaseName,
          uuid: config.databaseId,
          version: "alpha",
        },
      ],
    },
  ]) {
    const f = await fixture(options);
    await assert.rejects(migrate(config, f.run));
    assert.ok(!f.calls.some((args) => args[1] === "migrations"));
  }
});
test("schema drift and unknown ledger entries stop before any writes", async () => {
  const drift = await fixture({ applied: 2, rows: [] });
  await assert.rejects(migrate(config, drift.run));
  assert.ok(!drift.calls.some((args) => args[1] === "migrations"));
  const f = await fixture({ applied: 2 });
  await assert.rejects(
    inspect(config, async (args) => {
      if (args.includes("SELECT name FROM d1_migrations ORDER BY id")) {
        return JSON.stringify([
          { success: true, results: [{ name: "unexpected.sql" }] },
        ]);
      }
      return f.run(args);
    }),
  );
});
test("migration requires closed entry, performs explicit remote operations and verifies the result", async () => {
  for (const change of [{ entryEnabled: true }, { mode: "normal" }]) {
    const f = await fixture();
    await assert.rejects(migrate({ ...config, ...change }, f.run));
    assert.equal(f.calls.length, 0);
  }
  const f = await fixture();
  assert.deepEqual(await migrate(config, f.run), {
    applied: names.length,
    pending: 0,
  });
  assert.deepEqual(
    f.calls.filter((args) => args[1] === "migrations"),
    [
      ["d1", "migrations", "list", "DB", "--remote"],
      ["d1", "migrations", "apply", "DB", "--remote"],
    ],
  );
  const complete = await fixture({ applied: names.length });
  await migrate(config, complete.run);
  assert.ok(!complete.calls.some((args) => args[1] === "migrations"));
});
test("a lost migration response is not retried or reported as success", async () => {
  const f = await fixture({ failApply: true });
  await assert.rejects(migrate(config, f.run));
  assert.equal(f.calls.filter((args) => args[2] === "apply").length, 1);
});
test("create checks absence, performs one mutation and verifies the selected identity", async () => {
  let exists = false;
  const calls = [];
  const result = await create({ ...config, databaseId: null }, async (args) => {
    calls.push(args);
    if (args[1] === "create") {
      exists = true;
      return "private result";
    }
    return JSON.stringify(
      exists
        ? [
            {
              name: config.databaseName,
              uuid: config.databaseId,
              version: "production",
            },
          ]
        : [],
    );
  });
  assert.equal(result.databaseId, config.databaseId);
  assert.equal(calls.filter((args) => args[1] === "create").length, 1);
  const existing = await fixture();
  await assert.rejects(create({ ...config, databaseId: null }, existing.run));
  assert.ok(!existing.calls.some((args) => args[1] === "create"));
});
test("a lost creation response is never resent", async () => {
  let creates = 0;
  await assert.rejects(
    create({ ...config, databaseId: null }, async (args) => {
      if (args[1] === "create") {
        creates++;
        throw new Error("Lost response");
      }
      return "[]";
    }),
  );
  assert.equal(creates, 1);
});
test("malformed API output cannot pass as an empty successful database", async () => {
  for (const output of [
    "not-json",
    "{}",
    '[{"success":false,"results":[]}]',
    '[{"success":true}]',
  ]) {
    await assert.rejects(query(async () => output, "SELECT 1"));
  }
});

test("unknown or missing migration files are never silently ignored", () => {
  assert.doesNotThrow(() => validateMigrationNames(names));
  assert.throws(() => validateMigrationNames([...names, "0003_future.sql"]));
  assert.throws(() => validateMigrationNames(names.slice(0, 1)));
});

test("partial initialization resumes only while the account table is empty", async () => {
  const empty = await fixture({ applied: 1 });
  assert.deepEqual(await migrate(config, empty.run), {
    applied: names.length,
    pending: 0,
  });
  const existing = await fixture({ applied: 1, accountCount: 1 });
  await assert.rejects(migrate(config, existing.run));
  assert.ok(!existing.calls.some((args) => args[1] === "migrations"));
});

test("the real bootstrap CLI refuses an account mismatch before prompting or exposing credentials", async () => {
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const directory = await mkdtemp(join(tmpdir(), "bansho-bootstrap-guard-"));
  try {
    const path = join(directory, "bootstrap.json");
    await writePrivateJson(path, {
      environment: "verification",
      accountId: config.accountId,
      databaseId: config.databaseId,
      apiTokenEnv: "CLOUDFLARE_API_TOKEN",
    });
    const result = await promisify(execFile)(
      process.execPath,
      [
        resolve(ROOT, "node_modules/tsx/dist/cli.mjs"),
        resolve(ROOT, "backend/src/adapter/inbound/cli/admin-create.ts"),
        "--remote",
        "--config",
        path,
      ],
      {
        cwd: ROOT,
        env: {
          ...process.env,
          ...environment,
          CLOUDFLARE_ACCOUNT_ID: "b".repeat(32),
        },
      },
    ).then(
      () => {
        throw new Error("Expected refusal");
      },
      (error) => error,
    );
    assert.equal(result.code, 1);
    assert.ok(!result.stdout.includes("ユーザーID:"));
    assert.ok(!result.stdout.includes(config.accountId));
    assert.ok(!result.stderr.includes(environment.CLOUDFLARE_API_TOKEN));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("private configuration cannot be published inside the repository even through a parent symlink", async () => {
  await assert.rejects(
    requirePrivatePath(resolve(ROOT, "private-config.json"), ROOT),
  );
  const directory = await mkdtemp(join(tmpdir(), "bansho-path-guard-"));
  try {
    await requirePrivatePath(join(directory, "config.json"), ROOT);
    await symlink(ROOT, join(directory, "repository"));
    await assert.rejects(
      requirePrivatePath(join(directory, "repository/config.json"), ROOT),
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("real SQLite inspection tolerates only known internal tables and rejects an extra object", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(
      "CREATE TABLE _cf_KV (key TEXT PRIMARY KEY, value BLOB) WITHOUT ROWID; CREATE TABLE _cf_METADATA (key TEXT PRIMARY KEY, value BLOB)",
    );
    const run = async (args) => {
      const sql = args[args.indexOf("--command") + 1];
      return JSON.stringify([
        { success: true, results: db.prepare(sql).all() },
      ]);
    };
    assert.deepEqual(await verifySchema(run), {
      applied: 0,
      pending: names.length,
    });
    db.exec(
      "CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL)",
    );
    for (const [index, name] of names.entries()) {
      db.exec(
        await readFile(resolve(ROOT, "backend/migrations", name), "utf8"),
      );
      db.prepare("INSERT INTO d1_migrations VALUES (?, ?)").run(
        index + 1,
        name,
      );
    }
    assert.deepEqual(await verifySchema(run, true), {
      applied: names.length,
      pending: 0,
    });
    db.exec("CREATE TABLE unexpected (value TEXT)");
    await assert.rejects(verifySchema(run, true), /schema/);
  } finally {
    db.close();
  }
});
