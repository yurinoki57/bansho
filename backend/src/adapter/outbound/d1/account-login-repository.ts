import {
  ACCOUNT_LOGIN_ID,
  GENERAL_LOGIN_POLICY,
  type GeneralLoginProof,
} from "../../../domain/general-login";
import type { AccountLoginRepository } from "../../../application/ports/outbound/account-login-repository";
export class D1AccountLoginRepository implements AccountLoginRepository {
  constructor(private readonly db: D1Database) {}
  async create(proof: GeneralLoginProof): Promise<boolean> {
    const result = await this.db
      .prepare(
        `INSERT INTO general_login_request(request_hash,browser_hash,csrf_hash,authorization_request_id,authorization_expires_at_ms,created_at_ms,expires_at_ms)
 SELECT ?1,?2,?3,?4,now+?5,now,now+?5 FROM (SELECT CAST(unixepoch('subsec')*1000 AS INTEGER) AS now)`,
      )
      .bind(
        proof.requestHash,
        proof.browserHash,
        proof.csrfHash,
        ACCOUNT_LOGIN_ID,
        GENERAL_LOGIN_POLICY.requestLifetime,
      )
      .run();
    return result.meta.changes === 1;
  }
}
