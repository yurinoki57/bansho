import { z } from "zod";
import type {
  AccountPasswordRepository,
  PasswordSnapshot,
} from "../../../application/ports/outbound/account-password-repository";
import { GENERAL_LOGIN_POLICY as P } from "../../../domain/general-login";
const NOW = "CAST(unixepoch('subsec')*1000 AS INTEGER)";
const SUBJECT = `FROM general_user g JOIN browser_login b ON b.general_user_id=g.internal_id
 WHERE b.token_hash=?1 AND g.suspended=0 AND ${NOW} BETWEEN b.last_used_at_ms AND b.last_used_at_ms+259200000-1`;
const BLOCKED = `EXISTS(SELECT 1 FROM general_login_limit WHERE user_id_normalised=g.user_id_normalised AND blocked_until_ms>${NOW})`;
const CURRENT = `${SUBJECT} AND g.internal_id=?2 AND g.version=?3 AND g.password_record=?4 AND NOT ${BLOCKED}`;
const schema = z.strictObject({
  id: z.uuid(),
  record: z.string(),
  version: z.number().int().positive(),
  blocked: z.union([z.literal(0), z.literal(1)]),
});
export class D1AccountPasswordRepository implements AccountPasswordRepository {
  constructor(private readonly db: D1Database) {}
  async find(hash: string): Promise<PasswordSnapshot | undefined> {
    const data: unknown = await this.db
      .prepare(
        `SELECT g.internal_id AS id,g.version,g.password_record AS record,${BLOCKED} AS blocked ${SUBJECT}`,
      )
      .bind(hash)
      .first();
    if (data === null) {
      return undefined;
    }
    const row = schema.parse(data);
    return { ...row, blocked: row.blocked === 1 };
  }
  async confirm(
    hash: string,
    prior: PasswordSnapshot,
    operationId: string,
    replacement: string | undefined,
  ): Promise<"changed" | "incorrect" | "limited" | "conflict"> {
    const args = [hash, prior.id, prior.version, prior.record];
    if (replacement === undefined) {
      const [failure, limit] = await this.db.batch([
        this.db
          .prepare(
            `INSERT INTO general_login_failure SELECT ?5,g.user_id_normalised,${NOW} ${CURRENT}`,
          )
          .bind(...args, operationId),
        this.db
          .prepare(
            `INSERT INTO general_login_limit SELECT f.user_id_normalised,f.failed_at_ms+?2 FROM general_login_failure f WHERE operation_id=?1
 AND (SELECT count(*) FROM general_login_failure WHERE user_id_normalised=f.user_id_normalised AND failed_at_ms>f.failed_at_ms-?3)>=?4
 ON CONFLICT(user_id_normalised) DO UPDATE SET blocked_until_ms=excluded.blocked_until_ms`,
          )
          .bind(
            operationId,
            P.blockDuration,
            P.failureWindow,
            P.failureThreshold,
          ),
      ]);
      if (failure?.meta.changes !== 1) {
        return "conflict";
      }
      return limit?.meta.changes === 1 ? "limited" : "incorrect";
    }
    // 新しいランダムsaltを含む記録と更新後の版が同じ場合だけ失効させる。旧形式の親も含め、一つでも残れば制約違反で全体を戻す。
    const owner =
      "SELECT internal_id FROM general_user WHERE internal_id=?1 AND version=?2 AND password_record=?3";
    const bind = (sql: string): D1PreparedStatement =>
      this.db.prepare(sql).bind(prior.id, prior.version + 1, replacement);
    const [updated] = await this.db.batch([
      this.db
        .prepare(
          `UPDATE general_user SET password_record=?5,version=version+1 WHERE internal_id=(SELECT g.internal_id ${CURRENT})`,
        )
        .bind(...args, replacement),
      bind(`DELETE FROM browser_login WHERE general_user_id IN (${owner})`),
      bind(`DELETE FROM general_session WHERE general_user_id IN (${owner})`),
      bind(
        `UPDATE general_user SET version=0 WHERE internal_id IN (${owner}) AND (EXISTS(SELECT 1 FROM browser_login WHERE general_user_id=?1) OR EXISTS(SELECT 1 FROM general_session WHERE general_user_id=?1))`,
      ),
    ]);
    return updated?.meta.changes === 1 ? "changed" : "conflict";
  }
}
