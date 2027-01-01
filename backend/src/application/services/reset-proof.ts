import type { Recipient } from "../ports/outbound/password-reset";
import type { EmailCodes } from "../ports/outbound/email";
/** 送信と確認で同じ手続き・本人・宛先を結び付け、登録用のコードと分離する。 */
export class ResetProof {
  constructor(private readonly codes: EmailCodes) {}
  digest(hash: string, user: Recipient, code: string): string {
    return this.codes.digest(
      "password-reset",
      hash,
      user.id,
      String(user.version),
      user.address,
      String(user.verified),
      code,
    );
  }
}
