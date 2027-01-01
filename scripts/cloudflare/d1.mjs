import { DatabaseSync } from "node:sqlite";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { ROOT } from "./wrangler.mjs";

const MIGRATIONS = [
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

function parseJson(output) {
  try {
    return JSON.parse(output);
  } catch {
    throw new Error("操作結果のJSONを確認できません。");
  }
}
function database(value) {
  if (
    !value ||
    typeof value !== "object" ||
    typeof value.name !== "string" ||
    typeof value.uuid !== "string"
  ) {
    throw new Error("DBの識別を確認できません。");
  }
  return value;
}
export async function inventory(run) {
  const rows = parseJson(await run(["d1", "list", "--json"]));
  if (!Array.isArray(rows)) {
    throw new Error("DB一覧を確認できません。");
  }
  return rows.map(database);
}
export async function verifyDatabase(config, run) {
  if (config.databaseId === null) {
    throw new Error("DB IDの明示指定が必要です。");
  }
  const rows = await inventory(run);
  const matching = rows.filter(
    (row) => row.name === config.databaseName || row.uuid === config.databaseId,
  );
  if (
    matching.length !== 1 ||
    matching[0].name !== config.databaseName ||
    matching[0].uuid !== config.databaseId ||
    matching[0].version !== "production"
  ) {
    throw new Error(
      "DB名・IDの一意な一致とproductionエンジンを確認できません。",
    );
  }
  const info = database(parseJson(await run(["d1", "info", "DB", "--json"])));
  if (info.name !== config.databaseName || info.uuid !== config.databaseId) {
    throw new Error("DB詳細と設定先が一致しません。");
  }
}
export async function query(run, sql) {
  const data = parseJson(
    await run(["d1", "execute", "DB", "--remote", "--command", sql, "--json"]),
  );
  if (
    !Array.isArray(data) ||
    data.length !== 1 ||
    data[0]?.success !== true ||
    !Array.isArray(data[0].results)
  ) {
    throw new Error("DB照合結果を確認できません。");
  }
  return data[0].results;
}
function normalise(sql) {
  return sql.replace(/\s+/gu, " ").trim().replace(/;$/u, "").toLowerCase();
}
export function validateMigrationNames(files) {
  const names = files.filter((name) => name.endsWith(".sql")).sort();
  if (
    names.length !== MIGRATIONS.length ||
    names.some((name, index) => name !== MIGRATIONS[index])
  ) {
    throw new Error(
      "migrationファイル集合がこの操作入口の対応版と一致しません。",
    );
  }
}

async function expectedSchema(count) {
  const database = new DatabaseSync(":memory:");
  try {
    // ALTER後のsqlite_masterをSQL文字列の推測で再現せず、固定migrationを空のメモリーDBへ適用する。
    // 実アカウントを持つDBの更新許可・schema照合とは分離する。
    for (const name of MIGRATIONS.slice(0, count)) {
      database.exec(
        await readFile(resolve(ROOT, "backend/migrations", name), "utf8"),
      );
    }
    return database
      .prepare(
        "SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name",
      )
      .all()
      .map((row) => ({
        type: row.type,
        name: row.name,
        sql: normalise(row.sql),
      }));
  } finally {
    database.close();
  }
}

export async function verifySchema(run, requireComplete = false) {
  validateMigrationNames(await readdir(resolve(ROOT, "backend/migrations")));
  const tables = await query(
    run,
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'd1_migrations'",
  );
  const applied =
    tables.length === 0
      ? []
      : await query(run, "SELECT name FROM d1_migrations ORDER BY id");
  if (
    applied.length > MIGRATIONS.length ||
    applied.some((row, index) => row?.name !== MIGRATIONS[index]) ||
    (requireComplete && applied.length !== MIGRATIONS.length)
  ) {
    throw new Error("migration台帳が未完了または対応する順序と一致しません。");
  }
  const actual = await query(
    run,
    "SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND NOT (type = 'table' AND name IN ('_cf_METADATA', '_cf_KV')) AND name <> 'd1_migrations' ORDER BY type, name",
  );
  const expected = await expectedSchema(applied.length);
  if (
    actual.length !== expected.length ||
    !expected.every((item) =>
      actual.some(
        (row) =>
          row?.type === item.type &&
          row.name === item.name &&
          typeof row.sql === "string" &&
          normalise(row.sql) === item.sql,
      ),
    )
  ) {
    throw new Error("schemaとmigration台帳が一致しません。");
  }
  return {
    applied: applied.length,
    pending: MIGRATIONS.length - applied.length,
  };
}
export async function inspect(config, run, requireComplete = false) {
  await verifyDatabase(config, run);
  return verifySchema(run, requireComplete);
}
export async function planCreate(config, run) {
  if (
    config.databaseId !== null ||
    config.entryEnabled ||
    config.mode !== "maintenance"
  ) {
    throw new Error("入口停止中かつ未作成の設定だけを受理します。");
  }
  if ((await inventory(run)).some((row) => row.name === config.databaseName)) {
    throw new Error("同名DBが既に存在します。作成せず照合してください。");
  }
}
export async function create(config, run) {
  await planCreate(config, run);
  // Never resend this mutation after a failure or an unknown response.
  await run(["d1", "create", config.databaseName, "--update-config=false"]);
  const matching = (await inventory(run)).filter(
    (row) => row.name === config.databaseName,
  );
  if (matching.length !== 1) {
    throw new Error("作成結果不明です。再作成せず照合してください。");
  }
  return { ...config, databaseId: matching[0].uuid };
}
export async function migrate(config, run) {
  if (config.entryEnabled || config.mode !== "maintenance") {
    throw new Error("入口停止と保守状態が必要です。");
  }
  const before = await inspect(config, run);
  if (before.pending === 0) {
    return before;
  }
  if (before.applied > 0) {
    const accounts = await query(
      run,
      "SELECT COUNT(*) AS count FROM admin_account",
    );
    if (accounts.length !== 1 || accounts[0]?.count !== 0) {
      throw new Error(
        "初期化中に既存アカウントを検出しました。更新migrationは停止条件を再確認してください。",
      );
    }
  }
  await run(["d1", "migrations", "list", "DB", "--remote"]);
  await run(["d1", "migrations", "apply", "DB", "--remote"]);
  return inspect(config, run, true);
}
