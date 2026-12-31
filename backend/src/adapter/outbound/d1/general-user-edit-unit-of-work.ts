import { z } from "zod";
import { adminMutationAuthorizationCases } from "./admin-mutation-sql";
import type {
  GeneralUserEditUnitOfWork,
  ConfirmGeneralUserEditInput,
  ConfirmGeneralUserEditResult,
} from "../../../application/ports/outbound/general-user-edit-unit-of-work";
const outcome = z.object({
  outcome: z.enum([
    "SUCCESS",
    "NOT_AUTHENTICATED",
    "SESSION_EXPIRED",
    "INVALID_REQUEST",
    "USER_ID_CONFLICT",
    "VERSION_CONFLICT",
    "USER_NOT_FOUND",
    "AUTH_UNAVAILABLE",
  ]),
});
const userRow = z
  .object({
    internal_id: z.string(),
    user_id_normalised: z.string(),
    display_name: z.string(),
    version: z.number().int().min(2).max(Number.MAX_SAFE_INTEGER),
  })
  .strict();
export class D1GeneralUserEditUnitOfWork implements GeneralUserEditUnitOfWork {
  constructor(
    private readonly db: D1Database,
    private readonly clockOverride: number | null = null,
  ) {}
  async confirm(
    input: ConfirmGeneralUserEditInput,
  ): Promise<ConfirmGeneralUserEditResult> {
    try {
      const results = await this.db.batch([
        this.db
          .prepare(
            `INSERT INTO admin_user_mutation_decision (operation_id,operation_kind,outcome,target_id,decided_at_ms)
     WITH clock AS (SELECT COALESCE(?1, CAST(unixepoch('subsec') * 1000 AS INTEGER)) AS now)
     SELECT ?2,'edit',CASE
${adminMutationAuthorizationCases}      WHEN g.internal_id IS NULL THEN 'USER_NOT_FOUND'
      WHEN g.version <> ?7 THEN 'VERSION_CONFLICT'
      WHEN g.version >= 9007199254740991 THEN 'AUTH_UNAVAILABLE'
      WHEN EXISTS (SELECT 1 FROM general_user WHERE user_id_normalised = ?6 AND internal_id <> ?5) THEN 'USER_ID_CONFLICT'
      ELSE 'SUCCESS' END,?5,clock.now
     FROM clock LEFT JOIN admin_session s ON s.token_hash=?3
     LEFT JOIN admin_action_token a ON a.token_hash=?4 AND a.session_hash=s.token_hash
     LEFT JOIN general_user g ON g.internal_id=?5`,
          )
          .bind(
            this.clockOverride,
            input.operationId,
            input.sessionHash,
            input.actionHash,
            input.user.id.value,
            input.user.loginId.value,
            input.expectedVersion,
          ),
        this.db
          .prepare(
            `UPDATE general_user SET user_id_normalised=?3,display_name=?4,version=version+1
     WHERE internal_id=?2 AND version=?5 AND EXISTS (SELECT 1 FROM admin_user_mutation_decision WHERE operation_id=?1 AND outcome='SUCCESS')`,
          )
          .bind(
            input.operationId,
            input.user.id.value,
            input.user.loginId.value,
            input.user.displayName.value,
            input.expectedVersion,
          ),
        this.db
          .prepare(
            `DELETE FROM admin_action_token WHERE token_hash=?2 AND session_hash=?3 AND EXISTS (SELECT 1 FROM admin_user_mutation_decision WHERE operation_id=?1 AND outcome='SUCCESS')`,
          )
          .bind(input.operationId, input.actionHash, input.sessionHash),
        this.db
          .prepare(
            `UPDATE admin_session SET last_used_at_ms=(SELECT decided_at_ms FROM admin_user_mutation_decision WHERE operation_id=?1) WHERE token_hash=?2 AND EXISTS (SELECT 1 FROM admin_user_mutation_decision WHERE operation_id=?1 AND outcome='SUCCESS')`,
          )
          .bind(input.operationId, input.sessionHash),
        this.db
          .prepare(
            "SELECT outcome FROM admin_user_mutation_decision WHERE operation_id=?",
          )
          .bind(input.operationId),
        this.db
          .prepare(
            `SELECT internal_id,user_id_normalised,display_name,version FROM general_user WHERE internal_id=?2 AND EXISTS (SELECT 1 FROM admin_user_mutation_decision WHERE operation_id=?1 AND outcome='SUCCESS')`,
          )
          .bind(input.operationId, input.user.id.value),
        this.db
          .prepare(
            "DELETE FROM admin_user_mutation_decision WHERE operation_id=?",
          )
          .bind(input.operationId),
      ]);
      const parsed = outcome.safeParse(results[4]?.results[0]);
      if (!parsed.success) {
        return { kind: "result-unknown" };
      }
      switch (parsed.data.outcome) {
        case "SUCCESS": {
          const row = userRow.safeParse(results[5]?.results[0]);
          if (
            !row.success ||
            row.data.internal_id !== input.user.id.value ||
            row.data.user_id_normalised !== input.user.loginId.value ||
            row.data.display_name !== input.user.displayName.value ||
            row.data.version !== input.expectedVersion + 1
          ) {
            return { kind: "result-unknown" };
          }
          return {
            kind: "updated",
            user: {
              id: row.data.internal_id,
              userId: row.data.user_id_normalised,
              displayName: row.data.display_name,
              version: row.data.version,
            },
          };
        }
        case "NOT_AUTHENTICATED":
          return { kind: "not-authenticated" };
        case "SESSION_EXPIRED":
          return { kind: "expired" };
        case "INVALID_REQUEST":
          return { kind: "invalid-request" };
        case "USER_NOT_FOUND":
          return { kind: "not-found" };
        case "VERSION_CONFLICT":
          return { kind: "version-conflict" };
        case "USER_ID_CONFLICT":
          return { kind: "user-id-conflict" };
        case "AUTH_UNAVAILABLE":
          return { kind: "unavailable" };
      }
    } catch {
      return { kind: "result-unknown" };
    }
  }
}
