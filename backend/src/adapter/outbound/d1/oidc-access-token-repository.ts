import { GENERAL_SESSION_POLICY } from "../../../domain/general-session";
import { z } from "zod";
import { LoginId } from "../../../domain/credentials";
import { DisplayName } from "../../../domain/general-user";
import type {
  OidcAccessTokenRepository,
  VerifyOidcAccessTokenResult,
} from "../../../application/ports/outbound/oidc-access-token-repository";
const safe = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const schema = z.object({
  now: safe,
  browser_deadline: safe.nullable().optional(),
  token_hash: z.string(),
  code_hash: z.string(),
  session_id: z.string(),
  client_id: z.string(),
  audience: z.string(),
  registration_hash: z.string().nullable(),
  scope: z.string(),
  token_created_at: safe,
  token_expires_at: safe,
  revoked_at_ms: safe.nullable(),
  parent_id: z.string().nullable(),
  parent_hash: z.string().nullable(),
  general_user_id: z.string().nullable(),
  parent_created_at: safe.nullable(),
  absolute_expires_at_ms: safe.nullable(),
  last_used_at_ms: safe.nullable(),
  user_id: z.string().nullable(),
  user_id_normalised: z.string().nullable(),
  display_name: z.string().nullable(),
  version: safe.nullable(),
});
type Row = z.infer<typeof schema>;
const SELECT = `WITH clock AS(SELECT COALESCE(?1,CAST(unixepoch('subsec')*1000 AS INTEGER)) AS now)
 SELECT clock.now,(SELECT min(COALESCE((SELECT min(rp.used_ms+rp.idle_ms,COALESCE(rp.absolute_ms,9007199254740991)) FROM rp_session rp WHERE rp.browser_id=b.id AND rp.client_id=a.client_id AND rp.registration_hash=a.registration_hash),9007199254740991), CASE WHEN a.client_id IN (SELECT value FROM json_each(?3)) THEN b.last_used_at_ms+259200000 ELSE b.sensitive_used_at_ms+14400000 END) FROM browser_login b WHERE b.id=s.browser_id) AS browser_deadline,a.token_hash,a.code_hash,a.session_id,a.client_id,a.audience,a.registration_hash,a.scope,a.created_at_ms AS token_created_at,a.expires_at_ms AS token_expires_at,a.revoked_at_ms,
 s.internal_id AS parent_id,s.token_hash AS parent_hash,s.general_user_id,s.created_at_ms AS parent_created_at,s.absolute_expires_at_ms,s.last_used_at_ms,g.internal_id AS user_id,g.user_id_normalised,g.display_name,g.version
 FROM clock CROSS JOIN oidc_access_token a LEFT JOIN general_session s ON s.internal_id=a.session_id LEFT JOIN general_user g ON g.internal_id=s.general_user_id WHERE a.token_hash=?2 AND NOT EXISTS(SELECT 1 FROM rp_session rp WHERE rp.browser_id=s.browser_id AND rp.client_id=a.client_id AND rp.registration_hash=a.registration_hash AND (a.created_at_ms<rp.started_ms OR clock.now<rp.used_ms OR clock.now>=rp.used_ms+rp.idle_ms OR clock.now>=rp.absolute_ms)) AND (s.browser_id IS NULL OR EXISTS(SELECT 1 FROM browser_login b WHERE b.id=s.browser_id AND clock.now>=b.last_used_at_ms AND clock.now<b.last_used_at_ms+259200000 AND (a.client_id IN (SELECT value FROM json_each(?3)) OR clock.now<b.sensitive_used_at_ms+14400000))) AND g.suspended=0 AND EXISTS(SELECT 1 FROM app_grant ag WHERE ag.general_user_id=g.internal_id AND ag.client_id=a.client_id AND ag.grant_id=a.grant_id)`;
