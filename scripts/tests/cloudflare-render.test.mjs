import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, stat, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { ROOT } from "../cloudflare/wrangler.mjs";
import { writePrivateJson } from "../cloudflare/config.mjs";

test("the real render CLI generates private fixed Wrangler config without any credential", async () => {
  const directory = await mkdtemp(join(tmpdir(), "bansho-render-test-"));
  try {
    const input = join(directory, "input.json");
    const output = join(directory, "wrangler.json");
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
    await writePrivateJson(input, config);
    const args = [
      resolve(ROOT, "scripts/cloudflare-worker.mjs"),
      "render-config",
      "--config",
      input,
      "--output",
      output,
    ];
    await promisify(execFile)(process.execPath, args, { env: {} });
    const value = JSON.parse(await readFile(output, "utf8"));
    assert.equal(value.account_id, config.accountId);
    assert.equal(value.d1_databases[0].database_id, config.databaseId);
    assert.equal(value.workers_dev, false);
    assert.equal(value.vars.OPERATING_MODE, "maintenance");
    assert.equal((await stat(output)).mode & 0o077, 0);
    await assert.rejects(
      promisify(execFile)(process.execPath, args, { env: {} }),
    );
    assert.deepEqual(JSON.parse(await readFile(output, "utf8")), value);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
