import { test } from "node:test";
import assert from "node:assert/strict";
import { cloudflareRead } from "../cloudflare/api.mjs";
import {
  workerWranglerConfig,
  readWorker,
  verifyWorker,
  deployWorker,
  probeAccess,
} from "../cloudflare/worker.mjs";
import {
  versionId,
  oldId,
  config,
  commit,
  state,
  readyRun,
  reader,
} from "./helpers/worker-fixtures.mjs";
test("deployment config binds one fixed DB and origin and leaves no extra entry or logging", () => {
  const generated = workerWranglerConfig(config);
  assert.equal(generated.workers_dev, false);
  assert.equal(generated.preview_urls, false);
  assert.equal(generated.vars.PUBLIC_ORIGIN, config.publicOrigin);
  assert.equal(generated.vars.PASSWORD_HASH_PROFILE, "standard-v1");
  assert.equal(generated.assets.run_worker_first, true);
  assert.equal(generated.assets.html_handling, "none");
  assert.equal(generated.observability.enabled, false);
  assert.deepEqual(generated.triggers.crons, []);
  assert.deepEqual(
    workerWranglerConfig({ ...config, mode: "normal" }).triggers.crons,
    ["0 3 * * *"],
  );
  assert.throws(() => workerWranglerConfig({ ...config, databaseId: null }));
});
test("API reads use only the fixed management host and distinguish missing from denied", async () => {
  const environment = {
    CLOUDFLARE_ACCOUNT_ID: config.accountId,
    CLOUDFLARE_API_TOKEN: "cfat_" + "fictional_".repeat(4),
  };
  const get = cloudflareRead(config, environment, async (url, options) => {
    assert.equal(new URL(url).hostname, "api.cloudflare.com");
    assert.equal(options.method, "GET");
    assert.equal(options.redirect, "error");
    return Response.json(
      { success: false, errors: [{ code: 10007 }] },
      { status: 404 },
    );
  });
  assert.equal(
    await get("scripts/example-worker/deployments", true),
    undefined,
  );
  const denied = cloudflareRead(config, environment, async () =>
    Response.json(
      { success: false, errors: [{ code: 10000 }] },
      { status: 403 },
    ),
  );
  await assert.rejects(denied("scripts/example-worker/deployments", true));
});
test("wrong binding, foreign origin, preview URL and unknown runtime cannot be adopted", () => {
  for (const corrupt of [
    (s) => (s.version.resources.bindings[0].id = oldId),
    (s) => (s.version.resources.bindings[2].text = "https://foreign.example"),
    (s) => (s.subdomain.previews_enabled = true),
    (s) =>
      s.version.resources.script_runtime.compatibility_flags.push("unknown"),
  ]) {
    const s = state();
    corrupt(s);
    assert.throws(() => verifyWorker(config, s));
  }
});
test("first deployment is closed and is checked against the new version", async () => {
  let current;
  const f = await readyRun(() => {
    current = state();
  });
  const result = await deployWorker(
    config,
    f.run,
    reader(() => current),
    { expectedVersion: "none", accessConfirmed: false, commit },
  );
  assert.equal(result.versionId, versionId);
  assert.equal(f.calls.filter((args) => args[0] === "deploy").length, 1);
  assert.ok(!f.calls.some((args) => args.includes("apply")));
});
test("stale version and missing Access approval stop before a deployment", async () => {
  for (const [settings, expected, accessConfirmed] of [
    [config, oldId, false],
    [{ ...config, entryEnabled: true }, versionId, false],
  ]) {
    const f = await readyRun();
    await assert.rejects(
      deployWorker(
        settings,
        f.run,
        reader(() => state()),
        { expectedVersion: expected, accessConfirmed, commit },
      ),
    );
    assert.ok(!f.calls.some((args) => args[0] === "deploy"));
  }
});
test("public update checks unauthenticated Access without transmitting a management token", async () => {
  const settings = { ...config, entryEnabled: true, mode: "normal" };
  let current = state(settings, oldId);
  const f = await readyRun(() => {
    current = state(settings);
  });
  const result = await deployWorker(
    settings,
    f.run,
    reader(() => current),
    {
      expectedVersion: oldId,
      accessConfirmed: true,
      commit,
      request: async (url, options) => {
        assert.equal(url, config.publicOrigin + "/admin/login");
        assert.equal(options.headers.Authorization, undefined);
        return new Response(null, {
          status: 302,
          headers: {
            Location:
              "https://example.cloudflareaccess.com/cdn-cgi/access/login/example",
          },
        });
      },
    },
  );
  assert.equal(result.entryEnabled, true);
});
test("unprotected public entry is closed after an unsafe or unknown result without retrying the deploy", async () => {
  const settings = { ...config, entryEnabled: true, mode: "normal" };
  let current = state(settings, oldId);
  let closes = 0;
  const f = await readyRun(() => {
    current = state(settings);
  });
  await assert.rejects(
    deployWorker(
      settings,
      f.run,
      reader(() => current),
      {
        expectedVersion: oldId,
        accessConfirmed: true,
        commit,
        closeEntry: async () => {
          closes++;
          current = state(config);
        },
        request: async () => new Response("Login form", { status: 200 }),
      },
    ),
  );
  assert.equal(closes, 1);
  assert.equal(current.subdomain.enabled, false);
  assert.equal(f.calls.filter((args) => args[0] === "deploy").length, 1);
});
test("invalid Access redirects and split deployments cannot count as verification", async () => {
  for (const location of [
    "https://foreign.example/login",
    "/admin/login",
    "http://example.cloudflareaccess.com/cdn-cgi/access/login/example",
  ]) {
    await assert.rejects(
      probeAccess(
        config,
        async () =>
          new Response(null, { status: 302, headers: { Location: location } }),
      ),
    );
  }
  const get = reader(() => state());
  await assert.rejects(
    readWorker(config, async (path) =>
      path.endsWith("/deployments")
        ? {
            deployments: [
              {
                versions: [
                  { version_id: versionId, percentage: 50 },
                  { version_id: oldId, percentage: 50 },
                ],
              },
            ],
          }
        : get(path),
    ),
  );
});

