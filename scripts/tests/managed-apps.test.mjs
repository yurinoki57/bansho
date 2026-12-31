import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFile } from "node:fs/promises";
import {
  initializeRegistry,
  verifyRegistry,
} from "../cloudflare/managed-apps.mjs";
import {
  config,
  versionId,
  reader,
  state,
  readyRun,
} from "./helpers/worker-fixtures.mjs";
test("stopped migration preserves grants, verifies hashes and refuses legacy restoration and replay", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(
      await readFile(
        new URL(
          "../../backend/migrations/0022_app_registry.sql",
          import.meta.url,
        ),
        "utf8",
      ).then((s) => s.split("CREATE TRIGGER")[0]),
    );
    db.exec(
      "CREATE TABLE app_grant(client_id TEXT);INSERT INTO app_grant VALUES('reading')",
    );
    const fixture = await readyRun();
    const run = async (args) => {
      if (args.includes("--file")) {
        db.exec(await readFile(args[args.indexOf("--file") + 1], "utf8"));
        return "[]";
      }
      const sql = args[args.indexOf("--command") + 1];
      if (args.includes("--command") && /FROM app_/u.test(sql)) {
        return JSON.stringify([
          { success: true, results: db.prepare(sql).all() },
        ]);
      }
      return fixture.run(args);
    };
    const current = state();
    current.version.resources.bindings.push(
      { name: "OIDC_CONFIG", type: "secret_text" },
      { name: "OIDC_SIGNING_KEYS", type: "secret_text" },
      { name: "OIDC_ENABLED", type: "plain_text", text: "true" },
    );
    const get = reader(() => current);
    const client = {
      clientId: "reading",
      displayName: "Reader's",
      clientSecretHash: "1".repeat(64),
      resourceAudience: "reading",
      resourceOrigin: "https://example.test",
      redirectUri: "https://example.test/login",
    };
    const options = {
      oidc: { OIDC_CONFIG: JSON.stringify(client) },
      expectedVersion: versionId,
      logoutEnabled: false,
      writersStopped: true,
      apply: false,
    };
    await assert.rejects(() =>
      initializeRegistry(config, run, get, {
        ...options,
        writersStopped: false,
      }),
    );
    assert.equal(
      (await initializeRegistry(config, run, get, options)).count,
      1,
    );
    assert.equal(db.prepare("SELECT * FROM app_registry").get(), undefined);
    await initializeRegistry(config, run, get, { ...options, apply: true });
    await assert.rejects(() =>
      initializeRegistry(config, run, get, { ...options, apply: true }),
    );
    await assert.rejects(() => verifyRegistry(config, run, false, false));
    db.exec(
      "UPDATE app_registry SET entries=json_set(entries,'$[0].hash','bad')",
    );
    await assert.rejects(() => verifyRegistry(config, run, true, false));
  } finally {
    db.close();
  }
});
