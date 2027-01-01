import { createHmac, randomInt } from "node:crypto";
import type { EmailCodes } from "../../../application/ports/outbound/email";
export class SecureEmailCodes implements EmailCodes {
  constructor(private readonly key: string) {}
  generate(): string {
    return String(randomInt(100000000)).padStart(8, "0");
  }
  digest(...values: string[]): string {
    return createHmac("sha256", this.key)
      .update(JSON.stringify(values))
      .digest("hex");
  }
}
