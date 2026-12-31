import type { LoginGeneralUser } from "../application/ports/inbound/login-general-user";
import { LoginGeneralUserUseCase } from "../application/use_cases/general-auth/login-general-user";
import { GeneralSessionService } from "../application/services/general-session-service";
import { D1GeneralLoginUnitOfWork } from "../adapter/outbound/d1/general-login-unit-of-work";
import { D1GeneralSessionRepository } from "../adapter/outbound/d1/general-session-repository";
import { CryptoPasswordVerifier } from "../adapter/outbound/crypto/password-verifier";
import { CryptoAuthTokens } from "../adapter/outbound/crypto/auth-tokens";
import type { PasswordHashProfile } from "../adapter/outbound/crypto/password-profile";
export function createGeneralLogin(
  db: D1Database,
  profile: PasswordHashProfile = "standard-v1",
): LoginGeneralUser {
  const tokens = new CryptoAuthTokens();
  return new LoginGeneralUserUseCase(
    new D1GeneralLoginUnitOfWork(db),
    new CryptoPasswordVerifier(profile),
    tokens,
    new GeneralSessionService(new D1GeneralSessionRepository(db), tokens),
  );
}
