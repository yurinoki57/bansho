import { z } from "zod";
import type {
  AdminBootstrapRepository,
  NewAdminAccount,
  SaveAdminResult,
} from "../../../application/ports/outbound/admin-bootstrap-repository";
import { saveAdminOnce } from "./bootstrap-sql";

export interface RemoteD1Settings {
  readonly accountId: string;
  readonly databaseId: string;
  readonly apiToken: string;
}

const responseSchema = z.object({
  success: z.literal(true),
  result: z
    .array(
      z.object({
        success: z.literal(true),
        results: z.array(z.unknown()),
        meta: z.object({ changes: z.number().int().nonnegative() }),
      }),
    )
    .length(1),
});

export class RestAdminBootstrapRepository implements AdminBootstrapRepository {
  constructor(
    private readonly settings: RemoteD1Settings,
    private readonly request: typeof fetch = fetch,
  ) {}

  saveOnce(account: NewAdminAccount): Promise<SaveAdminResult> {
    return saveAdminOnce(async (sql, parameters) => {
      const response = await this.request(
        `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(this.settings.accountId)}/d1/database/${encodeURIComponent(this.settings.databaseId)}/query`,
        {
          method: "POST",
          signal: AbortSignal.timeout(15000),
          headers: {
            Authorization: `Bearer ${this.settings.apiToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ sql, params: parameters }),
        },
      );
      if (
        !response.ok ||
        !response.headers
          .get("Content-Type")
          ?.toLowerCase()
          .startsWith("application/json")
      ) {
        throw new Error("D1 query unavailable");
      }
      const data: unknown = await response.json();
      const parsed = responseSchema.parse(data);
      const result = parsed.result[0];
      if (result === undefined) {
        throw new Error("D1 query unavailable");
      }
      return { changes: result.meta.changes, rows: result.results };
    }, account);
  }
}
