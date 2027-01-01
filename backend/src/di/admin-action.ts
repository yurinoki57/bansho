import type { PrepareAdminAction } from "../application/ports/inbound/prepare-admin-action";
import { PrepareAdminActionUseCase } from "../application/use_cases/admin-auth/prepare-admin-action";
import { D1AdminActionRepository } from "../adapter/outbound/d1/admin-action-repository";
import { CryptoAuthTokens } from "../adapter/outbound/crypto/auth-tokens";
export function createPrepareAdminAction(db: D1Database): PrepareAdminAction {
  return new PrepareAdminActionUseCase(
    new D1AdminActionRepository(db),
    new CryptoAuthTokens(),
  );
}
