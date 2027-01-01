import { emailConfig } from "./email";
import { D1ResetRepository } from "../adapter/outbound/d1/reset-repository";
import { CryptoPasswordVerifier } from "../adapter/outbound/crypto/password-verifier";
import { CryptoPasswordHasher } from "../adapter/outbound/crypto/password-hasher";
import type { PasswordHashProfile } from "../adapter/outbound/crypto/password-profile";
import { CryptoAuthTokens } from "../adapter/outbound/crypto/auth-tokens";
import { SecureEmailCodes } from "../adapter/outbound/crypto/email-codes";
import { ResendDelivery } from "../adapter/outbound/resend";
import { ResetProof } from "../application/services/reset-proof";
import { RequestResetUseCase } from "../application/use_cases/general-auth/request-reset";
import { VerifyResetUseCase } from "../application/use_cases/general-auth/verify-reset";
import { CompleteResetUseCase } from "../application/use_cases/general-auth/complete-reset";
import type {
  RequestReset,
  VerifyReset,
  CompleteReset,
} from "../application/ports/inbound/password-reset";
export function createReset(
  env: {
    DB: D1Database;
    EMAIL_FROM?: string;
    RESEND_API_KEY?: string;
    EMAIL_CODE_KEY?: string;
  },
  profile: PasswordHashProfile,
):
  | { request: RequestReset; verify: VerifyReset; complete: CompleteReset }
  | undefined {
  const { EMAIL_FROM, RESEND_API_KEY, EMAIL_CODE_KEY } = env;
  const config = emailConfig.safeParse({
    EMAIL_FROM,
    RESEND_API_KEY,
    EMAIL_CODE_KEY,
  });
  if (!config.success) {
    return undefined;
  }
  const repo = new D1ResetRepository(env.DB),
    tokens = new CryptoAuthTokens(),
    codes = new SecureEmailCodes(config.data.EMAIL_CODE_KEY),
    proof = new ResetProof(codes);
  return {
    request: new RequestResetUseCase(
      repo,
      tokens,
      codes,
      proof,
      new ResendDelivery(
        config.data.RESEND_API_KEY,
        config.data.EMAIL_FROM,
        "reset",
      ),
    ),
    verify: new VerifyResetUseCase(repo, tokens, proof),
    complete: new CompleteResetUseCase(
      repo,
      tokens,
      new CryptoPasswordVerifier(profile),
      new CryptoPasswordHasher(profile),
    ),
  };
}
