import { D1AccountQueries } from "../adapter/outbound/d1/account-queries";
import { z } from "zod";
import { emailAddress } from "../domain/email";
import { D1EmailRepository } from "../adapter/outbound/d1/email-repository";
import { D1AccountPasswordRepository } from "../adapter/outbound/d1/account-password-repository";
import { CryptoPasswordVerifier } from "../adapter/outbound/crypto/password-verifier";
import type { PasswordHashProfile } from "../adapter/outbound/crypto/password-profile";
import { CryptoAuthTokens } from "../adapter/outbound/crypto/auth-tokens";
import { SecureEmailCodes } from "../adapter/outbound/crypto/email-codes";
import { ResendDelivery } from "../adapter/outbound/resend";
import type {
  SendEmail,
  VerifyEmail,
} from "../application/ports/inbound/email";
import { SendEmailUseCase } from "../application/use_cases/general-auth/send-email";
import { VerifyEmailUseCase } from "../application/use_cases/general-auth/verify-email";
export const emailConfig = z.strictObject({
  EMAIL_FROM: z.string().refine((v) => !!emailAddress(v)),
  RESEND_API_KEY: z.string().regex(/^re_[a-zA-Z0-9_-]{16,256}$/u),
  EMAIL_CODE_KEY: z.string().regex(/^[0-9a-f]{64}$/u),
});
export function createEmail(
  env: {
    readonly DB: D1Database;
    readonly EMAIL_FROM?: string;
    readonly RESEND_API_KEY?: string;
    readonly EMAIL_CODE_KEY?: string;
  },
  profile: PasswordHashProfile,
): { send: SendEmail; verify: VerifyEmail } | undefined {
  const { EMAIL_FROM, RESEND_API_KEY, EMAIL_CODE_KEY } = env;
  const config = emailConfig.safeParse({
    EMAIL_FROM,
    RESEND_API_KEY,
    EMAIL_CODE_KEY,
  });
  if (!config.success) {
    return undefined;
  }
  const repo = new D1EmailRepository(env.DB),
    codes = new SecureEmailCodes(config.data.EMAIL_CODE_KEY),
    tokens = new CryptoAuthTokens();
  return {
    send: new SendEmailUseCase(
      new D1AccountPasswordRepository(env.DB),
      tokens,
      new CryptoPasswordVerifier(profile),
      repo,
      codes,
      new ResendDelivery(config.data.RESEND_API_KEY, config.data.EMAIL_FROM),
    ),
    verify: new VerifyEmailUseCase(
      tokens,
      new D1AccountQueries(env.DB),
      repo,
      codes,
    ),
  };
}
