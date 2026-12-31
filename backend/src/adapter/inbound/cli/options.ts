import { z } from "zod";
import { resolve } from "node:path";
import { readFile, stat } from "node:fs/promises";

export type BootstrapOptions =
  | { readonly kind: "local"; readonly persistTo: string }
  | { readonly kind: "remote"; readonly configPath: string };

export function parseOptions(
  arguments_: readonly string[],
  root: string,
): BootstrapOptions | undefined {
  if (arguments_.length === 1 && arguments_[0] === "--local") {
    return { kind: "local", persistTo: resolve(root, ".wrangler/state") };
  }
  if (
    arguments_.length === 3 &&
    arguments_[0] === "--local" &&
    arguments_[1] === "--persist-to" &&
    arguments_[2]
  ) {
    return { kind: "local", persistTo: resolve(arguments_[2]) };
  }
  if (
    arguments_.length === 3 &&
    arguments_[0] === "--remote" &&
    arguments_[1] === "--config" &&
    arguments_[2]
  ) {
    return { kind: "remote", configPath: resolve(arguments_[2]) };
  }
  return undefined;
}

const remoteSchema = z
  .object({
    environment: z.string().regex(/^[a-z][a-z0-9-]{0,63}(?![\s\S])/u),
    accountId: z.string().regex(/^[a-f0-9]{32}(?![\s\S])/u),
    databaseId: z.uuid(),
    apiTokenEnv: z.string().regex(/^[A-Z][A-Z0-9_]{0,63}(?![\s\S])/u),
  })
  .strict();
export type RemoteConfig = z.infer<typeof remoteSchema>;

export async function readRemoteConfig(path: string): Promise<RemoteConfig> {
  const details = await stat(path);
  if (
    !details.isFile() ||
    (details.mode & 0o077) !== 0 ||
    details.uid !== process.getuid?.()
  ) {
    throw new Error("Protected config required");
  }
  const value: unknown = JSON.parse(await readFile(path, "utf8"));
  return remoteSchema.parse(value);
}
