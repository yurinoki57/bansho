import type { PrepareAdminLogin } from "../application/ports/inbound/prepare-admin-login";
import { PrepareAdminLoginUseCase } from "../application/use_cases/admin-auth/prepare-admin-login";
import { D1AdminLoginRequestRepository } from "../adapter/outbound/d1/admin-login-request-repository";
import { CryptoAuthTokens } from "../adapter/outbound/crypto/auth-tokens";
import { createAdminSessionService } from "./admin-session";
export function createPrepareAdminLogin(db: D1Database): PrepareAdminLogin {
  return new PrepareAdminLoginUseCase(
    createAdminSessionService(db),
    new D1AdminLoginRequestRepository(db),
    new CryptoAuthTokens(),
  );
}
