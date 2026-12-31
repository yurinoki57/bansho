import { open } from "node:fs/promises";
import { resolve } from "node:path";
import { ROOT, withWrangler } from "./cloudflare/wrangler.mjs";
import {
  readConfig,
  requirePrivatePath,
  checkAccount,
} from "./cloudflare/config.mjs";
import { cloudflareRead } from "./cloudflare/api.mjs";
import { maintenanceBatch, clearAuthState } from "./cloudflare/recovery.mjs";
async function main() {
  const args = process.argv.slice(2);
  if (
    args.length !== 8 ||
    args[0] !== "clear-auth-state" ||
    args[1] !== "--config" ||
    args[3] !== "--expect-version" ||
    args[5] !== "--output" ||
    args[7] !== "--writers-stopped"
  ) {
    throw new Error("Explicit target and stopped writers required");
  }
  await requirePrivatePath(args[2], ROOT);
  await requirePrivatePath(args[6], ROOT);
  const config = await readConfig(args[2]);
  checkAccount(config, process.env);
  const output = await open(resolve(args[6]), "wx", 0o600);
  try {
    await output.writeFile(JSON.stringify({ state: "unconfirmed" }));
    await output.sync();
    const record = async (stage) => {
      await output.truncate(0);
      await output.write(
        JSON.stringify({
          state: "unconfirmed",
          stage,
          expectedVersion: args[4],
        }) + "\n",
        0,
        "utf8",
      );
      await output.sync();
    };
    const result = await withWrangler(config, process.env, (run) =>
      clearAuthState(
        config,
        run,
        cloudflareRead(config, process.env),
        maintenanceBatch(config, process.env),
        { expectedVersion: args[4], writersStopped: true, record },
      ),
    );
    await output.truncate(0);
    await output.write(JSON.stringify(result, null, 2) + "\n", 0, "utf8");
    await output.sync();
    console.log(
      "認証状態の無効化とアカウント保持を照合し、私有結果を保存しました。入口とcronは再開していません。",
    );
  } finally {
    await output.close();
  }
}
main().catch(() => {
  console.error(
    "認証状態の無効化を完了・確認できませんでした。入口とcronの停止を維持し、結果を照合してください。秘密値は表示していません。",
  );
  process.exitCode = 1;
});
