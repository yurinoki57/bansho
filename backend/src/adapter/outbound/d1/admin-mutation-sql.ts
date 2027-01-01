import { AUTH_POLICY } from "../../../domain/auth-state";
import { ADMIN_ACTION_LIFETIME } from "../../../domain/admin-action-token";
import { activeAdminSessionSql } from "./admin-action-repository";
// s・a・clockは各固定batch内の最新行と時刻。Domainの管理セッション・更新トークン規則に対応する。
export const adminMutationAuthorizationCases = `      WHEN s.token_hash IS NULL OR NOT EXISTS (SELECT 1 FROM admin_account WHERE internal_id=s.admin_id) THEN 'NOT_AUTHENTICATED'
      WHEN clock.now < s.created_at_ms OR clock.now < s.last_used_at_ms THEN 'AUTH_UNAVAILABLE'
      WHEN clock.now >= s.absolute_expires_at_ms OR clock.now >= s.last_used_at_ms + ${String(AUTH_POLICY.sessionIdle)} THEN 'SESSION_EXPIRED'
      WHEN NOT (${activeAdminSessionSql("clock.now")}) THEN 'AUTH_UNAVAILABLE'
      WHEN a.token_hash IS NULL THEN 'INVALID_REQUEST'
      WHEN clock.now < a.created_at_ms THEN 'AUTH_UNAVAILABLE'
      WHEN a.expires_at_ms <> a.created_at_ms + ${String(ADMIN_ACTION_LIFETIME)} THEN 'AUTH_UNAVAILABLE'
      WHEN clock.now >= a.expires_at_ms THEN 'INVALID_REQUEST'
`;
