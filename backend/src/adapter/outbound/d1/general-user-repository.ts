import { z } from "zod";
import {
  GeneralUser,
  GeneralUserId,
  DisplayName,
} from "../../../domain/general-user";
import { LoginId, StoredCredential } from "../../../domain/credentials";
import type {
  GeneralUserRepository,
  FindGeneralUserResult,
} from "../../../application/ports/outbound/general-user-repository";
const schema = z
  .object({
    internal_id: z.string(),
    user_id_normalised: z.string(),
    display_name: z.string(),
    password_record: z.string(),
    version: z.number(),
  })
  .strict();
export class D1GeneralUserRepository implements GeneralUserRepository {
  constructor(private readonly db: D1Database) {}
  async find(id: GeneralUserId): Promise<FindGeneralUserResult> {
    try {
      const row: unknown = await this.db
        .prepare(
          "SELECT internal_id,user_id_normalised,display_name,password_record,version FROM general_user WHERE internal_id=?",
        )
        .bind(id.value)
        .first();
      if (row === null) {
        return { kind: "not-found" };
      }
      const parsed = schema.safeParse(row);
      if (!parsed.success) {
        return { kind: "unavailable" };
      }
      const v = parsed.data;
      const savedId = GeneralUserId.restore(v.internal_id);
      const loginId = LoginId.create(v.user_id_normalised);
      const name = DisplayName.create(v.display_name);
      if (
        !savedId ||
        savedId.value !== id.value ||
        !loginId ||
        loginId.value !== v.user_id_normalised ||
        !name ||
        name.value !== v.display_name
      ) {
        return { kind: "unavailable" };
      }
      const user = GeneralUser.restore(
        savedId,
        loginId,
        name,
        StoredCredential.restore(v.password_record),
        v.version,
      );
      return user === undefined
        ? { kind: "unavailable" }
        : { kind: "found", user };
    } catch {
      return { kind: "unavailable" };
    }
  }
}
