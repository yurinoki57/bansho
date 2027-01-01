import { D1AdminLogoutUnitOfWork } from "../adapter/outbound/d1/admin-logout-unit-of-work";
import { CryptoAuthTokens } from "../adapter/outbound/crypto/auth-tokens";
import { AdminLogoutService } from "../application/services/admin-logout-service";
import { PrepareAdminLogoutUseCase } from "../application/use_cases/admin-auth/prepare-admin-logout";
import { EndAdminLogoutUseCase } from "../application/use_cases/admin-auth/end-admin-logout";
import { CheckAdminLogoutUseCase } from "../application/use_cases/admin-auth/check-admin-logout";
import { CancelAdminLogoutUseCase } from "../application/use_cases/admin-auth/cancel-admin-logout";
import type { PrepareAdminLogout } from "../application/ports/inbound/prepare-admin-logout";
import type { EndAdminLogout } from "../application/ports/inbound/end-admin-logout";
import type { CheckAdminLogout } from "../application/ports/inbound/check-admin-logout";
import type { CancelAdminLogout } from "../application/ports/inbound/cancel-admin-logout";
import { createAdminSessionService } from "./admin-session";
// 管理用の了承済み確認UIと結果照会を接続した実装だけを公開する。
export const ADMIN_LOGOUT_IMPLEMENTATION: "foundation" | "complete" =
  "complete";
export function createAdminLogout(db: D1Database): {
  readonly prepare: PrepareAdminLogout;
  readonly end: EndAdminLogout;
  readonly check: CheckAdminLogout;
  readonly cancel: CancelAdminLogout;
} {
  const service = new AdminLogoutService(
    new D1AdminLogoutUnitOfWork(db),
    new CryptoAuthTokens(),
  );
  return {
    prepare: new PrepareAdminLogoutUseCase(
      createAdminSessionService(db),
      service,
    ),
    end: new EndAdminLogoutUseCase(service),
    check: new CheckAdminLogoutUseCase(service),
    cancel: new CancelAdminLogoutUseCase(service),
  };
}
