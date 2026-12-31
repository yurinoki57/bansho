import { LoginAdminUseCase } from "../application/use_cases/admin-auth/login-admin";
import type { LoginAdmin } from "../application/ports/inbound/login-admin";
import { D1LoginUnitOfWork } from "../adapter/outbound/d1/login-unit-of-work";
import { CryptoPasswordVerifier } from "../adapter/outbound/crypto/password-verifier";
import { CryptoAuthTokens } from "../adapter/outbound/crypto/auth-tokens";

import type { PasswordHashProfile } from "../adapter/outbound/crypto/password-profile";

export function createAdminLogin(
  db: D1Database,
  profile: PasswordHashProfile = "standard-v1",
): LoginAdmin {
  return new LoginAdminUseCase(
    new D1LoginUnitOfWork(db),
    new CryptoPasswordVerifier(profile),
    new CryptoAuthTokens(),
  );
}
