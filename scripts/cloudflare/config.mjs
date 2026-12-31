import { constants } from "node:fs";
import { open, realpath, lstat } from "node:fs/promises";
import { dirname, resolve, relative, isAbsolute, sep, join } from "node:path";

const ACCOUNT = /^[a-f0-9]{32}$/u;
const UUID =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;
const NAME = /^[a-z][a-z0-9-]{0,61}[a-z0-9]$/u;
const FIELDS = [
  "environment",
  "accountId",
  "accountSubdomain",
  "workerName",
  "databaseName",
  "databaseId",
  "publicOrigin",
  "entryEnabled",
  "mode",
];

export function validateConfig(value) {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).length !== FIELDS.length ||
    !FIELDS.every((key) => Object.hasOwn(value, key)) ||
    value.environment !== "verification" ||
    !(typeof value.accountId === "string" && ACCOUNT.test(value.accountId)) ||
    ![value.accountSubdomain, value.workerName, value.databaseName].every(
      (name) => typeof name === "string" && NAME.test(name),
    ) ||
    !(
      value.databaseId === null ||
      (typeof value.databaseId === "string" && UUID.test(value.databaseId))
    ) ||
    value.publicOrigin !==
      `https://${value.workerName}.${value.accountSubdomain}.workers.dev` ||
    typeof value.entryEnabled !== "boolean" ||
    !["maintenance", "normal"].includes(value.mode)
  ) {
    throw new Error("検証環境の設定形式が不正です。");
  }
  return Object.freeze({ ...value });
}

export async function readConfig(path) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const details = await file.stat();
    if (
      !details.isFile() ||
      details.uid !== process.getuid?.() ||
      (details.mode & 0o077) !== 0 ||
      details.size > 16384
    ) {
      throw new Error("所有者だけが読み書きできる通常ファイルが必要です。");
    }
    return validateConfig(JSON.parse(await file.readFile("utf8")));
  } finally {
    await file.close();
  }
}

export function checkAccount(config, environment) {
  if (
    environment.CLOUDFLARE_ACCOUNT_ID !== config.accountId ||
    typeof environment.CLOUDFLARE_API_TOKEN !== "string" ||
    !/^cfat_[A-Za-z0-9_-]{20,251}$/u.test(environment.CLOUDFLARE_API_TOKEN)
  ) {
    throw new Error("用途別Account資格情報と設定先を照合できません。");
  }
}

export async function writePrivateJson(path, value) {
  const file = await open(
    path,
    constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY,
    0o600,
  );
  try {
    await file.writeFile(JSON.stringify(value, null, 2) + "\n");
    await file.sync();
  } finally {
    await file.close();
  }
}

export async function requirePrivatePath(path, repository) {
  const parent = await realpath(dirname(resolve(path)));
  for (let directory = parent; ; directory = dirname(directory)) {
    const hasGit = await lstat(join(directory, ".git")).then(
      () => true,
      (error) => {
        if (error.code === "ENOENT") {
          return false;
        }
        throw error;
      },
    );
    if (hasGit) {
      throw new Error("私有設定はGit作業ツリーの外に置いてください。");
    }
    if (dirname(directory) === directory) {
      break;
    }
  }
  const inside = relative(await realpath(repository), parent);
  if (
    inside === "" ||
    (!isAbsolute(inside) && inside !== ".." && !inside.startsWith(".." + sep))
  ) {
    throw new Error("私有設定は製品リポジトリの外に置いてください。");
  }
}
