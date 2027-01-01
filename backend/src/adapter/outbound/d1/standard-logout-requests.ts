import { STANDARD_LOGOUT_REQUEST_LIFETIME } from "../../../domain/standard-logout-request";
import { z } from "zod";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { StandardLogoutRequests } from "../../../application/ports/outbound/standard-logout-requests";
import { parseStrictJson } from "../../shared/strict-json";
const parameters = z
  .object({
    clientId: z.string().optional(),
    registrationHash: z.string().optional(),
    redirectUri: z.string().optional(),
    state: z.string().optional(),
    hint: z.string().optional(),
  })
  .strict();
const row = z.object({ sealed_parameters: z.string() }).strict();
/** AES-GCMで標準要求を封印し、D1時計とDELETE RETURNINGで期限と一度限りの読出しを確定する。鍵更新中の未消費要求は安全に失効する。 */
export class D1StandardLogoutRequests implements StandardLogoutRequests {
  constructor(
    private readonly db: D1Database,
    private readonly signingKeys: string,
  ) {}
  private async key(): Promise<CryptoKey> {
    const raw = z
      .object({ activePrivateJwk: z.object({ d: z.string().min(1) }) })
      .parse(parseStrictJson(this.signingKeys, 65536));
    const bytes = new Uint8Array(
      createHash("sha256")
        .update("bansho:standard-logout-request:v1\0" + raw.activePrivateJwk.d)
        .digest(),
    );
    return crypto.subtle.importKey("raw", bytes, "AES-GCM", false, [
      "encrypt",
      "decrypt",
    ]);
  }
  async stage(
    input: Readonly<Record<string, string>>,
  ): ReturnType<StandardLogoutRequests["stage"]> {
    try {
      const value = parameters.parse(input),
        id = randomUUID(),
        proof = randomBytes(32).toString("base64url"),
        iv = crypto.getRandomValues(new Uint8Array(12));
      const ciphertext = await crypto.subtle.encrypt(
        { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(id) },
        await this.key(),
        new TextEncoder().encode(JSON.stringify(value)),
      );
      const sealed =
        Buffer.from(iv).toString("base64url") +
        "." +
        Buffer.from(ciphertext).toString("base64url");
      const result = await this.db
        .prepare(
          `INSERT INTO standard_logout_request (id,browser_hash,sealed_parameters,created_at_ms,expires_at_ms) SELECT ?1,?2,?3,now,now+${String(STANDARD_LOGOUT_REQUEST_LIFETIME)} FROM (SELECT CAST(unixepoch('subsec')*1000 AS INTEGER) AS now)`,
        )
        .bind(id, createHash("sha256").update(proof).digest("hex"), sealed)
        .run();
      return result.meta.changes === 1
        ? { kind: "staged", id, proof }
        : { kind: "unavailable" };
    } catch {
      return { kind: "unavailable" };
    }
  }
  async consume(
    id: string,
    proof: string,
  ): ReturnType<StandardLogoutRequests["consume"]> {
    if (
      !z.uuid().safeParse(id).success ||
      !/^[A-Za-z0-9_-]{43}$/u.test(proof)
    ) {
      return { kind: "invalid" };
    }
    try {
      const raw: unknown = await this.db
        .prepare(
          "DELETE FROM standard_logout_request WHERE id=?1 AND browser_hash=?2 AND created_at_ms <= CAST(unixepoch('subsec')*1000 AS INTEGER) AND expires_at_ms > CAST(unixepoch('subsec')*1000 AS INTEGER) RETURNING sealed_parameters",
        )
        .bind(id, createHash("sha256").update(proof).digest("hex"))
        .first();
      if (raw === null) {
        return { kind: "invalid" };
      }
      const sealed = row.parse(raw).sealed_parameters.split(".");
      if (sealed.length !== 2 || !sealed[0] || !sealed[1]) {
        return { kind: "unavailable" };
      }
      const plaintext = await crypto.subtle.decrypt(
        {
          name: "AES-GCM",
          iv: new Uint8Array(Buffer.from(sealed[0], "base64url")),
          additionalData: new TextEncoder().encode(id),
        },
        await this.key(),
        new Uint8Array(Buffer.from(sealed[1], "base64url")),
      );
      const decoded = parameters.parse(
          parseStrictJson(
            new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
              plaintext,
            ),
            16384,
          ),
        ),
        output: Record<string, string> = {};
      for (const [name, value] of Object.entries(decoded)) {
        if (value !== undefined) {
          output[name] = value;
        }
      }
      return { kind: "consumed", parameters: output };
    } catch {
      return { kind: "unavailable" };
    }
  }
}