test("persistent logging or external tail consumers fail deployment verification", () => {
  for (const settings of [
    {},
    { observability: { enabled: true } },
    { observability: { enabled: false, logs: { enabled: true } } },
    { observability: { enabled: false, traces: { enabled: true } } },
    { observability: { enabled: false }, logpush: true },
    {
      observability: { enabled: false },
      tail_consumers: [{ service: "other-worker" }],
    },
  ]) {
    assert.throws(() => verifyWorker(config, { ...state(), settings }));
  }
});

test("the real API null observability is disabled while missing settings remain unconfirmed", () => {
  const actual = state();
  actual.settings.observability = null;
  assert.doesNotThrow(() => verifyWorker(config, actual, true));
  delete actual.settings.observability;
  assert.throws(() => verifyWorker(config, actual, true));
});

test("accepts legacy standard versions but rejects every explicit nonstandard cloud KDF binding", () => {
  assert.doesNotThrow(() => verifyWorker(config, state(), true));
  for (const value of ["standard-v1", "test-light-v1", "unknown", ""]) {
    const current = state();
    current.version.resources.bindings.push({
      name: "PASSWORD_HASH_PROFILE",
      type: "plain_text",
      text: value,
    });
    if (value === "standard-v1") {
      assert.doesNotThrow(() => verifyWorker(config, current, true));
    } else {
      assert.throws(() => verifyWorker(config, current, true));
    }
  }
});
test("email requires all three secret bindings and explicit opt-in", () => {
  const current = state();
  const bindings = current.version.resources.bindings;
  bindings.push(
    { name: "OIDC_ENABLED", type: "plain_text", text: "true" },
    ...[
      "OIDC_SIGNING_KEYS",
      "OIDC_CONFIG",
      "EMAIL_FROM",
      "EMAIL_CODE_KEY",
      "RESEND_API_KEY",
    ].map((name) => ({ name, type: "secret_text" })),
  );
  assert.throws(() =>
    verifyWorker(config, current, true, { oidcEnabled: true }),
  );
  const features = { oidcEnabled: true, emailEnabled: true };
  assert.doesNotThrow(() => verifyWorker(config, current, true, features));
  bindings.pop();
  assert.throws(() => verifyWorker(config, current, true, features));
});
