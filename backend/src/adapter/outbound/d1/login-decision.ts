import { AUTH_POLICY } from "../../../domain/auth-state";
// Every statement in the confirmation batch uses this one database decision.
export const INSERT_LOGIN_DECISION = `
INSERT INTO auth_decision
(operation_id, outcome, user_id_normalised, request_hash, count_failure, admin_id, session_hash, blocked_until_ms, decided_at_ms)
WITH input(operation_id, user_id, request_hash, browser_hash, csrf_hash, expected_id, expected_record, matched, session_hash) AS
(VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)),
clock AS (SELECT COALESCE(?, CAST(unixepoch('subsec') * 1000 AS INTEGER)) AS now),
context AS (
 SELECT input.*, clock.now, r.created_at_ms, r.expires_at_ms,
        a.internal_id AS admin_id, a.password_record,
        COALESCE((SELECT blocked_until_ms FROM admin_login_limit WHERE user_id_normalised = input.user_id), 0) AS blocked_until,
        (SELECT COUNT(*) FROM admin_login_failure WHERE user_id_normalised = input.user_id AND failed_at_ms > clock.now - ${String(AUTH_POLICY.failureWindow)} AND failed_at_ms <= clock.now) AS failures
 FROM input CROSS JOIN clock
 LEFT JOIN admin_login_request r ON r.request_hash = input.request_hash AND r.browser_hash = input.browser_hash AND r.csrf_hash = input.csrf_hash
 LEFT JOIN admin_account a ON a.user_id_normalised = input.user_id
),
judgment AS (
 SELECT *, CASE
 WHEN created_at_ms IS NOT NULL AND now < created_at_ms THEN 'AUTH_UNAVAILABLE'
 WHEN created_at_ms IS NULL OR expires_at_ms <= now THEN 'INVALID_REQUEST'
 WHEN blocked_until > now THEN 'LOGIN_LIMITED'
 WHEN admin_id IS NOT expected_id OR password_record IS NOT expected_record THEN 'AUTH_UNAVAILABLE'
 WHEN matched = 1 AND admin_id IS NOT NULL THEN 'SUCCESS'
 ELSE 'CREDENTIAL_FAILURE' END AS provisional
 FROM context
)
SELECT operation_id,
 CASE WHEN provisional = 'CREDENTIAL_FAILURE' THEN CASE WHEN failures >= ${String(AUTH_POLICY.failureThreshold - 1)} THEN 'LOGIN_LIMITED' ELSE 'INVALID_CREDENTIALS' END ELSE provisional END,
 user_id, request_hash, CASE WHEN provisional = 'CREDENTIAL_FAILURE' THEN 1 ELSE 0 END,
 admin_id, session_hash,
 CASE WHEN provisional = 'CREDENTIAL_FAILURE' AND failures >= ${String(AUTH_POLICY.failureThreshold - 1)} THEN now + ${String(AUTH_POLICY.blockDuration)} ELSE blocked_until END,
 now FROM judgment`;
