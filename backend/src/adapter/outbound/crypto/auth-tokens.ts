import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { AuthTokens } from "../../../application/ports/outbound/auth-tokens";

export class CryptoAuthTokens implements AuthTokens {
  create(): { readonly value: string; readonly hash: string } {
    const value = randomBytes(32).toString("base64url");
    return { value, hash: createHash("sha256").update(value).digest("hex") };
  }
  hash(value: string): string | undefined {
    if (value.length !== 43 || /[^A-Za-z0-9_-]/u.test(value)) {
      return undefined;
    }
    const bytes = Buffer.from(value, "base64url");
    if (bytes.byteLength !== 32 || bytes.toString("base64url") !== value) {
      return undefined;
    }
    return createHash("sha256").update(value).digest("hex");
  }
  operationId(): string {
    return randomUUID();
  }
}
