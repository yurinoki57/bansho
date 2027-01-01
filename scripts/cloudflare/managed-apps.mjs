import { TextDecoder } from "node:util";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { tsImport } from "tsx/esm/api";
import { readPrivateFile, parseJson } from "../oidc/rp-config.mjs";
import { query, inspect } from "./d1.mjs";
import { readWorker, verifyWorker } from "./worker.mjs";
const registry = () =>
  tsImport(
    "../../backend/src/adapter/outbound/configuration/managed-registry.ts",
    import.meta.url,
  );
const select =
  "SELECT issuer,revision,entries FROM app_registry WHERE singleton=1";
export async function managedSecrets(signingPath, emailPath) {
  const { JoseOidcSigningKeys } = await tsImport(
    "../../backend/src/adapter/outbound/crypto/oidc-signing-keys.ts",
    import.meta.url,
  );
  const keys = new TextDecoder("utf-8", { fatal: true }).decode(
    await readPrivateFile(signingPath),
  );
  if (!(await JoseOidcSigningKeys.load(keys))) {
    throw new Error("Invalid signing keys");
  }
  const secrets = { OIDC_CONFIG: "D1", OIDC_SIGNING_KEYS: keys };
  if (!emailPath) {
    return secrets;
  }
  const { emailConfig } = await tsImport(
    "../../backend/src/di/email.ts",
    import.meta.url,
  );
  const email = emailConfig.safeParse(
    parseJson(await readPrivateFile(emailPath, 4096)),
  );
  if (!email.success) {
    throw new Error("Invalid email configuration");
  }
  return { ...secrets, ...email.data };
}
export async function verifyRegistry(config, run, managed, logout) {
  const rows = await query(run, select);
  if (!managed) {
    if (
      rows.length ||
      (await query(run, "SELECT id FROM app_operation LIMIT 1")).length
    ) {
      throw new Error("Legacy configuration rejected");
    }
    return;
  }
  const { decodeCatalog } = await registry();
  const result = decodeCatalog(rows[0], config.publicOrigin, logout);
  if (!result || rows.length !== 1) {
    throw new Error("Invalid registry");
  }
  const retired = await query(
    run,
    "SELECT removed_id FROM app_operation WHERE removed_id IN (SELECT json_extract(value,'$.client.clientId') FROM app_registry,json_each(entries)) LIMIT 1",
  );
  if (retired.length) {
    throw new Error("Retired registration");
  }
  await verifyGrants(run, result.entries);
}
async function verifyGrants(run, entries) {
  const ids = new Set(entries.map((e) => e.client.clientId));
  const grants = await query(run, "SELECT DISTINCT client_id FROM app_grant");
  if (grants.some((g) => !ids.has(g.client_id))) {
    throw new Error("Unmatched grant");
  }
}
export async function initializeRegistry(
  config,
  run,
  get,
  { oidc, expectedVersion, logoutEnabled, writersStopped, apply },
) {
  if (
    !oidc ||
    config.mode !== "maintenance" ||
    config.entryEnabled ||
    !writersStopped
  ) {
    throw new Error("Stopped writers required");
  }
  async function check() {
    const state = await readWorker(config, get);
    verifyWorker(config, state, true, { oidcEnabled: true, logoutEnabled });
    if (!expectedVersion || state.versionId !== expectedVersion) {
      throw new Error("Maintenance version changed");
    }
  }
  await check();
  await inspect(config, run, true);
  await verifyRegistry(config, run, false, logoutEnabled);
  const { migrateCatalog } = await registry();
  const initial = migrateCatalog(
    config.publicOrigin,
    oidc.OIDC_CONFIG,
    logoutEnabled,
  );
  if (!initial) {
    throw new Error("Invalid migration");
  }
  await verifyGrants(run, initial.entries);
  if (apply) {
    const directory = await mkdtemp(join(tmpdir(), "bansho-registry-"));
    try {
      const path = join(directory, "initialize.sql");
      const quote = (s) => "'" + s.replaceAll("'", "''") + "'";
      const sql = `INSERT INTO app_registry(singleton,issuer,revision,entries) SELECT 1,${quote(config.publicOrigin)},1,${quote(JSON.stringify(initial.entries))} WHERE NOT EXISTS(SELECT 1 FROM app_operation);`;
      await writeFile(path, sql, { mode: 0o600 });
      await check();
      await run(["d1", "execute", "DB", "--remote", "--file", path, "--json"]);
      const [row] = await query(run, select);
      if (
        row?.revision !== 1 ||
        row.issuer !== config.publicOrigin ||
        row.entries !== JSON.stringify(initial.entries)
      ) {
        throw new Error("Migration mismatch");
      }
      await verifyRegistry(config, run, true, logoutEnabled);
      await check();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
  return { applied: apply, count: initial.entries.length, expectedVersion };
}
