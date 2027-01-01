import { z } from "zod";
import type { AccountQueries } from "../../../application/ports/outbound/account-queries";
import { DisplayName } from "../../../domain/general-user";
import { EMAIL_POLICY as P } from "../../../domain/email";
const row = z.object({
  email: z.string(),
  emailRequest: z.string(),
  version: z.number().int().positive(),
  userId: z.string().regex(/^[a-z0-9_-]{3,64}$/u),
  displayName: z.string().refine((v) => DisplayName.create(v)?.value === v),
});
export class D1AccountQueries implements AccountQueries {
  constructor(private readonly db: D1Database) {}
  async find(sessionHash: string): Promise<z.infer<typeof row> | undefined> {
    const result: unknown = await this.db
      .prepare(
        `SELECT g.user_id_normalised AS userId,g.display_name AS displayName,g.version,
coalesce(v.address,p.address,'') AS email,coalesce(p.request_id,'') AS emailRequest
 FROM browser_login b JOIN general_user g ON g.internal_id=b.general_user_id
 LEFT JOIN verified_email v ON g.internal_id=v.user_id
 LEFT JOIN pending_email p ON v.user_id IS NULL AND p.user_id=g.internal_id AND p.version=g.version AND p.browser_id=b.id AND p.failures<${String(P.attempts)} AND p.expires_ms>CAST(unixepoch('subsec')*1000 AS INTEGER)
 WHERE b.token_hash=? AND g.suspended=0 AND b.authenticated_at_ms<=b.last_used_at_ms
 AND CAST(unixepoch('subsec')*1000 AS INTEGER) BETWEEN b.last_used_at_ms AND b.last_used_at_ms+259200000-1`,
      )
      .bind(sessionHash)
      .first();
    return result === null ? undefined : row.parse(result);
  }
}
