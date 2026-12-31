import { open } from "node:fs/promises";
import { resolve } from "node:path";
import {
  readConfig,
  requirePrivatePath,
  checkAccount,
} from "./cloudflare/config.mjs";
import { ROOT, withWrangler } from "./cloudflare/wrangler.mjs";
import { cloudflareRead } from "./cloudflare/api.mjs";
import { workerWranglerConfig } from "./cloudflare/worker.mjs";
import {
  measurementWranglerConfig,
  switchMeasurement,
} from "./cloudflare/measurement.mjs";
import { qualityCheckedCommit } from "./cloudflare/quality.mjs";
async function main() {
  const args = process.argv.slice(2);
  if (
    args.length !== 8 ||
    !["deploy", "restore"].includes(args[0]) ||
    args[1] !== "--config" ||
    args[3] !== "--expect-version" ||
    args[5] !== "--output" ||
    args[7] !== "--access-confirmed"
  ) {
    throw new Error("Explicit measurement target required");
  }
  await requirePrivatePath(args[2], ROOT);
  await requirePrivatePath(args[6], ROOT);
  const config = await readConfig(args[2]);
  checkAccount(config, process.env);
  const output = await open(resolve(args[6]), "wx", 0o600);
  try {
    await output.writeFile(JSON.stringify({ state: "unconfirmed" }));
    await output.sync();
    const commit = await qualityCheckedCommit();
    const closeEntry = async () => {
      const closed = { ...config, entryEnabled: false, mode: "maintenance" };
      await withWrangler(
        closed,
        process.env,
        (run) =>
          run([
            "deploy",
            "--message",
            `bansho:${commit}:maintenance`,
            "--no-autoconfig",
          ]),
        workerWranglerConfig(closed),
      );
    };
    const settings =
      args[0] === "deploy"
        ? measurementWranglerConfig(config)
        : workerWranglerConfig(config);
    const result = await withWrangler(config, process.env, (d1Run) =>
      withWrangler(
        config,
        process.env,
        (run) =>
          switchMeasurement(config, run, cloudflareRead(config, process.env), {
            action: args[0],
            expectedVersion: args[4],
            accessConfirmed: true,
            commit,
            closeEntry,
            d1Run,
          }),
        settings,
      ),
    );
    await output.truncate(0);
    await output.write(JSON.stringify(result, null, 2) + "\n", 0, "utf8");
    await output.sync();
    console.log("測定版の切替結果と入口保護を照合し、私有記録へ保存しました。");
  } finally {
    await output.close();
  }
}
main().catch(() => {
  console.error(
    "測定版の切替を完了・確認できませんでした。入口・稼働版を照合し、確認不能なら停止を維持してください。秘密値は表示していません。",
  );
  process.exitCode = 1;
});
