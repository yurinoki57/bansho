import { GENERAL_SESSION_POLICY } from "../../../domain/general-session";
import { z } from "zod";
import type {
  OidcAuthorizationUnitOfWork,
  ConfirmAuthorizationResult,
  StoredAuthorizationParameters,
} from "../../../application/ports/outbound/oidc-authorization-unit-of-work";
const safe = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const parametersSchema = z
  .object({
    clientId: z.string(),
    registrationHash: z.string().regex(/^[0-9a-f]{64}$/u),
    audience: z.string(),
    redirectUri: z.string(),
    scope: z.enum(["openid", "openid profile"]),
    responseMode: z.enum(["query", "form_post"]),
    state: z.string().optional(),
    nonce: z.string().optional(),
    challenge: z.string(),
    prompt: z.enum(["none", "login"]).optional(),
    maxAge: safe.optional(),
  })
  .strict();
const rowSchema = z.object({
  outcome: z.enum([
    "LOGIN",
    "CODE",
    "FORM",
    "INVALID",
    "DENIED",
    "LOGIN_REQUIRED",
    "UNAVAILABLE",
  ]),
  now_ms: safe,
  code_expires_at_ms: safe.nullable(),
  request_id: z.string().nullable(),
  parameters_json: z.string().nullable(),
  request_browser_hash: z.string().nullable(),
  request_created_at: safe.nullable(),
  request_expires_at: safe.nullable(),
  reauth_reason: z.enum(["", "expired"]).nullable(),
  decision_browser_hash: z.string(),
  login_request_hash: z.string().nullable(),
  request_session_id: z.string().nullable(),
  code_hash: z.string().nullable(),
  session_id: z.string().nullable(),
  token_hash: z.string().nullable(),
  general_user_id: z.string().nullable(),
  session_created_at: safe.nullable(),
  absolute_expires_at_ms: safe.nullable(),
  last_used_at_ms: safe.nullable(),
  login_hash: z.string().nullable(),
  login_browser_hash: z.string().nullable(),
  csrf_hash: z.string().nullable(),
  authorization_request_id: z.string().nullable(),
  authorization_expires_at_ms: safe.nullable(),
  login_created_at: safe.nullable(),
  login_expires_at: safe.nullable(),
  consumed_at_ms: safe.nullable(),
  revoked_at_ms: safe.nullable(),
  login_session_id: z.string().nullable(),
});
const SELECT_RESULT = `SELECT d.outcome,d.browser_hash AS decision_browser_hash,r.reauth_reason,d.now_ms,d.code_expires_at_ms,r.internal_id AS request_id,r.parameters_json,r.browser_hash AS request_browser_hash,r.created_at_ms AS request_created_at,r.expires_at_ms AS request_expires_at,r.login_request_hash,r.session_id AS request_session_id,r.code_hash,
 s.internal_id AS session_id,s.token_hash,s.general_user_id,s.created_at_ms AS session_created_at,s.absolute_expires_at_ms,s.last_used_at_ms,
 l.request_hash AS login_hash,l.browser_hash AS login_browser_hash,l.csrf_hash,l.authorization_request_id,l.authorization_expires_at_ms,l.created_at_ms AS login_created_at,l.expires_at_ms AS login_expires_at,l.consumed_at_ms,l.revoked_at_ms,l.session_id AS login_session_id
 FROM oidc_authorization_decision d LEFT JOIN oidc_authorization_request r ON r.internal_id=d.authorization_request_id
 LEFT JOIN general_session s ON s.internal_id=d.session_id LEFT JOIN general_login_request l ON l.request_hash=r.login_request_hash WHERE d.operation_id=?`;
