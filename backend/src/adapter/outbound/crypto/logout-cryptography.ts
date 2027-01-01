import { createHash } from "node:crypto";
import { compactVerify, decodeProtectedHeader, importJWK } from "jose";
import { z } from "zod";
import { parseStrictJson } from "../../shared/strict-json";
import type { LogoutCryptography } from "../../../application/ports/outbound/logout-cryptography";
const claims = z.object({
  iss: z.string(),
  sub: z.uuid(),
  aud: z.union([z.string(), z.array(z.string()).min(1)]),
  iat: z.number().int().nonnegative(),
  exp: z.number().int().positive(),
  sid: z.uuid().optional(),
  azp: z.string().optional(),
});
/** expだけでは拒否せず、固定RS256・登録公開鍵でhintの署名と発行元・宛先を検証する。 */
export class CryptoLogoutCryptography implements LogoutCryptography {
  digest(value: string): string {
    return createHash("sha256").update(value).digest("hex");
  }
  async verifyHint(
    input: Parameters<LogoutCryptography["verifyHint"]>[0],
  ): ReturnType<LogoutCryptography["verifyHint"]> {
    try {
      if (input.token.length > 16384) {
        return { kind: "invalid" };
      }
      const header = decodeProtectedHeader(input.token),
        key = input.keys.find((v) => v.kid === header.kid);
      if (header.alg !== "RS256" || !key) {
        return { kind: "invalid" };
      }
      const verified = await compactVerify(
        input.token,
        await importJWK({ ...key }, "RS256"),
        { algorithms: ["RS256"] },
      );
      const c = claims.parse(
        parseStrictJson(
          new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
            verified.payload,
          ),
          16384,
        ),
      );
      const aud = typeof c.aud === "string" ? [c.aud] : c.aud;
      if (
        c.iss !== input.issuer ||
        aud.length !== 1 ||
        !aud[0] ||
        (input.clientId !== undefined && aud[0] !== input.clientId) ||
        c.exp <= c.iat ||
        (c.azp !== undefined && c.azp !== aud[0])
      ) {
        return { kind: "invalid" };
      }
      return {
        kind: "verified",
        clientId: aud[0],
        subject: c.sub,
        sessionId: c.sid,
        issuedAt: c.iat * 1000,
      };
    } catch {
      return { kind: "invalid" };
    }
  }
}
