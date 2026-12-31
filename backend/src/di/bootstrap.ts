import { getPlatformProxy } from "wrangler";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { CreateAdminUseCase } from "../application/use_cases/admin-auth/create-admin";
import { CryptoPasswordHasher } from "../adapter/outbound/crypto/password-hasher";
import { D1AdminBootstrapRepository } from "../adapter/outbound/d1/admin-bootstrap-repository";
import { RestAdminBootstrapRepository } from "../adapter/outbound/d1/rest-admin-bootstrap-repository";
import type { AdminBootstrapRepository } from "../application/ports/outbound/admin-bootstrap-repository";
import type { CreateAdmin } from "../application/ports/inbound/create-admin";
import type { BootstrapOptions } from "../adapter/inbound/cli/options";
import { readRemoteConfig } from "../adapter/inbound/cli/options";
import { readPasswordHashProfile } from "./password-settings";
import type { PasswordHashProfile } from "../adapter/outbound/crypto/password-profile";

export const repositoryRoot = fileURLToPath(
  new URL("../../../", import.meta.url).href,
);
export interface BootstrapRuntime {
  readonly createAdmin: CreateAdmin;
  dispose(): Promise<void>;
}

export async function createBootstrapRuntime(
  options: BootstrapOptions,
): Promise<BootstrapRuntime> {
  let profile: PasswordHashProfile = "standard-v1";
  let repository: AdminBootstrapRepository;
  let dispose: () => Promise<void>;
  if (options.kind === "local") {
    const platform = await getPlatformProxy<{
      DB: D1Database;
      PUBLIC_ORIGIN?: string;
      PASSWORD_HASH_PROFILE?: string;
    }>({
      configPath: resolve(repositoryRoot, "wrangler.jsonc"),
      remoteBindings: false,
      persist: { path: resolve(options.persistTo, "v3") },
    });
    const selected = readPasswordHashProfile(
      platform.env.PASSWORD_HASH_PROFILE,
      { kind: "local", publicOrigin: platform.env.PUBLIC_ORIGIN },
    );
    if (selected === undefined) {
      await platform.dispose();
      throw new Error("Invalid local password hashing profile");
    }
    profile = selected;
    repository = new D1AdminBootstrapRepository(platform.env.DB);
    dispose = platform.dispose;
  } else {
    const config = await readRemoteConfig(options.configPath);
    const token = process.env[config.apiTokenEnv];
    if (
      !token ||
      config.apiTokenEnv !== "CLOUDFLARE_API_TOKEN" ||
      process.env.CLOUDFLARE_ACCOUNT_ID !== config.accountId
    ) {
      throw new Error("D1 credential target mismatch");
    }
    process.stdout.write(
      `接続先: ${config.environment} / account ${config.accountId} / DB ${config.databaseId}\n`,
    );
    repository = new RestAdminBootstrapRepository({
      accountId: config.accountId,
      databaseId: config.databaseId,
      apiToken: token,
    });
    dispose = (): Promise<void> => Promise.resolve();
  }
  return {
    createAdmin: new CreateAdminUseCase(
      repository,
      new CryptoPasswordHasher(profile),
      randomUUID,
    ),
    dispose,
  };
}
