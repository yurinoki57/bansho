import type { DeleteGeneralUser } from "../application/ports/inbound/delete-general-user";
import { DeleteGeneralUserUseCase } from "../application/use_cases/general-users/delete-general-user";
import { AdminActionService } from "../application/services/admin-action-service";
import { D1GeneralUserRepository } from "../adapter/outbound/d1/general-user-repository";
import { D1GeneralUserDeleteUnitOfWork } from "../adapter/outbound/d1/general-user-delete-unit-of-work";
import { D1AdminActionRepository } from "../adapter/outbound/d1/admin-action-repository";
import { CryptoAuthTokens } from "../adapter/outbound/crypto/auth-tokens";
export function createGeneralUserDelete(db: D1Database): DeleteGeneralUser {
  const tokens = new CryptoAuthTokens();
  return new DeleteGeneralUserUseCase(
    new AdminActionService(new D1AdminActionRepository(db), tokens),
    new D1GeneralUserRepository(db),
    tokens,
    new D1GeneralUserDeleteUnitOfWork(db),
  );
}
