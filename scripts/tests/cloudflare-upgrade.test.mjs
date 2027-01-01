import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { ROOT } from "../cloudflare/wrangler.mjs";
import { prepareUpgrade, applyUpgrade } from "../cloudflare/upgrade.mjs";
import {
  config,
  state,
  reader,
  versionId,
} from "./helpers/worker-fixtures.mjs";
async function fixture(applied = 2) {
  const database = new DatabaseSync(":memory:"),
    files = (await readdir(join(ROOT, "backend/migrations")))
      .filter((n) => n.endsWith(".sql"))
      .sort(),
    calls = [];
  database.exec(
    "CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY,name TEXT NOT NULL)",
  );
  async function migrate(from, to) {
    for (let i = from; i < to; i++) {
      database.exec(
        await readFile(join(ROOT, "backend/migrations", files[i]), "utf8"),
      );
      database
        .prepare("INSERT INTO d1_migrations VALUES (?,?)")
        .run(i + 1, files[i]);
    }
  }
  await migrate(0, applied);
  database.exec(
    "INSERT INTO admin_account VALUES (1,'fictional-admin','fictional-id','{}','fictional-operation',1)",
  );
  let current = state(config, versionId),
    failApply = false,
    alterAccount = false;
  const run = async (args) => {
    calls.push(args);
    if (args[1] === "time-travel") {
      return JSON.stringify({ bookmark: "fictional-bookmark" });
    }
    if (args[1] === "migrations") {
      if (args[2] === "apply") {
        if (failApply) {
          throw Error("response lost");
        }
        await migrate(applied, files.length);
        if (alterAccount) {
          database.exec(
            "UPDATE admin_account SET user_id_normalised='changed'",
          );
        }
      }
      return "[]";
    }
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
    return JSON.stringify([
      { success: true, results: database.prepare(sql).all() },
    ]);
  };
  return {
    database,
    calls,
    run,
    get: reader(() => current),
    bindings: current.version.resources.bindings,
    changeVersion: () => {
      current = state(config, "44444444-4444-4444-8444-444444444444");
    },
    fail: () => {
      failApply = true;
    },
    alter: () => {
      alterAccount = true;
    },
  };
}
const options = {
  expectedVersion: versionId,
  writersStopped: true,
  now: () => 1000000,
};
test("stopped two-migration database upgrades without reading or replacing credentials", async () => {
  const f = await fixture();
  try {
    const baseline = await prepareUpgrade(config, f.run, f.get, options);
    assert.equal(baseline.applied, 2);
    assert.equal(baseline.pending, 22);
    assert.equal(baseline.bookmark, "fictional-bookmark");
    const result = await applyUpgrade(config, f.run, f.get, baseline, options);
    assert.equal(result.applied, 24);
    assert.equal(result.accountPreserved, true);
    assert.equal(result.entryEnabled, false);
    assert.equal(
      f.database.prepare("SELECT password_record FROM admin_account").get()
        .password_record,
      "{}",
    );
    assert.ok(
      !f.calls.some((a) =>
        String(a[a.indexOf("--command") + 1]).includes("password_record"),
      ),
    );
    assert.equal(
      f.calls.filter((a) => a[1] === "migrations" && a[2] === "apply").length,
      1,
    );
  } finally {
    f.database.close();
  }
});
for (const change of [
  "public",
  "running",
  "writers",
  "version",
  "unknown-schema",
]) {
  test("unsafe upgrade preparation stops: " + change, async () => {
    const f = await fixture();
    try {
      const c = { ...config },
        o = { ...options };
      if (change === "public") {
        c.entryEnabled = true;
      }
      if (change === "running") {
        c.mode = "normal";
      }
      if (change === "writers") {
        o.writersStopped = false;
      }
      if (change === "version") {
        f.changeVersion();
      }
      if (change === "unknown-schema") {
        f.database.exec("CREATE TABLE unexpected (id INTEGER)");
      }
      await assert.rejects(() => prepareUpgrade(c, f.run, f.get, o));
      assert.ok(!f.calls.some((a) => a[2] === "apply"));
    } finally {
      f.database.close();
    }
  });
}
for (const change of [
  "database",
  "age",
  "clock",
  "digest",
  "accounts",
  "worker",
]) {
  test("changed upgrade baseline stops before apply: " + change, async () => {
    const f = await fixture();
    try {
      const b = await prepareUpgrade(config, f.run, f.get, options),
        o = { ...options };
      if (change === "database") {
        b.databaseId = "foreign";
      }
      if (change === "age") {
        o.now = () => 2000000;
      }
      if (change === "clock") {
        o.now = () => 0;
      }
      if (change === "digest") {
        b.migrationsDigest = "changed";
      }
      if (change === "accounts") {
        f.database.exec(
          "UPDATE admin_account SET user_id_normalised='different'",
        );
      }
      if (change === "worker") {
        f.changeVersion();
      }
      await assert.rejects(() => applyUpgrade(config, f.run, f.get, b, o));
      assert.ok(!f.calls.some((a) => a[2] === "apply"));
    } finally {
      f.database.close();
    }
  });
}
test("unknown apply response is not retried or followed by automatic recovery", async () => {
  const f = await fixture();
  try {
    const b = await prepareUpgrade(config, f.run, f.get, options);
    f.fail();
    await assert.rejects(() => applyUpgrade(config, f.run, f.get, b, options));
    assert.equal(f.calls.filter((a) => a[2] === "apply").length, 1);
    assert.ok(!f.calls.some((a) => a.includes("restore")));
  } finally {
    f.database.close();
  }
});
test("changed account after apply remains unconfirmed and closed", async () => {
  const f = await fixture();
  try {
    const b = await prepareUpgrade(config, f.run, f.get, options);
    f.alter();
    await assert.rejects(() => applyUpgrade(config, f.run, f.get, b, options));
    assert.equal(f.calls.filter((a) => a[2] === "apply").length, 1);
  } finally {
    f.database.close();
  }
});