const UPDATE = `WITH clock AS(SELECT COALESCE(?1,CAST(unixepoch('subsec')*1000 AS INTEGER)) AS now)
 UPDATE general_session SET last_used_at_ms=(SELECT now FROM clock)
 WHERE internal_id=(SELECT a.session_id FROM oidc_access_token a WHERE a.token_hash=?2 AND EXISTS(SELECT 1 FROM app_grant ag WHERE ag.general_user_id=general_session.general_user_id AND ag.client_id=a.client_id AND ag.grant_id=a.grant_id) AND a.client_id=?3 AND a.audience=?4 AND a.registration_hash=?9 AND a.scope IN ('openid','openid profile') AND a.revoked_at_ms IS NULL AND a.created_at_ms<=(SELECT now FROM clock) AND a.expires_at_ms=general_session.absolute_expires_at_ms AND (SELECT now FROM clock)<a.expires_at_ms)
 AND NOT EXISTS(SELECT 1 FROM rp_session rp WHERE rp.browser_id=general_session.browser_id AND rp.client_id=?3 AND rp.registration_hash=?9 AND ((SELECT created_at_ms FROM oidc_access_token WHERE token_hash=?2)<rp.started_ms OR (SELECT now FROM clock)<rp.used_ms OR (SELECT now FROM clock)>=rp.used_ms+rp.idle_ms OR (SELECT now FROM clock)>=rp.absolute_ms))
 AND (browser_id IS NULL OR EXISTS(SELECT 1 FROM browser_login b WHERE b.id=general_session.browser_id AND (SELECT now FROM clock)>=b.last_used_at_ms AND (SELECT now FROM clock)<b.last_used_at_ms+259200000 AND (?10=1 OR (SELECT now FROM clock)<b.sensitive_used_at_ms+14400000)))
 AND created_at_ms<=(SELECT now FROM clock) AND last_used_at_ms<=(SELECT now FROM clock) AND (SELECT now FROM clock)<absolute_expires_at_ms AND (SELECT now FROM clock)<last_used_at_ms+${String(GENERAL_SESSION_POLICY.idle)}
 AND EXISTS(SELECT 1 FROM general_user g WHERE g.internal_id=general_session.general_user_id AND g.suspended=0 AND g.internal_id=?5 AND g.user_id_normalised=?6 AND g.display_name=?7 AND g.version=?8)
 RETURNING last_used_at_ms AS now,internal_id AS parent_id,token_hash AS parent_hash,general_user_id,created_at_ms AS parent_created_at,absolute_expires_at_ms,last_used_at_ms,
 (SELECT token_hash FROM oidc_access_token WHERE token_hash=?2) AS token_hash,(SELECT code_hash FROM oidc_access_token WHERE token_hash=?2) AS code_hash,(SELECT session_id FROM oidc_access_token WHERE token_hash=?2) AS session_id,
 (SELECT registration_hash FROM oidc_access_token WHERE token_hash=?2) AS registration_hash,(SELECT client_id FROM oidc_access_token WHERE token_hash=?2) AS client_id,(SELECT audience FROM oidc_access_token WHERE token_hash=?2) AS audience,(SELECT scope FROM oidc_access_token WHERE token_hash=?2) AS scope,
 (SELECT created_at_ms FROM oidc_access_token WHERE token_hash=?2) AS token_created_at,(SELECT expires_at_ms FROM oidc_access_token WHERE token_hash=?2) AS token_expires_at,(SELECT revoked_at_ms FROM oidc_access_token WHERE token_hash=?2) AS revoked_at_ms,
 (SELECT internal_id FROM general_user WHERE internal_id=general_session.general_user_id) AS user_id,(SELECT user_id_normalised FROM general_user WHERE internal_id=general_session.general_user_id) AS user_id_normalised,(SELECT display_name FROM general_user WHERE internal_id=general_session.general_user_id) AS display_name,(SELECT version FROM general_user WHERE internal_id=general_session.general_user_id) AS version`;
