import { z } from "zod";
import { GENERAL_LOGIN_POLICY as P } from "../../../domain/general-login";
import { GENERAL_SESSION_POLICY } from "../../../domain/general-session";
import type {
  GeneralLoginUnitOfWork,
  GeneralLoginStorageProof,
  GeneralLoginSnapshot,
  ConfirmGeneralLoginInput,
  ConfirmGeneralLoginResult,
} from "../../../application/ports/outbound/general-login-unit-of-work";
import { INSERT_GENERAL_LOGIN_DECISION } from "./general-login-decision";
const integer = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const snapshotSchema = z.object({
  now: integer,
  request_hash: z.string().nullable(),
  browser_hash: z.string().nullable(),
  csrf_hash: z.string().nullable(),
  authorization_request_id: z.string().nullable(),
  authorization_expires_at_ms: integer.nullable(),
  created_at_ms: integer.nullable(),
  expires_at_ms: integer.nullable(),
  consumed_at_ms: integer.nullable(),
  revoked_at_ms: integer.nullable(),
  internal_id: z.string().nullable(),
  password_record: z.string().nullable(),
  version: z.number().int().positive().nullable(),
  blocked_until: integer,
  failed_at: z.string(),
});
const decisionSchema = z.object({
  request_expired: z.union([z.literal(0), z.literal(1)]),
  outcome: z.enum([
    "INVALID_REQUEST",
    "LOGIN_LIMITED",
    "INVALID_CREDENTIALS",
    "SUCCESS",
    "AUTH_UNAVAILABLE",
  ]),
  blocked_until_ms: integer,
  decided_at_ms: integer,
  authorization_request_id: z.string().nullable(),
  internal_id: z.string().nullable(),
  general_user_id: z.string().nullable(),
  created_at_ms: integer.nullable(),
  absolute_expires_at_ms: integer.nullable(),
  last_used_at_ms: integer.nullable(),
});
/** 一般ログイン専用の再検証・要求消費・セッション発行・計数を一つのD1 batchで確定する。 */
export class D1GeneralLoginUnitOfWork implements GeneralLoginUnitOfWork {
  constructor(
    private readonly db: D1Database,
    private readonly batch: (
      statements: D1PreparedStatement[],
    ) => Promise<readonly D1Result[]> = (statements) => db.batch(statements),
    private readonly clockOverride: number | null = null,
  ) {}
  async inspect(
    proof: GeneralLoginStorageProof,
  ): Promise<GeneralLoginSnapshot> {
    try {
      const row: unknown = await this.db
        .prepare(
          `
        WITH clock AS (SELECT COALESCE(?1,CAST(unixepoch('subsec')*1000 AS INTEGER)) AS now)
        SELECT clock.now,r.request_hash,r.browser_hash,r.csrf_hash,r.authorization_request_id,r.authorization_expires_at_ms,
        r.created_at_ms,r.expires_at_ms,r.consumed_at_ms,r.revoked_at_ms,g.internal_id,g.password_record,g.version,
        COALESCE((SELECT blocked_until_ms FROM general_login_limit WHERE user_id_normalised=?2),0) AS blocked_until,
        (SELECT json_group_array(failed_at_ms) FROM general_login_failure WHERE user_id_normalised=?2 AND failed_at_ms>clock.now-${String(P.failureWindow)}) AS failed_at
        FROM clock LEFT JOIN general_login_request r ON r.request_hash=?3 AND r.browser_hash=?4 AND r.csrf_hash=?5
        LEFT JOIN general_user g ON g.user_id_normalised=?2
      `,
        )
        .bind(
          this.clockOverride,
          proof.userIdNormalised,
          proof.requestHash,
          proof.browserHash,
          proof.csrfHash,
        )
        .first();
      const parsed = snapshotSchema.safeParse(row);
      if (!parsed.success) {
        return { kind: "unavailable" };
      }
      const v = parsed.data;
      const failedAt = z.array(integer).safeParse(JSON.parse(v.failed_at));
      const missingRequest = v.request_hash === null;
      if (
        !failedAt.success ||
        (v.internal_id === null) !== (v.version === null) ||
        (v.internal_id === null) !== (v.password_record === null) ||
        [
          v.browser_hash,
          v.csrf_hash,
          v.authorization_request_id,
          v.authorization_expires_at_ms,
          v.created_at_ms,
          v.expires_at_ms,
        ].some((value) => (value === null) !== missingRequest)
      ) {
        return { kind: "unavailable" };
      }
      return {
        kind: "ready",
        now: v.now,
        request:
          v.request_hash === null ||
          v.browser_hash === null ||
          v.csrf_hash === null ||
          v.authorization_request_id === null ||
          v.authorization_expires_at_ms === null ||
          v.created_at_ms === null ||
          v.expires_at_ms === null
            ? undefined
            : {
                requestHash: v.request_hash,
                browserHash: v.browser_hash,
                csrfHash: v.csrf_hash,
                authorizationRequestId: v.authorization_request_id,
                authorizationExpiresAt: v.authorization_expires_at_ms,
                createdAt: v.created_at_ms,
                expiresAt: v.expires_at_ms,
                consumedAt: v.consumed_at_ms,
                revokedAt: v.revoked_at_ms,
              },
        failedAt: failedAt.data,
        blockedUntil: v.blocked_until,
        credential:
          v.internal_id === null ||
          v.version === null ||
          v.password_record === null
            ? undefined
            : {
                internalId: v.internal_id,
                version: v.version,
                record: v.password_record,
              },
      };
    } catch {
      return { kind: "unavailable" };
    }
  }
  async confirm(
    input: ConfirmGeneralLoginInput,
  ): Promise<ConfirmGeneralLoginResult> {
    const statement = (sql: string): D1PreparedStatement =>
      this.db.prepare(sql).bind(input.operationId);
    try {
      const results = await this.batch([
        this.db
          .prepare(INSERT_GENERAL_LOGIN_DECISION)
          .bind(
            input.operationId,
            input.proof.userIdNormalised,
            input.proof.requestHash,
            input.proof.browserHash,
            input.proof.csrfHash,
            input.credential?.internalId ?? null,
            input.credential?.record ?? null,
            input.matched ? 1 : 0,
            input.session?.id ?? null,
            input.session?.tokenHash ?? null,
            this.clockOverride,
            input.credential?.version ?? null,
          ),
        // 既存Cookieを持つ同一主体だけがグループを引き継ぐ。古いCookieでは再利用できない。
        this.db
          .prepare(
            `DELETE FROM browser_login WHERE token_hash=?2 AND EXISTS(
          SELECT 1 FROM general_login_decision d WHERE d.operation_id=?1 AND d.outcome='SUCCESS'
          AND (d.general_user_id<>browser_login.general_user_id OR d.decided_at_ms>=last_used_at_ms+259200000))`,
          )
          .bind(input.operationId, input.previousSessionHash ?? null),
        this.db
          .prepare(
            `UPDATE general_session SET token_hash=lower(hex(randomblob(32))) WHERE token_hash=?2 AND browser_id IS NOT NULL AND EXISTS(SELECT 1 FROM general_login_decision WHERE operation_id=?1 AND outcome='SUCCESS')`,
          )
          .bind(input.operationId, input.previousSessionHash ?? null),
        this.db
          .prepare(
            `UPDATE browser_login SET (token_hash,authenticated_at_ms,sensitive_used_at_ms,last_used_at_ms)=(SELECT session_hash,decided_at_ms,decided_at_ms,decided_at_ms FROM general_login_decision WHERE operation_id=?1) WHERE token_hash=?2 AND EXISTS(SELECT 1 FROM general_login_decision WHERE operation_id=?1 AND outcome='SUCCESS' AND general_user_id=browser_login.general_user_id AND decided_at_ms>=browser_login.last_used_at_ms)`,
          )
          .bind(input.operationId, input.previousSessionHash ?? null),
        this.db
          .prepare(
            `UPDATE general_login_decision SET count_failure=-1 WHERE operation_id=?1 AND outcome='SUCCESS' AND EXISTS(SELECT 1 FROM browser_login WHERE token_hash=?2)`,
          )
          .bind(input.operationId, input.previousSessionHash ?? null),
        statement(
          `INSERT INTO browser_login SELECT session_id,session_hash,general_user_id,decided_at_ms,decided_at_ms,decided_at_ms FROM general_login_decision d WHERE operation_id=? AND outcome='SUCCESS' AND NOT EXISTS(SELECT 1 FROM browser_login WHERE token_hash=d.session_hash)`,
        ),
        statement(`INSERT INTO general_session(internal_id,token_hash,general_user_id,created_at_ms,absolute_expires_at_ms,last_used_at_ms,browser_id)
          SELECT session_id,session_hash,general_user_id,decided_at_ms,decided_at_ms+${String(GENERAL_SESSION_POLICY.lifetime)},decided_at_ms,(SELECT id FROM browser_login WHERE token_hash=d.session_hash)
          FROM general_login_decision d WHERE operation_id=? AND outcome='SUCCESS'`),
        statement(`UPDATE general_login_request SET consumed_at_ms=(SELECT decided_at_ms FROM general_login_decision WHERE operation_id=?1),
          session_id=(SELECT session_id FROM general_login_decision WHERE operation_id=?1)
          WHERE request_hash=(SELECT request_hash FROM general_login_decision WHERE operation_id=?1 AND outcome='SUCCESS')
          AND consumed_at_ms IS NULL AND revoked_at_ms IS NULL`),
        statement(
          `DELETE FROM general_login_failure WHERE user_id_normalised IN(SELECT user_id_normalised FROM general_login_decision WHERE operation_id=? AND outcome='SUCCESS')`,
        ),
        statement(
          `DELETE FROM general_login_limit WHERE user_id_normalised IN(SELECT user_id_normalised FROM general_login_decision WHERE operation_id=? AND outcome='SUCCESS')`,
        ),
        statement(`INSERT INTO general_login_failure(operation_id,user_id_normalised,failed_at_ms)
          SELECT operation_id,user_id_normalised,decided_at_ms FROM general_login_decision WHERE operation_id=? AND count_failure=1`),
        statement(`INSERT INTO general_login_limit(user_id_normalised,blocked_until_ms)
          SELECT user_id_normalised,blocked_until_ms FROM general_login_decision WHERE operation_id=? AND outcome='LOGIN_LIMITED' AND count_failure=1
          ON CONFLICT(user_id_normalised) DO UPDATE SET blocked_until_ms=excluded.blocked_until_ms`),
        // IGNORE等で重要な書込みが0件になっても成功と扱わず、CHECK制約でbatch全体をrollbackする。
        statement(`UPDATE general_login_decision SET count_failure=-1 WHERE operation_id=?1 AND (
          (outcome='SUCCESS' AND (
            NOT EXISTS(SELECT 1 FROM general_session s JOIN general_login_request r ON r.session_id=s.internal_id
              WHERE s.internal_id=general_login_decision.session_id AND s.token_hash=general_login_decision.session_hash
              AND s.general_user_id=general_login_decision.general_user_id AND s.created_at_ms=general_login_decision.decided_at_ms
              AND r.request_hash=general_login_decision.request_hash AND r.consumed_at_ms=general_login_decision.decided_at_ms AND r.revoked_at_ms IS NULL)
            OR EXISTS(SELECT 1 FROM general_login_failure WHERE user_id_normalised=general_login_decision.user_id_normalised)
            OR EXISTS(SELECT 1 FROM general_login_limit WHERE user_id_normalised=general_login_decision.user_id_normalised)))
          OR (count_failure=1 AND (
            NOT EXISTS(SELECT 1 FROM general_login_failure f WHERE f.operation_id=general_login_decision.operation_id
              AND f.user_id_normalised=general_login_decision.user_id_normalised AND f.failed_at_ms=general_login_decision.decided_at_ms)
            OR (outcome='LOGIN_LIMITED' AND NOT EXISTS(SELECT 1 FROM general_login_limit l WHERE l.user_id_normalised=general_login_decision.user_id_normalised
              AND l.blocked_until_ms=general_login_decision.blocked_until_ms)))))`),
        this.db
          .prepare(
            `SELECT CASE WHEN d.outcome='INVALID_REQUEST' AND EXISTS(SELECT 1 FROM general_login_request r WHERE r.request_hash=d.request_hash AND r.browser_hash=?2 AND r.csrf_hash=?3 AND r.consumed_at_ms IS NULL AND r.revoked_at_ms IS NULL AND d.decided_at_ms>=r.created_at_ms AND d.decided_at_ms>=r.expires_at_ms) THEN 1 ELSE 0 END AS request_expired,d.outcome,d.blocked_until_ms,d.decided_at_ms,d.authorization_request_id,
          s.internal_id,s.general_user_id,s.created_at_ms,s.absolute_expires_at_ms,s.last_used_at_ms
          FROM general_login_decision d LEFT JOIN general_session s ON s.internal_id=d.session_id WHERE d.operation_id=?1`,
          )
          .bind(
            input.operationId,
            input.proof.browserHash,
            input.proof.csrfHash,
          ),
        statement("DELETE FROM general_login_decision WHERE operation_id=?"),
      ]);
      const parsed = decisionSchema.safeParse(results.at(-2)?.results[0]);
      if (!parsed.success) {
        return { kind: "unavailable" };
      }
      const v = parsed.data;
      switch (v.outcome) {
        case "SUCCESS":
          return v.authorization_request_id === null ||
            v.internal_id === null ||
            v.general_user_id === null ||
            v.created_at_ms === null ||
            v.absolute_expires_at_ms === null ||
            v.last_used_at_ms === null
            ? { kind: "unavailable" }
            : {
                kind: "confirmed",
                authorizationRequestId: v.authorization_request_id,
                session: {
                  id: v.internal_id,
                  generalUserId: v.general_user_id,
                  createdAt: v.created_at_ms,
                  absoluteExpiresAt: v.absolute_expires_at_ms,
                  lastUsedAt: v.last_used_at_ms,
                },
              };
        case "INVALID_REQUEST":
          return {
            kind:
              v.request_expired === 1 ? "expired-request" : "invalid-request",
          };
        case "INVALID_CREDENTIALS":
          return { kind: "invalid-credentials" };
        case "AUTH_UNAVAILABLE":
          return { kind: "unavailable" };
        case "LOGIN_LIMITED":
          return {
            kind: "limited",
            retryAfter: Math.max(
              1,
              Math.ceil((v.blocked_until_ms - v.decided_at_ms) / 1000),
            ),
          };
      }
    } catch {
      return { kind: "unavailable" };
    }
  }
}
