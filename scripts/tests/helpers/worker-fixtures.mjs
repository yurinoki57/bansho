import { DatabaseSync } from "node:sqlite";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { ROOT } from "../../cloudflare/wrangler.mjs";
export const versionId = "22222222-2222-4222-8222-222222222222";
export const oldId = "33333333-3333-4333-8333-333333333333";
export const config = {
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
export const commit = "a".repeat(40);
export function state(settings = config, id = versionId) {
  return {
    versionId: id,
    deploymentId: oldId,
    version: {
      id,
      annotations: { "workers/message": `bansho:${commit}:${settings.mode}` },
      resources: {
        bindings: [
          { name: "DB", type: "d1", id: settings.databaseId },
          { name: "ASSETS", type: "assets" },
          {
            name: "PUBLIC_ORIGIN",
            type: "plain_text",
            text: settings.publicOrigin,
          },
          { name: "OPERATING_MODE", type: "plain_text", text: settings.mode },
        ],
        script_runtime: {
          compatibility_date: "2026-11-30",
          compatibility_flags: ["nodejs_compat"],
        },
      },
    },
    subdomain: { enabled: settings.entryEnabled, previews_enabled: false },
    settings: {
      observability: { enabled: false },
      logpush: false,
      tail_consumers: [],
    },
    schedules: settings.mode === "normal" ? [{ cron: "0 3 * * *" }] : [],
  };
}
export async function readyRun(onDeploy) {
  let rows;
  const database = new DatabaseSync(":memory:");
  try {
    for (const file of [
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
    ]) {
      const sql = await readFile(
        resolve(ROOT, "backend/migrations", file),
        "utf8",
      );
      database.exec(sql);
    }
    rows = database
      .prepare(
        "SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'",
      )
      .all();
  } finally {
    database.close();
  }
  const calls = [];
  return {
    calls,
    run: async (args) => {
      calls.push(args);
      if (args[0] === "deploy") {
        await onDeploy?.();
        return "private deploy output";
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
      const results = sql.includes("SELECT name FROM sqlite_master")
        ? [{ name: "d1_migrations" }]
        : sql.includes("SELECT name FROM d1_migrations")
          ? [
              { name: "0001_admin_account.sql" },
              { name: "0002_admin_login.sql" },
              { name: "0003_admin_action_token.sql" },
              { name: "0004_general_user.sql" },
              { name: "0005_admin_user_mutation_decision.sql" },
              { name: "0006_general_session.sql" },
              { name: "0007_general_login.sql" },
              { name: "0008_oidc_authorization.sql" },
              { name: "0009_oidc_token.sql" },
              { name: "0010_general_login_reason.sql" },
              { name: "0011_general_logout.sql" },
              { name: "0012_admin_logout.sql" },
              { name: "0013_standard_logout_request.sql" },
              { name: "0014_oidc_code_binding.sql" },
              { name: "0015_oidc_access_binding.sql" },
              { name: "0016_logout_binding.sql" },
              { name: "0017_app_access.sql" },
              { name: "0018_individual_logout.sql" },
              { name: "0019_app_authorization.sql" },
              { name: "0020_browser_login.sql" },
              { name: "0021_rp_session.sql" },
              { name: "0022_app_registry.sql" },
              { name: "0023_email.sql" },
              { name: "0024_password_reset.sql" },
            ]
          : sql.includes("COUNT(*)")
            ? [{ count: 1 }]
            : rows;
      return JSON.stringify([{ success: true, results }]);
    },
  };
}
export function reader(current) {
  return async (path) => {
    if (path === "subdomain") {
      return { subdomain: config.accountSubdomain };
    }
    const s = current();
    if (path.endsWith("/deployments")) {
      return s
        ? {
            deployments: [
              {
                id: s.deploymentId,
                versions: [{ version_id: s.versionId, percentage: 100 }],
              },
            ],
          }
        : undefined;
    }
    if (path.includes("/versions/")) {
      return s.version;
    }
    if (path.endsWith("/subdomain")) {
      return s.subdomain;
    }
    if (path.endsWith("/script-settings")) {
      return s.settings;
    }
    if (path.endsWith("/schedules")) {
      return { schedules: s.schedules };
    }
    throw new Error("Unexpected endpoint");
  };
}
