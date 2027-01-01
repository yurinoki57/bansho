import type { GetGeneralUser } from "../application/ports/inbound/get-general-user";
import type { EditGeneralUser } from "../application/ports/inbound/edit-general-user";
import { GetGeneralUserUseCase } from "../application/use_cases/general-users/get-general-user";
import { EditGeneralUserUseCase } from "../application/use_cases/general-users/edit-general-user";
import { AdminActionService } from "../application/services/admin-action-service";
import { D1GeneralUserQueries } from "../adapter/outbound/d1/general-user-queries";
import { D1GeneralUserRepository } from "../adapter/outbound/d1/general-user-repository";
import { D1GeneralUserEditUnitOfWork } from "../adapter/outbound/d1/general-user-edit-unit-of-work";
import { D1AdminActionRepository } from "../adapter/outbound/d1/admin-action-repository";
import { CryptoAuthTokens } from "../adapter/outbound/crypto/auth-tokens";
import { createAdminSessionService } from "./admin-session";
export function createGeneralUserGet(db: D1Database): GetGeneralUser {
  return new GetGeneralUserUseCase(
    createAdminSessionService(db),
    new D1GeneralUserQueries(db),
  );
}
export function createGeneralUserEdit(db: D1Database): EditGeneralUser {
  const tokens = new CryptoAuthTokens();
  return new EditGeneralUserUseCase(
    new AdminActionService(new D1AdminActionRepository(db), tokens),
    new D1GeneralUserRepository(db),
    tokens,
    new D1GeneralUserEditUnitOfWork(db),
  );
}
