import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes, createHash, generateKeyPairSync } from "node:crypto";
import { readOidcDeployment, withOidcSecrets } from "../cloudflare/oidc.mjs";
import {
  workerWranglerConfig,
  verifyWorker,
  deployWorker,
} from "../cloudflare/worker.mjs";
import {
  config,
  state,
  reader,
  readyRun,
  oldId,
  versionId,
  commit,
} from "./helpers/worker-fixtures.mjs";
function oidcState(c = config, id = versionId) {
  const s = state(c, id);
  s.version.resources.bindings.push(
    { name: "OIDC_ENABLED", type: "plain_text", text: "true" },
    { name: "OIDC_CONFIG", type: "secret_text" },
    { name: "OIDC_SIGNING_KEYS", type: "secret_text" },
  );
  return s;
}
test("OIDC deployment uses the OP's real registration/key policy and private JSON files", async () => {
  const directory = await mkdtemp(join(tmpdir(), "bansho-oidc-deploy-test-"));
  try {
    const registration = {
      clientId: "fixture",
      clientSecretHash: createHash("sha256")
        .update(randomBytes(32))
        .digest("hex"),
      displayName: "Literal $CLOUDFLARE_API_TOKEN",
      resourceOrigin: "https://resource.example.invalid",
      redirectUri: "https://resource.example.invalid/oauth2/callback",
      resourceAudience: "fixture",
    };
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const client = join(directory, "client.json"),
      keys = join(directory, "keys.json");
    await writeFile(client, JSON.stringify(registration), { mode: 0o600 });
    await writeFile(
      keys,
      JSON.stringify({
        activePrivateJwk: privateKey.export({ format: "jwk" }),
        previousPublicJwks: [],
      }),
      { mode: 0o600 },
    );
    const value = await readOidcDeployment(config, client, keys);
    let generated;
    await withOidcSecrets(value, async (path) => {
      generated = path;
      assert.equal((await stat(path)).mode & 0o077, 0);
      assert.deepEqual(JSON.parse(await readFile(path, "utf8")), value);
    });
    await assert.rejects(() => stat(generated));
    await writeFile(
      client,
      JSON.stringify({
        ...registration,
        redirectUri: "https://other.example.invalid/oauth2/callback",
      }),
    );
    await assert.rejects(() => readOidcDeployment(config, client, keys));
    await assert.rejects(() => readOidcDeployment(config, client, undefined));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
test("private secret upload file is removed after a failed operation", async () => {
  let generated;
  await assert.rejects(() =>
    withOidcSecrets(
      { OIDC_CONFIG: "fictional", OIDC_SIGNING_KEYS: "fictional" },
      async (path) => {
        generated = path;
        throw Error("upload failed");
      },
    ),
  );
  await assert.rejects(() => stat(generated));
});
test("OIDC config never renders the client registration or private signing key", () => {
  const generated = workerWranglerConfig(config, { oidcEnabled: true });
  assert.equal(generated.vars.OIDC_ENABLED, "true");
  assert.equal(generated.vars.OIDC_CONFIG, undefined);
  assert.equal(generated.vars.OIDC_SIGNING_KEYS, undefined);
  verifyWorker(config, oidcState(), true, { oidcEnabled: true });
  assert.throws(() => verifyWorker(config, oidcState()));
  const wrong = oidcState();
  wrong.version.resources.bindings.at(-1).type = "plain_text";
  assert.throws(() =>
    verifyWorker(config, wrong, false, { oidcEnabled: true }),
  );
});
test("legacy worker can activate OIDC with paths rather than secret arguments", async () => {
  const c = { ...config, mode: "normal", entryEnabled: true };
  let current = state(c, oldId);
  const f = await readyRun(() => {
    current = oidcState(c);
  });
  await deployWorker(
    c,
    f.run,
    reader(() => current),
    {
      expectedVersion: oldId,
      accessConfirmed: true,
      commit,
      oidcEnabled: true,
      secretsFile: "/private/oidc/secrets.json",
      request: async () =>
        new Response(null, {
          status: 302,
          headers: {
            Location:
              "https://account.cloudflareaccess.com/cdn-cgi/access/login/worker",
          },
        }),
    },
  );
  const deployment = f.calls.find((a) => a[0] === "deploy");
  assert.ok(deployment.includes("--secrets-file"));
  assert.equal(deployment.at(-1), "/private/oidc/secrets.json");
});
test("OIDC cannot be silently removed by deploying with legacy settings", async () => {
  const f = await readyRun();
  await assert.rejects(() =>
    deployWorker(
      config,
      f.run,
      reader(() => oidcState()),
      { expectedVersion: versionId, accessConfirmed: false, commit },
    ),
  );
  assert.ok(!f.calls.some((a) => a[0] === "deploy"));
});

test("manifest registration matches independent RP settings including both callbacks", async () => {
  const directory = await mkdtemp(join(tmpdir(), "bansho-rp-registration-"));
  try {
    const client = join(directory, "client.json");
    const keys = join(directory, "keys.json");
    const rpSettingsFile = join(directory, "rp.json");
    const write = (path, value) =>
      writeFile(path, JSON.stringify(value), { mode: 0o600 });
    const resourceOrigin = "https://rp-a.example.invalid";
    const rp = {
      issuer: config.publicOrigin,
      clientId: "rp-a",
      resourceAudience: "rp-a-api",
      resourceOrigin,
      redirectUri: resourceOrigin + "/oauth2/callback",
      postLogoutRedirectUri: resourceOrigin + "/bansho/logout/callback",
      logoutEnabled: true,
    };
    const firstSecret = randomBytes(32).toString("base64url");
    const firstFile = join(directory, "first.key"),
      manifest = join(directory, "manifest.json"),
      pairManifest = join(directory, "pair.json");
    const firstEntry = { settingsFile: rpSettingsFile, secretFile: firstFile };
    await writeFile(firstFile, firstSecret, { mode: 0o600 });
    await write(manifest, { [rp.clientId]: firstEntry });
    const registration = {
      clientId: rp.clientId,
      displayName: "Fixture",
      resourceOrigin,
      resourceAudience: rp.resourceAudience,
      redirectUri: rp.redirectUri,
      clientSecretHash: createHash("sha256").update(firstSecret).digest("hex"),
      postLogoutRedirectUris: [rp.postLogoutRedirectUri],
    };
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    await write(keys, {
      activePrivateJwk: privateKey.export({ format: "jwk" }),
      previousPublicJwks: [],
    });
    await write(client, registration);
    await write(rpSettingsFile, rp);
    const load = () =>
      readOidcDeployment(
        config,
        client,
        keys,
        manifest,
        undefined,
        undefined,
        true,
      );
    assert.deepEqual(Object.keys(await load()), [
      "OIDC_CONFIG",
      "OIDC_SIGNING_KEYS",
    ]);
    await assert.rejects(() =>
      readOidcDeployment(config, undefined, undefined, manifest),
    );
    const next = join(directory, "next.json"),
      otherKeys = join(directory, "other-keys.json");
    const migrate = () =>
      readOidcDeployment(config, next, keys, manifest, client, keys, true);
    await write(next, { version: 2, clients: [registration] });
    assert.equal(JSON.parse((await migrate()).OIDC_CONFIG).clients.length, 1);
    const restored = await readOidcDeployment(
      config,
      client,
      keys,
      manifest,
      next,
      keys,
      true,
    );
    assert.deepEqual(JSON.parse(restored.OIDC_CONFIG), registration);
    await assert.rejects(() =>
      readOidcDeployment(config, next, keys, manifest),
    );
    await assert.rejects(() =>
      readOidcDeployment(config, next, keys, undefined, client, keys),
    );
    const otherOrigin = "https://second.example.invalid";
    const secret = randomBytes(32).toString("base64url");
    const secondPath = join(directory, "second.json");
    const secretPath = join(directory, "second-secret");
    await write(pairManifest, {
      [rp.clientId]: { ...firstEntry, allowPolicyChange: true },
      second: { settingsFile: secondPath, secretFile: secretPath },
    });
    const pair = () =>
      readOidcDeployment(config, next, keys, pairManifest, client, keys, true);
    const second = {
      ...registration,
      clientId: "second",
      resourceAudience: "second-api",
      clientSecretHash: createHash("sha256").update(secret).digest("hex"),
      displayName: "Second",
      resourceOrigin: otherOrigin,
      redirectUri: otherOrigin + "/oauth2/callback",
      postLogoutRedirectUris: [otherOrigin + "/bansho/logout/callback"],
    };
    await write(next, { version: 2, clients: [second, registration] });
    const independent = {
      ...rp,
      clientId: "second",
      resourceAudience: "second-api",
      resourceOrigin: otherOrigin,
      redirectUri: otherOrigin + "/oauth2/callback",
      postLogoutRedirectUri: otherOrigin + "/bansho/logout/callback",
    };
    await write(secondPath, independent);
    await writeFile(secretPath, secret, { mode: 0o600 });
    await assert.rejects(migrate, /Manifest must match/);
    assert.equal(JSON.parse((await pair()).OIDC_CONFIG).clients.length, 2);
    const thirdSecret = randomBytes(32).toString("base64url");
    const third = {
      ...registration,
      clientId: "charlie",
      resourceAudience: "charlie-api",
      displayName: "Third",
      redirectUri: undefined,
      redirectUris: [resourceOrigin + "/c/first", resourceOrigin + "/c/return"],
      postLogoutRedirectUris: [
        resourceOrigin + "/c/logout",
        resourceOrigin + "/c/end",
      ],
      clientSecretHash: createHash("sha256").update(thirdSecret).digest("hex"),
      sessionPolicy: { idleSeconds: 60, absoluteSeconds: 120 },
    };
    const settingsFile = join(directory, "third.json"),
      secretFile = join(directory, "third.key"),
      three = join(directory, "three.json");
    await write(next, { version: 2, clients: [third, registration, second] });
    await assert.rejects(pair, /Manifest must match/);
    await write(settingsFile, {
      issuer: rp.issuer,
      clientId: third.clientId,
      resourceAudience: third.resourceAudience,
      resourceOrigin,
      redirectUris: third.redirectUris,
      postLogoutRedirectUris: third.postLogoutRedirectUris,
      logoutEnabled: true,
    });
    await write(three, {
      second: { settingsFile: secondPath, secretFile: secretPath },
      [rp.clientId]: firstEntry,
      charlie: { settingsFile, secretFile },
    });
    const triple = () =>
      readOidcDeployment(config, next, keys, three, client, keys, true);
    await writeFile(secretFile, secret, { mode: 0o600 });
    await assert.rejects(triple, /secret mismatch/);
    await writeFile(secretFile, thirdSecret);
    assert.equal(JSON.parse((await triple()).OIDC_CONFIG).clients.length, 3);
    await write(next, {
      version: 2,
      clients: [
        registration,
        second,
        { ...third, sessionPolicy: { idleSeconds: 0 } },
      ],
    });
    await assert.rejects(triple, /Invalid OIDC/);
    const reader = { ...second, browserContinuation: true };
    const continued = { ...registration, browserContinuation: true };
    await write(client, { version: 2, clients: [registration, reader] });
    await write(next, { version: 2, clients: [continued, reader] });
    assert.equal(
      JSON.parse((await pair()).OIDC_CONFIG).clients[0].browserContinuation,
      true,
    );
    await write(next, {
      version: 2,
      clients: [{ ...continued, displayName: "changed" }, reader],
    });
    await assert.rejects(pair, /Existing registration/);
    await write(client, registration);
    await write(next, { version: 2, clients: [second, registration] });
    await writeFile(secretPath, randomBytes(32).toString("base64url"));
    await assert.rejects(pair, /secret mismatch/);
    await writeFile(secretPath, secret);
    for (const field of Object.keys(independent)) {
      await write(secondPath, {
        ...independent,
        [field]: field === "logoutEnabled" ? false : "wrong",
      });
      await assert.rejects(pair, /registration mismatch/);
    }
    await write(secondPath, rp);
    await assert.rejects(pair, /registration mismatch/);
    await write(secondPath, independent);
    for (const field of [
      "clientId",
      "resourceAudience",
      "clientSecretHash",
      "resourceOrigin",
      "displayName",
    ]) {
      await write(next, {
        version: 2,
        clients: [registration, { ...second, [field]: registration[field] }],
      });
      await assert.rejects(pair, /Invalid OIDC/);
    }
    await write(next, { version: 2, clients: [registration, second] });
    assert.equal(JSON.parse((await pair()).OIDC_CONFIG).clients.length, 2);
    await assert.rejects(() =>
      readOidcDeployment(config, client, keys, manifest, next, keys, true),
    );
    await write(otherKeys, {
      activePrivateJwk: generateKeyPairSync("rsa", {
        modulusLength: 2048,
      }).privateKey.export({ format: "jwk" }),
      previousPublicJwks: [],
    });
    await assert.rejects(() =>
      readOidcDeployment(
        config,
        next,
        otherKeys,
        pairManifest,
        client,
        keys,
        true,
      ),
    );
    for (const patch of [
      { clientSecretHash: "b".repeat(64) },
      { displayName: "changed" },
      { resourceAudience: "changed" },
      { postLogoutRedirectUris: undefined },
    ]) {
      await write(next, {
        version: 2,
        clients: [second, { ...registration, ...patch }],
      });
      await assert.rejects(pair);
    }
    await write(next, {
      version: 2,
      clients: [{ ...second, postLogoutRedirectUris: undefined }, registration],
    });
    await assert.rejects(pair);
    for (const field of Object.keys(rp)) {
      for (const value of [
        undefined,
        field === "logoutEnabled" ? false : "different",
      ]) {
        await write(rpSettingsFile, { ...rp, [field]: value });
        await assert.rejects(load, /registration mismatch/);
      }
    }
    await write(rpSettingsFile, { ...rp, extra: true });
    await assert.rejects(load);
    await writeFile(
      rpSettingsFile,
      JSON.stringify(rp).replace("{", '{"logoutEnabled":true,'),
    );
    await assert.rejects(load, /Duplicate/);
    await write(rpSettingsFile, rp);
    await write(client, { ...registration, postLogoutRedirectUris: undefined });
    await assert.rejects(load, /registration mismatch/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
function logoutWorkerState(c = config, id = versionId) {
  const current = oidcState(c, id);
  current.version.resources.bindings.push({
    name: "OIDC_LOGOUT_ENABLED",
    type: "plain_text",
    text: "true",
  });
  return current;
}
test("OIDC Worker with logout requires exactly one enabled logout binding and no secret vars", () => {
  const features = { oidcEnabled: true, logoutEnabled: true };
  const { vars } = workerWranglerConfig(config, features);
  assert.equal(vars.OIDC_LOGOUT_ENABLED, "true");
  assert.equal(vars.OIDC_CONFIG, undefined);
  assert.equal(vars.OIDC_SIGNING_KEYS, undefined);
  verifyWorker(config, logoutWorkerState(), true, features);
  assert.throws(() => verifyWorker(config, oidcState(), true, features));
  assert.throws(() =>
    verifyWorker(config, logoutWorkerState(), false, { oidcEnabled: true }),
  );
  for (const patch of [
    { text: "false" },
    { type: "secret_text" },
    { name: "OIDC_ENABLED" },
  ]) {
    const current = logoutWorkerState();
    Object.assign(current.version.resources.bindings.at(-1), patch);
    assert.throws(() => verifyWorker(config, current, true, features));
  }
  const duplicate = logoutWorkerState();
  const bindings = duplicate.version.resources.bindings;
  bindings.push(bindings.at(-1));
  assert.throws(() => verifyWorker(config, duplicate, true, features));
});
test("replace a legacy registration and require explicit restoration from the expected version", async () => {
  const options = {
    expectedVersion: oldId,
    commit,
    oidcEnabled: true,
    secretsFile: "/private/oidc/secrets.json",
  };
  let current = oidcState(config, oldId);
  const get = reader(() => current);
  const activate = await readyRun(() => {
    current = logoutWorkerState();
  });
  await deployWorker(config, activate.run, get, {
    ...options,
    logoutEnabled: true,
  });
  const restore = await readyRun(() => {
    current = oidcState(config, oldId);
  });
  const back = { ...options, expectedVersion: versionId };
  await assert.rejects(
    () => deployWorker(config, restore.run, get, back),
    /restoration/,
  );
  await assert.rejects(
    () =>
      deployWorker(config, restore.run, get, {
        ...options,
        restoreLegacy: true,
      }),
    /稼働版/,
  );
  await assert.rejects(() =>
    deployWorker(config, restore.run, get, {
      ...back,
      restoreLegacy: true,
      logoutEnabled: true,
    }),
  );
  assert.ok(!restore.calls.some((args) => args[0] === "deploy"));
  await deployWorker(config, restore.run, get, {
    ...back,
    restoreLegacy: true,
  });
  assert.equal(current.versionId, oldId);
});
