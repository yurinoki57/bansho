import type { CreateGeneralUser } from "../application/ports/inbound/create-general-user";
import { CreateGeneralUserUseCase } from "../application/use_cases/general-users/create-general-user";
import { AdminActionService } from "../application/services/admin-action-service";
import { CryptoPasswordHasher } from "../adapter/outbound/crypto/password-hasher";
import { CryptoAuthTokens } from "../adapter/outbound/crypto/auth-tokens";
import { D1AdminActionRepository } from "../adapter/outbound/d1/admin-action-repository";
import { D1GeneralUserCreateUnitOfWork } from "../adapter/outbound/d1/general-user-create-unit-of-work";
import type { PasswordHashProfile } from "../adapter/outbound/crypto/password-profile";
export function createGeneralUserCreate(
  db: D1Database,
  profile: PasswordHashProfile,
): CreateGeneralUser {
  const tokens = new CryptoAuthTokens();
  return new CreateGeneralUserUseCase(
    new AdminActionService(new D1AdminActionRepository(db), tokens),
    new CryptoPasswordHasher(profile),
    tokens,
    new D1GeneralUserCreateUnitOfWork(db),
  );
}
