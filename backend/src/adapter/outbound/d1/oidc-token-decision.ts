import { GENERAL_SESSION_POLICY } from "../../../domain/general-session";
/** client/callback/PKCEが一致した再送だけを失効させ、署名前の観測から5秒超の確定を拒否する。 */
export const INSERT_OIDC_TOKEN_DECISION = `INSERT INTO oidc_token_decision(operation_id,outcome,code_hash,token_hash,session_id,general_user_id,client_id,audience,scope,now_ms,expires_at_ms)
 WITH clock AS(SELECT COALESCE(?1,CAST(unixepoch('subsec')*1000 AS INTEGER)) AS now), context AS(
 SELECT clock.now,c.*,s.general_user_id,s.browser_id,s.created_at_ms AS parent_created,s.absolute_expires_at_ms,s.last_used_at_ms,g.internal_id AS user_exists,g.suspended,ag.grant_id AS current_grant
 FROM clock LEFT JOIN oidc_authorization_code c ON c.code_hash=?3 LEFT JOIN general_session s ON s.internal_id=c.session_id LEFT JOIN general_user g ON g.internal_id=s.general_user_id LEFT JOIN app_grant ag ON ag.general_user_id=s.general_user_id AND ag.client_id=c.client_id),judgment AS(
 SELECT *,CASE
  WHEN now<created_at_ms OR now<consumed_at_ms THEN 'UNAVAILABLE'
  WHEN code_hash IS NULL OR client_id IS NOT ?4 OR redirect_uri IS NOT ?5 OR challenge IS NOT ?6 OR audience IS NOT ?7 OR registration_hash IS NOT ?15 THEN 'INVALID'
  WHEN consumed_at_ms IS NOT NULL THEN 'REPLAY'
  WHEN EXISTS(SELECT 1 FROM rp_session rp WHERE rp.browser_id=context.browser_id AND rp.client_id=context.client_id AND rp.registration_hash=context.registration_hash AND (context.created_at_ms<rp.started_ms OR now<rp.used_ms OR now>=rp.used_ms+rp.idle_ms OR now>=rp.absolute_ms)) THEN 'INVALID'
  WHEN suspended<>0 OR grant_id IS NULL OR grant_id IS NOT current_grant THEN 'INVALID'
  WHEN now<parent_created OR now<last_used_at_ms OR now<?8 THEN 'UNAVAILABLE'
  WHEN now-?8>5000 THEN 'UNAVAILABLE'
  WHEN session_id IS NULL OR general_user_id IS NULL OR user_exists IS NULL OR now>=expires_at_ms OR now>=absolute_expires_at_ms OR now>=last_used_at_ms+${String(GENERAL_SESSION_POLICY.idle)} OR retain_until_ms IS NOT absolute_expires_at_ms OR CAST((absolute_expires_at_ms-now)/1000 AS INTEGER)<=0 THEN 'INVALID'
  WHEN nonce IS NOT json_extract(?14,'$.nonce') OR scope IS NOT json_extract(?14,'$.scope') OR expires_at_ms IS NOT json_extract(?14,'$.expiresAt') OR authorization_request_id IS NOT json_extract(?14,'$.authorizationRequestId') THEN 'UNAVAILABLE'
  WHEN session_id IS NOT ?9 OR general_user_id IS NOT ?10 OR created_at_ms IS NOT ?11 OR ?12 IS NULL OR ?12*1000<=now OR ?13 IS NULL THEN 'UNAVAILABLE'
  ELSE 'SUCCESS' END AS result FROM context)
 SELECT ?2,result,?3,?13,session_id,general_user_id,?4,?7,scope,now,absolute_expires_at_ms FROM judgment`;
