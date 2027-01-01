import { AdminSessionService } from "../application/services/admin-session-service";
import type { CheckAdminSession } from "../application/ports/inbound/check-admin-session";
import { CheckAdminSessionUseCase } from "../application/use_cases/admin-auth/check-admin-session";
import { D1AdminSessionRepository } from "../adapter/outbound/d1/admin-session-repository";
import { CryptoAuthTokens } from "../adapter/outbound/crypto/auth-tokens";

export function createAdminSessionService(db: D1Database): AdminSessionService {
  return new AdminSessionService(
    new D1AdminSessionRepository(db),
    new CryptoAuthTokens(),
  );
}

export function createAdminSessionCheck(db: D1Database): CheckAdminSession {
  return new CheckAdminSessionUseCase(createAdminSessionService(db));
}
