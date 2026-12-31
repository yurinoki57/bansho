import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { lstat, readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const execute = promisify(execFile);
const ROOT = fileURLToPath(new URL("../", import.meta.url));

export function validateDevelopmentOrigin(value) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).length !== 1 ||
    typeof value.publicOrigin !== "string"
  ) {
    throw new Error("開発設定にはpublicOriginだけを指定してください。");
  }
  try {
    const url = new URL(value.publicOrigin);
    if (
      url.protocol !== "https:" ||
      url.origin !== value.publicOrigin ||
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash
    ) {
      throw new Error("Invalid origin");
    }
    return url.origin;
  } catch {
    throw new Error(
      "開発用publicOriginには正準HTTPS Originを指定してください。",
    );
  }
}
export async function developmentConfigPath(
  root = ROOT,
  environment = process.env,
) {
  if (environment.BANSHO_DEV_CONFIG !== undefined) {
    if (!environment.BANSHO_DEV_CONFIG) {
      throw new Error("BANSHO_DEV_CONFIGが空です。");
    }
    return resolve(root, environment.BANSHO_DEV_CONFIG);
  }
  const { stdout } = await execute("git", ["rev-parse", "--git-common-dir"], {
    cwd: root,
  });
  return resolve(
    dirname(resolve(root, stdout.trim())),
    ".development.local.json",
  );
}
export async function readDevelopmentOrigin(path) {
  try {
    const stat = await lstat(path);
    if (
      !stat.isFile() ||
      stat.isSymbolicLink() ||
      (stat.mode & 0o077) !== 0 ||
      (process.getuid && stat.uid !== process.getuid())
    ) {
      throw new Error("Unsafe config");
    }
    return validateDevelopmentOrigin(JSON.parse(await readFile(path, "utf8")));
  } catch {
    throw new Error(
      "開発接続設定を読めません。docs/development.mdに従い、所有者だけが読める設定を作成してください。",
    );
  }
}
export function developmentArguments(origin, arguments_ = []) {
  validateDevelopmentOrigin({ publicOrigin: origin });
  if (
    arguments_.length !== 0 &&
    (arguments_.length !== 2 ||
      arguments_[0] !== "--persist-to" ||
      !arguments_[1] ||
      arguments_[1].startsWith("--"))
  ) {
    throw new Error("追加引数は --persist-to PATH だけを指定できます。");
  }
  return [
    "dev",
    "--local",
    "--ip",
    "127.0.0.1",
    "--port",
    "8787",
    "--local-protocol",
    "http",
    // loopbackの信頼するプロキシ接続を、固定設定の公開OriginとしてWorkerへ渡す。
    // クライアントのX-Forwarded-*から期待Originを組み立てない。
    "--local-upstream",
    new URL(origin).host,
    "--upstream-protocol",
    "https",
    "--infer-origin-from-routes=false",
    "--var",
    `PUBLIC_ORIGIN:${origin}`,
    "--var",
    "PASSWORD_HASH_PROFILE:standard-v1",
    ...arguments_,
  ];
}
async function main() {
  const path = await developmentConfigPath();
  const origin = await readDevelopmentOrigin(path);
  const child = spawn(
    process.execPath,
    [
      resolve(ROOT, "node_modules/wrangler/bin/wrangler.js"),
      ...developmentArguments(origin, process.argv.slice(2)),
    ],
    { cwd: ROOT, stdio: "inherit" },
  );
  const interrupt = () => {
    child.kill("SIGINT");
  };
  const terminate = () => {
    child.kill("SIGTERM");
  };
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", terminate);
  child.once("error", () => {
    process.stderr.write("開発サーバーを起動できませんでした。\n");
    process.exitCode = 1;
  });
  child.once("exit", (code, signal) => {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", terminate);
    process.exitCode = code ?? (signal === "SIGINT" ? 130 : 1);
  });
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch(() => {
    process.stderr.write(
      "開発サーバーの設定・引数を確認してください。docs/development.mdを参照してください。\n",
    );
    process.exitCode = 1;
  });
}
