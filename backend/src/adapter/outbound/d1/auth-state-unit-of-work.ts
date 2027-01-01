import { GENERAL_LOGIN_POLICY } from "../../../domain/general-login";
import { GENERAL_SESSION_POLICY } from "../../../domain/general-session";
import { AUTH_POLICY } from "../../../domain/auth-state";
import type {
  AuthStateUnitOfWork,
  PruneAuthStateStorageResult,
} from "../../../application/ports/outbound/auth-state-unit-of-work";
export class D1AuthStateUnitOfWork implements AuthStateUnitOfWork {
  constructor(
    private readonly db: D1Database,
    private readonly clockOverride: number | null = null,
  ) {}
  async pruneExpired(
    policy: {
      readonly sessionIdle: number;
      readonly failureWindow: number;
    } = AUTH_POLICY,
  ): Promise<PruneAuthStateStorageResult> {
    const statement = (sql: string, duration?: number): D1PreparedStatement =>
      this.db
        .prepare(sql)
        .bind(
          this.clockOverride,
          ...(duration === undefined ? [] : [duration]),
        );
    try {
      await this.db.batch([
        statement(
          "DELETE FROM password_reset WHERE created_ms<=COALESCE(?,CAST(unixepoch('subsec')*1000 AS INTEGER))-?",
          3600000,
        ),
        statement(
          "DELETE FROM pending_email WHERE expires_ms<=COALESCE(?,CAST(unixepoch('subsec')*1000 AS INTEGER))",
        ),
        statement(
          "DELETE FROM email_dispatch WHERE sent_ms<=COALESCE(?,CAST(unixepoch('subsec')*1000 AS INTEGER))-?",
          3600000,
        ),
        statement(
          "DELETE FROM individual_logout_result WHERE retain_until_ms <= COALESCE(?,CAST(unixepoch('subsec')*1000 AS INTEGER))",
        ),
        statement(
          "DELETE FROM standard_logout_request WHERE expires_at_ms <= COALESCE(?,CAST(unixepoch('subsec')*1000 AS INTEGER))",
        ),
        statement(
          "DELETE FROM admin_logout_decision WHERE now_ms+600000 <= COALESCE(?,CAST(unixepoch('subsec')*1000 AS INTEGER))",
        ),
        statement(
          "DELETE FROM admin_logout_operation WHERE retain_until_ms <= COALESCE(?,CAST(unixepoch('subsec')*1000 AS INTEGER))",
        ),
        statement(
          "DELETE FROM general_logout_decision WHERE now_ms+600000 <= COALESCE(?,CAST(unixepoch('subsec')*1000 AS INTEGER))",
        ),
        statement(
          "DELETE FROM general_logout_operation WHERE retain_until_ms <= COALESCE(?,CAST(unixepoch('subsec')*1000 AS INTEGER))",
        ),
        statement(
          "DELETE FROM oidc_access_token WHERE expires_at_ms <= COALESCE(?, CAST(unixepoch('subsec')*1000 AS INTEGER))",
        ),
        statement(
          "DELETE FROM oidc_token_decision WHERE now_ms+600000 <= COALESCE(?, CAST(unixepoch('subsec')*1000 AS INTEGER))",
        ),
        statement(
          "DELETE FROM oidc_authorization_request WHERE expires_at_ms <= COALESCE(?, CAST(unixepoch('subsec')*1000 AS INTEGER))",
        ),
        statement(
          "DELETE FROM oidc_authorization_code WHERE retain_until_ms <= COALESCE(?, CAST(unixepoch('subsec')*1000 AS INTEGER))",
        ),
        statement(
          "DELETE FROM oidc_authorization_decision WHERE now_ms + 600000 <= COALESCE(?, CAST(unixepoch('subsec')*1000 AS INTEGER))",
        ),
        statement(
          "DELETE FROM general_login_request WHERE expires_at_ms <= COALESCE(?, CAST(unixepoch('subsec')*1000 AS INTEGER))",
        ),
        statement(
          "DELETE FROM general_login_failure WHERE failed_at_ms <= COALESCE(?, CAST(unixepoch('subsec')*1000 AS INTEGER)) - ?",
          GENERAL_LOGIN_POLICY.failureWindow,
        ),
        statement(
          "DELETE FROM general_login_limit WHERE blocked_until_ms <= COALESCE(?, CAST(unixepoch('subsec')*1000 AS INTEGER))",
        ),
        statement(
          "DELETE FROM general_login_decision WHERE decided_at_ms + ?2 <= COALESCE(?1, CAST(unixepoch('subsec')*1000 AS INTEGER))",
          GENERAL_LOGIN_POLICY.requestLifetime,
        ),
        statement(
          `DELETE FROM browser_login WHERE last_used_at_ms+259200000<=COALESCE(?, CAST(unixepoch('subsec') * 1000 AS INTEGER))`,
        ),
        statement(
          `DELETE FROM general_session WHERE NOT EXISTS (SELECT 1 FROM browser_login b WHERE b.id=general_session.browser_id AND b.token_hash=general_session.token_hash) AND (absolute_expires_at_ms <= COALESCE(?1, CAST(unixepoch('subsec') * 1000 AS INTEGER)) OR last_used_at_ms + ?2 <= COALESCE(?1, CAST(unixepoch('subsec') * 1000 AS INTEGER)))`,
          GENERAL_SESSION_POLICY.idle,
        ),
        statement(
          "DELETE FROM admin_action_token WHERE expires_at_ms <= COALESCE(?, CAST(unixepoch('subsec') * 1000 AS INTEGER))",
        ),
        statement(
          `DELETE FROM admin_session WHERE absolute_expires_at_ms <= COALESCE(?1, CAST(unixepoch('subsec') * 1000 AS INTEGER)) OR last_used_at_ms + ?2 <= COALESCE(?1, CAST(unixepoch('subsec') * 1000 AS INTEGER))`,
          policy.sessionIdle,
        ),
        statement(
          "DELETE FROM admin_login_request WHERE expires_at_ms <= COALESCE(?, CAST(unixepoch('subsec') * 1000 AS INTEGER))",
        ),
        statement(
          `DELETE FROM admin_login_failure WHERE failed_at_ms <= COALESCE(?, CAST(unixepoch('subsec') * 1000 AS INTEGER)) - ?2`,
          policy.failureWindow,
        ),
        statement(
          "DELETE FROM admin_login_limit WHERE blocked_until_ms <= COALESCE(?, CAST(unixepoch('subsec') * 1000 AS INTEGER))",
        ),
      ]);
      return { kind: "completed" };
    } catch {
      return { kind: "unavailable" };
    }
  }
}
