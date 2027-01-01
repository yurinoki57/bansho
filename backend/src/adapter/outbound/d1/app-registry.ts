import type { RegistryStore } from "../../../application/ports/outbound/app-registry";
import { readCatalog } from "../configuration/managed-registry";
import { adminMutationAuthorizationCases } from "./admin-mutation-sql";
export class D1RegistryStore implements RegistryStore {
  constructor(
    private readonly db: D1Database,
    private readonly origin: string,
    private readonly logout: boolean,
  ) {}
  async read(): ReturnType<RegistryStore["read"]> {
    try {
      return await readCatalog(this.db, this.origin, this.logout);
    } catch {
      return undefined;
    }
  }
  async save(
    input: Parameters<RegistryStore["save"]>[0],
  ): ReturnType<RegistryStore["save"]> {
    const {
      operationId,
      attempt,
      sessionHash,
      actionHash,
      created,
      removed,
      changed,
      catalog,
    } = input;
    const db = this.db;
    // 同じ操作IDの再送時も、この試行で追加できた行だけが更新を許可する。
    const success = "EXISTS(SELECT 1 FROM app_operation WHERE attempt=?1)";
    const check = `WITH clock AS (SELECT CAST(unixepoch('subsec')*1000 AS INTEGER) AS now)
 SELECT CASE ${adminMutationAuthorizationCases}
 WHEN (SELECT revision FROM app_registry WHERE singleton=1) IS NOT ?3
 OR EXISTS(SELECT 1 FROM app_operation WHERE id=?4 OR removed_id=?5)
 OR EXISTS(SELECT 1 FROM app_grant WHERE client_id=?5)
 THEN 'CONFLICT' ELSE 'SUCCESS' END AS outcome
 FROM clock LEFT JOIN admin_session s ON s.token_hash=?1
 LEFT JOIN admin_action_token a ON a.token_hash=?2 AND a.session_hash=s.token_hash`;
    const params = [
      sessionHash,
      actionHash,
      catalog.revision - 1,
      operationId,
      created,
    ];
    try {
      const results = await db.batch<{ outcome: string }>([
        db.prepare(check).bind(...params),
        db
          .prepare(
            `INSERT INTO app_operation(id,removed_id,attempt) SELECT ?4,?6,?7 FROM (${check}) WHERE outcome='SUCCESS'`,
          )
          .bind(...params, removed, attempt),
        db
          .prepare(
            `UPDATE app_registry SET entries=?2,revision=revision+1 WHERE singleton=1 AND ${success}`,
          )
          .bind(attempt, JSON.stringify(catalog.entries)),
        db
          .prepare(`DELETE FROM app_grant WHERE client_id=?2 AND ${success}`)
          .bind(attempt, removed),
        db
          .prepare(`DELETE FROM rp_session WHERE client_id=?2 AND ${success}`)
          .bind(attempt, changed),
        db
          .prepare(
            `DELETE FROM oidc_authorization_request WHERE json_extract(parameters_json,'$.clientId')=?2 AND ${success}`,
          )
          .bind(attempt, changed),
        db
          .prepare(
            `DELETE FROM oidc_authorization_code WHERE client_id=?2 AND ${success}`,
          )
          .bind(attempt, changed),
        db
          .prepare(
            `DELETE FROM oidc_access_token WHERE client_id=?2 AND ${success}`,
          )
          .bind(attempt, changed),
        db
          .prepare(
            `DELETE FROM admin_action_token WHERE token_hash=?2 AND ${success}`,
          )
          .bind(attempt, actionHash),
        db
          .prepare(
            `UPDATE admin_session SET last_used_at_ms=CAST(unixepoch('subsec')*1000 AS INTEGER) WHERE token_hash=?2 AND ${success}`,
          )
          .bind(attempt, sessionHash),
      ]);
      switch (results[0]?.results[0]?.outcome) {
        case undefined:
          return "unknown";
        case "SUCCESS":
          return results[2]?.meta.changes === 1 ? "saved" : "unknown";
        case "SESSION_EXPIRED":
          return "expired";
        case "NOT_AUTHENTICATED":
          return "not-authenticated";
        case "INVALID_REQUEST":
          return "invalid-request";
        case "AUTH_UNAVAILABLE":
          return "unavailable";
        default:
          return "conflict";
      }
    } catch {
      return "unknown";
    }
  }
}
