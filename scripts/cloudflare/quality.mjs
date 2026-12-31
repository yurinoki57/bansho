import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { ROOT } from "./wrangler.mjs";
const execute = promisify(execFile);
export async function qualityCheckedCommit() {
  // Quality/build runs without Cloudflare or unrelated credentials.
  const clean = {};
  for (const key of ["PATH", "HOME", "TMPDIR", "USER"]) {
    if (process.env[key]) {
      clean[key] = process.env[key];
    }
  }
  const git = async (...arguments_) =>
    (await execute("git", arguments_, { cwd: ROOT, env: clean })).stdout.trim();
  if (await git("status", "--porcelain")) {
    throw new Error("Committed clean tree required");
  }
  const commit = await git("rev-parse", "HEAD");
  await execute("npm", ["ci", "--ignore-scripts"], {
    cwd: ROOT,
    env: clean,
    timeout: 300000,
    maxBuffer: 8 * 1024 * 1024,
  });
  for (const task of [
    "typegen",
    "format:check",
    "docs:check",
    "lint",
    "typecheck",
    "build",
    "test",
  ]) {
    await execute("npm", ["run", task], {
      cwd: ROOT,
      env: clean,
      timeout: 300000,
      maxBuffer: 8 * 1024 * 1024,
    });
  }
  if (
    (await git("status", "--porcelain")) ||
    (await git("rev-parse", "HEAD")) !== commit
  ) {
    throw new Error("Tree changed during quality checks");
  }
  return commit;
}
