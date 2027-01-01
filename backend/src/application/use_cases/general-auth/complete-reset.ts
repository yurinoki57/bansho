import type { CompleteReset } from "../../ports/inbound/password-reset";
import type { ResetRepository } from "../../ports/outbound/password-reset";
import type { AuthTokens } from "../../ports/outbound/auth-tokens";
import type { PasswordVerifier } from "../../ports/outbound/password-verifier";
import type { PasswordHasher } from "../../ports/outbound/password-hasher";
import { InputPassword } from "../../../domain/credentials";
/** 所有確認した手続きだけに現在値との比較を許し、保存時にも本人と変更権限を確認する。 */
export class CompleteResetUseCase implements CompleteReset {
  constructor(
    private readonly repo: ResetRepository,
    private readonly tokens: AuthTokens,
    private readonly verifier: PasswordVerifier,
    private readonly hasher: PasswordHasher,
  ) {}
  async execute(
    token: string,
    password: string,
  ): ReturnType<CompleteReset["execute"]> {
    const hash = this.tokens.hash(token),
      next = InputPassword.create(password);
    if (!hash) {
      return "expired";
    }
    if (!next) {
      return "invalid";
    }
    const prior = await this.repo.credential(hash);
    if (!prior) {
      return "expired";
    }
    const check = await this.verifier.verify(next.reveal(), prior);
    if (check.kind !== "verified") {
      return "unavailable";
    }
    if (check.matched) {
      return "same";
    }
    const saved = await this.hasher.hash(next.reveal());
    if (saved.kind !== "hashed") {
      return "unavailable";
    }
    return (await this.repo.complete(hash, prior, saved.record))
      ? "done"
      : "expired";
  }
}
