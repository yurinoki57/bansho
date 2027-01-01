import { InputPassword } from "../../../domain/credentials";
import type {
  ChangePassword,
  ChangeResult,
  PasswordChange,
} from "../../ports/inbound/change-password";
import type { AccountPasswordRepository } from "../../ports/outbound/account-password-repository";
import type { PasswordHasher } from "../../ports/outbound/password-hasher";
import type { PasswordVerifier } from "../../ports/outbound/password-verifier";
import type { AuthTokens } from "../../ports/outbound/auth-tokens";
/** 現在値の照合中に本人や資格情報が変わっていないことを保存時にも要求する。 */
export class ChangePasswordUseCase implements ChangePassword {
  constructor(
    private readonly repo: AccountPasswordRepository,
    private readonly tokens: AuthTokens,
    private readonly verifier: PasswordVerifier,
    private readonly hasher: PasswordHasher,
  ) {}
  async execute(input: PasswordChange): Promise<ChangeResult> {
    const hash = this.tokens.hash(input.sessionToken);
    if (!hash) {
      return "expired";
    }
    const current = InputPassword.create(input.currentPassword),
      next = InputPassword.create(input.newPassword);
    if (!current || !next) {
      return "invalid";
    }
    try {
      const prior = await this.repo.find(hash);
      if (!prior) {
        return "expired";
      }
      if (prior.version !== input.version) {
        return "conflict";
      }
      if (prior.blocked) {
        return "limited";
      }
      const verified = await this.verifier.verify(
        current.reveal(),
        prior.record,
      );
      if (verified.kind !== "verified") {
        return "unavailable";
      }
      if (!verified.matched) {
        return await this.repo.confirm(
          hash,
          prior,
          this.tokens.operationId(),
          undefined,
        );
      }
      const saved = await this.hasher.hash(next.reveal());
      if (saved.kind !== "hashed") {
        return "unavailable";
      }
      return await this.repo.confirm(
        hash,
        prior,
        this.tokens.operationId(),
        saved.record,
      );
    } catch {
      return "unavailable";
    }
  }
}
