import { GENERAL_SESSION_POLICY } from "../../../domain/general-session";
import type {
  IndividualLogoutStore,
  LogoutProof,
  LogoutState,
} from "../../../application/ports/outbound/individual-logout";
const clock = "CAST(unixepoch('subsec')*1000 AS INTEGER)";
const matches =
  "operation_id=?1 AND client_id=?2 AND registration_hash=?3 AND proof_hash=?4";
const read = `SELECT CASE WHEN ended_at_ms>${clock} THEN 'unavailable' WHEN retain_until_ms>${clock} THEN 'ended' ELSE 'unknown' END AS state FROM individual_logout_result WHERE ${matches}`;
function values(p: LogoutProof): string[] {
  return [p.operationId, p.clientId, p.registrationHash, p.proofHash];
}
function decode(row: unknown): LogoutState {
  if (row === null) {
    return "unknown";
  }
  if (
    row &&
    typeof row === "object" &&
    "state" in row &&
    (row.state === "ended" || row.state === "unknown")
  ) {
    return row.state;
  }
  return "temporarily_unavailable";
}
/** 確定結果を親の連鎖削除から分離し、重複時には別の発行記録を探さない。 */
export class D1IndividualLogoutStore implements IndividualLogoutStore {
  constructor(
    private readonly db: D1Database,
    private readonly scope: "session" | "individual" = "individual",
  ) {}
  // コロンは登録client_idに使えない。旧経路の終了記録が全体終了の証明になることを防ぐ。
  private key(p: LogoutProof): string[] {
    return values(
      this.scope === "session"
        ? { ...p, clientId: "session:" + p.clientId }
        : p,
    );
  }
  async status(p: LogoutProof): Promise<LogoutState> {
    try {
      return decode(
        await this.db
          .prepare(read)
          .bind(...this.key(p))
          .first(),
      );
    } catch {
      return "temporarily_unavailable";
    }
  }
  async end(
    p: Parameters<IndividualLogoutStore["end"]>[0],
  ): Promise<LogoutState> {
    if (this.scope === "session") {
      return this.endSession(p);
    }
    const args = [...values(p), p.tokenHash, p.audience];
    try {
      const result = await this.db.batch([
        this.db
          .prepare(
            `UPDATE oidc_access_token SET revoked_at_ms=${clock}
 WHERE token_hash=?5 AND client_id=?2 AND registration_hash=?3 AND audience=?6 AND revoked_at_ms IS NULL
 AND NOT EXISTS(SELECT 1 FROM individual_logout_result WHERE operation_id=?1)`,
          )
          .bind(...args),
        this.db
          .prepare(
            `INSERT INTO individual_logout_result(operation_id,client_id,registration_hash,proof_hash,token_hash,ended_at_ms,retain_until_ms)
 SELECT ?1,?2,?3,?4,?5,CASE WHEN revoked_at_ms<=${clock} THEN ${clock} ELSE -1 END,${clock}+86400000 FROM oidc_access_token
 WHERE token_hash=?5 AND client_id=?2 AND registration_hash=?3 AND audience=?6 AND revoked_at_ms IS NOT NULL
 ON CONFLICT(operation_id) DO NOTHING`,
          )
          .bind(...args),
        this.db
          .prepare(read + " AND token_hash=?5")
          .bind(...values(p), p.tokenHash),
      ]);
      const last = result[2];
      if (!last?.success) {
        return "temporarily_unavailable";
      }
      return decode(last.results[0] ?? null);
    } catch {
      return "temporarily_unavailable";
    }
  }
  private async endSession(
    p: Parameters<IndividualLogoutStore["end"]>[0],
  ): Promise<LogoutState> {
    const args = [...this.key(p), p.tokenHash];
    try {
      const result = await this.db.batch([
        this.db
          .prepare(
            `INSERT INTO individual_logout_result(operation_id,client_id,registration_hash,proof_hash,token_hash,ended_at_ms,retain_until_ms)
 SELECT ?1,?2,?3,?4,?5,${clock},${clock}+86400000 FROM oidc_access_token a
 JOIN general_session s ON s.internal_id=a.session_id
 JOIN general_user u ON u.internal_id=s.general_user_id AND u.suspended=0
 JOIN app_grant g ON g.general_user_id=u.internal_id AND g.grant_id=a.grant_id AND g.client_id=a.client_id
 WHERE a.token_hash=?5 AND a.client_id=?6 AND a.audience=?7 AND a.registration_hash=?3 AND a.revoked_at_ms IS NULL
 AND a.created_at_ms<=${clock} AND ${clock}<a.expires_at_ms AND s.created_at_ms<=${clock}
 AND s.last_used_at_ms<=${clock} AND ${clock}<s.absolute_expires_at_ms AND ${clock}<s.last_used_at_ms+${String(GENERAL_SESSION_POLICY.idle)}
 ON CONFLICT(operation_id) DO NOTHING`,
          )
          .bind(...args, p.clientId, p.audience),
        this.db
          .prepare(
            `DELETE FROM browser_login WHERE id=(SELECT browser_id FROM general_session s JOIN oidc_access_token a ON a.session_id=s.internal_id WHERE a.token_hash=?5)
 AND changes()=1 AND EXISTS(SELECT 1 FROM individual_logout_result WHERE ${matches} AND token_hash=?5)`,
          )
          .bind(...args),
        this.db
          .prepare(
            `UPDATE individual_logout_result SET ended_at_ms=-1 WHERE ${matches} AND token_hash=?5 AND EXISTS(SELECT 1 FROM oidc_access_token WHERE token_hash=?5)`,
          )
          .bind(...args),
        this.db.prepare(read + " AND token_hash=?5").bind(...args),
      ]);
      const last = result[3];
      return last?.success
        ? decode(last.results[0] ?? null)
        : "temporarily_unavailable";
    } catch {
      return "temporarily_unavailable";
    }
  }
}
