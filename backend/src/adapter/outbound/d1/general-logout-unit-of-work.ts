import { z } from "zod";
import { GeneralLogout } from "../../../domain/general-logout";
import type {
  GeneralLogoutUnitOfWork,
  LogoutObservation,
  CreateLogoutInput,
} from "../../../application/ports/outbound/general-logout-unit-of-work";
const time = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const rowSchema = z.object({
  operation_id: z.string(),
  target_hash: z.string().nullable(),
  session_id: z.string().nullable(),
  subject_id: z.string().nullable(),
  browser_hash: z.string().nullable(),
  csrf_hash: z.string().nullable(),
  rp_proof_hash: z.string().nullable(),
  rp_access_hash: z.string().nullable(),
  state_hash: z.string().nullable(),
  client_id: z.string().nullable(),
  registration_hash: z.string().nullable(),
  redirect_uri: z.string().nullable(),
  created_at_ms: time,
  expires_at_ms: time,
  retain_until_ms: time,
  ended_at_ms: time.nullable(),
  completed_at_ms: time.nullable(),
  cancelled_at_ms: time.nullable(),
  now: time,
  target_exists: z.union([z.literal(0), z.literal(1)]),
});
const decisionSchema = z.object({
  outcome: z.enum([
    "ended",
    "invalid-request",
    "expired-request",
    "target-changed",
    "unavailable",
  ]),
});
const clock = "COALESCE(?1,CAST(unixepoch('subsec')*1000 AS INTEGER))";
/** D1の固定batchで対象と証明を再検証し、cascadeによる派生状態の削除と結果保持を原子的に確定する。 */
export class D1GeneralLogoutUnitOfWork implements GeneralLogoutUnitOfWork {
  constructor(
    private readonly db: D1Database,
    private readonly nowOverride: number | null = null,
    private readonly batch: (
      s: D1PreparedStatement[],
    ) => Promise<readonly D1Result[]> = (s) => db.batch(s),
  ) {}
  private observe(raw: unknown): LogoutObservation {
    if (raw === null) {
      return { kind: "missing" };
    }
    const parsed = rowSchema.safeParse(raw);
    if (!parsed.success) {
      return { kind: "unavailable" };
    }
    const v = parsed.data,
      operation = GeneralLogout.restore({
        id: v.operation_id,
        targetHash: v.target_hash,
        sessionId: v.session_id,
        subject: v.subject_id,
        browserHash: v.browser_hash,
        csrfHash: v.csrf_hash,
        rpProofHash: v.rp_proof_hash,
        rpAccessHash: v.rp_access_hash,
        stateHash: v.state_hash,
        clientId: v.client_id,
        registrationHash: v.registration_hash,
        redirectUri: v.redirect_uri,
        createdAt: v.created_at_ms,
        expiresAt: v.expires_at_ms,
        retainUntil: v.retain_until_ms,
        endedAt: v.ended_at_ms,
        completedAt: v.completed_at_ms,
        cancelledAt: v.cancelled_at_ms,
      });
    return operation
      ? {
          kind: "observed",
          operation: operation.state,
          now: v.now,
          targetExists: v.target_exists === 1,
        }
      : { kind: "unavailable" };
  }
  private query(
    column: "operation_id" | "state_hash",
    value: string,
  ): D1PreparedStatement {
    return this.db
      .prepare(
        `SELECT o.*,${clock} AS now,EXISTS(SELECT 1 FROM general_session s WHERE s.token_hash=o.target_hash) AS target_exists FROM general_logout_operation o WHERE o.${column}=?2`,
      )
      .bind(this.nowOverride, value);
  }
  async find(id: string): Promise<LogoutObservation> {
    try {
      return this.observe(await this.query("operation_id", id).first());
    } catch {
      return { kind: "unavailable" };
    }
  }
  async findState(hash: string): Promise<LogoutObservation> {
    try {
      return this.observe(await this.query("state_hash", hash).first());
    } catch {
      return { kind: "unavailable" };
    }
  }
  async create(i: CreateLogoutInput): Promise<LogoutObservation> {
    try {
      const results = await this.batch([
        this.db
          .prepare(
            `WITH clock AS(SELECT ${clock} AS now), parent AS(SELECT s.* FROM general_session s WHERE (?3='session' AND s.token_hash=?4) OR (?3='access' AND EXISTS(SELECT 1 FROM oidc_access_token a WHERE a.token_hash=?4 AND a.session_id=s.internal_id AND a.client_id=?5 AND a.audience=?6 AND a.registration_hash=?11)))
     INSERT INTO general_logout_operation(operation_id,target_hash,session_id,subject_id,rp_access_hash,rp_proof_hash,state_hash,client_id,redirect_uri,registration_hash,created_at_ms,expires_at_ms,retain_until_ms)
     SELECT ?2,(SELECT token_hash FROM parent),(SELECT internal_id FROM parent),(SELECT general_user_id FROM parent),CASE WHEN ?3='access' THEN ?4 END,?7,?8,?9,?10,?11,now,now+600000,now+86400000 FROM clock WHERE now>=0 AND now<=9007199168340991 AND NOT EXISTS(SELECT 1 FROM parent WHERE created_at_ms>clock.now OR last_used_at_ms>clock.now) AND EXISTS(SELECT 1 FROM parent)`,
          )
          .bind(
            this.nowOverride,
            i.id,
            i.source.kind,
            i.source.hash,
            i.source.kind === "access" ? i.source.clientId : null,
            i.source.kind === "access" ? i.source.audience : null,
            i.rpProofHash,
            i.stateHash,
            i.clientId,
            i.redirectUri,
            i.registrationHash,
          ),
        this.query("operation_id", i.id),
      ]);
      return this.observe(results[1]?.results[0] ?? null);
    } catch {
      return { kind: "unavailable" };
    }
  }
  async bindBrowser(
    i: Parameters<GeneralLogoutUnitOfWork["bindBrowser"]>[0],
  ): ReturnType<GeneralLogoutUnitOfWork["bindBrowser"]> {
    try {
      const results = await this.batch([
        this.db
          .prepare(
            `UPDATE general_logout_operation SET browser_hash=?3,csrf_hash=?4 WHERE operation_id=?2 AND (browser_hash IS NULL OR browser_hash=?3) AND cancelled_at_ms IS NULL AND ${clock}>=created_at_ms AND (${clock}<expires_at_ms OR (browser_hash=?3 AND ended_at_ms IS NOT NULL AND ${clock}<retain_until_ms)) AND (target_hash=?5 OR (target_hash IS NULL AND ?5 IS NULL))`,
          )
          .bind(
            this.nowOverride,
            i.id,
            i.browserHash,
            i.csrfHash,
            i.targetHash ?? null,
          ),
        this.query("operation_id", i.id),
      ]);
      const result = this.observe(results[1]?.results[0] ?? null);
      if (result.kind !== "observed") {
        return result;
      }
      if (result.operation.targetHash !== (i.targetHash ?? null)) {
        return { kind: "target-changed" };
      }
      if (
        result.now >= result.operation.retainUntil ||
        (result.operation.endedAt === null &&
          result.now >= result.operation.expiresAt)
      ) {
        return { kind: "expired-request" };
      }
      return result;
    } catch {
      return { kind: "unavailable" };
    }
  }
  async end(
    i: Parameters<GeneralLogoutUnitOfWork["end"]>[0],
  ): ReturnType<GeneralLogoutUnitOfWork["end"]> {
    try {
      const results = await this.batch([
        this.db
          .prepare(
            `WITH clock AS(SELECT ${clock} AS now)
     INSERT INTO general_logout_decision(decision_id,operation_id,outcome,now_ms)
     SELECT ?2,?3,CASE
      WHEN o.operation_id IS NULL OR o.browser_hash<>?4 OR o.csrf_hash<>?5 OR o.browser_hash IS NULL OR o.cancelled_at_ms IS NOT NULL THEN 'invalid-request'
      WHEN clock.now<o.created_at_ms OR clock.now<o.ended_at_ms OR clock.now<o.completed_at_ms OR EXISTS(SELECT 1 FROM general_session s WHERE s.token_hash=o.target_hash AND (s.created_at_ms>clock.now OR s.last_used_at_ms>clock.now)) THEN 'unavailable'
      WHEN clock.now>=o.retain_until_ms THEN 'expired-request'
      WHEN ?6 IS NOT NULL AND (o.target_hash IS NULL OR ?6<>o.target_hash) THEN 'target-changed'
      WHEN o.ended_at_ms IS NOT NULL THEN 'ended'
      WHEN clock.now>=o.expires_at_ms THEN 'expired-request'
      WHEN ?6 IS NULL AND EXISTS(SELECT 1 FROM general_session s WHERE s.token_hash=o.target_hash) THEN 'invalid-request'
      ELSE 'ended' END,clock.now FROM clock LEFT JOIN general_logout_operation o ON o.operation_id=?3`,
          )
          .bind(
            this.nowOverride,
            i.decisionId,
            i.id,
            i.browserHash,
            i.csrfHash,
            i.currentHash ?? null,
          ),
        this.db
          .prepare(
            `DELETE FROM browser_login WHERE id=(SELECT browser_id FROM general_session WHERE token_hash=(SELECT target_hash FROM general_logout_operation WHERE operation_id=?1)) AND EXISTS(SELECT 1 FROM general_logout_decision WHERE decision_id=?2 AND outcome='ended')`,
          )
          .bind(i.id, i.decisionId),
        this.db
          .prepare(
            `DELETE FROM general_session WHERE token_hash=(SELECT target_hash FROM general_logout_operation WHERE operation_id=?1) AND EXISTS(SELECT 1 FROM general_logout_decision WHERE decision_id=?2 AND outcome='ended')`,
          )
          .bind(i.id, i.decisionId),
        this.db
          .prepare(
            `UPDATE general_logout_operation SET ended_at_ms=COALESCE(ended_at_ms,(SELECT now_ms FROM general_logout_decision WHERE decision_id=?2)) WHERE operation_id=?1 AND EXISTS(SELECT 1 FROM general_logout_decision WHERE decision_id=?2 AND outcome='ended')`,
          )
          .bind(i.id, i.decisionId),
        this.db
          .prepare(
            `UPDATE general_logout_decision SET assertion=0 WHERE decision_id=?1 AND outcome='ended' AND (NOT EXISTS(SELECT 1 FROM general_logout_operation WHERE operation_id=general_logout_decision.operation_id AND ended_at_ms IS NOT NULL) OR EXISTS(SELECT 1 FROM general_session s JOIN general_logout_operation o ON o.target_hash=s.token_hash WHERE o.operation_id=general_logout_decision.operation_id))`,
          )
          .bind(i.decisionId),
        this.db
          .prepare(
            "SELECT outcome FROM general_logout_decision WHERE decision_id=?",
          )
          .bind(i.decisionId),
        this.db
          .prepare("DELETE FROM general_logout_decision WHERE decision_id=?")
          .bind(i.decisionId),
      ]);
      const v = decisionSchema.safeParse(results.at(-2)?.results[0]);
      return v.success ? { kind: v.data.outcome } : { kind: "unavailable" };
    } catch {
      return { kind: "unavailable" };
    }
  }
  async cancel(
    i: Parameters<GeneralLogoutUnitOfWork["cancel"]>[0],
  ): ReturnType<GeneralLogoutUnitOfWork["cancel"]> {
    try {
      const r = await this.db
        .prepare(
          `UPDATE general_logout_operation SET cancelled_at_ms=COALESCE(cancelled_at_ms,${clock}) WHERE operation_id=?2 AND browser_hash=?3 AND csrf_hash=?4 AND ended_at_ms IS NULL AND ${clock}>=created_at_ms AND ${clock}<expires_at_ms RETURNING operation_id`,
        )
        .bind(this.nowOverride, i.id, i.browserHash, i.csrfHash)
        .first();
      return r === null ? { kind: "invalid-request" } : { kind: "cancelled" };
    } catch {
      return { kind: "unavailable" };
    }
  }
  async complete(
    i: Parameters<GeneralLogoutUnitOfWork["complete"]>[0],
  ): Promise<LogoutObservation> {
    try {
      const results = await this.batch([
        this.db
          .prepare(
            `UPDATE general_logout_operation SET completed_at_ms=COALESCE(completed_at_ms,${clock}) WHERE operation_id=?2 AND rp_proof_hash=?3 AND client_id=?4 AND ended_at_ms IS NOT NULL AND ${clock}>=ended_at_ms AND ${clock}<retain_until_ms AND NOT EXISTS(SELECT 1 FROM general_session s WHERE s.token_hash=general_logout_operation.target_hash)`,
          )
          .bind(this.nowOverride, i.id, i.rpProofHash, i.clientId),
        this.query("operation_id", i.id),
      ]);
      return this.observe(results[1]?.results[0] ?? null);
    } catch {
      return { kind: "unavailable" };
    }
  }
}
