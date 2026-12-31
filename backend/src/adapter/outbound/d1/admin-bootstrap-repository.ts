import type {
  AdminBootstrapRepository,
  NewAdminAccount,
  SaveAdminResult,
} from "../../../application/ports/outbound/admin-bootstrap-repository";
import { saveAdminOnce } from "./bootstrap-sql";

export class D1AdminBootstrapRepository implements AdminBootstrapRepository {
  constructor(private readonly database: D1Database) {}

  saveOnce(account: NewAdminAccount): Promise<SaveAdminResult> {
    return saveAdminOnce(async (sql, parameters) => {
      const result = await this.database
        .prepare(sql)
        .bind(...parameters)
        .all();
      return { changes: result.meta.changes, rows: result.results };
    }, account);
  }
}
