import { GENERAL_SESSION_POLICY } from "../../../domain/general-session";
import { z } from "zod";
import type {
  OidcTokenUnitOfWork,
  InspectOidcTokenResult,
  ConfirmOidcTokenInput,
  ConfirmOidcTokenResult,
} from "../../../application/ports/outbound/oidc-token-unit-of-work";
import { INSERT_OIDC_TOKEN_DECISION } from "./oidc-token-decision";
const safe = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  scope = z.enum(["openid", "openid profile"]);
const inspectSchema = z.object({
  now: safe,
  code_hash: z.string().nullable(),
  registration_hash: z.string().nullable(),
  audience: z.string().nullable(),
  authorization_request_id: z.string().nullable(),
  client_id: z.string().nullable(),
  redirect_uri: z.string().nullable(),
  scope: scope.nullable(),
  nonce: z.string().nullable(),
  challenge: z.string().nullable(),
  code_session_id: z.string().nullable(),
  code_created_at: safe.nullable(),
  code_expires_at: safe.nullable(),
  retain_until_ms: safe.nullable(),
  consumed_at_ms: safe.nullable(),
  session_id: z.string().nullable(),
  token_hash: z.string().nullable(),
  general_user_id: z.string().nullable(),
  authenticated_at: safe.nullable(),
  parent_created_at: safe.nullable(),
  absolute_expires_at_ms: safe.nullable(),
  last_used_at_ms: safe.nullable(),
});
const confirmSchema = z.object({
  outcome: z.enum(["SUCCESS", "REPLAY", "INVALID", "UNAVAILABLE"]),
  now_ms: safe,
  token_hash: z.string().nullable(),
  code_hash: z.string(),
  session_id: z.string().nullable(),
  client_id: z.string(),
  audience: z.string(),
  scope: scope.nullable(),
  created_at_ms: safe.nullable(),
  expires_at_ms: safe.nullable(),
  revoked_at_ms: safe.nullable(),
  parent_id: z.string().nullable(),
  parent_token_hash: z.string().nullable(),
  general_user_id: z.string().nullable(),
  parent_created_at: safe.nullable(),
  absolute_expires_at_ms: safe.nullable(),
  last_used_at_ms: safe.nullable(),
});
/** 署名と保存を分け、DBの最新判断・code消費・token発行・親利用更新を一つのbatchで確定する。 */
export class D1OidcTokenUnitOfWork implements OidcTokenUnitOfWork {
  constructor(
    private readonly db: D1Database,
    private readonly batch: (
      s: D1PreparedStatement[],
    ) => Promise<readonly D1Result[]> = (s) => db.batch(s),
    private readonly clockOverride: number | null = null,
  ) {}
  async inspect(codeHash: string): Promise<InspectOidcTokenResult> {
    try {
      const raw: unknown = await this.db
        .prepare(
          `WITH clock AS(SELECT COALESCE(?1,CAST(unixepoch('subsec')*1000 AS INTEGER)) AS now)
    SELECT clock.now,c.code_hash,c.registration_hash,c.audience,c.authorization_request_id,c.client_id,c.redirect_uri,c.scope,c.nonce,c.challenge,c.session_id AS code_session_id,c.created_at_ms AS code_created_at,c.expires_at_ms AS code_expires_at,c.retain_until_ms,c.consumed_at_ms,
    s.internal_id AS session_id,s.token_hash,s.general_user_id,COALESCE((SELECT min(b.authenticated_at_ms,s.created_at_ms) FROM browser_login b WHERE b.id=s.browser_id),s.created_at_ms) AS authenticated_at,s.created_at_ms AS parent_created_at,s.absolute_expires_at_ms,s.last_used_at_ms FROM clock LEFT JOIN oidc_authorization_code c ON c.code_hash=?2 LEFT JOIN general_session s ON s.internal_id=c.session_id AND EXISTS(SELECT 1 FROM general_user g WHERE g.internal_id=s.general_user_id)`,
        )
        .bind(this.clockOverride, codeHash)
        .first();
      const parsed = inspectSchema.safeParse(raw);
      if (!parsed.success) {
        return { kind: "unavailable" };
      }
      const v = parsed.data;
      if (
        [
          v.authorization_request_id,
          v.client_id,
          v.redirect_uri,
          v.scope,
          v.challenge,
          v.code_session_id,
          v.code_created_at,
          v.code_expires_at,
          v.retain_until_ms,
        ].some((x) => (x === null) !== (v.code_hash === null)) ||
        [
          v.token_hash,
          v.general_user_id,
          v.parent_created_at,
          v.absolute_expires_at_ms,
          v.last_used_at_ms,
        ].some((x) => (x === null) !== (v.session_id === null))
      ) {
        return { kind: "unavailable" };
      }
      return {
        kind: "observed",
        now: v.now,
        code:
          v.code_hash === null ||
          v.authorization_request_id === null ||
          v.client_id === null ||
          v.redirect_uri === null ||
          v.scope === null ||
          v.challenge === null ||
          v.code_session_id === null ||
          v.code_created_at === null ||
          v.code_expires_at === null ||
          v.retain_until_ms === null
            ? undefined
            : {
                hash: v.code_hash,
                registrationHash: v.registration_hash,
                audience: v.audience,
                authorizationRequestId: v.authorization_request_id,
                clientId: v.client_id,
                redirectUri: v.redirect_uri,
                scope: v.scope,
                nonce: v.nonce,
                challenge: v.challenge,
                sessionId: v.code_session_id,
                createdAt: v.code_created_at,
                expiresAt: v.code_expires_at,
                retainUntil: v.retain_until_ms,
                consumedAt: v.consumed_at_ms,
              },
        session:
          v.session_id === null ||
          v.token_hash === null ||
          v.general_user_id === null ||
          v.parent_created_at === null ||
          v.absolute_expires_at_ms === null ||
          v.last_used_at_ms === null
            ? undefined
            : {
                id: v.session_id,
                tokenHash: v.token_hash,
                generalUserId: v.general_user_id,
                authenticatedAt: v.authenticated_at ?? v.parent_created_at,
                createdAt: v.parent_created_at,
                absoluteExpiresAt: v.absolute_expires_at_ms,
                lastUsedAt: v.last_used_at_ms,
              },
      };
    } catch {
      return { kind: "unavailable" };
    }
  }
  async confirm(input: ConfirmOidcTokenInput): Promise<ConfirmOidcTokenResult> {
    const statement = (sql: string): D1PreparedStatement =>
      this.db.prepare(sql).bind(input.operationId);
    try {
      const results = await this.batch([
        this.db
          .prepare(INSERT_OIDC_TOKEN_DECISION)
          .bind(
            this.clockOverride,
            input.operationId,
            input.codeHash,
            input.clientId,
            input.redirectUri,
            input.challenge,
            input.audience,
            input.observedAt,
            input.expectedSessionId ?? null,
            input.expectedSubject ?? null,
            input.expectedCodeCreatedAt ?? null,
            input.idTokenExpiresAt ?? null,
            input.accessTokenHash ?? null,
            JSON.stringify(input.expectedCode ?? null),
            input.registrationHash,
          ),
        statement(
          `INSERT INTO oidc_access_token(token_hash,code_hash,session_id,client_id,audience,scope,created_at_ms,expires_at_ms,registration_hash,grant_id) SELECT token_hash,code_hash,session_id,client_id,audience,scope,now_ms,expires_at_ms,(SELECT registration_hash FROM oidc_authorization_code WHERE code_hash=oidc_token_decision.code_hash),(SELECT grant_id FROM oidc_authorization_code WHERE code_hash=oidc_token_decision.code_hash) FROM oidc_token_decision WHERE operation_id=? AND outcome='SUCCESS'`,
        ),
        statement(
          `UPDATE oidc_authorization_code SET consumed_at_ms=(SELECT now_ms FROM oidc_token_decision WHERE operation_id=?1) WHERE code_hash=(SELECT code_hash FROM oidc_token_decision WHERE operation_id=?1 AND outcome='SUCCESS') AND consumed_at_ms IS NULL`,
        ),
        statement(
          `UPDATE general_session SET last_used_at_ms=(SELECT now_ms FROM oidc_token_decision WHERE operation_id=?1) WHERE internal_id=(SELECT session_id FROM oidc_token_decision WHERE operation_id=?1 AND outcome='SUCCESS') AND EXISTS(SELECT 1 FROM general_user WHERE internal_id=general_user_id) AND (SELECT now_ms FROM oidc_token_decision WHERE operation_id=?1)>=last_used_at_ms AND (SELECT now_ms FROM oidc_token_decision WHERE operation_id=?1)>=created_at_ms AND (SELECT now_ms FROM oidc_token_decision WHERE operation_id=?1)<absolute_expires_at_ms AND (SELECT now_ms FROM oidc_token_decision WHERE operation_id=?1)<last_used_at_ms+${String(GENERAL_SESSION_POLICY.idle)}`,
        ),
        statement(
          `UPDATE oidc_access_token SET revoked_at_ms=COALESCE(revoked_at_ms,(SELECT now_ms FROM oidc_token_decision WHERE operation_id=?1)) WHERE code_hash=(SELECT code_hash FROM oidc_token_decision WHERE operation_id=?1 AND outcome='REPLAY')`,
        ),
        statement(
          `UPDATE oidc_token_decision SET assertion=0 WHERE operation_id=?1 AND ((outcome='SUCCESS' AND NOT EXISTS(SELECT 1 FROM oidc_access_token a JOIN oidc_authorization_code c ON c.code_hash=a.code_hash JOIN general_session s ON s.internal_id=a.session_id WHERE a.token_hash=oidc_token_decision.token_hash AND a.code_hash=oidc_token_decision.code_hash AND a.session_id=oidc_token_decision.session_id AND a.client_id=oidc_token_decision.client_id AND a.audience=oidc_token_decision.audience AND a.scope=oidc_token_decision.scope AND a.created_at_ms=oidc_token_decision.now_ms AND a.expires_at_ms=s.absolute_expires_at_ms AND a.revoked_at_ms IS NULL AND a.grant_id=c.grant_id AND c.consumed_at_ms=oidc_token_decision.now_ms AND s.last_used_at_ms=oidc_token_decision.now_ms)) OR (outcome='REPLAY' AND EXISTS(SELECT 1 FROM oidc_access_token a WHERE a.code_hash=oidc_token_decision.code_hash AND a.revoked_at_ms IS NULL)))`,
        ),
        statement(
          `SELECT d.outcome,d.now_ms,a.token_hash,d.code_hash,a.session_id,d.client_id,d.audience,a.scope,a.created_at_ms,a.expires_at_ms,a.revoked_at_ms,s.internal_id AS parent_id,s.token_hash AS parent_token_hash,s.general_user_id,s.created_at_ms AS parent_created_at,s.absolute_expires_at_ms,s.last_used_at_ms FROM oidc_token_decision d LEFT JOIN oidc_access_token a ON a.token_hash=d.token_hash LEFT JOIN general_session s ON s.internal_id=d.session_id WHERE d.operation_id=?`,
        ),
        statement("DELETE FROM oidc_token_decision WHERE operation_id=?"),
      ]);
      const parsed = confirmSchema.safeParse(results[6]?.results[0]);
      if (!parsed.success) {
        return { kind: "unavailable" };
      }
      const v = parsed.data;
      if (v.outcome === "UNAVAILABLE") {
        return { kind: "unavailable" };
      }
      if (v.outcome !== "SUCCESS") {
        return { kind: "invalid-grant" };
      }
      if (
        v.token_hash === null ||
        v.session_id === null ||
        v.scope === null ||
        v.created_at_ms === null ||
        v.expires_at_ms === null ||
        v.parent_id === null ||
        v.parent_token_hash === null ||
        v.general_user_id === null ||
        v.parent_created_at === null ||
        v.absolute_expires_at_ms === null ||
        v.last_used_at_ms === null
      ) {
        return { kind: "unavailable" };
      }
      return {
        kind: "exchanged",
        now: v.now_ms,
        expiresIn: Math.floor((v.expires_at_ms - v.now_ms) / 1000),
        access: {
          hash: v.token_hash,
          codeHash: v.code_hash,
          sessionId: v.session_id,
          clientId: v.client_id,
          audience: v.audience,
          scope: v.scope,
          createdAt: v.created_at_ms,
          expiresAt: v.expires_at_ms,
          revokedAt: v.revoked_at_ms,
        },
        session: {
          id: v.parent_id,
          tokenHash: v.parent_token_hash,
          generalUserId: v.general_user_id,
          createdAt: v.parent_created_at,
          absoluteExpiresAt: v.absolute_expires_at_ms,
          lastUsedAt: v.last_used_at_ms,
        },
      };
    } catch {
      return { kind: "unavailable" };
    }
  }
}
