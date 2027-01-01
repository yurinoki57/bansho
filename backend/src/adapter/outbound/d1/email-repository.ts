import { z } from "zod";
import type {
  EmailRepository,
  EmailChallenge,
} from "../../../application/ports/outbound/email";
import { EMAIL_POLICY as P } from "../../../domain/email";
const NOW = "CAST(unixepoch('subsec')*1000 AS INTEGER)";
const OWNER = `FROM browser_login b JOIN general_user g ON b.general_user_id=g.internal_id
WHERE b.token_hash=?1 AND g.version=?2 AND g.suspended=0 AND b.authenticated_at_ms<=b.last_used_at_ms
AND ${NOW} BETWEEN b.last_used_at_ms AND b.last_used_at_ms+259200000-1
AND NOT EXISTS(SELECT 1 FROM verified_email WHERE user_id=g.internal_id)`;
const ELIGIBLE = `${OWNER} AND g.internal_id=?3 AND NOT EXISTS(SELECT 1 FROM general_login_limit WHERE user_id_normalised=g.user_id_normalised AND blocked_until_ms>${NOW})`;
const ACTIVE = `request_id=?3 AND (user_id,browser_id) IN (SELECT g.internal_id,b.id ${OWNER}) AND version=?2 AND expires_ms>${NOW} AND failures<${String(P.attempts)}`;
export class D1EmailRepository implements EmailRepository {
  constructor(private readonly db: D1Database) {}
  async reserve(
    hash: string,
    user: string,
    version: number,
    c: EmailChallenge,
  ): ReturnType<EmailRepository["reserve"]> {
    const quota = (
      field: "user_id" | "destination",
      param: "?3" | "?4",
    ): string =>
      `(SELECT count(*)<${String(P.sends)} AND coalesce(max(sent_ms),0)<=${NOW}-${String(P.interval)} FROM email_dispatch WHERE ${field}=${param} AND sent_ms>${NOW}-${String(P.window)})`;
    const [slot, , actor] = await this.db.batch([
      this.db
        .prepare(
          `INSERT INTO email_dispatch SELECT ?5,g.internal_id,?4,${NOW} ${ELIGIBLE} AND ${quota("user_id", "?3")} AND ${quota("destination", "?4")}`,
        )
        .bind(hash, version, user, c.destination, c.id),
      this.db
        .prepare(
          `INSERT INTO pending_email SELECT d.user_id,b.id,?2,d.request_id,?3,?4,d.sent_ms+${String(P.ttl)},0 FROM email_dispatch d JOIN browser_login b ON b.general_user_id=d.user_id WHERE d.request_id=?5 AND b.token_hash=?1
ON CONFLICT(user_id) DO UPDATE SET browser_id=excluded.browser_id,version=excluded.version,request_id=excluded.request_id,address=excluded.address,proof=excluded.proof,expires_ms=excluded.expires_ms,failures=0`,
        )
        .bind(hash, version, c.address, c.proof, c.id),
      this.db.prepare(`SELECT 1 ${ELIGIBLE}`).bind(hash, version, user),
    ]);
    return slot?.meta.changes === 1
      ? "pending"
      : actor?.results.length
        ? "limited"
        : "conflict";
  }
  async reject(id: string): Promise<void> {
    await this.db
      .prepare("DELETE FROM pending_email WHERE request_id=?")
      .bind(id)
      .run();
  }
  async lookup(
    hash: string,
    version: number,
    id: string,
  ): ReturnType<EmailRepository["lookup"]> {
    const row: unknown = await this.db
      .prepare(
        `SELECT address,user_id AS user FROM pending_email WHERE ${ACTIVE}`,
      )
      .bind(hash, version, id)
      .first();
    return row === null
      ? undefined
      : z.strictObject({ address: z.string(), user: z.uuid() }).parse(row);
  }
  async consume(
    hash: string,
    version: number,
    id: string,
    proof: string,
  ): ReturnType<EmailRepository["consume"]> {
    const args = [hash, version, id, proof];
    const [verified, wrong] = await this.db.batch([
      this.db
        .prepare(
          `INSERT INTO verified_email SELECT user_id,address,${NOW} FROM pending_email WHERE ${ACTIVE} AND proof=?4`,
        )
        .bind(...args),
      this.db
        .prepare(
          `UPDATE pending_email SET failures=failures+1 WHERE ${ACTIVE} AND proof<>?4 RETURNING failures`,
        )
        .bind(...args),
      this.db
        .prepare(
          "DELETE FROM pending_email WHERE request_id=? AND (failures>=? OR user_id IN (SELECT user_id FROM verified_email))",
        )
        .bind(id, P.attempts),
    ]);
    return verified?.meta.changes === 1
      ? "verified"
      : z
            .object({ failures: z.number().int().positive().lt(P.attempts) })
            .safeParse(wrong?.results[0]).success
        ? "wrong"
        : "invalid";
  }
}
