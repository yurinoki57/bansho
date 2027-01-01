import type { VerifyReset } from "../../ports/inbound/password-reset";
import type { ResetRepository } from "../../ports/outbound/password-reset";
import type { AuthTokens } from "../../ports/outbound/auth-tokens";
import type { ResetProof } from "../../services/reset-proof";
/** 配信対象がない場合にも誤入力回数を記録し、正解時だけ手続きを交換する。 */
export class VerifyResetUseCase implements VerifyReset {
  constructor(
    private readonly repo: ResetRepository,
    private readonly tokens: AuthTokens,
    private readonly proof: ResetProof,
  ) {}
  async execute(
    token: string,
    code: string,
  ): ReturnType<VerifyReset["execute"]> {
    const hash = this.tokens.hash(token);
    if (!hash || !/^\d{8}$/u.test(code)) {
      return "expired";
    }
    const user = await this.repo.pending(hash),
      next = this.tokens.create();
    const result = await this.repo.verify(
      hash,
      user ? this.proof.digest(hash, user, code) : "",
      next.hash,
    );
    return result === "verified" ? { token: next.value } : result;
  }
}
