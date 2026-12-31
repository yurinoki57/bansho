import { createHash } from "node:crypto";
import { assembleOidcProvider } from "./oidc-provider";
import { createAdminSessionService } from "./admin-session";
import { AdminActionService } from "../application/services/admin-action-service";
import { D1AdminActionRepository } from "../adapter/outbound/d1/admin-action-repository";
import {
  D1AppAccessQueries,
  D1AppAccessUnitOfWork,
} from "../adapter/outbound/d1/app-access";
import { CryptoAuthTokens } from "../adapter/outbound/crypto/auth-tokens";
import { AppCatalogService } from "../application/services/app-catalog-service";
import { GetAppAccessUseCase } from "../application/use_cases/general-users/get-app-access";
import { PutAppAccessUseCase } from "../application/use_cases/general-users/put-app-access";
import type {
  GetAppAccess,
  PutAppAccess,
} from "../application/ports/inbound/app-access";
import type { OidcSecretBindings } from "../adapter/outbound/configuration/oidc-provider-settings";
export function createAppAccess(
  db: D1Database,
  bindings: OidcSecretBindings,
): { get: GetAppAccess; put: PutAppAccess } {
  const tokens = new CryptoAuthTokens();
  const catalog = new AppCatalogService(
    assembleOidcProvider(bindings),
    bindings.PUBLIC_ORIGIN,
    (text) => createHash("sha256").update(text).digest("hex"),
  );
  return {
    get: new GetAppAccessUseCase(
      createAdminSessionService(db),
      catalog,
      new D1AppAccessQueries(db),
    ),
    put: new PutAppAccessUseCase(
      new AdminActionService(new D1AdminActionRepository(db), tokens),
      catalog,
      tokens,
      new D1AppAccessUnitOfWork(db),
    ),
  };
}
