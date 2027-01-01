import { z } from "zod";
import { AUTH_POLICY } from "../../../domain/auth-state";
import { ADMIN_ACTION_LIFETIME } from "../../../domain/admin-action-token";
import type {
  AdminActionRepository,
  ObserveAdminActionResult,
} from "../../../application/ports/outbound/admin-action-repository";
const integer = z.number().int().nonnegative();
const rowSchema = z.object({
  token_hash: z.string(),
  admin_id: z.string(),
  created_at_ms: integer,
  absolute_expires_at_ms: integer,
  last_used_at_ms: integer,
  now: integer,
  account_exists: z.union([z.literal(0), z.literal(1)]),
  action_hash: z.string().nullable(),
  session_hash: z.string().nullable(),
  action_created: integer.nullable(),
  action_expires: integer.nullable(),
});
// DomainのAdminSession.statusと同じ境界を、DB確定時の最新状態へ適用する。
export const activeAdminSessionSql = (now: string): string => `
  EXISTS (SELECT 1 FROM admin_account WHERE internal_id = s.admin_id)
  AND s.created_at_ms <= ${now} AND s.last_used_at_ms <= ${now}
  AND s.absolute_expires_at_ms = s.created_at_ms + ${String(AUTH_POLICY.sessionLifetime)}
  AND s.last_used_at_ms >= s.created_at_ms AND s.last_used_at_ms < s.absolute_expires_at_ms
  AND ${now} < s.absolute_expires_at_ms AND ${now} < s.last_used_at_ms + ${String(AUTH_POLICY.sessionIdle)}`;
export class D1AdminActionRepository implements AdminActionRepository {
  constructor(
    private readonly db: D1Database,
    private readonly clockOverride: number | null = null,
  ) {}
  private observationStatement(
    sessionHash: string,
    actionHash?: string,
  ): D1PreparedStatement {
    return this.db
      .prepare(
        `SELECT s.*, COALESCE(?1, CAST(unixepoch('subsec') * 1000 AS INTEGER)) AS now,
      EXISTS (SELECT 1 FROM admin_account WHERE internal_id = s.admin_id) AS account_exists,
      a.token_hash AS action_hash, a.session_hash, a.created_at_ms AS action_created, a.expires_at_ms AS action_expires
      FROM admin_session s LEFT JOIN admin_action_token a ON a.token_hash = ?3 AND a.session_hash = s.token_hash
      WHERE s.token_hash = ?2`,
      )
      .bind(this.clockOverride, sessionHash, actionHash ?? null);
  }
  private parse(row: unknown): ObserveAdminActionResult {
    if (row === null) {
      return { kind: "missing" };
    }
    const parsed = rowSchema.safeParse(row);
    if (!parsed.success) {
      return { kind: "unavailable" };
    }
    const v = parsed.data;
    if (
      (v.action_hash === null) !== (v.session_hash === null) ||
      (v.action_hash === null) !== (v.action_created === null) ||
      (v.action_hash === null) !== (v.action_expires === null)
    ) {
      return { kind: "unavailable" };
    }
    return {
      kind: "observed",
      now: v.now,
      accountExists: v.account_exists === 1,
      session: {
        tokenHash: v.token_hash,
        adminId: v.admin_id,
        createdAt: v.created_at_ms,
        absoluteExpiresAt: v.absolute_expires_at_ms,
        lastUsedAt: v.last_used_at_ms,
      },
      action:
        v.action_hash === null ||
        v.session_hash === null ||
        v.action_created === null ||
        v.action_expires === null
          ? undefined
          : {
              tokenHash: v.action_hash,
              sessionHash: v.session_hash,
              createdAt: v.action_created,
              expiresAt: v.action_expires,
            },
    };
  }
  async observe(
    sessionHash: string,
    tokenHash?: string,
  ): Promise<ObserveAdminActionResult> {
    try {
      return this.parse(
        await this.observationStatement(sessionHash, tokenHash).first(),
      );
    } catch {
      return { kind: "unavailable" };
    }
  }
  async issue(
    sessionHash: string,
    tokenHash: string,
  ): Promise<ObserveAdminActionResult> {
    try {
      const results = await this.db.batch([
        this.db
          .prepare(
            `INSERT INTO admin_action_token (token_hash,session_hash,created_at_ms,expires_at_ms)
          WITH clock AS (SELECT COALESCE(?1, CAST(unixepoch('subsec') * 1000 AS INTEGER)) AS now)
          SELECT ?3,s.token_hash,clock.now,clock.now + ${String(ADMIN_ACTION_LIFETIME)} FROM admin_session s, clock
          WHERE s.token_hash = ?2 AND ${activeAdminSessionSql("clock.now")}`,
          )
          .bind(this.clockOverride, sessionHash, tokenHash),
        this.db
          .prepare(
            `UPDATE admin_session SET last_used_at_ms = (SELECT created_at_ms FROM admin_action_token WHERE token_hash = ?2)
          WHERE token_hash = ?1 AND EXISTS (SELECT 1 FROM admin_action_token WHERE token_hash = ?2 AND session_hash = ?1)`,
          )
          .bind(sessionHash, tokenHash),
        this.observationStatement(sessionHash, tokenHash),
      ]);
      return this.parse(results[2]?.results[0] ?? null);
    } catch {
      return { kind: "unavailable" };
    }
  }
}
