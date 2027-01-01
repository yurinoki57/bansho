import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkAccount } from "./config.mjs";

const execute = promisify(execFile);
export const ROOT = fileURLToPath(new URL("../../", import.meta.url));

export function databaseWranglerConfig(config) {
  return {
    name: config.workerName,
    account_id: config.accountId,
    compatibility_date: "2026-11-30",
    workers_dev: false,
    preview_urls: false,
    d1_databases:
      config.databaseId === null
        ? []
        : [
            {
              binding: "DB",
              database_name: config.databaseName,
              database_id: config.databaseId,
              migrations_dir: resolve(ROOT, "backend/migrations"),
              remote: true,
            },
          ],
  };
}

export function childEnvironment(config, environment) {
  checkAccount(config, environment);
  const result = {};
  for (const key of ["PATH", "HOME", "TMPDIR", "USER", "TERM"]) {
    if (typeof environment[key] === "string") {
      result[key] = environment[key];
    }
  }
  return {
    ...result,
    CLOUDFLARE_ACCOUNT_ID: config.accountId,
    CLOUDFLARE_API_TOKEN: environment.CLOUDFLARE_API_TOKEN,
    WRANGLER_SEND_METRICS: "false",
    NO_COLOR: "1",
    CI: "true",
  };
}

export async function withWrangler(
  config,
  environment,
  operation,
  settings = databaseWranglerConfig(config),
) {
  const childEnv = childEnvironment(config, environment);
  const directory = await mkdtemp(join(tmpdir(), "bansho-d1-"));
  try {
    const path = join(directory, "wrangler.json");
    await writeFile(path, JSON.stringify(settings), {
      mode: 0o600,
    });
    const run = async (arguments_) => {
      try {
        const result = await execute(
          process.execPath,
          [
            resolve(ROOT, "node_modules/wrangler/bin/wrangler.js"),
            ...arguments_,
            "--config",
            path,
          ],
          {
            cwd: directory,
            env: childEnv,
            timeout: 120000,
            maxBuffer: 8 * 1024 * 1024,
          },
        );
        return result.stdout;
      } catch {
        throw new Error(
          "Wranglerの結果を確認できません。変更を再送せず対象を照合してください。",
        );
      }
    };
    return await operation(run);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
