import { OpenAccountUseCase } from "../application/use_cases/general-auth/open-account";
import type { OpenAccount } from "../application/ports/inbound/open-account";
import { D1AccountQueries } from "../adapter/outbound/d1/account-queries";
import { D1AccountLoginRepository } from "../adapter/outbound/d1/account-login-repository";
import { CryptoAuthTokens } from "../adapter/outbound/crypto/auth-tokens";
import { UpdateProfileUseCase } from "../application/use_cases/general-auth/update-profile";
import type { UpdateProfile } from "../application/ports/inbound/update-profile";
import { D1ProfileRepository } from "../adapter/outbound/d1/profile-repository";
export function createUpdateProfile(db: D1Database): UpdateProfile {
  return new UpdateProfileUseCase(
    new D1ProfileRepository(db),
    new CryptoAuthTokens(),
  );
}
export function createOpenAccount(db: D1Database): OpenAccount {
  return new OpenAccountUseCase(
    new D1AccountQueries(db),
    new D1AccountLoginRepository(db),
    new CryptoAuthTokens(),
  );
}

import type { ChangePassword } from "../application/ports/inbound/change-password";
import { ChangePasswordUseCase } from "../application/use_cases/general-auth/change-password";
import { D1AccountPasswordRepository } from "../adapter/outbound/d1/account-password-repository";
import { CryptoPasswordVerifier } from "../adapter/outbound/crypto/password-verifier";
import { CryptoPasswordHasher } from "../adapter/outbound/crypto/password-hasher";
import type { PasswordHashProfile } from "../adapter/outbound/crypto/password-profile";
export function createChangePassword(
  db: D1Database,
  profile: PasswordHashProfile,
): ChangePassword {
  return new ChangePasswordUseCase(
    new D1AccountPasswordRepository(db),
    new CryptoAuthTokens(),
    new CryptoPasswordVerifier(profile),
    new CryptoPasswordHasher(profile),
  );
}

import { EndAccountLogoutUseCase } from "../application/use_cases/general-auth/end-account-logout";
import { CheckAccountLogoutUseCase } from "../application/use_cases/general-auth/check-account-logout";
import { AccountLogoutService } from "../application/services/account-logout-service";
import { D1AccountLogoutStore } from "../adapter/outbound/d1/account-logout-store";
import type { AccountLogout } from "../application/ports/inbound/account-logout";
export function createAccountLogout(
  db: D1Database,
  mode: "end" | "status",
): AccountLogout {
  const service = new AccountLogoutService(new CryptoAuthTokens()),
    store = new D1AccountLogoutStore(db);
  return mode === "end"
    ? new EndAccountLogoutUseCase(store, service)
    : new CheckAccountLogoutUseCase(store, service);
}
