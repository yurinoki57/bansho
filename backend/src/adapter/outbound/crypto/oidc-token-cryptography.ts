import { createHash, timingSafeEqual } from "node:crypto";
import type {
  OidcTokenCryptography,
  OidcIdTokenSigner,
} from "../../../application/ports/outbound/oidc-token-cryptography";
import { CryptoAuthTokens } from "./auth-tokens";
import { JoseOidcSigningKeys } from "./oidc-signing-keys";
export class CryptoOidcTokenCryptography implements OidcTokenCryptography {
  verifyClientSecret(secret: string, expectedHash: string): boolean {
    const actual = new CryptoAuthTokens().hash(secret);
    if (!/^[0-9a-f]{64}$/u.test(expectedHash)) {
      return false;
    }
    const matches = timingSafeEqual(
      Buffer.from(actual ?? "0".repeat(64), "hex"),
      Buffer.from(expectedHash, "hex"),
    );
    return actual !== undefined && matches;
  }
  challenge(verifier: string): string {
    return createHash("sha256").update(verifier, "utf8").digest("base64url");
  }
}
/** 同じ固定鍵設定でのみimport結果を保持し、JWT以外の秘密情報を返さない。 */
export class JoseOidcIdTokenSigner implements OidcIdTokenSigner {
  #keys: Promise<JoseOidcSigningKeys | undefined> | undefined;
  constructor(private readonly configuration: string | undefined) {}
  async sign(
    input: Parameters<OidcIdTokenSigner["sign"]>[0],
  ): ReturnType<OidcIdTokenSigner["sign"]> {
    if (this.configuration === undefined) {
      return { kind: "unavailable" };
    }
    this.#keys ??= JoseOidcSigningKeys.load(this.configuration).then((keys) => {
      if (!keys) {
        this.#keys = undefined;
      }
      return keys;
    });
    const keys = await this.#keys;
    if (!keys) {
      return { kind: "unavailable" };
    }
    const result = await keys.sign({
      iss: input.issuer,
      sub: input.subject,
      aud: input.clientId,
      iat: input.issuedAt,
      exp: input.expiresAt,
      auth_time: input.authenticatedAt,
      ...(input.nonce === undefined ? {} : { nonce: input.nonce }),
      ...(input.sessionId === undefined ? {} : { sid: input.sessionId }),
    });
    return result.kind === "signed"
      ? { kind: "signed", token: result.token }
      : { kind: "unavailable" };
  }
}
