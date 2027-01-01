import { DisplayName } from "../../../domain/general-user";
import { z } from "zod";
import type {
  GeneralUserFindResult,
  GeneralUserQueries,
  GeneralUserListResult,
} from "../../../application/ports/outbound/general-user-queries";
const entry = z
  .object({
    internal_id: z
      .string()
      .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u),
    user_id_normalised: z
      .string()
      .min(3)
      .max(64)
      .regex(/^[a-z0-9_-]+$/u),
    display_name: z
      .string()
      .refine((value) => DisplayName.create(value)?.value === value),
    version: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  })
  .strict();
export class D1GeneralUserQueries implements GeneralUserQueries {
  constructor(private readonly db: D1Database) {}
  async find(id: string): Promise<GeneralUserFindResult> {
    try {
      const row: unknown = await this.db
        .prepare(
          "SELECT internal_id,user_id_normalised,display_name,version FROM general_user WHERE internal_id=?",
        )
        .bind(id)
        .first();
      if (row === null) {
        return { kind: "not-found" };
      }
      const parsed = entry.safeParse(row);
      if (!parsed.success || parsed.data.internal_id !== id) {
        return { kind: "unavailable" };
      }
      const v = parsed.data;
      return {
        kind: "found",
        user: {
          id: v.internal_id,
          userId: v.user_id_normalised,
          displayName: v.display_name,
          version: v.version,
        },
      };
    } catch {
      return { kind: "unavailable" };
    }
  }
  async list(): Promise<GeneralUserListResult> {
    try {
      const rows = await this.db
        .prepare(
          "SELECT internal_id,user_id_normalised,display_name,version FROM general_user ORDER BY user_id_normalised COLLATE BINARY ASC",
        )
        .all();
      const parsed = z.array(entry).safeParse(rows.results);
      if (!parsed.success) {
        return { kind: "unavailable" };
      }
      return {
        kind: "found",
        users: parsed.data.map((row) => ({
          id: row.internal_id,
          userId: row.user_id_normalised,
          displayName: row.display_name,
          version: row.version,
        })),
      };
    } catch {
      return { kind: "unavailable" };
    }
  }
}
