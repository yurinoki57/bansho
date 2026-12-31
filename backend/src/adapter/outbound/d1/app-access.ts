import { z } from "zod";
import { adminMutationAuthorizationCases } from "./admin-mutation-sql";
import { DisplayName } from "../../../domain/general-user";
import type {
  AppAccessQueries,
  AppAccessUnitOfWork,
  AccessSnapshot,
} from "../../../application/ports/outbound/app-access";
const select =
  "SELECT internal_id,user_id_normalised,display_name,version,suspended,(SELECT json_group_array(client_id) FROM app_grant WHERE general_user_id=g.internal_id) AS granted FROM general_user g WHERE internal_id=?1";
function snapshot(raw: unknown, id: string): AccessSnapshot {
  const r = z
    .object({
      internal_id: z.literal(id),
      user_id_normalised: z.string().regex(/^[a-z0-9_-]{3,64}$/u),
      display_name: z
        .string()
        .refine((v) => DisplayName.create(v)?.value === v),
      version: z.number().int().positive(),
      suspended: z.union([z.literal(0), z.literal(1)]),
      granted: z.string(),
    })
    .strict()
    .parse(raw);
  return {
    id,
    userId: r.user_id_normalised,
    displayName: r.display_name,
    version: r.version,
    suspended: r.suspended === 1,
    allowed: z.array(z.string()).parse(JSON.parse(r.granted)),
  };
}
export class D1AppAccessQueries implements AppAccessQueries {
  constructor(private readonly db: D1Database) {}
  async find(id: string): ReturnType<AppAccessQueries["find"]> {
    try {
      const row = await this.db.prepare(select).bind(id).first();
      return row === null
        ? { kind: "not-found" }
        : { kind: "found", value: snapshot(row, id) };
    } catch {
      return { kind: "unavailable" };
    }
  }
}
const success =
  "EXISTS(SELECT 1 FROM admin_user_mutation_decision WHERE operation_id=?1 AND outcome='SUCCESS')";
export class D1AppAccessUnitOfWork implements AppAccessUnitOfWork {
  constructor(private readonly db: D1Database) {}
  async confirm(
    input: Parameters<AppAccessUnitOfWork["confirm"]>[0],
  ): ReturnType<AppAccessUnitOfWork["confirm"]> {
    const {
      operationId: op,
      id,
      sessionHash,
      actionHash,
      expectedVersion,
      grants,
      suspended,
    } = input;
    const ids = grants.map((g) => g.clientId);
    try {
      const db = this.db;
      // 同じbatchの全変更を一つの判断行に結び、競合時はトークンも消費しない。
      const results = await db.batch([
        db
          .prepare(
            `INSERT INTO admin_user_mutation_decision(operation_id, operation_kind,outcome,target_id,decided_at_ms)
 WITH clock AS (SELECT CAST(unixepoch('subsec')*1000 AS INTEGER) AS now)
 SELECT ?1,'edit',CASE ${adminMutationAuthorizationCases}
 ${input.registryRevision ? "WHEN (SELECT revision FROM app_registry WHERE singleton=1) IS NOT ?6 THEN 'VERSION_CONFLICT'" : ""}
 WHEN g.internal_id IS NULL THEN 'USER_NOT_FOUND'
 WHEN g.version<>?5 THEN 'VERSION_CONFLICT'
 WHEN g.version>=9007199254740991 THEN 'AUTH_UNAVAILABLE'
 ELSE 'SUCCESS' END,?4,clock.now
 FROM clock LEFT JOIN admin_session s ON s.token_hash=?2
 LEFT JOIN admin_action_token a ON a.token_hash=?3 AND a.session_hash=s.token_hash
 LEFT JOIN general_user g ON g.internal_id=?4`,
          )
          .bind(
            op,
            sessionHash,
            actionHash,
            id,
            expectedVersion,
            ...(input.registryRevision ? [input.registryRevision] : []),
          ),
        db
          .prepare(
            `DELETE FROM browser_login WHERE general_user_id=?2 AND ?3=1 AND ${success}`,
          )
          .bind(op, id, Number(suspended)),
        db
          .prepare(
            `DELETE FROM general_session WHERE general_user_id=?2 AND ?3=1 AND ${success}`,
          )
          .bind(op, id, Number(suspended)),
        db
          .prepare(
            `DELETE FROM app_grant WHERE general_user_id=?2 AND client_id NOT IN (SELECT value FROM json_each(?3)) AND ${success}`,
          )
          .bind(op, id, JSON.stringify(ids)),
        db
          .prepare(
            `INSERT INTO app_grant(general_user_id,client_id,grant_id) SELECT ?2,json_extract(value,'$.clientId'),json_extract(value,'$.grantId') FROM json_each(?3) WHERE ${success} ON CONFLICT(general_user_id,client_id) DO NOTHING`,
          )
          .bind(op, id, JSON.stringify(grants)),
        db
          .prepare(
            `UPDATE general_user SET suspended=?3,version=version+1 WHERE internal_id=?2 AND ${success}`,
          )
          .bind(op, id, Number(suspended)),
        db
          .prepare(
            `DELETE FROM admin_action_token WHERE token_hash=?2 AND session_hash=?3 AND ${success}`,
          )
          .bind(op, actionHash, sessionHash),
        db
          .prepare(
            `UPDATE admin_session SET last_used_at_ms=(SELECT decided_at_ms FROM admin_user_mutation_decision WHERE operation_id=?1) WHERE token_hash=?2 AND ${success}`,
          )
          .bind(op, sessionHash),
        db
          .prepare(
            "SELECT outcome FROM admin_user_mutation_decision WHERE operation_id=?",
          )
          .bind(op),
        db
          .prepare(
            select +
              " AND EXISTS (SELECT 1 FROM admin_user_mutation_decision WHERE operation_id=?2 AND outcome='SUCCESS')",
          )
          .bind(id, op),
        db
          .prepare(
            "DELETE FROM admin_user_mutation_decision WHERE operation_id=?",
          )
          .bind(op),
      ]);
      switch (
        z.object({ outcome: z.string() }).parse(results[8]?.results[0]).outcome
      ) {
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
        case "SUCCESS": {
          const value = snapshot(results[9]?.results[0], id);
          if (
            value.version !== expectedVersion + 1 ||
            value.suspended !== suspended ||
            value.allowed.length !== ids.length ||
            !ids.every((client) => value.allowed.includes(client))
          ) {
            return { kind: "result-unknown" };
          }
          return { kind: "saved", value };
        }
        default:
          return { kind: "result-unknown" };
      }
    } catch {
      return { kind: "result-unknown" };
    }
  }
}
