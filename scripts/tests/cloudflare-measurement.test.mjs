import { test } from "node:test";
import assert from "node:assert/strict";
import {
  measurementWranglerConfig,
  switchMeasurement,
  verifyMeasurement,
} from "../cloudflare/measurement.mjs";
import {
  config,
  state,
  commit,
  readyRun,
  reader,
  oldId,
  versionId,
} from "./helpers/worker-fixtures.mjs";
const normal = { ...config, entryEnabled: true, mode: "normal" };
function measured(id = versionId) {
  const result = state(normal, id);
  result.version.resources.bindings = [
    { name: "PUBLIC_ORIGIN", type: "plain_text", text: config.publicOrigin },
    { name: "MEASUREMENT_FIXTURE", type: "plain_text", text: "kdf-v1" },
  ];
  result.version.annotations["workers/message"] =
    `bansho:${commit}:kdf-measurement`;
  result.schedules = [];
  return result;
}
const access = async () =>
  new Response(null, {
    status: 302,
    headers: {
      Location:
        "https://example.cloudflareaccess.com/cdn-cgi/access/login/example",
    },
  });
test("measurement artifact has no database, assets, cron or extra public entry", () => {
  const settings = measurementWranglerConfig(normal);
  assert.deepEqual(settings.d1_databases, []);
  assert.deepEqual(settings.triggers.crons, []);
  assert.equal(settings.assets, undefined);
  assert.equal(settings.preview_urls, false);
  assert.equal(Object.keys(settings.vars).length, 2);
  assert.throws(() => measurementWranglerConfig(config));
});
test("switch uses a separate D1 runner for preflight and restores the normal bindings afterward", async () => {
  for (const action of ["deploy", "restore"]) {
    let current = action === "deploy" ? state(normal, oldId) : measured(oldId);
    const d1 = await readyRun();
    let deployments = 0;
    const run = async (args) => {
      assert.equal(args[0], "deploy");
      deployments++;
      current = action === "deploy" ? measured() : state(normal);
    };
    const result = await switchMeasurement(
      normal,
      run,
      reader(() => current),
      {
        action,
        expectedVersion: oldId,
        accessConfirmed: true,
        commit,
        request: access,
        d1Run: d1.run,
      },
    );
    assert.equal(
      result.purpose,
      action === "deploy" ? "kdf-measurement" : "normal",
    );
    assert.equal(deployments, 1);
    assert.ok(d1.calls.every((args) => args[0] === "d1"));
  }
});
test("an unknown measurement binding or stale version cannot be overwritten", async () => {
  const wrong = measured(oldId);
  wrong.version.resources.bindings.push({
    name: "DB",
    type: "d1",
    id: config.databaseId,
  });
  assert.throws(() => verifyMeasurement(normal, wrong));
  const d1 = await readyRun();
  let mutations = 0;
  await assert.rejects(
    switchMeasurement(
      normal,
      async () => {
        mutations++;
      },
      reader(() => measured(oldId)),
      {
        action: "restore",
        expectedVersion: versionId,
        accessConfirmed: true,
        commit,
        d1Run: d1.run,
      },
    ),
  );
  assert.equal(mutations, 0);
});
test("an unknown upload response triggers closed maintenance without retrying measurement", async () => {
  let current = state(normal, oldId);
  const d1 = await readyRun();
  let uploads = 0;
  let closes = 0;
  await assert.rejects(
    switchMeasurement(
      normal,
      async () => {
        uploads++;
        throw new Error("Lost response");
      },
      reader(() => current),
      {
        action: "deploy",
        expectedVersion: oldId,
        accessConfirmed: true,
        commit,
        d1Run: d1.run,
        closeEntry: async () => {
          closes++;
          current = state(config);
        },
      },
    ),
  );
  assert.equal(uploads, 1);
  assert.equal(closes, 1);
});