test("closed maintenance deployment can precede an upgrade without applying migrations", async () => {
  const f = await fixture();
  try {
    const { deployWorker } = await import("../cloudflare/worker.mjs");
    const old = "33333333-3333-4333-8333-333333333333";
    let current = state(config, old);
    const run = async (args) => {
      if (args[0] === "deploy") {
        current = state(config, versionId);
        return "private result";
      }
      return f.run(args);
    };
    const result = await deployWorker(
      config,
      run,
      reader(() => current),
      { expectedVersion: old, accessConfirmed: false, commit: "a".repeat(40) },
    );
    assert.equal(result.entryEnabled, false);
    assert.equal(
      f.database.prepare("SELECT COUNT(*) AS count FROM d1_migrations").get()
        .count,
      2,
    );
    assert.ok(!f.calls.some((args) => args[2] === "apply"));
  } finally {
    f.database.close();
  }
});

test("upgrades the stopped OP with logout enabled from 13 migrations only with the complete expected bindings", async () => {
  const f = await fixture(13),
    logoutOptions = { ...options, oidcEnabled: true, logoutEnabled: true };
  try {
    await assert.rejects(() =>
      prepareUpgrade(config, f.run, f.get, logoutOptions),
    );
    f.bindings.push(
      { name: "OIDC_CONFIG", type: "secret_text" },
      { name: "OIDC_SIGNING_KEYS", type: "secret_text" },
      { name: "OIDC_ENABLED", type: "plain_text", text: "true" },
    );
    await assert.rejects(() =>
      prepareUpgrade(config, f.run, f.get, logoutOptions),
    );
    f.bindings.push({
      name: "OIDC_LOGOUT_ENABLED",
      type: "plain_text",
      text: "true",
    });
    await assert.rejects(() => prepareUpgrade(config, f.run, f.get, options));
    const baseline = await prepareUpgrade(config, f.run, f.get, logoutOptions);
    assert.equal(baseline.pending, 11);
    await assert.rejects(() =>
      applyUpgrade(config, f.run, f.get, baseline, options),
    );
    const result = await applyUpgrade(
      config,
      f.run,
      f.get,
      baseline,
      logoutOptions,
    );
    assert.equal(result.applied, 24);
    assert.equal(result.entryEnabled, false);
    assert.equal(result.accountPreserved, true);
  } finally {
    f.database.close();
  }
});

test("0019 invalidates old general sessions but preserves grants and admin sessions", async () => {
  const f = await fixture(18);
  try {
    const db = f.database;
    db.exec(`INSERT INTO general_user VALUES ('11111111-1111-4111-8111-111111111111','fixture-user','fixture','{}',1,0,0);
 INSERT INTO general_session VALUES('22222222-2222-4222-8222-222222222222','${"a".repeat(64)}','11111111-1111-4111-8111-111111111111',0,43200000,0);
 INSERT INTO app_grant VALUES('11111111-1111-4111-8111-111111111111','fixture-client','33333333-3333-4333-8333-333333333333');
 INSERT INTO admin_session VALUES('${"b".repeat(64)}','fictional-admin',0,43200000,0);`);
    db.exec(
      await readFile(
        join(ROOT, "backend/migrations/0019_app_authorization.sql"),
        "utf8",
      ),
    );
    assert.equal(
      db.prepare("SELECT count(*) AS n FROM general_session").get().n,
      0,
    );
    assert.equal(
      db.prepare("SELECT count(*) AS n FROM admin_session").get().n,
      1,
    );
    assert.equal(
      db.prepare("SELECT grant_id FROM app_grant").get().grant_id,
      "33333333-3333-4333-8333-333333333333",
    );
  } finally {
    f.database.close();
  }
});
test("upgrade from registry schema adds empty email and reset tables", async () => {
  const f = await fixture(22);
  try {
    const baseline = await prepareUpgrade(config, f.run, f.get, options);
    assert.equal(baseline.pending, 2);
    const result = await applyUpgrade(config, f.run, f.get, baseline, options);
    assert.equal(result.accountPreserved, true);
    for (const name of [
      "verified_email",
      "pending_email",
      "email_dispatch",
      "password_reset",
    ]) {
      assert.equal(
        f.database.prepare("SELECT count(*) AS n FROM " + name).get().n,
        0,
      );
    }
  } finally {
    f.database.close();
  }
});

test("0024 preserves verified addresses and adds an empty reset table", async () => {
  const f = await fixture(23);
  try {
    f.database.exec(
      "INSERT INTO general_user VALUES ('11111111-1111-4111-8111-111111111111','fixture-user','fixture','{}',1,0,0); INSERT INTO verified_email VALUES ('11111111-1111-4111-8111-111111111111','fixture@example.test',123);",
    );
    const baseline = await prepareUpgrade(config, f.run, f.get, options);
    assert.equal(baseline.pending, 1);
    const result = await applyUpgrade(config, f.run, f.get, baseline, options);
    assert.equal(result.applied, 24);
    assert.equal(result.accountPreserved, true);
    assert.equal(
      f.database.prepare("SELECT address FROM verified_email").get().address,
      "fixture@example.test",
    );
    assert.equal(
      f.database.prepare("SELECT count(*) AS n FROM password_reset").get().n,
      0,
    );
  } finally {
    f.database.close();
  }
});
