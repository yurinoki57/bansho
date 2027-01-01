import { D1RegistryStore } from "../adapter/outbound/d1/app-registry";
import { D1AdminActionRepository } from "../adapter/outbound/d1/admin-action-repository";
import { AdminActionService } from "../application/services/admin-action-service";
import { PrepareAdminActionUseCase } from "../application/use_cases/admin-auth/prepare-admin-action";
import { ManageAppsUseCase } from "../application/use_cases/manage-apps";
import { createAdminSessionService } from "./admin-session";
import { CryptoAuthTokens } from "../adapter/outbound/crypto/auth-tokens";
import { digest } from "../adapter/outbound/configuration/managed-registry";
import type { ManageApps } from "../application/ports/inbound/manage-apps";
import type { PrepareAdminAction } from "../application/ports/inbound/prepare-admin-action";
export function createManagedApps(
  db: D1Database,
  origin: string,
  logout: boolean,
  method: string,
  id: string,
): { prepare: PrepareAdminAction; manage: ManageApps } {
  const tokens = new CryptoAuthTokens(),
    repository = new D1AdminActionRepository(db);
  const scope = (hash: string): string =>
    digest(JSON.stringify(["apps", method, id, hash]));
  return {
    prepare: new PrepareAdminActionUseCase(repository, tokens, scope),
    manage: new ManageAppsUseCase(
      createAdminSessionService(db),
      new AdminActionService(repository, tokens, scope),
      new D1RegistryStore(db, origin, logout),
      tokens,
      origin,
      logout,
      digest,
    ),
  };
}
