import type { RequestReset } from "../../ports/inbound/password-reset";
import type { ResetRepository } from "../../ports/outbound/password-reset";
import type { EmailCodes, EmailDelivery } from "../../ports/outbound/email";
import type { AuthTokens } from "../../ports/outbound/auth-tokens";
import { normaliseUserId } from "../../../domain/credentials";
import { emailAddress } from "../../../domain/email";
import type { ResetProof } from "../../services/reset-proof";
/** 存在確認と配信を応答経路から分離し、対象IDを知るだけでは利用状態を調べられないようにする。 */
export class RequestResetUseCase implements RequestReset {
  constructor(
    private readonly repo: ResetRepository,
    private readonly tokens: AuthTokens,
    private readonly codes: EmailCodes,
    private readonly proof: ResetProof,
    private readonly mail: EmailDelivery,
  ) {}
  async execute(
    previous: string,
    userId: string,
    source: string,
  ): ReturnType<RequestReset["execute"]> {
    const login = normaliseUserId(userId),
      old = this.tokens.hash(previous);
    if (!login || !old) {
      return undefined;
    }
    const { value, hash } = this.tokens.create();
    const accepted = await this.repo.begin(
      old,
      hash,
      this.codes.digest("reset-ip", source),
    );
    return {
      token: value,
      delivery: accepted
        ? this.deliver(hash, login).catch(() => undefined)
        : Promise.resolve(),
    };
  }
  private async deliver(hash: string, login: string): Promise<void> {
    const user = await this.repo.recipient(login);
    if (!user || !emailAddress(user.address)) {
      return;
    }
    const code = this.codes.generate();
    if (
      await this.repo.reserve(
        hash,
        user,
        this.codes.digest("reset-login", login),
        this.codes.digest("reset-address", user.address.toLowerCase()),
        this.proof.digest(hash, user, code),
      )
    ) {
      if ((await this.mail.send(user.address, code)) === "rejected") {
        await this.repo.reject(hash);
      }
    }
  }
}
