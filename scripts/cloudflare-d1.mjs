import { resolve } from "node:path";
import { lstat, open } from "node:fs/promises";
import {
  readConfig,
  writePrivateJson,
  validateConfig,
  checkAccount,
  requirePrivatePath,
} from "./cloudflare/config.mjs";
import { withWrangler, ROOT } from "./cloudflare/wrangler.mjs";
import { create, inspect, migrate, planCreate } from "./cloudflare/d1.mjs";

async function main() {
  const [action, flag, path, outputFlag, outputPath, ...extra] =
    process.argv.slice(2);
  const needsOutput = action === "create" || action === "bootstrap-config";
  if (
    ![
      "inspect",
      "plan-create",
      "create",
      "migrate",
      "bootstrap-config",
    ].includes(action) ||
    flag !== "--config" ||
    !path ||
    extra.length ||
    (needsOutput
      ? outputFlag !== "--output" || !outputPath
      : outputFlag !== undefined)
  ) {
    throw new Error(
      "使用方法: cloudflare:d1 inspect|migrate --config PATH または create|bootstrap-config --config PATH --output PATH",
    );
  }
  await requirePrivatePath(path, ROOT);
  if (needsOutput) {
    await requirePrivatePath(outputPath, ROOT);
  }
  const config = await readConfig(resolve(path));
  checkAccount(config, process.env);
  if (
    needsOutput &&
    (await lstat(resolve(outputPath)).then(
      () => true,
      (error) => {
        if (error.code === "ENOENT") {
          return false;
        }
        throw error;
      },
    ))
  ) {
    throw new Error("出力先が既に存在します。");
  }
  const receipt =
    action === "create"
      ? await open(resolve(outputPath), "wx", 0o600)
      : undefined;
  try {
    if (receipt) {
      await receipt.writeFile(
        JSON.stringify({
          state: "unconfirmed",
          databaseName: config.databaseName,
        }),
      );
      await receipt.sync();
    }
    await withWrangler(config, process.env, async (run) => {
      if (action === "plan-create") {
        await planCreate(config, run);
        console.log(
          "対象設定と同名DBの不存在を確認しました。変更は行っていません。",
        );
      } else if (action === "create") {
        const created = validateConfig(await create(config, run));
        await receipt.truncate(0);
        await receipt.write(JSON.stringify(created, null, 2) + "\n", 0, "utf8");
        await receipt.sync();
        console.log("D1作成を照合し、保護された設定を保存しました。");
      } else if (action === "bootstrap-config") {
        await inspect(config, run, true);
        await writePrivateJson(resolve(outputPath), {
          environment: config.environment,
          accountId: config.accountId,
          databaseId: config.databaseId,
          apiTokenEnv: "CLOUDFLARE_API_TOKEN",
        });
        console.log("初回管理ユーザーCLIの保護設定を保存しました。");
      } else {
        const result = await (action === "inspect"
          ? inspect(config, run)
          : migrate(config, run));
        console.log(
          `DB照合完了: 適用済み${result.applied}件、未適用${result.pending}件。`,
        );
      }
    });
  } finally {
    await receipt?.close();
  }
}
main().catch(() => {
  console.error(
    "操作を完了・確認できませんでした。設定・対象・出力先・適用状態を確認し、変更を無条件で再送しないでください。秘密値は表示していません。",
  );
  process.exitCode = 1;
});
