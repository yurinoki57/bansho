import type {
  AccountLogoutKey,
  AccountLogoutStore,
} from "../../../application/ports/outbound/account-logout-store";
const NOW = "CAST(unixepoch('subsec')*1000 AS INTEGER)";
const MATCH =
  "operation_id=?1 AND client_id='account:' AND token_hash=?2 AND proof_hash=?3";
const READ = `SELECT 1 AS ended FROM individual_logout_result WHERE ${MATCH} AND ended_at_ms<=${NOW} AND retain_until_ms>${NOW}`;
/** 既存の24時間の終了記録を利用する。登録不可の接頭辞でRPの個別・全体終了と分離する。 */
export class D1AccountLogoutStore implements AccountLogoutStore {
  constructor(private readonly db: D1Database) {}
  async status(key: AccountLogoutKey): Promise<boolean> {
    return (
      (await this.db
        .prepare(READ)
        .bind(key.operationId, key.sessionHash, key.proofHash)
        .first("ended")) === 1
    );
  }
  async end(key: AccountLogoutKey): Promise<boolean> {
    const bind = (sql: string): D1PreparedStatement =>
      this.db
        .prepare(sql)
        .bind(key.operationId, key.sessionHash, key.proofHash);
    const rows = await this.db.batch([
      bind(`INSERT INTO individual_logout_result(operation_id,client_id,registration_hash,token_hash,proof_hash,ended_at_ms,retain_until_ms)
 SELECT ?1,'account:',?3,?2,?3,${NOW},${NOW}+86400000 FROM browser_login b JOIN general_user g ON g.internal_id=b.general_user_id
 WHERE b.token_hash=?2 AND g.suspended=0 AND ${NOW} BETWEEN b.last_used_at_ms AND b.last_used_at_ms+259200000-1
 ON CONFLICT(operation_id) DO NOTHING`),
      bind(
        `DELETE FROM browser_login WHERE token_hash=?2 AND changes()=1 AND EXISTS(SELECT 1 FROM individual_logout_result WHERE ${MATCH})`,
      ),
      // 削除されていない状態で完了記録だけが残る場合は制約でbatchを戻す。
      bind(
        `UPDATE individual_logout_result SET ended_at_ms=-1 WHERE ${MATCH} AND EXISTS(SELECT 1 FROM browser_login WHERE token_hash=?2)`,
      ),
      bind(READ),
    ]);
    const result: unknown = rows[3]?.results[0];
    return (
      typeof result === "object" &&
      result !== null &&
      "ended" in result &&
      result.ended === 1
    );
  }
}
