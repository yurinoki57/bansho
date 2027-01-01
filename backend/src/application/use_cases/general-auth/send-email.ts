import { InputPassword } from "../../../domain/credentials";
import { emailAddress } from "../../../domain/email";
import type { SendEmail } from "../../ports/inbound/email";
import type {
  EmailRepository,
  EmailCodes,
  EmailDelivery,
} from "../../ports/outbound/email";
import type { AccountPasswordRepository } from "../../ports/outbound/account-password-repository";
import type { AuthTokens } from "../../ports/outbound/auth-tokens";
import type { PasswordVerifier } from "../../ports/outbound/password-verifier";
/** 既存の本人確認と失敗制限を通過し、送信枠を確保した申請だけを配信する。 */
export class SendEmailUseCase implements SendEmail {
  constructor(
    private readonly accounts: AccountPasswordRepository,
    private readonly tokens: AuthTokens,
    private readonly passwords: PasswordVerifier,
    private readonly repo: EmailRepository,
    private readonly codes: EmailCodes,
    private readonly delivery: EmailDelivery,
  ) {}
  async execute(
    input: Parameters<SendEmail["execute"]>[0],
  ): ReturnType<SendEmail["execute"]> {
    const hash = this.tokens.hash(input.sessionToken),
      address = emailAddress(input.address),
      password = InputPassword.create(input.currentPassword);
    if (!hash) {
      return "expired";
    }
    if (!address || !password) {
      return "invalid";
    }
    try {
      const prior = await this.accounts.find(hash);
      if (!prior) {
        return "expired";
      }
      if (prior.version !== input.version) {
        return "conflict";
      }
      if (prior.blocked) {
        return "limited";
      }
      const check = await this.passwords.verify(
        password.reveal(),
        prior.record,
      );
      if (check.kind !== "verified") {
        return "unavailable";
      }
      const id = this.tokens.operationId();
      if (!check.matched) {
        const failure = await this.accounts.confirm(hash, prior, id, undefined);
        return failure === "changed" ? "unavailable" : failure;
      }
      const code = this.codes.generate();
      const saved = await this.repo.reserve(hash, prior.id, input.version, {
        id,
        address,
        proof: this.codes.digest(id, prior.id, address, code),
        destination: this.codes.digest(address.toLowerCase()),
      });
      if (saved !== "pending") {
        return saved;
      }
      const result = await this.delivery.send(address, code);
      if (result === "rejected") {
        await this.repo.reject(id);
      }
      return result;
    } catch {
      return "unavailable";
    }
  }
}
