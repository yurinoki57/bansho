import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { dirname, join, isAbsolute } from "node:path";
import { spawn } from "node:child_process";
import {
  readRpConfig,
  renderRpConfig,
  preflightRp,
  verifyRpBinary,
} from "./rp-config.mjs";
async function main() {
  const [action, flag, settings, binaryFlag, binary] = process.argv.slice(2);
  if (
    !["check", "start"].includes(action) ||
    flag !== "--settings" ||
    !isAbsolute(settings ?? "") ||
    binaryFlag !== "--binary" ||
    !isAbsolute(binary ?? "") ||
    process.argv.length !== 7
  ) {
    throw new Error(
      "Usage: oidc:rp check|start --settings /private/settings.json --binary /absolute/oauth2-proxy",
    );
  }
  const config = await readRpConfig(settings);
  await verifyRpBinary(binary);
  await preflightRp(config);
  const directory = await mkdtemp(join(dirname(settings), "bansho-rp-"));
  try {
    const file = join(directory, "rp.cfg");
    await writeFile(file, renderRpConfig(config), { mode: 0o600 });
    const run = (check) =>
      new Promise((resolve, reject) => {
        const child = spawn(
          binary,
          ["--config=" + file, ...(check ? ["--config-test"] : [])],
          {
            env: { PATH: process.env.PATH ?? "/usr/bin:/bin" },
            stdio: "ignore",
          },
        );
        let requestedStop = false;
        const stop = (signal) => {
          requestedStop = true;
          child.kill(signal);
        };
        const interrupt = () => stop("SIGINT"),
          terminate = () => stop("SIGTERM");
        process.on("SIGINT", interrupt);
        process.on("SIGTERM", terminate);
        const finish = (code, signal) => {
          process.off("SIGINT", interrupt);
          process.off("SIGTERM", terminate);
          if (
            code === 0 ||
            (requestedStop && ["SIGINT", "SIGTERM"].includes(signal))
          ) {
            resolve();
          } else {
            reject(new Error("RP process failed"));
          }
        };
        child.on("error", () => {
          finish(1);
        });
        child.on("exit", finish);
      });
    await run(true);
    if (action === "start") {
      await run(false);
    } else {
      console.log("RP configuration and OP metadata: verified");
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
main().catch(() => {
  console.error(
    "RPの設定・配布物・接続先を確認できません。秘密を含む詳細は出力しません。",
  );
  process.exitCode = 1;
});
