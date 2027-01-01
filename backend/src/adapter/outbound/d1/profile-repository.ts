import type { ProfileRepository } from "../../../application/ports/outbound/profile-repository";
const OWNER = `SELECT g.internal_id FROM browser_login b JOIN general_user g ON g.internal_id=b.general_user_id
WHERE b.token_hash=?1 AND g.suspended=0 AND b.authenticated_at_ms<=b.last_used_at_ms
AND CAST(unixepoch('subsec')*1000 AS INTEGER) BETWEEN b.last_used_at_ms AND b.last_used_at_ms+259200000-1`;
export class D1ProfileRepository implements ProfileRepository {
  constructor(private readonly db: D1Database) {}
  async save(
    hash: string,
    version: number,
    name: string,
  ): Promise<"saved" | "expired" | "conflict"> {
    const [update, owner] = await this.db.batch([
      this.db
        .prepare(
          `UPDATE general_user SET display_name=?2,version=version+1 WHERE internal_id=(${OWNER}) AND version=?3`,
        )
        .bind(hash, name, version),
      this.db.prepare(OWNER).bind(hash),
    ]);
    return update?.meta.changes === 1
      ? "saved"
      : owner?.results.length
        ? "conflict"
        : "expired";
  }
}
