import { z } from "zod";
import { AdminLogout } from "../../../domain/admin-logout";
import type {
  AdminLogoutUnitOfWork,
  AdminLogoutObservation,
} from "../../../application/ports/outbound/admin-logout-unit-of-work";
const time = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const observed = z.object({
  operation_id: z.string(),
  target_hash: z.string(),
  admin_id: z.string(),
  browser_hash: z.string(),
  csrf_hash: z.string(),
  created_at_ms: time,
  expires_at_ms: time,
  retain_until_ms: time,
  ended_at_ms: time.nullable(),
  cancelled_at_ms: time.nullable(),
  now: time,
  target_exists: z.union([z.literal(0), z.literal(1)]),
  user_id: z.string().nullable(),
});
const outcome = z.object({
  outcome: z.enum([
    "ended",
    "invalid-request",
    "expired-request",
    "target-changed",
    "unavailable",
  ]),
});
const clock = "COALESCE(?1,CAST(unixepoch('subsec')*1000 AS INTEGER))";
/** 管理対象・専用証明・時刻をDBでも再検証し、対象親とaction tokenの削除・結果保持を固定batchで確定する。 */
export class D1AdminLogoutUnitOfWork implements AdminLogoutUnitOfWork {
  constructor(
    private readonly db: D1Database,
    private readonly nowOverride: number | null = null,
    private readonly batch: (
      s: D1PreparedStatement[],
    ) => Promise<readonly D1Result[]> = (s) => db.batch(s),
  ) {}
  private query(id: string): D1PreparedStatement {
    return this.db
      .prepare(
        `SELECT o.*,${clock} AS now,EXISTS(SELECT 1 FROM admin_session s WHERE s.token_hash=o.target_hash) AS target_exists,(SELECT user_id_normalised FROM admin_account a WHERE a.internal_id=o.admin_id) AS user_id FROM admin_logout_operation o WHERE operation_id=?2`,
      )
      .bind(this.nowOverride, id);
  }
  private observe(raw: unknown): AdminLogoutObservation {
    if (raw === null) {
      return { kind: "missing" };
    }
    const result = observed.safeParse(raw);
    if (!result.success) {
      return { kind: "unavailable" };
    }
    const v = result.data,
      model = AdminLogout.restore({
        id: v.operation_id,
        targetHash: v.target_hash,
        adminId: v.admin_id,
        browserHash: v.browser_hash,
        csrfHash: v.csrf_hash,
        createdAt: v.created_at_ms,
        expiresAt: v.expires_at_ms,
        retainUntil: v.retain_until_ms,
        endedAt: v.ended_at_ms,
        cancelledAt: v.cancelled_at_ms,
      });
    return model
      ? {
          kind: "observed",
          operation: model.state,
          now: v.now,
          targetExists: v.target_exists === 1,
          userId: v.user_id,
        }
      : { kind: "unavailable" };
  }
  async find(id: string): Promise<AdminLogoutObservation> {
    try {
      return this.observe(await this.query(id).first());
    } catch {
      return { kind: "unavailable" };
    }
  }
  async prepare(
    input: Parameters<AdminLogoutUnitOfWork["prepare"]>[0],
  ): Promise<AdminLogoutObservation> {
    try {
      const results = await this.batch([
        this.db
          .prepare(
            `WITH clock AS(SELECT ${clock} AS now) INSERT INTO admin_logout_operation(operation_id,target_hash,admin_id,browser_hash,csrf_hash,created_at_ms,expires_at_ms,retain_until_ms) SELECT ?2,s.token_hash,s.admin_id,?4,?5,now,now+600000,now+86400000 FROM clock JOIN admin_session s ON s.token_hash=?3 WHERE now>=s.created_at_ms AND now>=s.last_used_at_ms AND now<s.absolute_expires_at_ms AND now<s.last_used_at_ms+3600000 AND now<=9007199168340991 AND EXISTS(SELECT 1 FROM admin_account a WHERE a.internal_id=s.admin_id)`,
          )
          .bind(
            this.nowOverride,
            input.id,
            input.targetHash,
            input.browserHash,
            input.csrfHash,
          ),
        this.query(input.id),
      ]);
      return this.observe(results[1]?.results[0] ?? null);
    } catch {
      return { kind: "unavailable" };
    }
  }
  async end(
    input: Parameters<AdminLogoutUnitOfWork["end"]>[0],
  ): ReturnType<AdminLogoutUnitOfWork["end"]> {
    try {
      const results = await this.batch([
        this.db
          .prepare(
            `WITH clock AS(SELECT ${clock} AS now)
     INSERT INTO admin_logout_decision(decision_id,operation_id,outcome,now_ms)
     SELECT ?2,?3,CASE
      WHEN o.operation_id IS NULL OR o.browser_hash<>?4 OR o.csrf_hash<>?5 OR o.cancelled_at_ms IS NOT NULL THEN 'invalid-request'
      WHEN clock.now<o.created_at_ms OR clock.now<o.ended_at_ms OR EXISTS(SELECT 1 FROM admin_session s WHERE s.token_hash=o.target_hash AND (s.created_at_ms>clock.now OR s.last_used_at_ms>clock.now)) THEN 'unavailable'
      WHEN clock.now>=o.retain_until_ms THEN 'expired-request'
      WHEN ?6 IS NOT NULL AND ?6<>o.target_hash THEN 'target-changed'
      WHEN o.ended_at_ms IS NOT NULL THEN 'ended'
      WHEN clock.now>=o.expires_at_ms THEN 'expired-request'
      WHEN ?6 IS NULL AND EXISTS(SELECT 1 FROM admin_session s WHERE s.token_hash=o.target_hash) THEN 'invalid-request'
      ELSE 'ended' END,clock.now FROM clock LEFT JOIN admin_logout_operation o ON o.operation_id=?3`,
          )
          .bind(
            this.nowOverride,
            input.decisionId,
            input.id,
            input.browserHash,
            input.csrfHash,
            input.currentHash ?? null,
          ),
        this.db
          .prepare(
            `DELETE FROM admin_session WHERE token_hash=(SELECT target_hash FROM admin_logout_operation WHERE operation_id=?1) AND EXISTS(SELECT 1 FROM admin_logout_decision WHERE decision_id=?2 AND outcome='ended')`,
          )
          .bind(input.id, input.decisionId),
        this.db
          .prepare(
            `UPDATE admin_logout_operation SET ended_at_ms=COALESCE(ended_at_ms,(SELECT now_ms FROM admin_logout_decision WHERE decision_id=?2)) WHERE operation_id=?1 AND EXISTS(SELECT 1 FROM admin_logout_decision WHERE decision_id=?2 AND outcome='ended')`,
          )
          .bind(input.id, input.decisionId),
        this.db
          .prepare(
            `UPDATE admin_logout_decision SET assertion=0 WHERE decision_id=?1 AND outcome='ended' AND (NOT EXISTS(SELECT 1 FROM admin_logout_operation WHERE operation_id=admin_logout_decision.operation_id AND ended_at_ms IS NOT NULL) OR EXISTS(SELECT 1 FROM admin_session s JOIN admin_logout_operation o ON o.target_hash=s.token_hash WHERE o.operation_id=admin_logout_decision.operation_id))`,
          )
          .bind(input.decisionId),
        this.db
          .prepare(
            "SELECT outcome FROM admin_logout_decision WHERE decision_id=?",
          )
          .bind(input.decisionId),
        this.db
          .prepare("DELETE FROM admin_logout_decision WHERE decision_id=?")
          .bind(input.decisionId),
      ]);
      const result = outcome.safeParse(results[4]?.results[0]);
      return result.success
        ? { kind: result.data.outcome }
        : { kind: "unavailable" };
    } catch {
      return { kind: "unavailable" };
    }
  }
  async cancel(
    input: Parameters<AdminLogoutUnitOfWork["cancel"]>[0],
  ): ReturnType<AdminLogoutUnitOfWork["cancel"]> {
    try {
      const result = await this.db
        .prepare(
          `UPDATE admin_logout_operation SET cancelled_at_ms=COALESCE(cancelled_at_ms,${clock}) WHERE operation_id=?2 AND browser_hash=?3 AND csrf_hash=?4 AND ended_at_ms IS NULL AND ${clock}>=created_at_ms AND ${clock}<expires_at_ms RETURNING operation_id`,
        )
        .bind(this.nowOverride, input.id, input.browserHash, input.csrfHash)
        .first();
      return result === null
        ? { kind: "invalid-request" }
        : { kind: "cancelled" };
    } catch {
      return { kind: "unavailable" };
    }
  }
}