/** 現在のtoken/親/ユーザーを自動照会は一括読取り、通常は条件付きUPDATEで確認。属性の不正・競合では更新せず、追加読取りは拒否理由だけに使う。 */
export class D1OidcAccessTokenRepository implements OidcAccessTokenRepository {
  constructor(
    private readonly db: D1Database,
    private readonly clockOverride: number | null = null,
    private readonly update?: (
      statement: D1PreparedStatement,
    ) => Promise<unknown>,
  ) {}
  async verifyAccess(
    hash: string,
    bindings: Parameters<OidcAccessTokenRepository["verifyAccess"]>[1],
    activity: "interactive" | "passive",
  ): Promise<VerifyOidcAccessTokenResult> {
    try {
      const first: unknown = await this.db
        .prepare(SELECT)
        .bind(
          this.clockOverride,
          hash,
          JSON.stringify(
            bindings
              .filter((b) => b.browserContinuation)
              .map((b) => b.clientId),
          ),
        )
        .first();
      if (first === null) {
        return { kind: "missing" };
      }
      const parsed = schema.safeParse(first);
      if (!parsed.success) {
        return { kind: "unavailable" };
      }
      const v = parsed.data;
      const expected = bindings.find(
        (b) =>
          b.clientId === v.client_id &&
          b.audience === v.audience &&
          b.registrationHash === v.registration_hash,
      );
      if (!expected) {
        return { kind: "missing" };
      }
      if (activity === "passive") {
        return this.observe(v, hash, "snapshot");
      }
      if (
        v.user_id === null ||
        v.user_id_normalised === null ||
        v.display_name === null ||
        v.version === null
      ) {
        return this.observe(v, hash, "refused");
      }
      const id = LoginId.create(v.user_id_normalised),
        name = DisplayName.create(v.display_name);
      if (
        !id ||
        id.value !== v.user_id_normalised ||
        !name ||
        name.value !== v.display_name
      ) {
        return { kind: "unavailable" };
      }
      const statement = this.db
        .prepare(UPDATE)
        .bind(
          this.clockOverride,
          hash,
          expected.clientId,
          expected.audience,
          v.user_id,
          v.user_id_normalised,
          v.display_name,
          v.version,
          expected.registrationHash,
          Number(Boolean(expected.browserContinuation)),
        );
      // 親の利用更新とブラウザーの利用更新は同一トランザクションで実行する。
      const accepted: unknown = this.update
        ? await this.update(statement)
        : ((
            await this.db.batch([
              statement,
              this.db
                .prepare(
                  `UPDATE browser_login SET (last_used_at_ms,sensitive_used_at_ms)=(SELECT s.last_used_at_ms,CASE WHEN ?2=1 THEN browser_login.sensitive_used_at_ms ELSE s.last_used_at_ms END FROM general_session s JOIN oidc_access_token a ON a.session_id=s.internal_id WHERE a.token_hash=?1)
        WHERE changes()=1 AND id=(SELECT s.browser_id FROM general_session s JOIN oidc_access_token a ON a.session_id=s.internal_id WHERE a.token_hash=?1)`,
                )
                .bind(hash, Number(Boolean(expected.browserContinuation))),
              this.db
                .prepare(
                  `UPDATE rp_session SET used_ms=(SELECT last_used_at_ms FROM browser_login WHERE id=rp_session.browser_id)
 WHERE changes()=1 AND client_id=?2 AND registration_hash=?3 AND browser_id=(SELECT s.browser_id FROM general_session s JOIN oidc_access_token a ON a.session_id=s.internal_id WHERE a.token_hash=?1)`,
                )
                .bind(hash, expected.clientId, expected.registrationHash),
            ])
          )[0]?.results[0] ?? null);
      if (accepted !== null) {
        const current = schema.safeParse(accepted);
        return current.success
          ? this.observe(current.data, hash, "updated")
          : { kind: "unavailable" };
      }
      const refused: unknown = await this.db
        .prepare(SELECT)
        .bind(
          this.clockOverride,
          hash,
          JSON.stringify(
            bindings
              .filter((b) => b.browserContinuation)
              .map((b) => b.clientId),
          ),
        )
        .first();
      if (refused === null) {
        return { kind: "missing" };
      }
      const current = schema.safeParse(refused);
      return current.success
        ? this.observe(current.data, hash, "refused")
        : { kind: "unavailable" };
    } catch {
      return { kind: "unavailable" };
    }
  }
  private observe(
    v: Row,
    hash: string,
    verification: "updated" | "snapshot" | "refused",
  ): VerifyOidcAccessTokenResult {
    if (
      v.token_hash !== hash ||
      [
        v.parent_hash,
        v.general_user_id,
        v.parent_created_at,
        v.absolute_expires_at_ms,
        v.last_used_at_ms,
      ].some((x) => (x === null) !== (v.parent_id === null)) ||
      [v.user_id_normalised, v.display_name, v.version].some(
        (x) => (x === null) !== (v.user_id === null),
      )
    ) {
      return { kind: "unavailable" };
    }
    return {
      kind: "observed",
      now: v.now,
      ...(v.browser_deadline ? { browserDeadline: v.browser_deadline } : {}),
      verification,
      token: {
        hash: v.token_hash,
        codeHash: v.code_hash,
        sessionId: v.session_id,
        clientId: v.client_id,
        registrationHash: v.registration_hash,
        audience: v.audience,
        scope: v.scope,
        createdAt: v.token_created_at,
        expiresAt: v.token_expires_at,
        revokedAt: v.revoked_at_ms,
      },
      session:
        v.parent_id === null ||
        v.parent_hash === null ||
        v.general_user_id === null ||
        v.parent_created_at === null ||
        v.absolute_expires_at_ms === null ||
        v.last_used_at_ms === null
          ? undefined
          : {
              id: v.parent_id,
              tokenHash: v.parent_hash,
              generalUserId: v.general_user_id,
              createdAt: v.parent_created_at,
              absoluteExpiresAt: v.absolute_expires_at_ms,
              lastUsedAt: v.last_used_at_ms,
            },
      user:
        v.user_id === null ||
        v.user_id_normalised === null ||
        v.display_name === null
          ? undefined
          : {
              id: v.user_id,
              userId: v.user_id_normalised,
              displayName: v.display_name,
            },
    };
  }
}
