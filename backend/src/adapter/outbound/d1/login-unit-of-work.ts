import { AUTH_POLICY } from "../../../domain/auth-state";
import { z } from "zod";
import type {
  LoginUnitOfWork,
  LoginProof,
  LoginSnapshot,
  ConfirmLoginInput,
  ConfirmLoginResult,
} from "../../../application/ports/outbound/login-unit-of-work";
import { INSERT_LOGIN_DECISION } from "./login-decision";

const integer = z.number().int().nonnegative();
const snapshotSchema = z.object({
  now: integer,
  request_hash: z.string().nullable(),
  browser_hash: z.string().nullable(),
  csrf_hash: z.string().nullable(),
  created_at_ms: integer.nullable(),
  expires_at_ms: integer.nullable(),
  internal_id: z.uuid().nullable(),
  password_record: z.string().nullable(),
  blocked_until: integer,
  failed_at: z.string(),
});
const decisionSchema = z.object({
  outcome: z.enum([
    "INVALID_REQUEST",
    "LOGIN_LIMITED",
    "INVALID_CREDENTIALS",
    "SUCCESS",
    "AUTH_UNAVAILABLE",
  ]),
  blocked_until_ms: integer,
  decided_at_ms: integer,
});

export class D1LoginUnitOfWork implements LoginUnitOfWork {
  constructor(
    private readonly db: D1Database,
    private readonly batch: (
      statements: D1PreparedStatement[],
    ) => Promise<readonly D1Result[]> = (statements) => db.batch(statements),
    private readonly clockOverride: number | null = null,
  ) {}
  async inspect(proof: LoginProof): Promise<LoginSnapshot> {
    try {
      const row: unknown = await this.db
        .prepare(
          `
        WITH clock AS (SELECT COALESCE(?, CAST(unixepoch('subsec') * 1000 AS INTEGER)) AS now)
        SELECT now, r.request_hash,r.browser_hash,r.csrf_hash,r.created_at_ms, r.expires_at_ms, a.internal_id, a.password_record,
        COALESCE((SELECT blocked_until_ms FROM admin_login_limit WHERE user_id_normalised = ?), 0) AS blocked_until,
        (SELECT json_group_array(failed_at_ms) FROM admin_login_failure WHERE user_id_normalised = ? AND failed_at_ms > clock.now - ${String(AUTH_POLICY.failureWindow)} AND failed_at_ms <= clock.now) AS failed_at
        FROM clock LEFT JOIN admin_login_request r ON r.request_hash = ? AND r.browser_hash = ? AND r.csrf_hash = ?
        LEFT JOIN admin_account a ON a.user_id_normalised = ?`,
        )
        .bind(
          this.clockOverride,
          proof.userIdNormalised,
          proof.userIdNormalised,
          proof.requestHash,
          proof.browserHash,
          proof.csrfHash,
          proof.userIdNormalised,
        )
        .first();
      const parsed = snapshotSchema.safeParse(row);
      if (!parsed.success) {
        return { kind: "unavailable" };
      }
      const value = parsed.data;
      const failedAt = z.array(integer).safeParse(JSON.parse(value.failed_at));
      if (
        !failedAt.success ||
        (value.internal_id === null) !== (value.password_record === null) ||
        (value.created_at_ms === null) !== (value.expires_at_ms === null)
      ) {
        return { kind: "unavailable" };
      }
      return {
        kind: "ready",
        now: value.now,
        request:
          value.created_at_ms === null ||
          value.expires_at_ms === null ||
          value.request_hash === null ||
          value.browser_hash === null ||
          value.csrf_hash === null
            ? undefined
            : {
                requestHash: value.request_hash,
                browserHash: value.browser_hash,
                csrfHash: value.csrf_hash,
                createdAt: value.created_at_ms,
                expiresAt: value.expires_at_ms,
              },
        failedAt: failedAt.data,
        blockedUntil: value.blocked_until,
        credential:
          value.internal_id === null || value.password_record === null
            ? undefined
            : { internalId: value.internal_id, record: value.password_record },
      };
    } catch {
      return { kind: "unavailable" };
    }
  }
  async confirm(input: ConfirmLoginInput): Promise<ConfirmLoginResult> {
    const statement = (sql: string): D1PreparedStatement =>
      this.db.prepare(sql).bind(input.operationId);
    try {
      const results = await this.batch([
        this.db
          .prepare(INSERT_LOGIN_DECISION)
          .bind(
            input.operationId,
            input.proof.userIdNormalised,
            input.proof.requestHash,
            input.proof.browserHash,
            input.proof.csrfHash,
            input.credential?.internalId ?? null,
            input.credential?.record ?? null,
            input.matched ? 1 : 0,
            input.sessionHash,
            this.clockOverride,
          ),
        statement(`INSERT INTO admin_session (token_hash, admin_id, created_at_ms, absolute_expires_at_ms, last_used_at_ms)
          SELECT session_hash, admin_id, decided_at_ms, decided_at_ms + ${String(AUTH_POLICY.sessionLifetime)}, decided_at_ms FROM auth_decision WHERE operation_id = ? AND outcome = 'SUCCESS'`),
        statement(
          `DELETE FROM admin_login_request WHERE request_hash IN (SELECT request_hash FROM auth_decision WHERE operation_id = ? AND outcome = 'SUCCESS')`,
        ),
        statement(
          `DELETE FROM admin_login_failure WHERE user_id_normalised IN (SELECT user_id_normalised FROM auth_decision WHERE operation_id = ? AND outcome = 'SUCCESS')`,
        ),
        statement(
          `DELETE FROM admin_login_limit WHERE user_id_normalised IN (SELECT user_id_normalised FROM auth_decision WHERE operation_id = ? AND outcome = 'SUCCESS')`,
        ),
        statement(
          `INSERT INTO admin_login_failure (operation_id, user_id_normalised, failed_at_ms) SELECT operation_id, user_id_normalised, decided_at_ms FROM auth_decision WHERE operation_id = ? AND count_failure = 1`,
        ),
        statement(`INSERT INTO admin_login_limit (user_id_normalised, blocked_until_ms)
          SELECT user_id_normalised, blocked_until_ms FROM auth_decision WHERE operation_id = ? AND outcome = 'LOGIN_LIMITED' AND count_failure = 1
          ON CONFLICT(user_id_normalised) DO UPDATE SET blocked_until_ms = excluded.blocked_until_ms`),
        statement(
          `SELECT outcome, blocked_until_ms, decided_at_ms FROM auth_decision WHERE operation_id = ?`,
        ),
        statement(`DELETE FROM auth_decision WHERE operation_id = ?`),
      ]);
      const value = decisionSchema.safeParse(results[7]?.results[0]);
      if (!value.success) {
        return { kind: "unavailable" };
      }
      switch (value.data.outcome) {
        case "SUCCESS":
          return { kind: "confirmed" };
        case "INVALID_REQUEST":
          return { kind: "invalid-request" };
        case "INVALID_CREDENTIALS":
          return { kind: "invalid-credentials" };
        case "AUTH_UNAVAILABLE":
          return { kind: "unavailable" };
        case "LOGIN_LIMITED":
          return {
            kind: "limited",
            retryAfter: Math.max(
              1,
              Math.ceil(
                (value.data.blocked_until_ms - value.data.decided_at_ms) / 1000,
              ),
            ),
          };
      }
    } catch {
      // Includes a lost batch response: never repeat a login batch or issue a cookie.
      return { kind: "unavailable" };
    }
  }
}
