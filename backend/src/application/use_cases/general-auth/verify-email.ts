import type { AccountQueries } from "../../ports/outbound/account-queries";
import type { VerifyEmail } from "../../ports/inbound/email";
import type { EmailRepository, EmailCodes } from "../../ports/outbound/email";
import type { AuthTokens } from "../../ports/outbound/auth-tokens";
/** 宛先と本人は保存済み申請から決める。確認中の再送・失効も確定時に拒否する。 */
export class VerifyEmailUseCase implements VerifyEmail {
  constructor(
    private readonly tokens: AuthTokens,
    private readonly accounts: AccountQueries,
    private readonly repo: EmailRepository,
    private readonly codes: EmailCodes,
  ) {}
  async execute({
    sessionToken,
    version,
    requestId,
    code,
  }: Parameters<VerifyEmail["execute"]>[0]): ReturnType<
    VerifyEmail["execute"]
  > {
    const hash = this.tokens.hash(sessionToken);
    if (!hash) {
      return "expired";
    }
    if (!/^[0-9]{8}$/u.test(code)) {
      return "invalid";
    }
    try {
      const row = await this.repo.lookup(hash, version, requestId);
      if (!row) {
        return (await this.accounts.find(hash)) ? "invalid" : "expired";
      }
      return await this.repo.consume(
        hash,
        version,
        requestId,
        this.codes.digest(requestId, row.user, row.address, code),
      );
    } catch {
      return "unavailable";
    }
  }
}
