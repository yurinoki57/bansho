import { readdir, readFile, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

async function markdownFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (entry) => {
      if (["node_modules", ".git", ".wrangler", "dist"].includes(entry.name)) {
        return [];
      }
      const path = join(directory, entry.name);
      return entry.isDirectory()
        ? markdownFiles(path)
        : path.endsWith(".md")
          ? [path]
          : [];
    }),
  );
  return nested.flat();
}

let failures = 0;
for (const path of await markdownFiles(process.cwd())) {
  const source = await readFile(path, "utf8");
  const definitions = new Map(
    [...source.matchAll(/^\[([^\]]+)\]: (\S+)/gm)].map((match) => [
      match[1],
      match[2],
    ]),
  );
  for (const match of source.matchAll(/\[[^\]\n]+\]\[([^\]\n]+)\]/g)) {
    const target = definitions.get(match[1]);
    if (!target) {
      console.error(`${path}: undefined reference ${match[1]}`);
      failures++;
    }
  }
  for (const target of definitions.values()) {
    if (/^https?:/.test(target)) {
      continue;
    }
    const local = target.split("#")[0];
    if (!local) {
      continue;
    }
    try {
      await stat(resolve(dirname(path), decodeURIComponent(local)));
    } catch {
      console.error(`${path}: missing ${target}`);
      failures++;
    }
  }
}
if (failures) {
  process.exitCode = 1;
} else {
  console.log("Markdown reference targets: OK");
}
