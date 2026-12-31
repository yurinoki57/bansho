import { z } from "zod";
import { GENERAL_SESSION_POLICY } from "../../../domain/general-session";
import type {
  GeneralSessionRepository,
  VerifyGeneralSessionResult,
} from "../../../application/ports/outbound/general-session-repository";
const integer = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const observation = z.object({
  internal_id: z.string(),
  token_hash: z.string(),
  general_user_id: z.string(),
  created_at_ms: integer,
  absolute_expires_at_ms: integer,
  last_used_at_ms: integer,
  now: integer,
  user_exists: z.union([z.literal(0), z.literal(1)]),
});
/** DB時計と条件付きUPDATEで、ユーザー存在・親期限を同時に確認する。 */
export class D1GeneralSessionRepository implements GeneralSessionRepository {
  constructor(
    private readonly db: D1Database,
    private readonly clockOverride: number | null = null,
  ) {}
  async verifyAndTouch(tokenHash: string): Promise<VerifyGeneralSessionResult> {
    try {
      const accepted: unknown = await this.db
        .prepare(
          `
        WITH clock AS (SELECT COALESCE(?1, CAST(unixepoch('subsec') * 1000 AS INTEGER)) AS now)
        UPDATE general_session SET last_used_at_ms = (SELECT now FROM clock)
        WHERE token_hash=?2
        AND EXISTS (SELECT 1 FROM general_user WHERE internal_id=general_session.general_user_id)
        AND created_at_ms <= (SELECT now FROM clock) AND last_used_at_ms <= (SELECT now FROM clock)
        AND absolute_expires_at_ms = created_at_ms + ${String(GENERAL_SESSION_POLICY.lifetime)}
        AND last_used_at_ms >= created_at_ms AND last_used_at_ms < absolute_expires_at_ms
        AND (SELECT now FROM clock) < absolute_expires_at_ms
        AND (SELECT now FROM clock) < last_used_at_ms + ${String(GENERAL_SESSION_POLICY.idle)}
        RETURNING internal_id,token_hash,general_user_id,created_at_ms,absolute_expires_at_ms,last_used_at_ms,
          last_used_at_ms AS now,1 AS user_exists`,
        )
        .bind(this.clockOverride, tokenHash)
        .first();
      if (accepted !== null) {
        return this.observe(accepted, tokenHash, true);
      }
      // 追加SELECTは拒否理由だけを返す。UPDATE不成立から許可へ変更しない。
      const row: unknown = await this.db
        .prepare(
          `
        SELECT internal_id,token_hash,general_user_id,created_at_ms,absolute_expires_at_ms,last_used_at_ms,
        COALESCE(?1, CAST(unixepoch('subsec') * 1000 AS INTEGER)) AS now,
        EXISTS (SELECT 1 FROM general_user WHERE internal_id=general_session.general_user_id) AS user_exists
        FROM general_session WHERE token_hash=?2`,
        )
        .bind(this.clockOverride, tokenHash)
        .first();
      return row === null
        ? { kind: "missing" }
        : this.observe(row, tokenHash, false);
    } catch {
      return { kind: "unavailable" };
    }
  }
  private observe(
    row: unknown,
    expectedHash: string,
    applied: boolean,
  ): VerifyGeneralSessionResult {
    const parsed = observation.safeParse(row);
    if (!parsed.success || parsed.data.token_hash !== expectedHash) {
      return { kind: "unavailable" };
    }
    const value = parsed.data;
    return {
      kind: "observed",
      applied,
      now: value.now,
      userExists: value.user_exists === 1,
      session: {
        id: value.internal_id,
        tokenHash: value.token_hash,
        generalUserId: value.general_user_id,
        createdAt: value.created_at_ms,
        absoluteExpiresAt: value.absolute_expires_at_ms,
        lastUsedAt: value.last_used_at_ms,
      },
    };
  }
}
