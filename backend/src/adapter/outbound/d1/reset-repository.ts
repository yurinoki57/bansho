import { z } from "zod";
import type {
  Recipient,
  ResetRepository,
} from "../../../application/ports/outbound/password-reset";
import { RESET_POLICY as P } from "../../../domain/password-reset";
const now = "CAST(unixepoch('subsec')*1000 AS INTEGER)";
const owner = "general_user g JOIN verified_email e ON e.user_id=g.internal_id";
const fields =
  "g.internal_id AS id,g.version,e.address,e.verified_ms AS verified";
const recipient = z.strictObject({
  id: z.uuid(),
  version: z.number().int().positive(),
  address: z.string(),
  verified: z.number().int(),
});
const current = `g.suspended=0 AND g.internal_id=r.user_id AND g.version=r.version AND e.verified_ms=r.verified_ms`;
const grant = `FROM ${owner} JOIN password_reset r ON ${current} WHERE r.token_hash=?1 AND r.confirmed=1 AND r.expires_ms>${now}`;
export class D1ResetRepository implements ResetRepository {
  constructor(private readonly db: D1Database) {}
  async begin(
    previous: string,
    hash: string,
    source: string,
  ): Promise<boolean> {
    const [, created] = await this.db.batch([
      this.db
        .prepare(
          "UPDATE password_reset SET expires_ms=0,proof=NULL WHERE token_hash=?",
        )
        .bind(previous),
      this.db
        .prepare(
          `INSERT INTO password_reset(token_hash,source,created_ms,expires_ms)
SELECT ?1,?2,${now},${now}+?3 WHERE (SELECT count(*) FROM password_reset WHERE source=?2 AND created_ms>${now}-?4)<?5`,
        )
        .bind(hash, source, P.ttl, P.window, P.requests),
    ]);
    return created?.meta.changes === 1;
  }
  async recipient(login: string): Promise<Recipient | undefined> {
    const row = await this.db
      .prepare(
        `SELECT ${fields} FROM ${owner} WHERE g.user_id_normalised=? AND g.suspended=0`,
      )
      .bind(login)
      .first();
    return row ? recipient.parse(row) : undefined;
  }
  async reserve(
    hash: string,
    user: Recipient,
    loginKey: string,
    destination: string,
    proof: string,
  ): Promise<boolean> {
    const quota = (
      field: "login_key" | "destination",
      slot: "?2" | "?3",
    ): string =>
      `(SELECT count(*)<?9 AND coalesce(max(sent_ms),0)<=${now}-?10 FROM password_reset WHERE ${field}=${slot} AND sent_ms>${now}-?11)`;
    const result = await this.db
      .prepare(
        `UPDATE password_reset SET login_key=?2,destination=?3,proof=?4,user_id=?5,version=?6,verified_ms=?7,sent_ms=created_ms
WHERE token_hash=?1 AND sent_ms IS NULL AND expires_ms>${now} AND failures<?12
AND EXISTS(SELECT 1 FROM ${owner} WHERE g.internal_id=?5 AND g.version=?6 AND g.suspended=0 AND e.verified_ms=?7 AND e.address=?8)
AND ${quota("login_key", "?2")} AND ${quota("destination", "?3")}`,
      )
      .bind(
        hash,
        loginKey,
        destination,
        proof,
        user.id,
        user.version,
        user.verified,
        user.address,
        P.sends,
        P.interval,
        P.window,
        P.attempts,
      )
      .run();
    return result.meta.changes === 1;
  }
  async reject(hash: string): Promise<void> {
    await this.db
      .prepare(
        "UPDATE password_reset SET proof=NULL WHERE token_hash=? AND confirmed=0",
      )
      .bind(hash)
      .run();
  }
  async pending(hash: string): Promise<Recipient | undefined> {
    const row = await this.db
      .prepare(
        `SELECT ${fields} FROM ${owner} JOIN password_reset r ON ${current} WHERE r.token_hash=?1 AND r.confirmed=0 AND r.expires_ms>${now}`,
      )
      .bind(hash)
      .first();
    return row ? recipient.parse(row) : undefined;
  }
  async verify(
    hash: string,
    proof: string,
    next: string,
  ): ReturnType<ResetRepository["verify"]> {
    const match = `proof=?2 AND EXISTS(SELECT 1 FROM ${owner} WHERE ${current})`;
    // 成功時に識別子を交換する。再送・別タブ・並行照合で古い識別子が復活しない。
    const row = await this.db
      .prepare(
        `UPDATE password_reset AS r SET
token_hash=CASE WHEN ${match} THEN ?3 ELSE token_hash END,
confirmed=CASE WHEN ${match} THEN 1 ELSE 0 END,
proof=CASE WHEN ${match} OR failures+1>=?4 THEN NULL ELSE proof END,
expires_ms=CASE WHEN ${match} THEN ${now}+?5 ELSE expires_ms END,
failures=CASE WHEN ${match} THEN failures ELSE failures+1 END
WHERE token_hash=?1 AND confirmed=0 AND failures<?4 AND expires_ms>${now} RETURNING confirmed,failures`,
      )
      .bind(hash, proof, next, P.attempts, P.grant)
      .first();
    if (!row || row.failures === P.attempts) {
      return "expired";
    }
    return row.confirmed === 1 ? "verified" : "wrong";
  }
  async credential(hash: string): Promise<string | undefined> {
    const row = await this.db
      .prepare(`SELECT g.password_record AS record ${grant}`)
      .bind(hash)
      .first();
    return row ? z.string().parse(row.record) : undefined;
  }
  async complete(
    hash: string,
    record: string,
    replacement: string,
  ): Promise<boolean> {
    // ランダムsaltを含む新しい保存値と更新後の版で今回の確定だけを識別する。
    const updated = `SELECT g.internal_id FROM general_user g JOIN password_reset r ON g.internal_id=r.user_id WHERE r.token_hash=?1 AND r.confirmed=1 AND g.version=r.version+1 AND g.password_record=?2`;
    const bind = (sql: string): D1PreparedStatement =>
      this.db.prepare(sql).bind(hash, replacement);
    const [result] = await this.db.batch([
      this.db
        .prepare(
          `UPDATE general_user SET password_record=?2,version=version+1 WHERE internal_id=(SELECT g.internal_id ${grant} AND g.password_record=?3)`,
        )
        .bind(hash, replacement, record),
      bind(`DELETE FROM browser_login WHERE general_user_id IN (${updated})`),
      bind(`DELETE FROM general_session WHERE general_user_id IN (${updated})`),
      bind(
        `UPDATE general_user SET version=0 WHERE internal_id IN (${updated}) AND (EXISTS(SELECT 1 FROM browser_login WHERE general_user_id=general_user.internal_id) OR EXISTS(SELECT 1 FROM general_session WHERE general_user_id=general_user.internal_id))`,
      ),
      bind(
        `UPDATE password_reset SET confirmed=0,expires_ms=0 WHERE token_hash=?1 AND user_id IN (${updated})`,
      ),
    ]);
    return result?.meta.changes === 1;
  }
}
