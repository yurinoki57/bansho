import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { ROOT } from "./wrangler.mjs";
import { inspect, query, validateMigrationNames } from "./d1.mjs";
import { readWorker, verifyWorker } from "./worker.mjs";
const ADMIN =
  "SELECT singleton_slot,internal_id,user_id_normalised,bootstrap_operation_id,created_at_ms FROM admin_account ORDER BY singleton_slot";
const GENERAL =
  "SELECT internal_id,user_id_normalised,display_name,version,created_at_ms FROM general_user ORDER BY internal_id";
async function migrationsDigest() {
  const files = (await readdir(join(ROOT, "backend/migrations")))
    .filter((name) => name.endsWith(".sql"))
    .sort();
  validateMigrationNames(files);
  const digest = createHash("sha256");
  for (const name of files) {
    digest.update(name + "\0");
    digest.update(await readFile(join(ROOT, "backend/migrations", name)));
  }
  return digest.digest("hex");
}
async function fingerprint(run, applied) {
  const admin = applied >= 1 ? await query(run, ADMIN) : [];
  const general = applied >= 4 ? await query(run, GENERAL) : [];
  // 既存資格情報は取得しない。固定migration集合の監査と識別項目の一致を組み合わせる。
  return createHash("sha256")
    .update(JSON.stringify({ admin, general }))
    .digest("hex");
}
async function stopped(
  config,
  get,
  expectedVersion,
  writersStopped,
  oidcEnabled,
  logoutEnabled,
) {
  if (
    (logoutEnabled && !oidcEnabled) ||
    config.entryEnabled ||
    config.mode !== "maintenance" ||
    writersStopped !== true ||
    !/^[a-f0-9-]{36}$/u.test(expectedVersion || "")
  ) {
    throw new Error(
      "Confirmed stopped writers and exact maintenance version required",
    );
  }
  const state = await readWorker(config, get);
  verifyWorker(config, state, true, {
    emailEnabled: state?.version?.resources?.bindings?.some(
      (item) => item.name === "EMAIL_CODE_KEY",
    ),
    oidcEnabled,
    logoutEnabled,
  });
  if (state.versionId !== expectedVersion) {
    throw new Error("Maintenance version changed");
  }
}
export async function prepareUpgrade(
  config,
  run,
  get,
  {
    expectedVersion,
    writersStopped,
    oidcEnabled = false,
    logoutEnabled = false,
    now = Date.now,
  },
) {
  await stopped(
    config,
    get,
    expectedVersion,
    writersStopped,
    oidcEnabled,
    logoutEnabled,
  );
  const schema = await inspect(config, run);
  if (schema.pending === 0) {
    throw new Error("No pending upgrade");
  }
  const snapshot = await fingerprint(run, schema.applied);
  const point = JSON.parse(
    await run(["d1", "time-travel", "info", "DB", "--json"]),
  );
  if (
    typeof point.bookmark !== "string" ||
    point.bookmark.length < 1 ||
    point.bookmark.length > 512 ||
    /\s/u.test(point.bookmark)
  ) {
    throw new Error("Recovery bookmark unavailable");
  }
  await stopped(
    config,
    get,
    expectedVersion,
    writersStopped,
    oidcEnabled,
    logoutEnabled,
  );
  return {
    version: 1,
    oidcEnabled,
    logoutEnabled,
    accountId: config.accountId,
    databaseId: config.databaseId,
    workerName: config.workerName,
    expectedVersion,
    applied: schema.applied,
    pending: schema.pending,
    accountFingerprint: snapshot,
    migrationsDigest: await migrationsDigest(),
    bookmark: point.bookmark,
    capturedAt: now(),
  };
}
export async function applyUpgrade(
  config,
  run,
  get,
  baseline,
  {
    writersStopped,
    oidcEnabled = false,
    logoutEnabled = false,
    now = Date.now,
    record = async () => {},
  },
) {
  if (
    !baseline ||
    baseline.version !== 1 ||
    baseline.oidcEnabled !== oidcEnabled ||
    baseline.logoutEnabled !== logoutEnabled ||
    baseline.accountId !== config.accountId ||
    baseline.databaseId !== config.databaseId ||
    baseline.workerName !== config.workerName ||
    typeof baseline.bookmark !== "string" ||
    baseline.bookmark.length < 1 ||
    !Number.isSafeInteger(baseline.capturedAt) ||
    now() < baseline.capturedAt ||
    now() - baseline.capturedAt > 900000 ||
    baseline.migrationsDigest !== (await migrationsDigest())
  ) {
    throw new Error("Stale or foreign upgrade baseline");
  }
  await stopped(
    config,
    get,
    baseline.expectedVersion,
    writersStopped,
    oidcEnabled,
    logoutEnabled,
  );
  const before = await inspect(config, run);
  if (
    before.applied !== baseline.applied ||
    before.pending !== baseline.pending ||
    before.pending < 1 ||
    (await fingerprint(run, before.applied)) !== baseline.accountFingerprint
  ) {
    throw new Error("Schema or accounts changed since preparation");
  }
  await run(["d1", "migrations", "list", "DB", "--remote"]);
  await stopped(
    config,
    get,
    baseline.expectedVersion,
    writersStopped,
    oidcEnabled,
    logoutEnabled,
  );
  await record("applying");
  // 一部だけ確定する可能性がある。失敗時に自動再送・逆migration・DB復旧を行わない。
  await run(["d1", "migrations", "apply", "DB", "--remote"]);
  await record("verifying");
  const after = await inspect(config, run, true);
  if ((await fingerprint(run, after.applied)) !== baseline.accountFingerprint) {
    throw new Error("Account preservation could not be verified");
  }
  await stopped(
    config,
    get,
    baseline.expectedVersion,
    writersStopped,
    oidcEnabled,
    logoutEnabled,
  );
  return {
    state: "upgraded",
    applied: after.applied,
    pending: after.pending,
    accountPreserved: true,
    entryEnabled: false,
    expectedVersion: baseline.expectedVersion,
  };
}
