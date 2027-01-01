import { z } from "zod";
import type {
  NewAdminAccount,
  SaveAdminResult,
} from "../../../application/ports/outbound/admin-bootstrap-repository";

export interface SqlResult {
  readonly changes: number;
  readonly rows: readonly unknown[];
}
export type ExecuteSql = (
  sql: string,
  parameters: readonly (string | number)[],
) => Promise<SqlResult>;

const snapshot = z
  .object({ internal_id: z.uuid(), bootstrap_operation_id: z.uuid() })
  .strict();

export async function saveAdminOnce(
  execute: ExecuteSql,
  account: NewAdminAccount,
): Promise<SaveAdminResult> {
  try {
    const result = await execute(
      `INSERT INTO admin_account
       (singleton_slot, internal_id, user_id_normalised, password_record, bootstrap_operation_id, created_at_ms)
       VALUES (1, ?, ?, ?, ?, CAST(unixepoch('subsec') * 1000 AS INTEGER))`,
      [
        account.internalId,
        account.userIdNormalised,
        account.passwordRecord,
        account.operationId,
      ],
    );
    if (result.changes === 1) {
      return { kind: "created" };
    }
  } catch {
    // A rejected INSERT and a committed INSERT whose response was lost require the same direct read.
  }
  try {
    const result = await execute(
      "SELECT internal_id, bootstrap_operation_id FROM admin_account WHERE singleton_slot = 1",
      [],
    );
    const existing = snapshot.safeParse(result.rows[0]);
    if (!existing.success) {
      return { kind: "unavailable" };
    }
    if (
      existing.data.internal_id === account.internalId &&
      existing.data.bootstrap_operation_id === account.operationId
    ) {
      return { kind: "created" };
    }
    return { kind: "already-exists" };
  } catch {
    return { kind: "unavailable" };
  }
}