function parameters(value: StoredAuthorizationParameters): string {
  return JSON.stringify({ ...value });
}
/** 認可要求・フォーム更新・コード発行を、それぞれ最新D1状態の判断と同じbatchで確定する。 */
export class D1OidcAuthorizationUnitOfWork implements OidcAuthorizationUnitOfWork {
  constructor(
    private readonly db: D1Database,
    private readonly batch: (
      s: D1PreparedStatement[],
    ) => Promise<readonly D1Result[]> = (s) => db.batch(s),
    private readonly clockOverride: number | null = null,
  ) {}
  async begin(
    input: Parameters<OidcAuthorizationUnitOfWork["begin"]>[0],
  ): Promise<ConfirmAuthorizationResult> {
    const decision = this.db
      .prepare(
        `INSERT INTO oidc_authorization_decision(operation_id,outcome,authorization_request_id,browser_hash,session_id,now_ms,code_expires_at_ms)
   WITH clock AS(SELECT COALESCE(?1,CAST(unixepoch('subsec')*1000 AS INTEGER)) AS now),context AS(
    SELECT clock.now,EXISTS(SELECT 1 FROM app_grant ag WHERE ag.general_user_id=g.internal_id AND ag.client_id=?9 AND g.suspended=0) AS permitted,s.internal_id,s.created_at_ms,s.absolute_expires_at_ms,s.last_used_at_ms,
    CASE WHEN s.internal_id IS NOT NULL AND (now<s.created_at_ms OR now<s.last_used_at_ms) THEN 1 ELSE 0 END AS backwards,
    CASE WHEN s.internal_id IS NOT NULL AND g.internal_id IS NOT NULL AND now>=s.created_at_ms AND now>=s.last_used_at_ms AND now<s.absolute_expires_at_ms AND now<s.last_used_at_ms+${String(GENERAL_SESSION_POLICY.idle)} AND ?2 IS NOT 'login' AND (?3 IS NULL OR (?3>0 AND now-COALESCE((SELECT authenticated_at_ms FROM browser_login WHERE id=s.browser_id),s.created_at_ms)<=?3*1000))
 AND NOT EXISTS(SELECT 1 FROM rp_session rp WHERE rp.browser_id=s.browser_id AND rp.client_id=?9 AND rp.registration_hash=?11 AND (now<rp.used_ms OR now>=rp.used_ms+rp.idle_ms OR now>=rp.absolute_ms)) THEN 1 ELSE 0 END AS reuse
    FROM clock LEFT JOIN general_session s ON s.token_hash=?4 AND (?10=1 OR s.browser_id IS NULL OR EXISTS(SELECT 1 FROM browser_login b WHERE b.id=s.browser_id AND clock.now>=b.sensitive_used_at_ms AND clock.now<b.sensitive_used_at_ms+14400000)) LEFT JOIN general_user g ON g.internal_id=s.general_user_id)
   SELECT ?5,CASE WHEN backwards=1 THEN 'UNAVAILABLE' WHEN reuse=1 AND permitted=0 THEN 'DENIED' WHEN reuse=1 THEN 'CODE' WHEN ?2='none' THEN 'LOGIN_REQUIRED' ELSE 'LOGIN' END,?6,
    CASE WHEN ?7 IS NOT NULL AND (EXISTS(SELECT 1 FROM general_login_request WHERE browser_hash=?7 AND expires_at_ms>now AND revoked_at_ms IS NULL) OR EXISTS(SELECT 1 FROM oidc_authorization_request WHERE browser_hash=?7 AND expires_at_ms>now AND code_hash IS NULL)) THEN ?7 ELSE ?8 END,
    CASE WHEN reuse=1 THEN internal_id ELSE NULL END,now,CASE WHEN reuse=1 THEN MIN(now+60000,now+600000,absolute_expires_at_ms) ELSE NULL END FROM context`,
      )
      .bind(
        this.clockOverride,
        input.parameters.prompt ?? null,
        input.parameters.maxAge ?? null,
        input.continuation?.hash ?? input.sessionHash ?? null,
        input.operationId,
        input.id,
        input.existingBrowserHash ?? null,
        input.browserHash,
        input.parameters.clientId,
        Number(Boolean(input.continuation)),
        input.parameters.registrationHash,
      );
    const statement = (sql: string): D1PreparedStatement =>
      this.db.prepare(sql).bind(input.operationId);
    return this.finish(input.operationId, [
      ...(input.continuation
        ? [
            this.db
              .prepare(
                `INSERT INTO general_session(internal_id,token_hash,general_user_id,created_at_ms,absolute_expires_at_ms,last_used_at_ms,browser_id)
      WITH clock AS(SELECT COALESCE(?1,CAST(unixepoch('subsec')*1000 AS INTEGER)) AS now)
      SELECT ?2,?3,b.general_user_id,now,now+43200000,now,b.id FROM browser_login b CROSS JOIN clock JOIN general_user u ON u.internal_id=b.general_user_id AND u.suspended=0
      WHERE b.token_hash=?4 AND now>=b.last_used_at_ms AND now<b.last_used_at_ms+259200000 AND (?5 IS NULL OR now-b.authenticated_at_ms<=?5*1000)
AND NOT EXISTS(SELECT 1 FROM rp_session rp WHERE rp.browser_id=b.id AND rp.client_id=?6 AND rp.registration_hash=?7 AND (now<rp.used_ms OR now>=rp.used_ms+rp.idle_ms OR now>=rp.absolute_ms))`,
              )
              .bind(
                this.clockOverride,
                input.continuation.id,
                input.continuation.hash,
                input.sessionHash ?? null,
                input.parameters.maxAge ?? null,
                input.parameters.clientId,
                input.parameters.registrationHash,
              ),
          ]
        : []),
      decision,
      this.db
        .prepare(
          `INSERT INTO oidc_authorization_request(internal_id,parameters_json,browser_hash,created_at_ms,expires_at_ms,session_id,code_hash,reauth_reason)
     SELECT authorization_request_id,?1,browser_hash,now_ms,now_ms+600000,session_id,CASE WHEN outcome='CODE' THEN ?2 ELSE NULL END,CASE WHEN EXISTS(SELECT 1 FROM general_session s JOIN general_user g ON g.internal_id=s.general_user_id WHERE s.token_hash=?4 AND now_ms>=s.created_at_ms AND now_ms>=s.last_used_at_ms AND (now_ms>=s.absolute_expires_at_ms OR now_ms>=s.last_used_at_ms+${String(GENERAL_SESSION_POLICY.idle)})) THEN 'expired' ELSE '' END FROM oidc_authorization_decision WHERE operation_id=?3 AND outcome IN ('LOGIN','CODE')`,
        )
        .bind(
          parameters(input.parameters),
          input.codeHash,
          input.operationId,
          input.sessionHash ?? null,
        ),
      this.insertCode(input.operationId, input.codeHash),
      this.beginRp(
        input.operationId,
        [
          {
            clientId: input.parameters.clientId,
            sessionPolicy: input.sessionPolicy,
          },
        ],
        false,
      ),
      this.touchSession(input.operationId),
      statement(
        `UPDATE oidc_authorization_decision SET assertion=0 WHERE operation_id=? AND ((outcome IN ('LOGIN','CODE') AND NOT EXISTS(SELECT 1 FROM oidc_authorization_request r WHERE r.internal_id=oidc_authorization_decision.authorization_request_id AND r.browser_hash=oidc_authorization_decision.browser_hash AND r.created_at_ms=oidc_authorization_decision.now_ms)) OR (outcome='CODE' AND NOT EXISTS(SELECT 1 FROM oidc_authorization_code c JOIN general_session s ON s.internal_id=c.session_id WHERE c.code_hash=(SELECT code_hash FROM oidc_authorization_request WHERE internal_id=oidc_authorization_decision.authorization_request_id) AND c.expires_at_ms=oidc_authorization_decision.code_expires_at_ms AND s.last_used_at_ms=oidc_authorization_decision.now_ms)))`,
      ),
    ]);
  }
  async prepareLogin(
    input: Parameters<OidcAuthorizationUnitOfWork["prepareLogin"]>[0],
  ): Promise<ConfirmAuthorizationResult> {
    const statement = (sql: string): D1PreparedStatement =>
      this.db.prepare(sql).bind(input.operationId);
    return this.finish(
      input.operationId,
      [
        this.db
          .prepare(
            `INSERT INTO oidc_authorization_decision(operation_id,outcome,authorization_request_id,browser_hash,now_ms)
   WITH clock AS(SELECT COALESCE(?1,CAST(unixepoch('subsec')*1000 AS INTEGER)) AS now)
   SELECT ?2,CASE WHEN now<r.created_at_ms OR now<l.created_at_ms OR now<l.consumed_at_ms OR now<l.revoked_at_ms THEN 'UNAVAILABLE' WHEN r.internal_id IS NULL OR r.browser_hash IS NOT ?4 OR now>=r.expires_at_ms OR r.code_hash IS NOT NULL OR l.consumed_at_ms IS NOT NULL THEN 'INVALID' ELSE 'FORM' END,?3,?4,now
   FROM clock LEFT JOIN oidc_authorization_request r ON r.internal_id=?3 LEFT JOIN general_login_request l ON l.request_hash=r.login_request_hash`,
          )
          .bind(
            this.clockOverride,
            input.operationId,
            input.id,
            input.browserHash,
          ),
        statement(
          `UPDATE general_login_request SET revoked_at_ms=(SELECT now_ms FROM oidc_authorization_decision WHERE operation_id=?1) WHERE request_hash=(SELECT r.login_request_hash FROM oidc_authorization_request r JOIN oidc_authorization_decision d ON d.authorization_request_id=r.internal_id WHERE d.operation_id=?1 AND d.outcome='FORM')`,
        ),
        this.db
          .prepare(
            `INSERT INTO general_login_request(request_hash,browser_hash,csrf_hash,authorization_request_id,authorization_expires_at_ms,created_at_ms,expires_at_ms)
    SELECT ?1,d.browser_hash,?2,r.internal_id,r.expires_at_ms,d.now_ms,MIN(d.now_ms+600000,r.expires_at_ms) FROM oidc_authorization_decision d JOIN oidc_authorization_request r ON r.internal_id=d.authorization_request_id WHERE d.operation_id=?3 AND d.outcome='FORM'`,
          )
          .bind(input.requestHash, input.csrfHash, input.operationId),
        this.db
          .prepare(
            `UPDATE oidc_authorization_request SET login_request_hash=?1 WHERE internal_id=(SELECT authorization_request_id FROM oidc_authorization_decision WHERE operation_id=?2 AND outcome='FORM')`,
          )
          .bind(input.requestHash, input.operationId),
        this.db
          .prepare(
            `UPDATE oidc_authorization_decision SET assertion=0 WHERE operation_id=?1 AND outcome='FORM' AND (NOT EXISTS(SELECT 1 FROM oidc_authorization_request r JOIN general_login_request l ON l.request_hash=r.login_request_hash WHERE r.internal_id=oidc_authorization_decision.authorization_request_id AND l.request_hash=?2 AND l.csrf_hash=?3 AND l.browser_hash=oidc_authorization_decision.browser_hash AND l.created_at_ms=oidc_authorization_decision.now_ms) OR EXISTS(SELECT 1 FROM general_login_request l WHERE l.authorization_request_id=oidc_authorization_decision.authorization_request_id AND l.request_hash<>?2 AND l.revoked_at_ms IS NULL AND l.consumed_at_ms IS NULL))`,
          )
          .bind(input.operationId, input.requestHash, input.csrfHash),
      ],
      true,
    );
  }
  async issueCode(
    input: Parameters<OidcAuthorizationUnitOfWork["issueCode"]>[0],
  ): Promise<ConfirmAuthorizationResult> {
    return this.finish(input.operationId, [
      this.db
        .prepare(
          `INSERT INTO oidc_authorization_decision(operation_id,outcome,authorization_request_id,browser_hash,session_id,now_ms,code_expires_at_ms)
    WITH clock AS(SELECT COALESCE(?1,CAST(unixepoch('subsec')*1000 AS INTEGER)) AS now)
    SELECT ?2,CASE WHEN now<r.created_at_ms OR now<s.created_at_ms OR now<s.last_used_at_ms OR now<l.created_at_ms OR now<l.consumed_at_ms OR now<l.revoked_at_ms THEN 'UNAVAILABLE'
    WHEN r.internal_id IS NULL OR r.browser_hash IS NOT ?4 OR r.code_hash IS NOT NULL OR now>=r.expires_at_ms OR s.internal_id IS NULL OR g.internal_id IS NULL OR now>=s.absolute_expires_at_ms OR now>=s.last_used_at_ms+${String(GENERAL_SESSION_POLICY.idle)} OR l.consumed_at_ms IS NULL OR l.revoked_at_ms IS NOT NULL OR l.session_id IS NOT s.internal_id OR l.authorization_request_id IS NOT r.internal_id OR l.browser_hash IS NOT r.browser_hash OR NOT EXISTS (
 SELECT 1 FROM json_each(?6) b WHERE json_extract(b.value,'$.clientId')=json_extract(r.parameters_json,'$.clientId')
 AND json_extract(r.parameters_json,'$.redirectUri') IN (SELECT value FROM json_each(COALESCE(json_extract(b.value,'$.redirectUris'), json_array(json_extract(b.value,'$.redirectUri')))))
 AND json_extract(b.value,'$.registrationHash')=json_extract(r.parameters_json,'$.registrationHash')
 AND json_extract(b.value,'$.audience')=json_extract(r.parameters_json,'$.audience')) THEN 'INVALID'
 WHEN g.suspended<>0 OR NOT EXISTS(SELECT 1 FROM app_grant ag WHERE ag.general_user_id=g.internal_id AND ag.client_id=json_extract(r.parameters_json,'$.clientId')) THEN 'DENIED' ELSE 'CODE' END,
    ?3,?4,s.internal_id,now,MIN(now+60000,r.expires_at_ms,s.absolute_expires_at_ms)
    FROM clock LEFT JOIN oidc_authorization_request r ON r.internal_id=?3 LEFT JOIN general_login_request l ON l.request_hash=r.login_request_hash LEFT JOIN general_session s ON s.token_hash=?5 LEFT JOIN general_user g ON g.internal_id=s.general_user_id`,
        )
        .bind(
          this.clockOverride,
          input.operationId,
          input.id,
          input.browserHash,
          input.sessionHash,
          JSON.stringify(input.bindings),
        ),
      this.db
        .prepare(
          `UPDATE oidc_authorization_request SET code_hash=?1,session_id=(SELECT session_id FROM oidc_authorization_decision WHERE operation_id=?2) WHERE internal_id=(SELECT authorization_request_id FROM oidc_authorization_decision WHERE operation_id=?2 AND outcome='CODE') AND code_hash IS NULL`,
        )
        .bind(input.codeHash, input.operationId),
      this.insertCode(input.operationId, input.codeHash),
      this.beginRp(input.operationId, input.bindings, true),
      this.touchSession(input.operationId),
      this.db
        .prepare(
          `UPDATE oidc_authorization_decision SET assertion=0 WHERE operation_id=?1 AND outcome='CODE' AND NOT EXISTS(SELECT 1 FROM oidc_authorization_request r JOIN oidc_authorization_code c ON c.code_hash=r.code_hash JOIN general_session s ON s.internal_id=c.session_id WHERE r.internal_id=oidc_authorization_decision.authorization_request_id AND c.code_hash=?2 AND c.authorization_request_id=r.internal_id AND c.session_id=oidc_authorization_decision.session_id AND s.last_used_at_ms=oidc_authorization_decision.now_ms AND c.expires_at_ms=oidc_authorization_decision.code_expires_at_ms)`,
        )
        .bind(input.operationId, input.codeHash),
    ]);
  }
  // 対話認証だけが既存の利用期間を再開できる。自動的なコード再発行では時刻を維持する。
  private beginRp(
    operationId: string,
    registrations: unknown,
    interactive: boolean,
  ): D1PreparedStatement {
    return this.db
      .prepare(
        `INSERT INTO rp_session(browser_id,client_id,registration_hash,started_ms,used_ms,idle_ms,absolute_ms)
 SELECT s.browser_id,c.client_id,c.registration_hash,d.now_ms,d.now_ms,json_extract(j.value,'$.sessionPolicy.idleSeconds')*1000,d.now_ms+json_extract(j.value,'$.sessionPolicy.absoluteSeconds')*1000
 FROM oidc_authorization_decision d JOIN oidc_authorization_code c ON c.authorization_request_id=d.authorization_request_id JOIN general_session s ON s.internal_id=d.session_id JOIN json_each(?2) j ON json_extract(j.value,'$.clientId')=c.client_id
 WHERE d.operation_id=?1 AND d.outcome='CODE' AND s.browser_id IS NOT NULL AND json_extract(j.value,'$.sessionPolicy') IS NOT NULL
 ON CONFLICT(browser_id,client_id) DO UPDATE SET registration_hash=excluded.registration_hash,started_ms=excluded.started_ms,used_ms=excluded.used_ms,idle_ms=excluded.idle_ms,absolute_ms=excluded.absolute_ms
 WHERE ?3=1 OR rp_session.registration_hash<>excluded.registration_hash`,
      )
      .bind(operationId, JSON.stringify(registrations), Number(interactive));
  }
  private insertCode(operationId: string, hash: string): D1PreparedStatement {
    return this.db
      .prepare(
        `INSERT INTO oidc_authorization_code(code_hash,authorization_request_id,client_id,redirect_uri,scope,nonce,challenge,session_id,created_at_ms,expires_at_ms,retain_until_ms,registration_hash,audience,grant_id)
   SELECT ?1,r.internal_id,json_extract(r.parameters_json,'$.clientId'),json_extract(r.parameters_json,'$.redirectUri'),json_extract(r.parameters_json,'$.scope'),json_extract(r.parameters_json,'$.nonce'),json_extract(r.parameters_json,'$.challenge'),d.session_id,d.now_ms,d.code_expires_at_ms,s.absolute_expires_at_ms,json_extract(r.parameters_json,'$.registrationHash'),json_extract(r.parameters_json,'$.audience'),ag.grant_id FROM oidc_authorization_decision d JOIN oidc_authorization_request r ON r.internal_id=d.authorization_request_id JOIN general_session s ON s.internal_id=d.session_id JOIN app_grant ag ON ag.general_user_id=s.general_user_id AND ag.client_id=json_extract(r.parameters_json,'$.clientId') JOIN general_user g ON g.internal_id=s.general_user_id AND g.suspended=0 WHERE d.operation_id=?2 AND d.outcome='CODE' AND r.code_hash=?1`,
      )
      .bind(hash, operationId);
  }
  private touchSession(operationId: string): D1PreparedStatement {
    return this.db
      .prepare(
        `UPDATE general_session SET last_used_at_ms=(SELECT now_ms FROM oidc_authorization_decision WHERE operation_id=?1) WHERE internal_id=(SELECT session_id FROM oidc_authorization_decision WHERE operation_id=?1 AND outcome='CODE') AND EXISTS(SELECT 1 FROM general_user WHERE internal_id=general_user_id) AND (SELECT now_ms FROM oidc_authorization_decision WHERE operation_id=?1)>=created_at_ms AND (SELECT now_ms FROM oidc_authorization_decision WHERE operation_id=?1)>=last_used_at_ms AND (SELECT now_ms FROM oidc_authorization_decision WHERE operation_id=?1)<absolute_expires_at_ms AND (SELECT now_ms FROM oidc_authorization_decision WHERE operation_id=?1)<last_used_at_ms+${String(GENERAL_SESSION_POLICY.idle)}`,
      )
      .bind(operationId);
  }
  private async finish(
    operationId: string,
    statements: D1PreparedStatement[],
    allowExpired = false,
  ): Promise<ConfirmAuthorizationResult> {
    try {
      const result = await this.batch([
        ...statements,
        this.db.prepare(SELECT_RESULT).bind(operationId),
        this.db
          .prepare(
            "DELETE FROM oidc_authorization_decision WHERE operation_id=?",
          )
          .bind(operationId),
      ]);
      const parsed = rowSchema.safeParse(result[statements.length]?.results[0]);
      if (!parsed.success) {
        return { kind: "unavailable" };
      }
      const v = parsed.data;
      const expired =
        allowExpired &&
        v.outcome === "INVALID" &&
        v.request_browser_hash === v.decision_browser_hash &&
        v.request_created_at !== null &&
        v.request_expires_at !== null &&
        v.now_ms >= v.request_created_at &&
        v.now_ms >= v.request_expires_at &&
        v.code_hash === null &&
        v.request_session_id === null &&
        v.consumed_at_ms === null &&
        v.revoked_at_ms === null;
      if (v.outcome === "INVALID" && !expired) {
        return { kind: "invalid" };
      }
      if (v.outcome === "DENIED") {
        return { kind: "denied" };
      }
      if (v.outcome === "LOGIN_REQUIRED") {
        return { kind: "login-required" };
      }
      if (v.outcome === "UNAVAILABLE") {
        return { kind: "unavailable" };
      }
      if (
        v.request_id === null ||
        v.parameters_json === null ||
        v.request_browser_hash === null ||
        v.request_created_at === null ||
        v.request_expires_at === null ||
        v.reauth_reason === null
      ) {
        return { kind: "unavailable" };
      }
      const p = parametersSchema.parse(JSON.parse(v.parameters_json));
      const request = {
        id: v.request_id,
        parameters: {
          clientId: p.clientId,
          registrationHash: p.registrationHash,
          audience: p.audience,
          redirectUri: p.redirectUri,
          scope: p.scope,
          responseMode: p.responseMode,
          state: p.state,
          nonce: p.nonce,
          challenge: p.challenge,
          prompt: p.prompt,
          maxAge: p.maxAge,
        },
        browserHash: v.request_browser_hash,
        createdAt: v.request_created_at,
        expiresAt: v.request_expires_at,
        loginRequestHash: v.login_request_hash,
        sessionId: v.request_session_id,
        codeHash: v.code_hash,
        reauthReason: v.reauth_reason,
      };
      if (expired) {
        return { kind: "expired", now: v.now_ms, request };
      }
      if (v.outcome === "INVALID") {
        return { kind: "invalid" };
      }
      return {
        kind: "confirmed",
        outcome: v.outcome,
        now: v.now_ms,
        codeExpiresAt: v.code_expires_at_ms,
        request,
        session:
          v.session_id === null ||
          v.token_hash === null ||
          v.general_user_id === null ||
          v.session_created_at === null ||
          v.absolute_expires_at_ms === null ||
          v.last_used_at_ms === null
            ? undefined
            : {
                id: v.session_id,
                tokenHash: v.token_hash,
                generalUserId: v.general_user_id,
                createdAt: v.session_created_at,
                absoluteExpiresAt: v.absolute_expires_at_ms,
                lastUsedAt: v.last_used_at_ms,
              },
        login:
          v.login_hash === null ||
          v.login_browser_hash === null ||
          v.csrf_hash === null ||
          v.authorization_request_id === null ||
          v.authorization_expires_at_ms === null ||
          v.login_created_at === null ||
          v.login_expires_at === null
            ? undefined
            : {
                requestHash: v.login_hash,
                browserHash: v.login_browser_hash,
                csrfHash: v.csrf_hash,
                authorizationRequestId: v.authorization_request_id,
                authorizationExpiresAt: v.authorization_expires_at_ms,
                createdAt: v.login_created_at,
                expiresAt: v.login_expires_at,
                consumedAt: v.consumed_at_ms,
                revokedAt: v.revoked_at_ms,
                sessionId: v.login_session_id,
              },
      };
    } catch {
      return { kind: "unavailable" };
    }
  }
}
