import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { ROOT } from "./wrangler.mjs";
import { checkAccount } from "./config.mjs";
import { inspect, query } from "./d1.mjs";
import { readWorker, verifyWorker } from "./worker.mjs";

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

// Read only identity/creation metadata; password_record never crosses this boundary.
// Fixed SQL and the schema guard establish that the credential column is untouched.
const ACCOUNT_SNAPSHOT_SQL =
  "SELECT singleton_slot, internal_id, user_id_normalised, bootstrap_operation_id, created_at_ms FROM admin_account ORDER BY singleton_slot";

const GENERAL_ACCOUNT_SNAPSHOT_SQL =
  "SELECT internal_id, user_id_normalised, display_name, version, created_at_ms FROM general_user ORDER BY internal_id";

export function maintenanceBatch(config, environment, request = fetch) {
  checkAccount(config, environment);
  return async (statements) => {
    try {
      const response = await request(
        `https://api.cloudflare.com/client/v4/accounts/${config.accountId}/d1/database/${config.databaseId}/query`,
        {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(15000),
          headers: {
            Authorization: `Bearer ${environment.CLOUDFLARE_API_TOKEN}`,
            "Content-Type": "application/json",
            "User-Agent": "Bansho-recovery-verification/1",
          },
          body: JSON.stringify({
            batch: statements.map((sql) => ({ sql, params: [] })),
          }),
        },
      );
      const data = await response.json();
      if (
        [200, 400, 422].includes(response.status) &&
        data?.success === false &&
        Array.isArray(data.errors) &&
        data.errors.some(
          (item) =>
            typeof item?.message === "string" &&
            item.message.includes("admin_account.singleton_slot") &&
            /unique constraint failed/iu.test(item.message),
        )
      ) {
        return { kind: "probe-rejected" };
      }
      if (
        !response.ok ||
        data?.success !== true ||
        !Array.isArray(data.result) ||
        data.result.length !== statements.length ||
        !data.result.every((item) => item?.success === true)
      ) {
        return { kind: "unconfirmed" };
      }
      return { kind: "confirmed" };
    } catch {
      return { kind: "unconfirmed" };
    }
  };
}
export async function clearAuthState(
  config,
  run,
  get,
  batch,
  { expectedVersion, writersStopped, record = async () => {} },
) {
  if (
    config.entryEnabled ||
    config.mode !== "maintenance" ||
    !writersStopped ||
    typeof expectedVersion !== "string"
  ) {
    throw new Error("対象版・入口/cron停止・他の書込み終了の確認が必要です。");
  }
  const stopped = async () => {
    const state = await readWorker(config, get);
    verifyWorker(config, state, true);
    if (state.versionId !== expectedVersion) {
      throw new Error("停止版が変化しています。");
    }
  };
  await stopped();
  await inspect(config, run, true);
  const accounts = await query(run, ACCOUNT_SNAPSHOT_SQL);
  const generalAccounts = await query(run, GENERAL_ACCOUNT_SNAPSHOT_SQL);
  if (accounts.length !== 1) {
    throw new Error("復旧後のアカウントを確認できません。");
  }
  const counts = [];
  for (const table of TABLES) {
    const rows = await query(run, `SELECT COUNT(*) AS count FROM ${table}`);
    if (
      rows.length !== 1 ||
      !Number.isSafeInteger(rows[0]?.count) ||
      rows[0].count < 0 ||
      rows[0].count > 1000
    ) {
      throw new Error("隔離検証の認証状態を確認できません。");
    }
    counts.push(rows[0].count);
  }
  if (counts.every((count) => count === 0)) {
    await stopped();
    return {
      cleared: true,
      alreadyEmpty: true,
      atomicityVerified: false,
      accountUnchanged: true,
    };
  }
  const table = TABLES[counts.findIndex((count) => count > 0)];
  const snapshotSql = `SELECT * FROM ${table} ORDER BY rowid`;
  const before = await query(run, snapshotSql);
  await stopped();
  const probeSql = (
    await readFile(
      resolve(ROOT, "scripts/cloudflare/recovery-probe.sql"),
      "utf8",
    )
  ).trim();
  if (
    probeSql.replace(/\s+/gu, " ") !==
    "INSERT INTO admin_account SELECT * FROM admin_account WHERE singleton_slot = 1;"
  ) {
    throw new Error("原子性検証の固定SQLが変更されています。");
  }
  await record("probe-attempted");
  const probe = await batch([`DELETE FROM ${table}`, probeSql]);
  if (
    probe.kind !== "probe-rejected" ||
    JSON.stringify(await query(run, snapshotSql)) !== JSON.stringify(before)
  ) {
    throw new Error(
      "REST batchのrollbackを確認できません。停止を維持してください。",
    );
  }
  await record("probe-confirmed");
  const statements = (
    await readFile(resolve(ROOT, "scripts/cloudflare/recovery.sql"), "utf8")
  )
    .split(";")
    .map((sql) => sql.trim())
    .filter(Boolean);
  if (
    JSON.stringify(statements) !==
    JSON.stringify(TABLES.map((name) => `DELETE FROM ${name}`))
  ) {
    throw new Error("固定の削除対象が変更されています。");
  }
  await stopped();
  await record("purge-attempted");
  if ((await batch(statements)).kind !== "confirmed") {
    throw new Error("無効化の結果不明です。再送せず照合してください。");
  }
  await record("purge-confirmed");
  for (const table of TABLES) {
    const rows = await query(run, `SELECT COUNT(*) AS count FROM ${table}`);
    if (rows.length !== 1 || rows[0]?.count !== 0) {
      throw new Error("全認証状態の削除を確認できません。");
    }
  }
  if (
    JSON.stringify(await query(run, ACCOUNT_SNAPSHOT_SQL)) !==
      JSON.stringify(accounts) ||
    JSON.stringify(await query(run, GENERAL_ACCOUNT_SNAPSHOT_SQL)) !==
      JSON.stringify(generalAccounts)
  ) {
    throw new Error("アカウントの保持を確認できません。");
  }
  await inspect(config, run, true);
  await stopped();
  return {
    cleared: true,
    alreadyEmpty: false,
    atomicityVerified: true,
    accountUnchanged: true,
  };
}
