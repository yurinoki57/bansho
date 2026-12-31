import { z } from "zod";
import type { AccountQueries } from "../../../application/ports/outbound/account-queries";
import { DisplayName } from "../../../domain/general-user";
const row = z.object({
  version: z.number().int().positive(),
  userId: z.string().regex(/^[a-z0-9_-]{3,64}$/u),
  displayName: z.string().refine((v) => DisplayName.create(v)?.value === v),
});
export class D1AccountQueries implements AccountQueries {
  constructor(private readonly db: D1Database) {}
  async find(sessionHash: string): Promise<z.infer<typeof row> | undefined> {
    const result: unknown = await this.db
      .prepare(
        `SELECT g.user_id_normalised AS userId,g.display_name AS displayName,g.version
 FROM browser_login b JOIN general_user g ON g.internal_id=b.general_user_id
 WHERE b.token_hash=? AND g.suspended=0 AND b.authenticated_at_ms<=b.last_used_at_ms
 AND CAST(unixepoch('subsec')*1000 AS INTEGER) BETWEEN b.last_used_at_ms AND b.last_used_at_ms+259200000-1`,
      )
      .bind(sessionHash)
      .first();
    return result === null ? undefined : row.parse(result);
  }
}
