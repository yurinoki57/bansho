import { AUTH_POLICY } from "../../../domain/auth-state";
import { z } from "zod";
import type {
  AdminSessionRepository,
  VerifyAdminSessionResult,
} from "../../../application/ports/outbound/admin-session-repository";

const integer = z.number().int().nonnegative();
const observedSession = z.object({
  token_hash: z.string(),
  admin_id: z.string(),
  created_at_ms: integer,
  absolute_expires_at_ms: integer,
  last_used_at_ms: integer,
  now: integer,
  account_exists: z.union([z.literal(0), z.literal(1)]),
});

export class D1AdminSessionRepository implements AdminSessionRepository {
  // Production uses SQLite's clock. A bound override makes exact time boundaries reproducible in adapter tests.
  constructor(
    private readonly db: D1Database,
    private readonly clockOverride: number | null = null,
  ) {}
  async verifyAndTouch(tokenHash: string): Promise<VerifyAdminSessionResult> {
    try {
      const accepted: unknown = await this.db
        .prepare(
          `
        WITH clock AS (SELECT COALESCE(?1, CAST(unixepoch('subsec') * 1000 AS INTEGER)) AS now)
        UPDATE admin_session SET last_used_at_ms = MAX(last_used_at_ms, (SELECT now FROM clock))
        WHERE token_hash = ?2
        AND EXISTS (SELECT 1 FROM admin_account WHERE internal_id = admin_session.admin_id)
        AND created_at_ms <= (SELECT now FROM clock) AND last_used_at_ms <= (SELECT now FROM clock)
        AND absolute_expires_at_ms = created_at_ms + ${String(AUTH_POLICY.sessionLifetime)}
        AND last_used_at_ms >= created_at_ms AND last_used_at_ms < absolute_expires_at_ms
        AND (SELECT now FROM clock) < absolute_expires_at_ms
        AND (SELECT now FROM clock) < last_used_at_ms + ${String(AUTH_POLICY.sessionIdle)}
        RETURNING token_hash, admin_id, created_at_ms, absolute_expires_at_ms, last_used_at_ms,
          last_used_at_ms AS now, 1 AS account_exists`,
        )
        .bind(this.clockOverride, tokenHash)
        .first();
      if (accepted !== null) {
        return this.observation(accepted, tokenHash, true);
      }
      // This read supplies a refusal reason only; it never turns a failed UPDATE into permission.
      const row: unknown = await this.db
        .prepare(
          `
        SELECT token_hash, admin_id, created_at_ms, absolute_expires_at_ms, last_used_at_ms,
        COALESCE(?, CAST(unixepoch('subsec') * 1000 AS INTEGER)) AS now,
        EXISTS (SELECT 1 FROM admin_account WHERE internal_id = admin_session.admin_id) AS account_exists
        FROM admin_session WHERE token_hash = ?`,
        )
        .bind(this.clockOverride, tokenHash)
        .first();
      if (row === null) {
        return { kind: "missing" };
      }
      return this.observation(row, tokenHash, false);
    } catch {
      return { kind: "unavailable" };
    }
  }
  private observation(
    row: unknown,
    expectedHash: string,
    applied: boolean,
  ): VerifyAdminSessionResult {
    const parsed = observedSession.safeParse(row);
    if (!parsed.success || parsed.data.token_hash !== expectedHash) {
      return { kind: "unavailable" };
    }
    const v = parsed.data;
    return {
      kind: "observed",
      applied,
      now: v.now,
      accountExists: v.account_exists === 1,
      session: {
        tokenHash: v.token_hash,
        adminId: v.admin_id,
        createdAt: v.created_at_ms,
        absoluteExpiresAt: v.absolute_expires_at_ms,
        lastUsedAt: v.last_used_at_ms,
      },
    };
  }
}
