import { open } from "node:fs/promises";
import { ROOT, withWrangler } from "./cloudflare/wrangler.mjs";
import {
  readConfig,
  requirePrivatePath,
  checkAccount,
} from "./cloudflare/config.mjs";
import { readPrivateFile, parseJson } from "./oidc/rp-config.mjs";
import { cloudflareRead } from "./cloudflare/api.mjs";
import { prepareUpgrade, applyUpgrade } from "./cloudflare/upgrade.mjs";
import { qualityCheckedCommit } from "./cloudflare/quality.mjs";
async function main() {
  const [action, ...args] = process.argv.slice(2),
    options = {};
  while (args.length) {
    const key = args.shift();
    if (
      ![
        "--config",
        "--expect-version",
        "--baseline",
        "--output",
        "--writers-stopped",
        "--expect-oidc",
        "--expect-logout",
      ].includes(key) ||
      Object.hasOwn(options, key)
    ) {
      throw new Error("Invalid options");
    }
    options[key] =
      key === "--writers-stopped" ||
      key === "--expect-oidc" ||
      key === "--expect-logout"
        ? true
        : args.shift();
  }
  if (
    !["prepare", "apply"].includes(action) ||
    options["--writers-stopped"] !== true ||
    typeof options["--config"] !== "string" ||
    typeof options["--output"] !== "string" ||
    (action === "prepare"
      ? typeof options["--expect-version"] !== "string" ||
        options["--baseline"] !== undefined
      : typeof options["--baseline"] !== "string" ||
        options["--expect-version"] !== undefined)
  ) {
    throw new Error("Explicit upgrade inputs required");
  }
  for (const key of [
    "--config",
    "--output",
    ...(action === "apply" ? ["--baseline"] : []),
  ]) {
    await requirePrivatePath(options[key], ROOT);
  }
  const config = await readConfig(options["--config"]);
  checkAccount(config, process.env);
  if (action === "apply") {
    await qualityCheckedCommit();
  }
  const output = await open(options["--output"], "wx", 0o600);
  try {
    const save = async (value) => {
      await output.truncate(0);
      await output.write(JSON.stringify(value, null, 2) + "\n", 0, "utf8");
      await output.sync();
    };
    await save({ state: "unconfirmed", stage: "prepared" });
    const result = await withWrangler(config, process.env, async (run) => {
      const get = cloudflareRead(config, process.env);
      return action === "prepare"
        ? prepareUpgrade(config, run, get, {
            expectedVersion: options["--expect-version"],
            writersStopped: true,
            oidcEnabled: options["--expect-oidc"] === true,
            logoutEnabled: options["--expect-logout"] === true,
          })
        : applyUpgrade(
            config,
            run,
            get,
            parseJson(await readPrivateFile(options["--baseline"])),
            {
              writersStopped: true,
              oidcEnabled: options["--expect-oidc"] === true,
              logoutEnabled: options["--expect-logout"] === true,
              record: (stage) => save({ state: "unconfirmed", stage }),
            },
          );
    });
    await save(result);
    console.log(
      action === "prepare"
        ? "停止版・保全点・既存アカウントの基準を私有記録へ保存しました。"
        : "更新migrationとアカウント保持を照合しました。入口/cronは停止のままです。",
    );
  } finally {
    await output.close();
  }
}
main().catch(() => {
  console.error(
    "DB更新を完了・確認できません。停止を維持し、基準と適用状態を照合してください。変更は自動再送しません。",
  );
  process.exitCode = 1;
});
