import { GENERAL_LOGIN_POLICY as P } from "../../../domain/general-login";
/** 一つのDB判断行へ全書込みを結び付け、0件更新をrollbackと誤解しない。 */
export const INSERT_GENERAL_LOGIN_DECISION = `
INSERT INTO general_login_decision
(operation_id,outcome,user_id_normalised,request_hash,authorization_request_id,count_failure,general_user_id,session_id,session_hash,blocked_until_ms,decided_at_ms)
WITH input(operation_id,user_id,request_hash,browser_hash,csrf_hash,expected_id,expected_record,matched,session_id,session_hash) AS
(VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)),
clock AS (SELECT COALESCE(?11,CAST(unixepoch('subsec')*1000 AS INTEGER)) AS now),
context AS (
 SELECT input.*,clock.now,r.created_at_ms,r.expires_at_ms,r.consumed_at_ms,r.revoked_at_ms,r.authorization_request_id,
 g.internal_id AS general_user_id,g.password_record,g.version,g.suspended,
 COALESCE((SELECT blocked_until_ms FROM general_login_limit WHERE user_id_normalised=input.user_id),0) AS blocked_until,
 (SELECT MAX(failed_at_ms) FROM general_login_failure WHERE user_id_normalised=input.user_id) AS last_failure,
 (SELECT COUNT(*) FROM general_login_failure WHERE user_id_normalised=input.user_id AND failed_at_ms>clock.now-${String(P.failureWindow)} AND failed_at_ms<=clock.now) AS failures
 FROM input CROSS JOIN clock
 LEFT JOIN general_login_request r ON r.request_hash=input.request_hash AND r.browser_hash=input.browser_hash AND r.csrf_hash=input.csrf_hash
 LEFT JOIN general_user g ON g.user_id_normalised=input.user_id
), judgment AS (
 SELECT *,CASE
 WHEN now<0 OR (created_at_ms IS NOT NULL AND now<created_at_ms) OR now<consumed_at_ms OR now<revoked_at_ms THEN 'AUTH_UNAVAILABLE'
 WHEN created_at_ms IS NULL OR expires_at_ms<=now OR consumed_at_ms IS NOT NULL OR revoked_at_ms IS NOT NULL THEN 'INVALID_REQUEST'
 WHEN now<last_failure OR blocked_until-${String(P.blockDuration)}>now THEN 'AUTH_UNAVAILABLE'
 WHEN blocked_until>now THEN 'LOGIN_LIMITED'
 WHEN general_user_id IS NOT expected_id OR password_record IS NOT expected_record THEN 'AUTH_UNAVAILABLE'
 WHEN suspended=1 THEN 'CREDENTIAL_FAILURE'
 WHEN version IS NOT ?12 THEN 'AUTH_UNAVAILABLE'
 WHEN matched=1 AND (session_id IS NULL OR session_hash IS NULL) THEN 'AUTH_UNAVAILABLE'
 WHEN matched=1 AND general_user_id IS NOT NULL THEN 'SUCCESS'
 ELSE 'CREDENTIAL_FAILURE' END AS provisional FROM context
)
SELECT operation_id,
 CASE WHEN provisional='CREDENTIAL_FAILURE' THEN CASE WHEN failures>=${String(P.failureThreshold - 1)} THEN 'LOGIN_LIMITED' ELSE 'INVALID_CREDENTIALS' END ELSE provisional END,
 user_id,request_hash,authorization_request_id,CASE WHEN provisional='CREDENTIAL_FAILURE' THEN 1 ELSE 0 END,
 general_user_id,session_id,session_hash,
 CASE WHEN provisional='CREDENTIAL_FAILURE' AND failures>=${String(P.failureThreshold - 1)} THEN now+${String(P.blockDuration)} ELSE blocked_until END,
 now FROM judgment`;
