import { test } from "node:test";
import assert from "node:assert/strict";
import {
  realpath,
  mkdtemp,
  writeFile,
  chmod,
  symlink,
  rm,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  validateDevelopmentOrigin,
  readDevelopmentOrigin,
  developmentArguments,
  developmentConfigPath,
} from "../dev.mjs";
const execute = promisify(execFile);
const origin = "https://bansho.dev.example.com";
test("development accepts one canonical HTTPS origin and refuses extra/ambiguous settings", () => {
  assert.equal(validateDevelopmentOrigin({ publicOrigin: origin }), origin);
  for (const value of [
    undefined,
    {},
    [],
    { publicOrigin: origin, remote: true },
    { publicOrigin: "http://example.com" },
    { publicOrigin: origin + "/" },
    { publicOrigin: origin + "?x=1" },
    { publicOrigin: "https://user:password@example.com" },
    { publicOrigin: "https://example.com:443" },
  ]) {
    assert.throws(() => validateDevelopmentOrigin(value));
  }
});
test("proxy startup fixes loopback HTTP, external HTTPS origin, local storage and standard KDF", () => {
  const args = developmentArguments(origin, [
    "--persist-to",
    "/tmp/fictional-dev-store",
  ]);
  assert.deepEqual(args, [
    "dev",
    "--local",
    "--ip",
    "127.0.0.1",
    "--port",
    "8787",
    "--local-protocol",
    "http",
    "--local-upstream",
    "bansho.dev.example.com",
    "--upstream-protocol",
    "https",
    "--infer-origin-from-routes=false",
    "--var",
    `PUBLIC_ORIGIN:${origin}`,
    "--var",
    "PASSWORD_HASH_PROFILE:standard-v1",
    "--persist-to",
    "/tmp/fictional-dev-store",
  ]);
  for (const extra of [
    ["--remote"],
    ["--ip", "0.0.0.0"],
    ["--var", "PUBLIC_ORIGIN:https://other.example"],
    ["--persist-to"],
    ["--persist-to", "--remote"],
  ]) {
    assert.throws(() => developmentArguments(origin, extra));
  }
});
test("private development config never falls back after missing, malformed or unsafe input", async () => {
  const directory = await mkdtemp(join(tmpdir(), "bansho-dev-config-"));
  const path = join(directory, "config.json");
  try {
    await assert.rejects(readDevelopmentOrigin(path));
    await writeFile(path, JSON.stringify({ publicOrigin: origin }), {
      mode: 0o600,
    });
    assert.equal(await readDevelopmentOrigin(path), origin);
    await chmod(path, 0o644);
    await assert.rejects(readDevelopmentOrigin(path));
    await chmod(path, 0o600);
    await writeFile(path, "{");
    await assert.rejects(readDevelopmentOrigin(path));
    await writeFile(path, JSON.stringify({ publicOrigin: origin }));
    const link = join(directory, "link.json");
    await symlink(path, link);
    await assert.rejects(readDevelopmentOrigin(link));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
test("worktrees share their main checkout config while an explicit path remains selectable", async () => {
  const directory = await realpath(
    await mkdtemp(join(tmpdir(), "bansho-dev-worktree-")),
  );
  const root = join(directory, "repo");
  const tree = join(directory, "tree");
  try {
    await execute("git", ["init", "-b", "main", root]);
    await execute("git", [
      "-C",
      root,
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=fixture@example.com",
      "-c",
      "core.hooksPath=/dev/null",
      "commit",
      "--allow-empty",
      "-m",
      "fixture",
    ]);
    await execute("git", [
      "-C",
      root,
      "worktree",
      "add",
      "--detach",
      tree,
      "HEAD",
    ]);
    assert.equal(
      await developmentConfigPath(root, {}),
      join(root, ".development.local.json"),
    );
    assert.equal(
      await developmentConfigPath(tree, {}),
      join(root, ".development.local.json"),
    );
    assert.equal(
      await developmentConfigPath(tree, { BANSHO_DEV_CONFIG: "private.json" }),
      join(tree, "private.json"),
    );
    await assert.rejects(
      developmentConfigPath(root, { BANSHO_DEV_CONFIG: "" }),
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
