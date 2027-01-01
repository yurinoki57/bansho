import { AUTH_POLICY } from "../../../domain/auth-state";
import { z } from "zod";
import type {
  AdminLoginRequestRepository,
  NewLoginRequest,
  SaveLoginRequestResult,
} from "../../../application/ports/outbound/admin-login-request-repository";
const savedRequest = z
  .object({ browser_hash: z.string().regex(/^[0-9a-f]{64}(?![\s\S])/u) })
  .strict();
export class D1AdminLoginRequestRepository implements AdminLoginRequestRepository {
  constructor(private readonly db: D1Database) {}
  async save(input: NewLoginRequest): Promise<SaveLoginRequestResult> {
    try {
      const row: unknown = await this.db
        .prepare(
          `
        INSERT INTO admin_login_request (request_hash, browser_hash, csrf_hash, created_at_ms, expires_at_ms)
        WITH clock AS (SELECT CAST(unixepoch('subsec') * 1000 AS INTEGER) AS now)
        SELECT ?1, CASE WHEN EXISTS (SELECT 1 FROM admin_login_request WHERE browser_hash = ?2 AND created_at_ms <= now AND expires_at_ms > now) THEN ?2 ELSE ?3 END,
        ?4, now, now + ${String(AUTH_POLICY.requestLifetime)} FROM clock RETURNING browser_hash`,
        )
        .bind(
          input.requestHash,
          input.existingBrowserHash ?? null,
          input.newBrowserHash,
          input.csrfHash,
        )
        .first();
      const parsed = savedRequest.safeParse(row);
      return parsed.success
        ? { kind: "saved", browserHash: parsed.data.browser_hash }
        : { kind: "unavailable" };
    } catch {
      return { kind: "unavailable" };
    }
  }
}
