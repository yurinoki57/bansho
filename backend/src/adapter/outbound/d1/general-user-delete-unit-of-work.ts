import { z } from "zod";
import { adminMutationAuthorizationCases } from "./admin-mutation-sql";
import type {
  GeneralUserDeleteUnitOfWork,
  ConfirmGeneralUserDeleteInput,
  ConfirmGeneralUserDeleteResult,
} from "../../../application/ports/outbound/general-user-delete-unit-of-work";
const outcome = z.object({
  outcome: z.enum([
    "SUCCESS",
    "NOT_AUTHENTICATED",
    "SESSION_EXPIRED",
    "INVALID_REQUEST",
    "USER_NOT_FOUND",
    "VERSION_CONFLICT",
    "AUTH_UNAVAILABLE",
  ]),
});
const removed = z.object({ internal_id: z.string() }).strict();
export class D1GeneralUserDeleteUnitOfWork implements GeneralUserDeleteUnitOfWork {
  constructor(
    private readonly db: D1Database,
    private readonly clockOverride: number | null = null,
  ) {}
  async confirm(
    input: ConfirmGeneralUserDeleteInput,
  ): Promise<ConfirmGeneralUserDeleteResult> {
    try {
      const results = await this.db.batch([
        this.db
          .prepare(
            `INSERT INTO admin_user_mutation_decision (operation_id,operation_kind,outcome,target_id,decided_at_ms)
     WITH clock AS (SELECT COALESCE(?1, CAST(unixepoch('subsec') * 1000 AS INTEGER)) AS now)
     SELECT ?2,'delete',CASE
     ${adminMutationAuthorizationCases}
      WHEN g.internal_id IS NULL THEN 'USER_NOT_FOUND'
      WHEN g.version <> ?6 THEN 'VERSION_CONFLICT'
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
            input.id.value,
            input.expectedVersion,
          ),
        this.db
          .prepare(
            `DELETE FROM general_user WHERE internal_id=?2 AND version=?3 AND EXISTS (SELECT 1 FROM admin_user_mutation_decision WHERE operation_id=?1 AND outcome='SUCCESS') RETURNING internal_id`,
          )
          .bind(input.operationId, input.id.value, input.expectedVersion),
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
            "DELETE FROM admin_user_mutation_decision WHERE operation_id=?",
          )
          .bind(input.operationId),
      ]);
      const result = outcome.safeParse(results[4]?.results[0]);
      if (!result.success) {
        return { kind: "result-unknown" };
      }
      switch (result.data.outcome) {
        case "SUCCESS": {
          const row = removed.safeParse(results[1]?.results[0]);
          return row.success && row.data.internal_id === input.id.value
            ? { kind: "deleted" }
            : { kind: "result-unknown" };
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
        case "AUTH_UNAVAILABLE":
          return { kind: "unavailable" };
      }
    } catch {
      return { kind: "result-unknown" };
    }
  }
}
